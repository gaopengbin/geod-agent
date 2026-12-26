"""Shared coverage contracts for source matching and actual extraction."""
import math
from shapely.geometry import shape, box, Polygon, MultiPolygon
from shapely.ops import unary_union, clip_by_rect

class RegionalError(Exception):
    pass

def coverage(text, clip_bounds=None):
    if not text:
        raise RegionalError("REGIONAL_COVERAGE_UNKNOWN: 尚未取得来源的实际覆盖多边形，无法证明已确认范围完整包含在源包中")
    outer, holes, current, negative = [], [], None, False
    for line in text.splitlines()[1:]:
        line = line.strip()
        if not line:
            continue
        if current is None:
            if line == "END":
                break
            current, negative = [], line.startswith("!")
        elif line == "END":
            if len(current) < 4:
                raise RegionalError("REGIONAL_COVERAGE_INVALID: 来源覆盖多边形不完整")
            (holes if negative else outer).append(current)
            current = None
        else:
            pair = line.split()
            if len(pair) != 2:
                raise RegionalError("REGIONAL_COVERAGE_INVALID: 来源覆盖坐标无效")
            point = [float(v) for v in pair]
            if not all(math.isfinite(v) for v in point):
                raise RegionalError("REGIONAL_COVERAGE_INVALID: 来源覆盖坐标无效")
            current.append(point)
    polygons = []
    for ring in outer:
        polygon = Polygon(ring)
        attached = [hole for hole in holes if polygon.covers(Polygon(hole).representative_point())]
        result = Polygon(ring, attached)
        if clip_bounds is not None:
            result = clip_by_rect(result, *clip_bounds)
        if not result.is_valid:
            raise RegionalError("REGIONAL_COVERAGE_INVALID: 来源覆盖在已确认范围内存在无效拓扑，未自动修复或猜测覆盖")
        polygons.append(result)
    result = unary_union(polygons)
    if (result.is_empty and clip_bounds is None) or not result.is_valid:
        raise RegionalError("REGIONAL_COVERAGE_INVALID: 来源覆盖边界无效，未按行政区名称猜测覆盖")
    return result


def mask_for(spec):
    if spec.get("boundary"):
        polygons = [Polygon(rings[0], rings[1:]) for rings in spec["boundary"]["polygons"]]
        if any(p.is_empty or not p.is_valid for p in polygons):
            raise RegionalError("REGIONAL_INPUT_INVALID: 已确认范围包含无效组成面；请核对边界，未自动修复或改用矩形")
        # Overlapping valid admin components describe a union footprint.
        # Union changes no included area and preserves holes/islands; it does
        # not repair a self-intersection or replace the user's actual mask.
        return unary_union(polygons)
    return box(*spec["bounds"])


def check_coverage(spec):
    mask = mask_for(spec)
    sources = spec.get("sources") or [spec["snapshot"]]
    source = unary_union([coverage(item.get("coveragePoly"), mask.bounds) for item in sources])
    if mask.is_empty or not mask.is_valid:
        raise RegionalError("REGIONAL_INPUT_INVALID: 已确认范围几何无效")
    outside = mask.difference(source)
    if not outside.is_empty and outside.area > max(1e-10, mask.area * 1e-7):
        raise RegionalError("REGIONAL_COVERAGE_CONFLICT: 已确认范围超出所选源包覆盖，未只交付其中一部分；请明确选择更大的区域源")
    return mask
