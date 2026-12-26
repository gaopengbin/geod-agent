"""Export an already retrieved local vector snapshot; no service credentials here."""
import copy
import csv
import hashlib
import json
import math
from pathlib import Path
import re
import sys

import geopandas as gpd
import pandas as pd
import pyogrio
from pyproj import CRS, Transformer
from shapely.geometry import mapping, shape, box
from shapely.ops import transform, unary_union


class ExportError(Exception):
    pass

def read_csv_rows(request):
    encoding = request.get("csvEncoding") or "utf-8-sig"
    if encoding not in ("utf-8-sig", "gb18030"):
        raise ExportError("INPUT_ENCODING_REQUIRED: 请选择 UTF-8 或 GB18030 编码")
    try:
        with Path(request["inputPath"]).open(encoding=encoding, newline="") as stream:
            reader = csv.DictReader(stream)
            fields = reader.fieldnames
            if not fields or any(not field or "\0" in field for field in fields) or len(fields) != len(set(fields)):
                raise ExportError("INPUT_CSV_FIELDS_INVALID: CSV 字段名缺失或重复，未丢弃字段")
            rows = []
            for row in reader:
                if None in row or any(v is None for v in row.values()):
                    raise ExportError("INPUT_CSV_ROW_INVALID: CSV 行列数量不一致")
                rows.append(row)
                if len(rows) > request["maxFeatures"]:
                    break
    except UnicodeError:
        raise ExportError("INPUT_ENCODING_REQUIRED: CSV 编码无法读取，请明确选择 UTF-8 或 GB18030，未猜测编码")
    return fields, rows

def inspect_local(request):
    path = Path(request["inputPath"])
    if path.stat().st_size > 32 * 1024 * 1024:
        raise ExportError("INPUT_TOO_LARGE: 业务图层超过 32 MiB")
    if path.suffix.lower() == ".csv":
        fields, rows = read_csv_rows(request)
        truncated = len(rows) > request["maxFeatures"]
        return {"format": "csv", "fields": fields, "featureCount": None if truncated else len(rows), "rowCountAtLeast": len(rows), "truncated": truncated, "sourceCrs": request.get("sourceCrs"), "requiresGeometryMapping": True, "readOnly": True, "valuesIncluded": False}
    layers = pyogrio.list_layers(path)
    selected = request.get("storageLayer")
    if len(layers) != 1 and not selected:
        return {"layers": [{"name": str(name), "geometryType": str(kind)} for name, kind in layers], "selectionRequired": True, "readOnly": True, "valuesIncluded": False}
    info = pyogrio.read_info(path, layer=selected, force_feature_count=True)
    return {"fields": list(info["fields"]), "sourceCrs": request.get("sourceCrs") or info.get("crs"), "featureCount": int(info["features"]), "geometryType": str(info["geometry_type"]), "selectedLayer": selected or str(layers[0][0]), "readOnly": True, "valuesIncluded": False}


def unique_name(base, names):
    while base.casefold() in {str(n).casefold() for n in names}:
        base += "_"
    return base


def load_snapshot(request):
    path = Path(request["inputPath"])
    if path.stat().st_size > 32 * 1024 * 1024:
        raise ExportError("在线数据超过 32 MiB")
    if path.suffix.lower() == ".csv":
        from shapely.geometry import Point
        from shapely import from_wkt
        fields, rows = read_csv_rows(request)
        crs = request.get("sourceCrs")
        if not crs:
            raise ExportError("INPUT_CRS_REQUIRED: CSV 业务图层需要明确源 EPSG 坐标系，未按 WGS84 猜测")
        coordinates = request.get("csvCoordinates")
        geometries = []
        if coordinates:
            x, y = coordinates["xField"], coordinates["yField"]
            if x == y or x not in fields or y not in fields:
                raise ExportError("INPUT_CSV_MAPPING_REQUIRED: CSV 坐标列不存在或相同")
            for i, row in enumerate(rows):
                try:
                    position = [float(row[x]), float(row[y])]
                    if not all(math.isfinite(v) for v in position):
                        raise ValueError()
                    geometries.append(Point(*position))
                except (TypeError, ValueError):
                    raise ExportError(f"INPUT_CSV_COORDINATE_INVALID: CSV 第 {i + 2} 行坐标无效，未跳过记录")
        else:
            wkt = next((name for name in fields if name.lower() in ("wkt", "geometry", "geom")), None)
            if not wkt:
                raise ExportError("INPUT_CSV_MAPPING_REQUIRED: CSV 需要明确 X/Y 坐标列，或提供 WKT 几何列")
            geometries = [from_wkt(row[wkt]) for row in rows]
        return [{"type": "Feature", "properties": dict(row), "geometry": None} for row in rows], geometries, crs
    data = None
    if path.suffix.lower() in (".json", ".geojson"):
        data = json.loads(path.read_text(encoding="utf-8-sig"))
    if data and data.get("type") in ("FeatureCollection", "Feature"):
        features = data.get("features") if data["type"] == "FeatureCollection" else [data]
        crs = request.get("sourceCrs") or data.get("crs", {}).get("properties", {}).get("name") or "EPSG:4326"
        geometries = [shape(f["geometry"]) if f.get("geometry") else None for f in features]
        if any(not isinstance(f.get("properties", {}), (dict, type(None))) for f in features):
            raise ExportError("要素属性不是有效对象")
        return copy.deepcopy(features), geometries, crs
    arcgis = isinstance(data, dict) and "features" in data and "spatialReference" in data and all(isinstance(f.get("attributes"), dict) for f in data["features"])
    if arcgis and not data["features"]:
        reference = data["spatialReference"]
        return [], [], request.get("sourceCrs") or f"EPSG:{reference.get('latestWkid', reference.get('wkid', 4326))}"
    pyogrio.set_gdal_config_options({"GML_DOWNLOAD_SCHEMA": "NO"})
    source = path
    if path.suffix.lower() == ".gml":
        source = re.sub(rb"""(\bsrsName\s*=\s*["'])https?://www\.opengis\.net/gml/srs/epsg\.xml#([0-9]+)(["'])""", rb"\1EPSG:\2\3", path.read_bytes())
    layers = pyogrio.list_layers(source)
    selected = request.get("storageLayer")
    if len(layers) != 1 and not selected:
        raise ExportError("请指定文件中的一个实际图层")
    frame = pyogrio.read_dataframe(source, layer=selected, max_features=request["maxFeatures"] + 1, fid_as_index=arcgis)
    crs = request.get("sourceCrs") or frame.crs
    if not crs:
        raise ExportError("数据没有声明坐标系，请填写源 EPSG 编号")
    if arcgis:
        original = data["features"]
        if len(frame) != len(original):
            raise ExportError("ArcGIS 实际几何与属性数量不一致")
        oid = next((f["name"] for f in data.get("fields", []) if f.get("type") == "esriFieldTypeOID"), data.get("objectIdFieldName"))
        if oid and any(f["attributes"].get(oid) != index for f, index in zip(original, frame.index)):
            raise ExportError("ArcGIS 实际几何与原始要素 ID 顺序不一致")
        # OGR promotes the object-ID column to FID. Keep every original
        # attribute explicitly, including that ID, instead of dropping it.
        features = [{"type": "Feature", "properties": copy.deepcopy(f["attributes"]), "geometry": None, **({"id": f["attributes"][oid]} if oid and oid in f["attributes"] else {})} for f in original]
        return features, list(frame.geometry), str(crs)
    for name in frame.columns:
        if name != frame.geometry.name and pd.api.types.is_datetime64_any_dtype(frame[name]):
            frame[name] = frame[name].map(lambda v: None if pd.isna(v) else v.isoformat())
    features = json.loads(frame.to_json(drop_id=True))["features"]
    return features, list(frame.geometry), str(crs)


try:
    write_gpkg
except NameError:
    from vector_gpkg_writer import write_gpkg


def export(request):
    if request.get("inspectOnly"):
        return inspect_local(request)
    target = CRS(request.get("targetCrs") or "EPSG:4326")
    if target != CRS("EPSG:4326") and any(f not in ("gpkg", "shapefile") for f in request["outputs"]):
        raise ExportError("GeoJSON 固定为 WGS84；其他坐标系请选择 GeoPackage 或 Shapefile")
    features, geometries, crs = load_snapshot(request)
    if len(features) > request["maxFeatures"]:
        raise ExportError("要素超过计划上限，未导出截断的数据")
    expected = request.get("expectedFeatures")
    if expected is not None and expected != len(features):
        raise ExportError("实际读取的要素数量与服务结果不一致")
    source_count = len(features)
    transformer = Transformer.from_crs(crs, "EPSG:4326", always_xy=True)
    geometries = [transform(transformer.transform, g) if g is not None else None for g in geometries]
    mask = shape(request["boundary"]) if request.get("boundary") else box(*request["bounds"]) if request.get("bounds") else None
    if mask is not None:
        if mask.is_empty or not mask.is_valid or not all(math.isfinite(v) for v in mask.bounds):
            raise ExportError("所选范围几何无效，未执行空间筛选")
        west, south, east, north = mask.bounds
        # Only a finite, disjoint envelope proves that a feature is irrelevant.
        # Do not reject a local export because an unrelated region has invalid
        # topology; uncertain bounds and intersecting invalid geometry still fail.
        candidates = []
        for i, geometry in enumerate(geometries):
            if geometry is None or geometry.is_empty:
                continue
            b = geometry.bounds
            in_domain = all(math.isfinite(v) for v in b) and -180 <= b[0] <= b[2] <= 180 and -90 <= b[1] <= b[3] <= 90
            if in_domain and (b[2] < west or b[0] > east or b[3] < south or b[1] > north):
                continue
            candidates.append(i)
        features = [features[i] for i in candidates]
        geometries = [geometries[i] for i in candidates]
    valid_geometry = lambda g: g.is_valid or (request.get("dissolve") and g.geom_type == "MultiPolygon" and all(p.is_valid for p in g.geoms))
    if any(g is not None and not valid_geometry(g) for g in geometries):
        raise ExportError("ONLINE_GEOMETRY_INVALID: 所选范围命中了源数据中的无效几何。未静默修复或跳过该要素；请先修复源数据，或选择其他数据源。")
    if any(g is not None and not g.is_empty and (not all(math.isfinite(v) for v in g.bounds) or g.bounds[0] < -180 or g.bounds[2] > 180 or g.bounds[1] < -90 or g.bounds[3] > 90) for g in geometries):
        raise ExportError("ONLINE_CRS_RANGE_INVALID: 转换后的坐标超出 WGS84 范围。请核对并明确源坐标系，未将异常坐标当作范围外的空结果。")
    if mask is not None:
        selected = [i for i, g in enumerate(geometries) if g is not None and not g.is_empty and g.intersects(mask)]
        features = [features[i] for i in selected]
        geometries = [geometries[i] for i in selected]
    if request.get("dissolve"):
        if not geometries or any(g is None or g.is_empty or g.geom_type not in ("Polygon", "MultiPolygon") for g in geometries):
            raise ExportError("融合需要非空的有效面数据")
        merged = unary_union(geometries)
        if merged.is_empty or not merged.is_valid or merged.geom_type not in ("Polygon", "MultiPolygon"):
            raise ExportError("融合未生成有效面，未提交成果")
        features = [{"type": "Feature", "properties": {"sourceFeatureCount": source_count}}]
        geometries = [merged]
    for feature, geometry in zip(features, geometries):
        feature["geometry"] = mapping(geometry) if geometry is not None else None
        feature.pop("bbox", None)
    collection = {"type": "FeatureCollection", "features": features}
    directory = Path(request["directory"])
    warnings, fields = [], list(dict.fromkeys(k for f in features for k in (f.get("properties") or {})))
    encodings, source_id = {}, None
    outputs = []
    if "geojson" in request["outputs"]:
        path = directory / "features.geojson"
        encoded = json.dumps(collection, ensure_ascii=False, allow_nan=False, separators=(",", ":"))
        path.write_text(encoded, encoding="utf-8")
        if json.loads(path.read_text(encoding="utf-8")) != json.loads(encoded):
            raise ExportError("GeoJSON 重新读取核验失败")
        outputs.append((path, "geojson"))
    if "gpkg" in request["outputs"]:
        path = directory / "features.gpkg"
        projection=Transformer.from_crs("EPSG:4326",target,always_xy=True)
        projected=[transform(projection.transform,g) if g is not None else None for g in geometries]
        if any(g is not None and not g.is_empty and not all(math.isfinite(v) for v in g.bounds) for g in projected):
            raise ExportError("指定投影不适用于当前范围")
        encodings, source_id = write_gpkg(features, projected, path, target)
        outputs.append((path, "gpkg"))
        if encodings:
            warnings.append("GeoPackage 的复杂属性及原始要素 ID 按清单中的编码保存为文本；GeoJSON 保留原属性对象。")
    if "shapefile" in request["outputs"]:
        if "write_shapefile_bundle" not in globals():
            from shapefile_bundle import write_shapefile_bundle as bundle_writer
        else:
            bundle_writer = write_shapefile_bundle
        projection = Transformer.from_crs("EPSG:4326", target, always_xy=True)
        projected = [transform(projection.transform, g) if g is not None else None for g in geometries]
        try:
            bundle_writer(features, projected, directory, target.to_string())
        except ValueError as error:
            raise ExportError(str(error) if str(error).startswith("SHP_") else "SHP_EXPORT_FAILED: Shapefile 交付核验失败，未提交成果")
        outputs.append((directory / "shapefile.zip", "shapefile"))
        warnings.append("Shapefile 按几何类型分层；字段映射和 UTF-8 配套文件已打包。DBF 为字符串兼容视图，完整原始属性及类型保存在 attributes.jsonl，通过 GD_ROW_ID 对应。")
    preview = directory / "preview.geojson"
    preview.write_text(json.dumps({"type": "FeatureCollection", "features": features[:1000]}, ensure_ascii=False, allow_nan=False, separators=(",", ":")), encoding="utf-8")
    outputs.append((preview, "preview"))
    bounds = None
    nonempty = [g for g in geometries if g is not None and not g.is_empty]
    if nonempty:
        bounds = [min(g.bounds[0] for g in nonempty), min(g.bounds[1] for g in nonempty), max(g.bounds[2] for g in nonempty), max(g.bounds[3] for g in nonempty)]
    assets = []
    for path, kind in outputs:
        if path.stat().st_size > 256 * 1024 * 1024:
            raise ExportError("单个导出文件超过 256 MiB")
        assets.append({"path": path.name, "kind": kind, "size": path.stat().st_size, "sha256": hashlib.sha256(path.read_bytes()).hexdigest()})
    return {"featureCount": len(features), "sourceFeatureCount": source_count, "dissolved": bool(request.get("dissolve")), "attributePolicy": "union-source-count" if request.get("dissolve") else "preserve", "sourceCrs": str(CRS(crs)), "outputCrs": target.to_string(), "bounds": bounds, "fields": fields, "geometryTypes": sorted({g.geom_type for g in geometries if g is not None}), "verification": {"engine": "managed-gdal", "formatReadback": True, "featureCount": True, "crs": True, "geometry": True, "attributes": True, "independentSystemGdalRequired": False}, "previewFeatureCount": min(1000, len(features)), "previewTruncated": len(features) > 1000, "fieldEncodings": encodings, "sourceIdField": source_id, "warnings": warnings, "assets": assets}


if __name__ == "__main__":
    try:
        result = export(json.load(sys.stdin))
    except ExportError as error:
        result = {"error": str(error)}
    except Exception as error:
        result = {"error": "在线数据导出或核验失败，请检查字段、几何和坐标系", "type": type(error).__name__}
    print(json.dumps(result, ensure_ascii=False, allow_nan=False, separators=(",", ":")))
