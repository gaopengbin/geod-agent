"""Shared verified GeoPackage writer for local and regional vector delivery."""
import json
import math
import geopandas as gpd
import pandas as pd
import pyogrio
from pyproj import CRS

class ExportError(Exception):
    pass

def unique_name(base, names):
    while base.casefold() in {str(n).casefold() for n in names}:
        base += "_"
    return base

def write_gpkg(features, geometries, output, target="EPSG:4326"):
    rows = [f.get("properties") or {} for f in features]
    names = list(dict.fromkeys(k for row in rows for k in row))
    if any(not isinstance(n, str) or not n or "\0" in n for n in names):
        raise ExportError("数据包含无效的属性字段名")
    # SQLite treats names without case sensitivity. Preserve the full original
    # property objects in GeoJSON and fail rather than silently rename columns.
    if len({n.casefold() for n in names}) != len(names):
        raise ExportError("GeoPackage 不支持仅大小写不同的重复字段；请选择 GeoJSON")
    columns, encodings = {}, {}
    for name in names:
        values = [row.get(name) for row in rows]
        present = [v for v in values if v is not None]
        if any(isinstance(v, (dict, list)) for v in present):
            columns[name] = [json.dumps(v, ensure_ascii=False, separators=(",", ":")) if v is not None else None for v in values]
            encodings[name] = "json-text"
        elif present and all(isinstance(v, bool) for v in present):
            columns[name] = pd.array(values, dtype="boolean")
        elif present and all(isinstance(v, int) and not isinstance(v, bool) for v in present):
            if all(-(2**63) <= v < 2**63 for v in present):
                columns[name] = pd.array(values, dtype="Int64")
            else:
                columns[name] = [str(v) if v is not None else None for v in values]
                encodings[name] = "decimal-text"
        elif present and all(isinstance(v, (int, float)) and not isinstance(v, bool) for v in present):
            columns[name] = values
        elif all(isinstance(v, str) for v in present):
            columns[name] = pd.array(values, dtype="string")
        else:
            columns[name] = [json.dumps(v, ensure_ascii=False, separators=(",", ":")) if v is not None else None for v in values]
            encodings[name] = "json-text"
    source_id = None
    if any("id" in f for f in features):
        source_id = unique_name("__geod_source_id", names)
        columns[source_id] = [json.dumps(f["id"], ensure_ascii=False) if "id" in f else None for f in features]
        encodings[source_id] = "geojson-feature-id-json"
    geometry_name = unique_name("__geod_geometry", columns)
    fid_name = unique_name("__geod_fid", [*columns, geometry_name])
    frame = pd.DataFrame(columns, index=range(len(features)))
    frame[geometry_name] = gpd.GeoSeries(geometries, crs=target, index=frame.index)
    frame = gpd.GeoDataFrame(frame, geometry=geometry_name, crs=target)
    pyogrio.write_dataframe(frame, output, driver="GPKG", layer="features", geometry_type="Unknown", layer_options={"FID": fid_name, "GEOMETRY_NAME": geometry_name})
    actual = pyogrio.read_info(output, layer="features", force_feature_count=True)
    if actual["features"] != len(features) or set(actual["fields"]) != set(columns):
        raise ExportError("GeoPackage 重新读取的字段或要素数量不一致")
    readback = pyogrio.read_dataframe(output, layer="features")
    # GeoPandas calls its active geometry "geometry" on read. Read attributes
    # separately so a user's ordinary field with that name is not shadowed.
    attributes = pyogrio.read_dataframe(output, layer="features", read_geometry=False)
    if len(readback) != len(features) or CRS(readback.crs) != CRS(target):
        raise ExportError("GeoPackage 坐标系核验失败")
    for i, geometry in enumerate(geometries):
        got = readback.geometry.iloc[i]
        if (geometry is None) != (got is None) or (geometry is not None and not geometry.equals_exact(got, 1e-9)):
            raise ExportError("GeoPackage 几何核验失败")
    for name, expected in columns.items():
        for wanted, got in zip(expected, attributes[name]):
            if wanted is None or wanted is pd.NA or (isinstance(wanted, float) and math.isnan(wanted)):
                if not pd.isna(got):
                    raise ExportError("GeoPackage 空属性核验失败")
            elif pd.isna(got) or wanted != got:
                raise ExportError("GeoPackage 属性核验失败")
    return encodings, source_id
