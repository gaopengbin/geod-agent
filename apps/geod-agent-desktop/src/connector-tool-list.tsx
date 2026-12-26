import {useMemo,useRef,useState} from 'react';
import {cesiumBrowserToolContracts} from 'cesium-mcp-contracts';
import type {McpConnector,McpTool} from './api';
import {CESIUM_ID} from './cesium-tool-definitions';
import {OPENLAYERS_ID} from './openlayers-mcp';
import {t,useLocale,type Locale} from './i18n';
import {WorkbenchSearch} from './workbench-controls';

// Display labels belong to this panel only. Keep the names, schemas and
// descriptions returned to the model unchanged. Never rewrite external tools.
const openLayersLabels: Record<string,string> = {
  getCapabilities:'查看地图投影、可用命令、图源格式和加载限制。',
  flyTo:'平滑移至指定的 WGS84 经纬度，动画结束后返回视图。',
  setView:'按 WGS84 经纬度直接设置视图。',
  getView:'读取当前视图的 WGS84 坐标和地图投影。',
  fitExtent:'定位到 WGS84 矩形范围。西界须小于东界，南界须小于北界。',
  zoomIn:'放大一级并返回视图。',
  zoomOut:'缩小一级并返回视图。',
  addTileLayer:'添加 OSM、XYZ/TMS、WMS 或 WMTS 图层。WMTS 需要 GetCapabilities 地址和图层名。无效图源会返回错误。已配置的图源请用 loadSource。',
  addVectorLayer:'从文本或网址读取 GeoJSON、KML、GPX、TopoJSON 或 WKT，返回实际要素数。支持输出 GeoJSON 的 WFS GetFeature 地址。',
  addVectorTileLayer:'通过 {z}/{x}/{y} 地址模板添加 MVT 矢量瓦片。',
  getLayer:'检查图层类型、数据源、加载状态、范围和要素数。',
  fitLayer:'将地图定位到矢量或栅格图层的实际范围。',
  removeLayer:'移除图层并释放相应资源。',
  listLayers:'列出图层 ID、数据源类型、加载状态和属性。',
  setLayerVisibility:'显示或隐藏图层。',
  setLayerOpacity:'设置图层不透明度，取值 0 到 1。',
  setLayerZIndex:'调整图层的叠放顺序。',
  addGeoTIFFLayer:'加载可访问的 GeoTIFF 或 COG，支持选择波段和设置无数据值。分别返回元数据及瓦片渲染状态。本地文件需要支持 HTTP Range 或应用自定义协议。',
  addImageLayer:'添加配准图像、WMS 单幅图或 ArcGIS MapServer / ImageServer 导出图像。',
  addFeature:'按指定投影添加几何要素，默认 WGS84。圆的半径使用地图投影单位。',
  addGeoJSON:'将文本或网址中的 GeoJSON 加入指定或默认矢量图层。',
  removeFeature:'按 ID 移除要素。',
  updateFeature:'修改要素坐标、属性或样式。坐标使用 dataProjection 指定的投影，默认 WGS84。',
  listFeatures:'按偏移量和条数列出可序列化的要素信息，省略 OpenLayers 几何对象。',
  exportFeatures:'按目标投影将已加载的矢量要素导出为 GeoJSON，默认 WGS84。圆会转换为多边形。',
  clearFeatures:'清空指定矢量图层中的全部要素。',
  getFeaturesInExtent:'查询与 WGS84 矩形范围相交的已加载矢量要素。',
  screenshot:'将当前可见地图合成为 PNG，不含 HTML 控件和覆盖物。跨域受限的瓦片会导致截图失败。',
  getFeatureAtPixel:'按屏幕像素坐标拾取已渲染的要素，可指定图层。',
  addOverlay:'在指定的 WGS84 经纬度添加经过安全过滤的 HTML 覆盖物。',
  removeOverlay:'移除地图覆盖物。',
  updateOverlay:'更新覆盖物的位置或经过安全过滤的内容。',
  listOverlays:'列出覆盖物及其 WGS84 坐标。',
  setFeatureStyle:'设置单个矢量要素的样式。',
  setLayerStyle:'设置矢量或矢量瓦片图层的样式。',
  enableDraw:'开启交互绘制，等待用户在地图上完成。',
  disableDraw:'结束当前绘制交互。',
  getDrawnFeatures:'将绘制结果导出为 WGS84 GeoJSON，圆会转换为多边形。',
};

const gdalToolLabels:Record<string,string>={
  raster_info:'栅格信息', raster_stats:'栅格统计', raster_convert:'栅格转换', raster_reproject:'栅格重投影',
  vector_info:'矢量信息', vector_convert:'矢量转换', vector_clip:'矢量裁剪',
  vector_buffer:'缓冲区', vector_simplify:'矢量简化', vector_reproject:'矢量重投影',
};

function descriptionFor(connector:McpConnector,tool:McpTool,locale:Locale){
  const {name,description=''}=tool;
  if(connector.transport==='gdalStdio'&&Object.hasOwn(gdalToolLabels,name))return t(gdalToolLabels[name]);
  if(connector.transport!=='embedded')return description;
  if(connector.id===OPENLAYERS_ID){
    if(locale==='zh-CN'&&Object.hasOwn(openLayersLabels,name))return openLayersLabels[name];
    if(locale==='en'&&name==='addTileLayer')return description.replace(' 已在 GeoD 配置的图源优先使用 loadSource。',' For configured sources, use loadSource.');
  }
  if(connector.id===CESIUM_ID&&locale==='en'){
    const contract=cesiumBrowserToolContracts.find(item=>item.name===name);
    if(contract){
      const note=name==='setBasemap'?' Use loadSource for configured sources requiring credentials.'
        :name==='loadTerrain'?' For Cesium ion, select a saved connection using connectionId. The default terrain asset ID is 1.':'';
      return contract.localizations.en.description+note;
    }
  }
  return t(description);
}

export function ConnectorToolList({connector,tools,review}:{
  connector:McpConnector;tools:McpTool[];review:boolean;
}){
  const [query,setQuery]=useState('');
  const locale=useLocale();
  const filter=useRef<HTMLDivElement>(null);
  const search=(value:string)=>{
    setQuery(value);
    filter.current?.closest('.workbench-dialog-scroll')?.scrollTo({top:0});
  };
  const entries=useMemo(()=>tools.map(tool=>({tool,description:descriptionFor(connector,tool,locale)})),[tools,connector,locale]);
  const term=query.trim().toLowerCase();
  const matches=term?entries.filter(({tool,description})=>
    [tool.name,description,tool.description].some(value=>value?.toLowerCase().includes(term))):entries;
  const filterable=entries.length>5;
  return <>
    {review&&<p className="tool-permissions">{t("启用后，Agent 可以在对话中调用这些工具。")}
      {locale==='en'&&' '}{connector.transport==='gdalStdio'?t("GDAL 可在当前工作区读取文件，写入新文件需要完全访问。")
        :connector.transport!=='embedded'&&t("此服务可能读取或更改外部数据，请确认你信任该地址。")}
      {locale==='en'&&' '}{filterable&&t('筛选仅用于查找，确认后将启用整个连接器。')}</p>}
    {filterable&&<div className="tool-filter" ref={filter}>
      <WorkbenchSearch value={query} onChange={search} maxLength={96} data-initial-focus=""
        placeholder={t('搜索工具名称或说明')} aria-label={t('搜索工具名称或说明')}/>
      <span aria-live="polite">{matches.length} / {entries.length}</span>
    </div>}
    {filterable&&!matches.length&&<p className="workbench-note" role="status">{t('没有匹配的工具。')}</p>}
    <ul className="inspected-tools">{matches.map(({tool,description})=><li key={tool.name}>
      <code>{tool.name}</code>{tool.annotations?.destructiveHint&&<span>{t('可更改数据')}</span>}
      {description&&<p>{description}</p>}
    </li>)}</ul>
  </>;
}
