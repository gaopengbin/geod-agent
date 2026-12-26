"""Batch regional extraction using the pinned GIS runtime. No network or keys.

The native host prepends the shared SHP writer and owns transport/approval.
Every completed processing step has an input-bound, hash-verified receipt.
"""
import hashlib
import json
import math
import os
from pathlib import Path
import re
import shutil
import sqlite3
import sys
import tempfile
import uuid
import zipfile

import geopandas as gpd
import pandas as pd
import pyogrio
from pyproj import CRS, Transformer
from shapely.geometry import shape, box, mapping, Polygon, MultiPolygon
from shapely.ops import transform, unary_union


if "check_coverage" not in globals():
    from geofabrik_geometry import RegionalError, coverage, mask_for, check_coverage


def progress(phase, completed=0, total=1):
    print(json.dumps({"event": "progress", "phase": phase, "completed": completed, "total": total}), flush=True)


def sha(path):
    result = hashlib.sha256()
    with Path(path).open("rb") as stream:
        for chunk in iter(lambda: stream.read(1024 * 1024), b""):
            result.update(chunk)
    return result.hexdigest()


def atomic(path, value):
    path = Path(path)
    temporary = path.with_name(path.name + "." + uuid.uuid4().hex + ".tmp")
    temporary.write_text(json.dumps(value, ensure_ascii=False, allow_nan=False, separators=(",", ":")), encoding="utf-8")
    os.replace(temporary, path)


def asset(path, root, kind, dataset=None, count=None):
    result = {"path": Path(path).relative_to(root).as_posix(), "kind": kind, "size": Path(path).stat().st_size, "sha256": sha(path)}
    if dataset is not None:
        result["dataset"] = dataset
    if count is not None:
        result["featureCount"] = count
    return result


def checked_files(root, record):
    try:
        if not record["files"]:
            return False
        for item in record["files"]:
            path = Path(root) / item["path"]
            if not path.resolve().is_relative_to(Path(root).resolve()) or path.stat().st_size != item["size"] or sha(path) != item["sha256"]:
                return False
        return True
    except (OSError, KeyError, TypeError):
        return False


def unpack(source, cache, digest, package_format):
    if package_format == "pbf":
        return source, False
    folder = cache / "unpacked"
    if folder.is_symlink() or folder.exists() and not folder.resolve().is_relative_to(cache.resolve()):
        raise RegionalError("REGIONAL_CACHE_INVALID: 解包缓存不能指向工作区外部")
    receipt_path = cache / "unpacked.json"
    try:
        receipt = json.loads(receipt_path.read_text(encoding="utf-8"))
        if receipt["sourceSha256"] == digest and checked_files(folder, receipt):
            return folder, True
    except (OSError, ValueError, KeyError):
        pass
    if folder.exists():
        folder.rename(cache / ("unpacked-invalid-" + uuid.uuid4().hex))
    progress("verifying")
    with zipfile.ZipFile(source) as archive:
        members = archive.infolist()
        if len(members) > 1024:
            raise RegionalError("REGIONAL_ARCHIVE_INVALID: 源包成员超过当前解包预算")
        names = set()
        wanted, total = [], 0
        for member in members:
            name = member.filename.replace("\\", "/")
            parts = Path(name)
            if parts.is_absolute() or ".." in parts.parts or ":" in name or "\0" in name or name.casefold() in names or (member.external_attr >> 16) & 0o170000 == 0o120000 or member.flag_bits & 1:
                raise RegionalError("REGIONAL_ARCHIVE_INVALID: 源包包含不安全或重复的成员路径")
            names.add(name.casefold())
            if member.is_dir():
                continue
            if parts.suffix.lower() in (".gpkg", ".shp", ".shx", ".dbf", ".prj", ".cpg"):
                total += member.file_size
                wanted.append(member)
        if not wanted or total > 32 * 1024**3:
            raise RegionalError("REGIONAL_ARCHIVE_INVALID: 源包没有支持的图层或展开大小超过当前 32 GiB 预算")
        free = shutil.disk_usage(cache).free
        if free < total + 128 * 1024**2:
            raise RegionalError(f"DISK_INSUFFICIENT: 源包缓存与解包所在磁盘还需约 {total / 1024**3:.2f} GiB，实际可用 {free / 1024**3:.2f} GiB；已下载源包保留")
        # CRC is checked for every member, including provider metadata that
        # is not extracted. Never execute anything from the source archive.
        if archive.testzip() is not None:
            raise RegionalError("REGIONAL_ARCHIVE_CHECKSUM: 源包 ZIP CRC 校验失败")
        stage = cache / ("unpacking-" + uuid.uuid4().hex)
        stage.mkdir()
        for i, member in enumerate(wanted):
            target = stage / member.filename.replace("\\", "/")
            target.parent.mkdir(parents=True, exist_ok=True)
            with archive.open(member) as incoming, target.open("xb") as outgoing:
                shutil.copyfileobj(incoming, outgoing, 1024 * 1024)
            progress("processing", i + 1, len(wanted))
        stage.rename(folder)
    files = [asset(path, folder, "source") for path in sorted(folder.rglob("*")) if path.is_file()]
    atomic(receipt_path, {"sourceSha256": digest, "files": files})
    return folder, False


def layer_sources(source, package_format):
    if package_format == "pbf":
        return [(source, str(name), str(kind)) for name, kind in pyogrio.list_layers(source)]
    files = sorted(source.rglob("*.gpkg")) if package_format == "gpkg" else sorted(source.rglob("*.shp"))
    if not files:
        raise RegionalError("REGIONAL_LAYER_MISSING: 源包未包含相应的 GeoPackage/Shapefile")
    result = []
    for path in files:
        for name, kind in pyogrio.list_layers(path):
            result.append((path, str(name), str(kind)))
    return result


def dataset_layers(sources, dataset, package_format):
    if package_format == "pbf":
        names = {"lines", "multilinestrings"} if dataset == "roads" else {"points", "multipolygons"}
        selected = [entry for entry in sources if entry[1] in names]
    else:
        names = {"roads"} if dataset == "roads" else {"pois", "pois_a", "pofw", "pofw_a", "transport", "transport_a", "traffic", "traffic_a"}
        selected = [entry for entry in sources if re.sub(r"_free(?:_\d+)?$", "", entry[1].removeprefix("gis_osm_")) in names]
    if not selected:
        raise RegionalError(f"REGIONAL_LAYER_MISSING: 源包没有已请求的 {dataset} 图层；请检查实际源格式，未替换数据类别")
    return selected


def clean(value):
    if isinstance(value, (dict, list)):
        return value
    try:
        if pd.isna(value):
            return None
    except (TypeError, ValueError):
        pass
    if hasattr(value, "isoformat"):
        return value.isoformat()
    if hasattr(value, "item"):
        return value.item()
    return value


def select_features(sources, dataset, spec, mask):
    features, geometries, layer_records = [], [], []
    for source, layer, kind in dataset_layers(sources, dataset, spec["packageFormat"]):
        info = pyogrio.read_info(source, layer=layer)
        source_crs = info.get("crs") or ("EPSG:4326" if spec["packageFormat"] == "pbf" else None)
        if not source_crs:
            raise RegionalError("REGIONAL_CRS_REQUIRED: 源图层未声明坐标系，未猜测")
        options = {"layer": layer}
        if spec["packageFormat"] != "pbf":
            converter = Transformer.from_crs("EPSG:4326", source_crs, always_xy=True)
            options["bbox"] = converter.transform_bounds(*spec["bounds"], densify_pts=21)
        else:
            # Applying a PBF spatial filter during reconstruction can remove
            # vertices needed by other layers. Reconstruct the full province
            # layer first; filter only the finished geometries below.
            options["TAGS_FORMAT"] = "JSON"
            pyogrio.set_gdal_config_options({"OSM_MAX_TMPFILE_SIZE": "100"})
        frame = pyogrio.read_dataframe(source, **options)
        if frame.memory_usage(index=True, deep=True).sum() > 2 * 1024**3:
            raise RegionalError("REGIONAL_WORKING_SET: 当前图层超过 2 GiB 处理内存预算，请选择更小区域源或提供预筛选文件")
        frame = frame.to_crs("EPSG:4326")
        retained = 0
        for _, row in frame.iterrows():
            geometry = row.geometry
            if geometry is None or geometry.is_empty:
                raise RegionalError(f"REGIONAL_GEOMETRY_INVALID: {layer} 存在空几何，未静默跳过")
            if not all(math.isfinite(v) for v in geometry.bounds):
                raise RegionalError(f"REGIONAL_CRS_INVALID: {layer} 转换后的坐标无效")
            if not geometry.envelope.intersects(mask):
                continue
            if not geometry.is_valid:
                raise RegionalError(f"REGIONAL_GEOMETRY_INVALID: {layer} 的选中范围命中无效几何，请明确选择修复方案，未自动修复")
            if not geometry.intersects(mask):
                continue
            properties = {str(name): clean(value) for name, value in row.items() if name != frame.geometry.name}
            if spec["packageFormat"] == "pbf":
                other = properties.get("other_tags")
                tags = json.loads(other) if isinstance(other, str) and other else {}
                tags.update({key: value for key, value in properties.items() if key not in ("osm_id", "osm_way_id", "osm_version", "osm_uid", "osm_user", "osm_timestamp", "osm_changeset", "z_order", "other_tags") and value is not None})
                if dataset == "roads" and not tags.get("highway"):
                    continue
                if dataset == "pois" and not any(tags.get(key) for key in ("amenity", "shop", "tourism", "leisure", "healthcare", "office")):
                    continue
                properties["_osmTags"] = tags
            properties["_sourceLayer"] = layer
            identifier = properties.get("osm_id", properties.get("osm_way_id"))
            feature = {"type": "Feature", "properties": properties, "geometry": mapping(geometry)}
            if identifier is not None:
                feature["id"] = layer + "/" + str(identifier)
            features.append(feature)
            geometries.append(geometry)
            retained += 1
        layer_records.append({"layer": layer, "sourceFeatureCount": int(info["features"]) if info["features"] >= 0 else None, "selectedFeatureCount": retained, "sourceCrs": str(source_crs)})
    return features, geometries, layer_records


def export_dataset(features, geometries, directory, spec, dataset):
    from shapely.ops import transform
    # Reuse the existing verified GeoPackage writer without running its main.
    # The native host prepends its function definitions in the regional script.
    converter = Transformer.from_crs("EPSG:4326", spec["targetCrs"], always_xy=True)
    projected = [transform(converter.transform, geometry) for geometry in geometries]
    assets = []
    if "gpkg" in spec["outputs"]:
        write_gpkg(features, projected, directory / "features.gpkg", spec["targetCrs"])
        assets.append(asset(directory / "features.gpkg", directory, "gpkg", dataset, len(features)))
    if "shapefile" in spec["outputs"]:
        write_shapefile_bundle(features, projected, directory, spec["targetCrs"])
        assets.append(asset(directory / "shapefile.zip", directory, "shapefile", dataset, len(features)))
    if "geojson" in spec["outputs"]:
        path = directory / "features.geojson"
        with path.open("w", encoding="utf-8", newline="\n") as stream:
            stream.write('{"type":"FeatureCollection","features":[')
            for i, feature in enumerate(features):
                if i:
                    stream.write(',')
                stream.write(json.dumps(feature, ensure_ascii=False, allow_nan=False, separators=(",", ":")))
            stream.write(']}')
        if len(json.loads(path.read_text(encoding="utf-8"))["features"]) != len(features):
            raise RegionalError("REGIONAL_EXPORT_FAILED: GeoJSON 重开数量不一致")
        assets.append(asset(path, directory, "geojson", dataset, len(features)))
    return assets


def select_or_reuse(sources, dataset, spec, mask, directory, key):
    receipt_path = directory / "selection.json"
    try:
        receipt = json.loads(receipt_path.read_text(encoding="utf-8"))
        if receipt["inputKey"] == key and checked_files(directory, receipt):
            features = json.loads((directory / "selected.geojson").read_text(encoding="utf-8"))["features"]
            if len(features) == receipt["featureCount"]:
                return features, [shape(feature["geometry"]) for feature in features], receipt["layers"], True
    except (OSError, ValueError, KeyError):
        pass
    features, geometries, layers = select_features(sources, dataset, spec, mask)
    path = directory / "selected.geojson"
    atomic(path, {"type": "FeatureCollection", "features": features})
    atomic(receipt_path, {"inputKey": key, "featureCount": len(features), "layers": layers, "files": [asset(path, directory, "selection")]})
    return features, geometries, layers, False


def owned_directory(root, *parts):
    root = Path(root).resolve()
    result = root
    for part in parts:
        result = result / part
        if result.exists() and not result.is_dir():
            raise RegionalError("REGIONAL_CHECKPOINT_BLOCKED: 分包处理缓存被非目录占用；原任务和已完成步骤保留，请检查该任务的本机缓存")
        if result.is_symlink() or result.exists() and result.resolve() != result:
            raise RegionalError("REGIONAL_CACHE_INVALID: 处理缓存不能指向其他目录")
        result.mkdir(exist_ok=True)
    return result


def merge_package_features(parts):
    """Deduplicate complete OSM objects; retain legitimate multipart rows.

    A package can have several rows for one OSM object. Compare the complete
    selected row group across packages, not just the first ID or a tile edge.
    Conflicting geometry/attributes never get a speculative 'newest' winner.
    """
    groups, input_count, local_duplicates = {}, 0, 0
    for region, features, geometries in parts:
        local = {}
        for feature, geometry in zip(features, geometries):
            input_count += 1
            properties = feature.get("properties") or {}
            if "_sourceRegions" in properties:
                raise RegionalError("REGIONAL_MERGE_CONFLICT: 来源已有保留的来源追踪字段，未覆盖原始属性")
            layer = re.sub(r"_free(?:_\d+)?$", "", str(properties.get("_sourceLayer", "")).removeprefix("gis_osm_"))
            identifier = properties.get("osm_id")
            if identifier is None:
                identifier = properties.get("osm_way_id")
            if identifier is None or not str(identifier).strip():
                raise RegionalError("REGIONAL_MERGE_ID_REQUIRED: 选中要素没有稳定 OSM 标识，无法可靠跨包去重；源包和筛选结果保留")
            entity_type = ""
            if layer in ("points", "lines", "multilinestrings", "multipolygons"):
                entity_type = "node/" if layer == "points" else "way/" if layer == "lines" or layer == "multipolygons" and properties.get("osm_way_id") is not None else "relation/"
            identity = layer + "/" + entity_type + str(identifier)
            attributes = {name: value for name, value in properties.items() if name != "_sourceLayer"}
            signature = hashlib.sha256(json.dumps(attributes, ensure_ascii=False, sort_keys=True, separators=(",", ":"), allow_nan=False).encode() + geometry.normalize().wkb).hexdigest()
            rows = local.setdefault(identity, {})
            if signature in rows:
                local_duplicates += 1
            rows[signature] = (feature, geometry)
        for identity, rows in local.items():
            if identity in groups:
                previous, regions = groups[identity]
                if set(previous) != set(rows):
                    raise RegionalError("REGIONAL_MERGE_CONFLICT: 同一 OSM 标识的完整几何或属性在源包间不一致；未覆盖、丢弃或自动取新。请重新匹配同批次来源，或核对冲突后明确处理方案")
                regions.add(region)
            else:
                groups[identity] = (rows, {region})
    features, geometries = [], []
    import copy
    for identity in sorted(groups):
        rows, regions = groups[identity]
        for signature in sorted(rows):
            original, geometry = rows[signature]
            feature = copy.deepcopy(original)
            feature["id"] = identity if len(rows) == 1 else identity + "/" + signature[:16]
            feature["properties"]["_sourceRegions"] = sorted(regions)
            features.append(feature)
            geometries.append(geometry)
    return features, geometries, {"inputFeatures": input_count, "outputFeatures": len(features), "duplicatesRemoved": input_count - len(features), "identicalRowsWithinPackages": local_duplicates, "conflicts": 0, "identity": "canonical source layer + OSM object ID; complete geometry/attribute row group"}


def select_merged(states, dataset, spec, mask, directory, key, reuse_records):
    receipt_path = directory / "selection.json"
    try:
        receipt = json.loads(receipt_path.read_text(encoding="utf-8"))
        if receipt["inputKey"] == key and checked_files(directory, receipt):
            features = json.loads((directory / "selected.geojson").read_text(encoding="utf-8"))["features"]
            if len(features) == receipt["featureCount"] and "merge" in receipt:
                return features, [shape(f["geometry"]) for f in features], receipt["layers"], True, receipt["merge"]
    except (OSError, ValueError, KeyError):
        pass
    parts, layers = [], []
    for state in states:
        snapshot = state["snapshot"]
        selection_key = hashlib.sha256(json.dumps({"selectionVersion": 2, "sourceSha256": state["sourceSha256"], "bounds": spec["bounds"], "boundary": spec.get("boundary"), "dataset": dataset, "packageFormat": snapshot["packageFormat"]}, sort_keys=True, separators=(",", ":")).encode()).hexdigest()
        selected_directory = owned_directory(state["cache"], "selections", selection_key)
        features, geometries, records, reused = select_or_reuse(state["layers"], dataset, spec, mask, selected_directory, selection_key)
        reuse_records.append({"regionId": snapshot["regionId"], "dataset": dataset, "reused": reused, "featureCount": len(features), "selectionKey": selection_key})
        parts.append((snapshot["regionId"], features, geometries))
        layers.extend({**record, "regionId": snapshot["regionId"]} for record in records)
    features, geometries, merge = merge_package_features(parts)
    selected = directory / "selected.geojson"
    atomic(selected, {"type": "FeatureCollection", "features": features})
    atomic(receipt_path, {"inputKey": key, "featureCount": len(features), "layers": layers, "merge": merge, "files": [asset(selected, directory, "selection")]})
    return features, geometries, layers, False, merge


def execute(request):
    spec = request["spec"]
    mask = check_coverage(spec)
    work = Path(request["workDirectory"])
    packages = request.get("packages") or [{**request, "snapshot": spec["snapshot"]}]
    states = []
    for package in packages:
        source, cache = Path(package["sourcePath"]), Path(package["cacheDirectory"])
        snapshot, digest = package["snapshot"], package["sourceSha256"]
        if snapshot.get("md5"):
            md5 = hashlib.md5()
            with source.open("rb") as stream:
                for chunk in iter(lambda: stream.read(1024 * 1024), b""):
                    md5.update(chunk)
            if md5.hexdigest().lower() != snapshot["md5"].lower():
                raise RegionalError("REGIONAL_SOURCE_CHECKSUM: 源包与官方 MD5 不一致，缓存保留供诊断，未解包交付")
        source, unpack_reused = unpack(source, cache, digest, spec["packageFormat"])
        states.append({**package, "cache": cache, "layers": layer_sources(source, spec["packageFormat"]), "unpackCacheReused": unpack_reused})
    os.environ["PROJ_NETWORK"] = "OFF"
    outputs, datasets, previews, reused, selections, formats_reused = [], [], [], [], [], []
    package_selections = []
    key = hashlib.sha256(json.dumps({"pipelineVersion": 2, "spec": spec, "sourceHashes": sorted(state["sourceSha256"] for state in states)}, sort_keys=True, separators=(",", ":")).encode()).hexdigest()
    for index, dataset in enumerate(spec["datasets"]):
        progress("processing", index, len(spec["datasets"]))
        directory = work / dataset
        receipt_path = work / (dataset + "-complete.json")
        try:
            receipt = json.loads(receipt_path.read_text(encoding="utf-8"))
            if receipt["inputKey"] == key and {item["kind"] for item in receipt["files"]} == set(spec["outputs"]) and checked_files(directory, receipt):
                outputs.extend({**item, "path": dataset + "/" + item["path"]} for item in receipt["files"] if item.get("kind") in spec["outputs"])
                datasets.append(receipt["dataset"])
                previews.extend(receipt["preview"][:max(1, 1000 // len(spec["datasets"]))])
                reused.append(dataset)
                continue
        except (OSError, ValueError, KeyError):
            pass
        if directory.is_file() or directory.is_symlink():
            raise RegionalError("REGIONAL_CHECKPOINT_BLOCKED: 处理目录被非目录占用；已有检查点保留，请检查成果工作目录")
        directory.mkdir(exist_ok=True)
        features, geometries, layers, selected_reused, merge = select_merged(states, dataset, spec, mask, directory, key, package_selections)
        if selected_reused:
            selections.append(dataset)
        estimate = max(64 * 1024**2, (directory / "selected.geojson").stat().st_size * (2 + len(spec["outputs"]) * 3))
        free = shutil.disk_usage(directory).free
        if free < estimate:
            raise RegionalError(f"DISK_INSUFFICIENT: 成果所在磁盘本阶段预计还需 {estimate / 1024**3:.2f} GiB，实际可用 {free / 1024**3:.2f} GiB；源包和筛选检查点保留")
        progress("packaging", index, len(spec["datasets"]))
        files = []
        for output_format in spec["outputs"]:
            format_receipt = directory / (output_format + "-complete.json")
            try:
                record = json.loads(format_receipt.read_text(encoding="utf-8"))
                if record["inputKey"] == key and [item["kind"] for item in record["files"]] == [output_format] and checked_files(directory, record):
                    files.extend(record["files"])
                    formats_reused.append(dataset + "/" + output_format)
                    continue
            except (OSError, ValueError, KeyError):
                pass
            for name in {"gpkg": ["features.gpkg"], "geojson": ["features.geojson"], "shapefile": ["shapefile.zip"]}[output_format]:
                old = directory / name
                if old.exists():
                    old.rename(directory / (name + ".incomplete-" + uuid.uuid4().hex))
            exported = export_dataset(features, geometries, directory, {**spec, "outputs": [output_format]}, dataset)
            atomic(format_receipt, {"inputKey": key, "files": exported})
            files.extend(exported)
        records = {"name": dataset, "featureCount": len(features), "sourceLayers": layers, "merge": merge}
        import copy
        preview = copy.deepcopy(features[:1000])
        for feature in preview:
            feature["properties"]["_dataset"] = dataset
        atomic(receipt_path, {"inputKey": key, "dataset": records, "files": files, "preview": preview})
        outputs.extend({**item, "path": dataset + "/" + item["path"]} for item in files)
        datasets.append(records)
        previews.extend(preview[:max(1, 1000 // len(spec["datasets"]))])
    preview_path = work / "preview.geojson"
    preview_path.write_text(json.dumps({"type": "FeatureCollection", "features": previews}, ensure_ascii=False, allow_nan=False, separators=(",", ":")), encoding="utf-8")
    outputs.append(asset(preview_path, work, "preview"))
    source_records = [{"snapshot": state["snapshot"], "sourceSha256": state["sourceSha256"], "sourceCacheReused": state.get("sourceCacheReused", False), "unpackCacheReused": state["unpackCacheReused"]} for state in states]
    provenance = {"provider": "Geofabrik", "sources": source_records, "sourceDataAt": None, "selectedBounds": spec["bounds"], "selection": "complete intersecting features; not geometry clipping", "mergePolicy": "deduplicate identical complete OSM row groups; conflicting geometry or attributes stop without data loss", "datasets": datasets, "outputCrs": spec["targetCrs"], "attributeScope": "raw OSM tags reconstructed by GDAL" if spec["packageFormat"] == "pbf" else "Geofabrik selected standard layers and fields"}
    atomic(work / "source-provenance.json", provenance)
    outputs.append(asset(work / "source-provenance.json", work, "source-metadata"))
    total = sum(item["featureCount"] for item in datasets)
    return {"schemaVersion": 1, "featureCount": total, "outputCrs": spec["targetCrs"], "datasets": datasets, "bounds": spec["bounds"], "previewFeatureCount": len(previews), "previewTruncated": len(previews) < total, "assets": outputs, "recovery": {"sourceCacheReused": all(state.get("sourceCacheReused", False) for state in states), "unpackCacheReused": all(state["unpackCacheReused"] for state in states), "sourcePackages": [{"regionId": s["snapshot"]["regionId"], "snapshotId": s["snapshot"]["id"], "sourceSha256": s["sourceSha256"], "sourceCacheReused": s["sourceCacheReused"], "unpackCacheReused": s["unpackCacheReused"]} for s in source_records], "packageSelections": package_selections, "reusedDatasetSteps": reused, "reusedSelections": selections, "reusedFormats": formats_reused}, "verification": {"formatReadback": True, "attributes": True, "geometry": True, "crs": True, "archiveIntegrity": True}, "failures": [], "warnings": ["区域源包边界是提供方提取覆盖，并非行政边界。成果保留完整相交要素，跨界几何没有截断。", "POI 是所选来源中的匹配设施，不代表现实设施普查全量。"]}


if __name__ == "__main__":
    try:
        result = execute(json.load(sys.stdin))
    except RegionalError as error:
        result = {"error": str(error)}
    except Exception:
        result = {"error": "REGIONAL_PROCESSING_FAILED: 区域源包处理失败；源包与已完成步骤保留，请检查图层、字段、几何和输出空间"}
    print(json.dumps(result, ensure_ascii=False, allow_nan=False, separators=(",", ":")), flush=True)
