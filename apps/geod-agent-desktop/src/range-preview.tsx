import { useMemo } from "react";
import type { BoundaryImport, DataInputResult } from "./api";
import { t } from "./i18n";

// Render a bounded, local preview. The full original boundary stays untouched.
function outline(boundary: BoundaryImport) {
  const [west,south,east,north] = boundary.bounds;
  const dx = east - west, dy = north - south;
  const polygons=boundary.geometry?.polygons;
  if(!polygons || !polygons.length || !(dx > 0 && dy > 0) || polygons.length>128) return null;
  const scale=Math.min(124/dx,80/dy);
  let remaining=6000;
  const rings:string[]=[];
  for(const polygon of polygons) for(const ring of polygon) {
    if(ring.length<3 || (remaining-=ring.length)<0) return null;
    rings.push("M"+ring.map(([x,y])=> (68+(x-west-dx/2)*scale).toFixed(2)+","+(46-(y-south-dy/2)*scale).toFixed(2)).join("L")+"Z");
  }
  return rings.join("");
}

// PostGIS identifies spatial layers as schema.table.column. Treat ambiguous
// dotted identifiers as one original name instead of guessing a column.
export function spatialLayer(name:string) {
  const parts=name.split(".");
  return parts.length===3 ? { table:parts.slice(0,2).join("."), column:parts[2] } : null;
}

export function RangePreview({result,database}:{result:DataInputResult;database:boolean}) {
  const boundary=result.boundary!;
  const d=useMemo(()=>outline(boundary),[boundary]);
  const layerName=result.selectedLayer || boundary.name;
  const layer=database?spatialLayer(layerName):null;
  return <section className="range-summary" aria-label={t("范围预览")}>
    {d && <svg viewBox="0 0 136 92" aria-hidden="true"><path fillRule="evenodd" d={d}/></svg>}
    <div>
      <strong>{layer?.table || layerName}</strong>
      {layer && <div>{t("几何列")} · <code>{layer.column}</code></div>}
      <div>{result.sourceCrs ? result.sourceCrs+" → " : ""}EPSG:4326 · {t("{0} 个面",{"0":boundary.polygonCount})}</div>
      <div className="range-coordinates">{boundary.bounds.map(x=>Number(x.toFixed(6))).join(", ")}</div>
    </div>
  </section>;
}
