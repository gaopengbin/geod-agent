"""Verified Shapefile delivery. No network, credentials or source mutation.

DBF is a compatibility view. Original names, types, long values and feature IDs
remain lossless in attributes.jsonl, joined through GD_ROW_ID.
"""
import hashlib
import json
import math
from pathlib import Path
import re
import tempfile
import zipfile


def write_shapefile_bundle(features, geometries, directory, target):
    import geopandas as gpd
    import pandas as pd
    import pyogrio
    from pyproj import CRS

    directory = Path(directory)
    if len(features) != len(geometries):
        raise ValueError("SHP_DATA_INVALID: 属性与几何数量不一致")
    if not features:
        raise ValueError("SHP_NO_FEATURES: 没有匹配要素，无法确定 Shapefile 几何类型；请调整范围或选择 GeoJSON/GeoPackage")
    groups = {}
    families = {"Point": "points", "MultiPoint": "multipoints", "LineString": "lines", "MultiLineString": "lines", "Polygon": "polygons", "MultiPolygon": "polygons"}
    for i, geometry in enumerate(geometries):
        if geometry is None or geometry.is_empty:
            raise ValueError(f"SHP_GEOMETRY_EMPTY: 第 {i + 1} 个要素几何为空，未跳过；请检查源数据或选择 GeoPackage")
        if not geometry.is_valid:
            raise ValueError(f"SHP_GEOMETRY_INVALID: 第 {i + 1} 个要素拓扑无效，未静默修复；请检查源数据，或明确选择另行修复后再交付")
        if geometry.geom_type not in families:
            raise ValueError(f"SHP_GEOMETRY_UNSUPPORTED: 第 {i + 1} 个要素不是受支持的点、线或面类型，未跳过")
        if not all(math.isfinite(v) for v in geometry.bounds):
            raise ValueError("SHP_CRS_INVALID: 坐标转换产生无效数值")
        if geometry.has_z:
            raise ValueError("SHP_GEOMETRY_UNSUPPORTED: 本交付通道暂不支持含 Z 坐标的几何，未丢弃高程")
        groups.setdefault(families[geometry.geom_type], []).append(i)
    names = list(dict.fromkeys(k for f in features for k in (f.get("properties") or {})))
    if any(not isinstance(n, str) or not n or "\0" in n for n in names) or len(names) > 254:
        raise ValueError("SHP_FIELDS_UNSUPPORTED: 属性字段无效或超过 DBF 的可用字段数，请使用 GeoPackage")
    used = {"gd_row_id"}
    field_map = {}
    for index, name in enumerate(names):
        candidate = name if re.fullmatch(r"[A-Za-z_][A-Za-z0-9_]{0,9}", name) else f"F{index + 1:08d}"
        suffix = len(used)
        while candidate.casefold() in used:
            candidate = f"F{suffix:08d}"
            suffix += 1
        used.add(candidate.casefold())
        field_map[name] = candidate
    truncated, encoded = set(), set()

    def cell(name, value):
        if value is None:
            return ""
        if isinstance(value, str):
            text = value
        else:
            encoded.add(name)
            text = json.dumps(value, ensure_ascii=False, allow_nan=False, separators=(",", ":"))
        if len(text.encode("utf-8")) > 254:
            truncated.add(name)
            return "[see attributes.jsonl]"
        if "\0" in text or text != text.strip():
            encoded.add(name)
            return "[see attributes.jsonl]"
        return text

    archive_path = directory / "shapefile.zip"
    if archive_path.exists():
        raise ValueError("SHP_OUTPUT_EXISTS: 未覆盖已有 Shapefile 交付包")
    with tempfile.TemporaryDirectory(prefix=".shp-", dir=directory) as temporary:
        root = Path(temporary)
        # Generate the canonical DBF values once so the readback can compare
        # their actual strings, including empty strings and leading zeroes.
        cells = [{field_map[n]: cell(n, (f.get("properties") or {}).get(n)) for n in names} for f in features]
        records = root / "attributes.jsonl"
        with records.open("w", encoding="utf-8", newline="\n") as stream:
            for i, feature in enumerate(features):
                value = {"GD_ROW_ID": str(i + 1), "properties": feature.get("properties") or {}}
                if "id" in feature:
                    value["sourceFeatureId"] = feature["id"]
                stream.write(json.dumps(value, ensure_ascii=False, allow_nan=False, separators=(",", ":")) + "\n")
        layers = []
        for family, indices in sorted(groups.items()):
            path = root / f"{family}.shp"
            values = {"GD_ROW_ID": pd.array([str(i + 1) for i in indices], dtype="string")}
            for field in field_map.values():
                values[field] = pd.array([cells[i][field] for i in indices], dtype="string")
            frame = pd.DataFrame(values)
            geometry_name = "__geod_geometry"
            frame[geometry_name] = gpd.GeoSeries([geometries[i] for i in indices], crs=target, index=frame.index)
            frame = gpd.GeoDataFrame(frame, geometry=geometry_name, crs=target)
            pyogrio.write_dataframe(frame, path, driver="ESRI Shapefile", encoding="UTF-8", layer_options={"2GB_LIMIT": "YES"})
            for extension in (".shp", ".shx", ".dbf", ".prj", ".cpg"):
                if not path.with_suffix(extension).is_file():
                    raise ValueError("SHP_SIDECAR_MISSING: Shapefile 配套文件不完整")
            if path.with_suffix(".cpg").read_text().strip().upper().replace("-", "") != "UTF8":
                raise ValueError("SHP_ENCODING_INVALID: DBF 编码不是 UTF-8")
            actual = pyogrio.read_dataframe(path, encoding="UTF-8")
            attributes = pyogrio.read_dataframe(path, encoding="UTF-8", read_geometry=False)
            if len(actual) != len(indices) or CRS(actual.crs) != CRS(target) or set(attributes.columns) != set(values):
                raise ValueError("SHP_READBACK_FAILED: Shapefile 要素数、字段或坐标系重新读取不一致")
            for row, original in enumerate(indices):
                got = actual.geometry.iloc[row]
                if not got.equals(geometries[original]):
                    raise ValueError("SHP_READBACK_FAILED: Shapefile 几何重新读取不一致")
                for field in values:
                    wanted = str(original + 1) if field == "GD_ROW_ID" else cells[original][field]
                    value = attributes[field].iloc[row]
                    if ("" if pd.isna(value) else str(value)) != wanted:
                        raise ValueError("SHP_READBACK_FAILED: Shapefile 中文或属性重新读取不一致")
            layers.append({"name": family, "featureCount": len(indices), "files": [f"{family}{ext}" for ext in (".shp", ".shx", ".dbf", ".prj", ".cpg")]})
        mapping = {"schemaVersion": 1, "joinField": "GD_ROW_ID", "sourceToDbf": field_map, "dbfValues": "string compatibility view", "jsonEncodedFields": sorted(encoded), "externalValueFields": sorted(truncated), "fullAttributes": "attributes.jsonl", "nullAndEmptyValues": "distinct in attributes.jsonl"}
        (root / "field-map.json").write_text(json.dumps(mapping, ensure_ascii=False, allow_nan=False, indent=2), encoding="utf-8")
        for name in ("osm-provenance.json", "poi-provenance.json", "mvt-provenance.json"):
            source = directory / name
            if source.is_file():
                if source.stat().st_size > 1024 * 1024:
                    raise ValueError("SHP_PROVENANCE_INVALID: 来源记录超过交付预算")
                data = source.read_bytes()
                json.loads(data)
                (root / name).write_bytes(data)
        files = [{"path": p.name, "size": p.stat().st_size, "sha256": hashlib.sha256(p.read_bytes()).hexdigest()} for p in sorted(root.iterdir()) if p.is_file()]
        if sum(p["size"] for p in files) > 1024 * 1024 * 1024:
            raise ValueError("SHP_TOO_LARGE: Shapefile 交付包超过 1 GiB，请分区导出")
        receipt = {"schemaVersion": 1, "featureCount": len(features), "outputCrs": str(CRS(target)), "layers": layers, "files": files, "fieldMappingIncluded": True, "fullAttributesIncluded": True, "joinField": "GD_ROW_ID", "attributePolicy": "dbf-string-view-with-lossless-original-jsonl", "externalValueFieldCount": len(truncated)}
        (root / "delivery-manifest.json").write_text(json.dumps(receipt, ensure_ascii=False, allow_nan=False, indent=2), encoding="utf-8")
        with zipfile.ZipFile(archive_path, "x", compression=zipfile.ZIP_DEFLATED, allowZip64=True) as archive:
            for path in sorted(root.iterdir()):
                archive.write(path, path.name)
        with zipfile.ZipFile(archive_path) as archive:
            if archive.testzip() is not None or set(archive.namelist()) != {p.name for p in root.iterdir()}:
                raise ValueError("SHP_ARCHIVE_INVALID: Shapefile ZIP 配套文件核验失败")
            for item in files:
                if hashlib.sha256(archive.read(item["path"])).hexdigest() != item["sha256"]:
                    raise ValueError("SHP_ARCHIVE_INVALID: Shapefile ZIP 文件摘要不一致")
        return {k: v for k, v in receipt.items() if k != "files"}
