"""Native vector-engine format adapter; common helper is prepended by host."""
import sys

if __name__ == "__main__":
    try:
        from pyproj import Transformer
        from shapely.geometry import shape
        from shapely.ops import transform
        request = json.load(sys.stdin)
        source = json.loads(Path(request["inputPath"]).read_text(encoding="utf-8"))
        if source.get("type") != "FeatureCollection":
            raise ValueError("SHP_DATA_INVALID: 输入不是要素集合")
        features = source["features"]
        transformer = Transformer.from_crs("EPSG:4326", request["targetCrs"], always_xy=True)
        geometries = [transform(transformer.transform, shape(f["geometry"])) if f.get("geometry") else None for f in features]
        result = write_shapefile_bundle(features, geometries, request["directory"], request["targetCrs"])
    except ValueError as error:
        result = {"error": str(error) if str(error).startswith("SHP_") else "SHP_EXPORT_FAILED: Shapefile 转换失败，原数据未修改"}
    except Exception:
        result = {"error": "SHP_EXPORT_FAILED: Shapefile 转换或配套文件核验失败，原数据未修改"}
    print(json.dumps(result, ensure_ascii=False, allow_nan=False))
