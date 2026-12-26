import { DownloadDecision, TaskState } from "./task-inspector";
import { t, localize, getLocale } from "./i18n";
// i18n: presentation strings migrated
import { useState } from "react";
import { Button } from "@/components/motion/button/base";
import { dataDownloads, dataDownloadChanged, previewDataTask,dataTaskDisplayState, regionalSourceSummary, type RegionalSpecSummary, type DataDownloadTask } from "./data-downloads";
import { taskStateLabels } from "./unified-task-queue-view";
import { errorMessage } from "./app-error";
import { ChevronDown, FolderOpen, Loader2 } from "./icons";
import { openTiles3dConnection } from "./data-connection-tools";
import { ReviewSummary, useTaskReview, type ReviewField } from "./task-review";
import { displayPath } from "./path-display";
import { generatingArtifacts, TaskProgressBar } from "./task-progress";

function resultNote(value: unknown) {
  const text = String(value);
  if (text.startsWith("GeoJSON and GeoPackage retain complete features")) return "GeoJSON 和 GeoPackage 保留与范围相交的完整要素，不切割几何；PBF 和 MBTiles 保留选中的完整瓦片。";
  if (text.startsWith("Vector tile exports preserve tile boundaries")) return "矢量瓦片保留原有分块与缓冲区，跨瓦片或层级的要素不会自动合并。";
  const preview = text.match(/^Preview contains the first (\d+) features; exported datasets contain all (\d+) features\./);
  if (preview) return `地图预览显示前 ${preview[1]} 个要素，导出文件包含全部 ${preview[2]} 个要素。`;
  return text;
}

const size = (n: number) => n >= 1024 ** 2 ? `${(n / 1024 ** 2).toFixed(1)} MB` : `${(n / 1024).toFixed(1)} KB`;
const diagnosticPhases: Record<string,string> = {prepare:"准备下载",base_download:"获取数据",reproject:"转换坐标系",export:"写入成果",verify:"核验成果"};
const dataEndpoints: Record<string,string> = {"vector-tiles":"矢量瓦片",overpass:"Overpass",poi:"POI","3d-tiles":"3D Tiles","ion-endpoint":"Cesium ion"};
export function DataTaskDetails({ task, view, permission, stale=false }: { stale?:boolean; task: DataDownloadTask; view: "task" | "results" | "input"; permission?: string | null }) {
  const [busy, setBusy] = useState(false), [error, setError] = useState("");
  const [parametersOpen, setParametersOpen] = useState(false), [notesOpen, setNotesOpen] = useState(false);
  const progress = task.progress, spec = task.request.spec, bounds = Array.isArray(spec.bounds) ? spec.bounds as number[] : null;
  const displayState=dataTaskDisplayState(task);
  const regional=spec.regional as RegionalSpecSummary|undefined;
  const regionalSummary=regional?regionalSourceSummary(regional):null;
  const en=getLocale()==='en';
  const datasetName=(value:string)=>value==='roads'?(en?'Roads':'路网'):value==='pois'?'POI':value;
  const generating = generatingArtifacts(displayState);
  const reprojecting = generating && progress?.phase === "reprojecting";
  const outputCrs = task.kind === "tiles3d" ? null : String(task.manifest?.outputCrs ?? spec.targetCrs ?? "EPSG:4326");
  const assets = (Array.isArray(task.manifest?.assets) ? task.manifest?.assets : Array.isArray(task.manifest?.resources) ? task.manifest?.resources : []) as Record<string, unknown>[];
  const verified = !!assets.length && ["completed", "partial"].includes(task.status);
  const source = regionalSummary?.packages.map(item => item.regionName).join(" + ") ||
    [spec.sourceName, spec.sourceId, spec.connectionId, spec.datasetId, spec.layerId].find(s => typeof s === "string");
  const fields: ReviewField[] = [
    [t("范围"), bounds ? bounds.map(v => Number(v.toFixed(6))).join(", ") : t("数据集完整范围"), JSON.stringify(bounds)],
    [t("数据来源"), typeof source === "string" ? source : task.diagnostic?.sources?.map(s => s.host).filter(Boolean).join(" + ") || t("未提供")],
    [t("输出"), [Array.isArray(spec.outputs) ? spec.outputs.join(" + ") : task.kind==="tiles3d" ? "3D Tiles" : task.kind==="raster" ? "GeoTIFF" : "", outputCrs].filter(Boolean).join(" · ")],
    [t("保存位置"), displayPath(task.outputDir)],
    [t("许可"), typeof spec.license==="string" ? spec.license : t("请核对数据源的使用条件")],
  ];
  const {checked, setChecked, changes} = useTaskReview(task.id,task.planHash,fields);
  const diagnostic = task.diagnostic;
  const failedSource = diagnostic?.failed_source == null ? undefined : diagnostic.sources[diagnostic.failed_source];
  const httpStatus = diagnostic?.error_http_status;
  const failureHint = httpStatus === 401 || httpStatus === 403 ? t("图源拒绝访问，请核对连接权限和凭证。")
    : httpStatus === 429 ? t("图源限制了请求频率，请稍后重试原任务。")
    : httpStatus === 404 ? t("图源找不到请求的资源，请核对服务地址及数据覆盖范围。")
    : httpStatus && httpStatus >= 500 ? t("图源服务暂时异常，请稍后重试原任务。")
    : diagnostic?.error_code === "SOURCE_NETWORK" ? t("下载连接中断，请检查网络和代理设置后重试。") : null;
  async function run(action: "start" | "cancel" | "discard" | "preview" | "inspect" | "openDirectory") {
    setBusy(true); setError("");
    try {
      if (action === "start" && stale) return;
      if (action === "start") await dataDownloads.start(task.conversationId, task.id, task.planHash, true);
      if (action === "cancel") await dataDownloads.cancel(task.conversationId, task.id);
      if (action === "discard") await dataDownloads.discard(task.conversationId, task.id);
      if (action === "preview") await previewDataTask(task.conversationId, task);
      if (action === "inspect") await dataDownloads.inspect(task.conversationId, task.id);
      if (action === "openDirectory") await dataDownloads.openDirectory(task.conversationId, task.id);
      dataDownloadChanged(task.conversationId, task.id);
    } catch (cause) { setError(errorMessage(cause)); } finally { setBusy(false); }
  }
  if(task.cleaned)return <div className="task-discarded"><h3>{t("已清理")}</h3><p>{t("任务记录已移出列表，成果文件和缓存仍保留。恢复后可继续查看任务与成果。")}</p><Button size="sm" variant="secondary" disabled={busy} onClick={()=>{setBusy(true);setError('');void dataDownloads.cleanup(task.conversationId,task.id,'restore').then(()=>dataDownloadChanged(task.conversationId)).catch(e=>setError(errorMessage(e))).finally(()=>setBusy(false));}}>{t("恢复任务")}</Button>{error&&<p role="alert">{error}</p>}</div>;
  return <>
    <section className="task-overview"><div className="task-source"><h3>{task.title}</h3><TaskState state={displayState}>{task.status === "pending" && permission === "fullAccess" ? t("待执行") : reprojecting ? t("转换坐标系") : localize(taskStateLabels[displayState] ?? displayState)}</TaskState></div><p className="task-subtitle">{task.kind === "tiles3d" ? t("3D Tiles · 离线三维数据") : `${t(task.kind==='raster'?'原始数值栅格':'矢量数据')} · ${outputCrs}`}</p>
      {view === "task" && diagnostic && (task.status === "failed" || task.status === "partial") && <section className="task-network-failure" aria-label={t("下载诊断")}>
        <strong>{failureHint ?? t("请查看下载诊断，核对失败阶段。")}</strong>
        <details className="task-diagnostic"><summary>{t("诊断详情")}</summary>
        <p>{[t(diagnosticPhases[diagnostic.phase] ?? "获取数据"), failedSource && t(dataEndpoints[failedSource.endpoint] ?? "图源"), failedSource?.host, httpStatus && `HTTP ${httpStatus}`].filter(Boolean).join(" · ")}</p>
        <code>{diagnostic.error_code}</code></details>
      </section>}
      {task.kind==='raster'&&<p className="field-hint">{t('保留浮点数值，预览图不替代 GeoTIFF。')}{(spec.prepared as {startTime?:number;endTime?:number}|undefined)?.endTime?t('提供方数据时期：{0} 至 {1}',{'0':new Date((spec.prepared as {startTime:number}).startTime).toLocaleDateString(),'1':new Date((spec.prepared as {endTime:number}).endTime).toLocaleDateString()}):null}</p>}
      {regional&&<p className="field-hint">Geofabrik · {regionalSummary?.packages.map(s=>s.regionName).join(" + ")??regional.regionId} · {regional.packageFormat.toUpperCase()} · {regionalSummary && regionalSummary.sourceBytes > 0 ? size(regionalSummary.sourceBytes) : t("未知")}{regional.cacheOnly&&(en?' · Cache only':' · 仅用缓存')}<br/>{regional.datasets.map(datasetName).join(' · ')}<br/>{en?'Source package and completed steps are verified and reused on resume. Standard packages have selected layers and fields; complete intersecting features are retained.':'源包和已完成步骤校验后复用。标准包包含精选图层和字段，成果保留与范围相交的完整要素。'}</p>}
      {view === "task" && <>
        {(progress || generating) && <div className="task-progress" aria-busy={generating}><div className="task-progress-caption"><span>{regional&&progress?.phase==="downloading"?size(progress.completed)+" / "+size(progress.total):regional?(en?"Regional extraction":"区域数据提取"):progress?.total ? t("{0} / {1} 个{2}", {"0": progress.completed, "1": progress.total, "2": task.kind==="online"?"要素":"资源"}) : task.kind==="online"&&!["completed","partial"].includes(task.status)?t("正在读取在线要素"):t("{0} 个{1}", {"0": progress?.completed ?? 0, "1": task.kind==="online"?"要素":"资源"})}</span>{generating ? <span className="task-generation-status" role="status"><Loader2 size={14} className="task-phase-spinner" aria-hidden="true"/>{reprojecting ? t("转换坐标系中…") : progress?.phase === "packaging" ? t("写出成果中…") : displayState === "processing" ? t("生成成果中…") : t("核验中…")}</span> : <strong>{size(progress?.bytes ?? 0)}</strong>}</div>{((progress?.total ?? 0) > 0 || generating) && <TaskProgressBar state={displayState} percent={progress ? 100 * progress.completed / Math.max(1, progress.total) : 0} downloadLabel={t("数据下载进度")}/>}</div>}
        {task.status === "pending" && <div className="task-plan-review">
          <ReviewSummary fields={fields} changes={changes}/>
          <DownloadDecision checkLabel={permission === "fullAccess" ? undefined : t("我已核对范围、数据来源与输出格式")}
            checked={checked} onChecked={setChecked} busy={busy} disabled={stale || !permission}
            startLabel={t("开始下载")} onStart={()=>void run("start")} onDiscard={()=>void run("discard")}/>
        </div>}
        {["failed", "interrupted", "cancelled"].includes(task.status) && <div className="task-actions"><Button size="sm" variant="secondary" disabled={busy || stale} onClick={() => void run("start")}>{t("重试")}</Button>{task.kind==='raster'&&<Button size="sm" variant="outline" disabled={busy} onClick={()=>void run('openDirectory')}>{t('打开任务诊断')}</Button>}</div>}
        {["queued", "downloading", "verifying"].includes(task.status) && <div className="task-actions"><Button size="sm" variant="secondary" disabled={busy} onClick={() => void run("cancel")}>{t("取消任务")}</Button></div>}
        {verified && <div className="task-actions">{task.kind!=='raster'&&<Button size="sm" variant="secondary" disabled={busy} onClick={() => void run("preview")}>{task.kind === "tiles3d" ? t("打开三维预览") : t("加载到地图")}</Button>}<Button size="sm" variant="ghost" disabled={busy} onClick={() => void run("openDirectory")}><FolderOpen size={16}/>{t("打开成果目录")}</Button></div>}
        <section className="task-disclosure"><Button variant="ghost" size="sm" className="task-disclosure-trigger" aria-expanded={parametersOpen} onClick={() => setParametersOpen(!parametersOpen)}>{t("参数与保存位置")}<ChevronDown size={16} className={parametersOpen ? "is-open" : ""}/></Button>{parametersOpen && <div className="task-disclosure-content"><p className="task-full-path">{task.outputDir}</p><p>{task.kind !== "tiles3d" ? (Array.isArray(spec.outputs) ? spec.outputs.join(" · ") : "") : t("递归下载并校验关联资源")}</p>{typeof spec.connectionId === "string" && <Button size="sm" variant="ghost" onClick={() => openTiles3dConnection(spec.connectionId as string)}>{t("管理三维连接")}</Button>}</div>}</section>
      </>}
      {view === "results" && (verified ? <section className="task-artifacts"><div className="task-actions">{task.kind!=='raster'&&<Button size="sm" variant="secondary" disabled={busy} onClick={() => void run("preview")}>{task.kind === "tiles3d" ? t("打开三维预览") : t("加载到地图")}</Button>}<Button size="sm" variant="ghost" disabled={busy} onClick={() => void run("openDirectory")}><FolderOpen size={16}/>{t("打开成果目录")}</Button><Button size="sm" variant="ghost" disabled={busy} onClick={() => void run("inspect")}>{t("核验文件")}</Button></div><p>{assets.length} {t(" 个成果文件")}</p>{assets.slice(0, 50).map((asset, i) => <div className="task-asset" key={i}><div><strong>{typeof asset.dataset==="string"?datasetName(asset.dataset)+" · ":""}{String(asset.kind ?? "文件")}</strong><span title={String(asset.path)}>{String(asset.path).split(/[\\/]/).at(-1)}</span></div><span>{asset.size == null && asset.bytes == null ? t("未知") : size(Number(asset.size ?? asset.bytes))}</span></div>)}{assets.length > 50 && <p className="task-empty">{t("完整文件列表见成果目录中的清单。")}</p>}</section> : <p className="task-empty">{["completed","partial"].includes(task.status) ? <>{t("尚未读到可用文件清单。")}<Button size="sm" variant="ghost" disabled={busy} onClick={()=>void run("inspect")}>{t("核验文件")}</Button></> : t("任务完成后显示已校验的成果文件。")}</p>)}
      {view !== "results" && <details className="task-input-summary"><summary>{t("输入范围")}</summary><p>{bounds ? bounds.map(v => v.toFixed(5)).join(", ") : t("数据集完整范围")}</p><p>WGS84 / EPSG:4326</p></details>}
    </section>
    {task.status === "partial" && <p className="warning-text">{t("部分资源未能获取，成果包含缺失内容。")}{task.progress?.failures ? t("缺失 {0} 个资源。", {"0": task.progress.failures}) : ""}</p>}
    {Array.isArray(task.manifest?.warnings) && task.manifest.warnings.length > 0 && <section className="task-disclosure"><Button variant="ghost" size="sm" className="task-disclosure-trigger" aria-expanded={notesOpen} onClick={() => setNotesOpen(!notesOpen)}>{t("成果说明 · ")}{task.manifest.warnings.length}<ChevronDown size={16} className={notesOpen ? "is-open" : ""}/></Button>{notesOpen && <div className="task-disclosure-content">{task.manifest.warnings.map((warning, i) => <p key={i}>{resultNote(warning)}</p>)}</div>}</section>}
    {(error || (view !== "task" || !failureHint) && task.error) && <p className="warning-text" role="alert">{error || task.error}</p>}
    {(error || task.error) && typeof spec.connectionId === "string" && <Button size="sm" variant="outline" onClick={() => openTiles3dConnection(spec.connectionId as string)}>{t("检查连接与凭证")}</Button>}
  </>;
}
