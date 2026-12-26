"""Match a confirmed WGS84 mask against the official extract polygons.

Names/transliterations are deliberately not used for coverage selection.
No network, downloads or user data edits happen in this worker.
"""
import json
import sys
from shapely.geometry import shape
from shapely.ops import unary_union, clip_by_rect

if "check_coverage" not in globals():
    from geofabrik_geometry import RegionalError, coverage, mask_for, check_coverage


def match_regions(request):
    mask = mask_for(request)
    if mask.is_empty or not mask.is_valid or mask.area <= 0:
        raise RegionalError("REGIONAL_MATCH_INVALID: 已确认范围不是有效的面，未按城市名称猜测源包")
    if request.get("coverages") is not None:
        spec = {**request, "sources": request["coverages"]}
        check_coverage(spec)
        return {"coverageVerified": True}
    candidates, invalid = [], []
    cached = request.get("cachedCandidates")
    excluded = set(request.get("excludeRegionIds", []))
    for feature in request.get("index", {}).get("features", []):
        properties = feature.get("properties") or {}
        identifier = properties.get("id")
        if not identifier or identifier in excluded or not properties.get("urls", {}).get("pbf"):
            continue
        try:
            geometry = shape(feature["geometry"])
            if not geometry.envelope.intersects(mask):
                continue
            # Validate only the provider coverage relevant to this request.
            # A distant self-intersection must not force a country download.
            # This clips coverage metadata, never the confirmed mask or OSM
            # source reconstruction. Invalid topology inside the ROI stops.
            scoped = clip_by_rect(geometry, *mask.bounds)
            if not scoped.is_valid:
                invalid.append(identifier)
                continue
            part = scoped.intersection(mask)
            if part.area <= 0:
                continue
            candidates.append((float(geometry.area), identifier, part))
        except (ValueError, TypeError, KeyError):
            invalid.append(identifier)
    if cached is not None:
        for snapshot in cached:
            identifier = snapshot["id"]
            try:
                part = coverage(snapshot.get("coveragePoly"), mask.bounds).intersection(mask)
                if part.area > 0:
                    candidates.append((snapshot["bytes"], identifier, part))
            except (RegionalError, ValueError, TypeError):
                invalid.append(identifier)
    # Smallest actual extracts first. A larger parent is used only for an
    # uncovered part; redundant children are removed before metadata/download.
    candidates.sort(key=lambda row: (row[0], row[1]))
    tolerance = max(1e-12, mask.area * 1e-8)
    remaining, selected = mask, []
    for area, identifier, part in candidates:
        addition = remaining.intersection(part)
        if addition.area <= tolerance:
            continue
        selected.append((identifier, part))
        remaining = remaining.difference(part)
        if remaining.area <= tolerance:
            break
    if remaining.area > tolerance:
        if cached is not None:
            raise RegionalError("REGIONAL_CACHE_COVERAGE_UNAVAILABLE: 当前工作区的完整缓存不能覆盖已确认范围。请补齐原版本缓存，或明确允许下载后再拟订新计划")
        raise RegionalError("REGIONAL_MATCH_UNCOVERED: 官方可用区域包不能完整覆盖已确认范围；未省略缺口，也未替换范围或源包格式")
    for identifier, part in list(selected):
        other = [geometry for name, geometry in selected if name != identifier]
        if other and mask.difference(unary_union(other)).area <= tolerance:
            selected = [(name, geometry) for name, geometry in selected if name != identifier]
    return {"schemaVersion": 1, "regionIds": sorted(name for name, _ in selected), "coverageVerified": True, "matching": "official polygon coverage, smallest extracts before parents; no city-name aliases", "invalidCoverageEntries": sorted(set(invalid))}


if __name__ == "__main__":
    try:
        result = match_regions(json.load(sys.stdin))
    except RegionalError as error:
        result = {"error": str(error)}
    except Exception:
        result = {"error": "REGIONAL_MATCH_FAILED: 区域覆盖匹配失败，未猜测源包或创建下载任务"}
    print(json.dumps(result, ensure_ascii=False, allow_nan=False, separators=(",", ":")))
