import { t, localize } from "./i18n";
// i18n: presentation strings migrated
import { useEffect, useState } from "react";
import * as Dialog from "@radix-ui/react-dialog";
import * as Select from "@radix-ui/react-select";
import { invoke } from "@tauri-apps/api/core";
import { Button } from "@/components/motion/button/base";
import { ScrollArea } from "@/components/ui/scroll-area";
import { ArrowLeft, CheckCircle2, ChevronDown, CircleAlert, Loader2, Network, Plus, Trash, X } from "./icons";
import { errorMessage } from "./app-error";
import "./tiles3d-connections.css";

export interface Tiles3dConnection { id: string; revision: string; name: string; kind: "direct" | "cesiumIon" | "mvt" | "poi"; tilesetUrl: string | null; assetId: number | null; requiredHeaders: string[]; requiredQuery?:string[]; credentialReady: boolean }
export type PoiProvider='amap'|'baidu';
const poiEndpoints={amap:'https://restapi.amap.com/v3/place/polygon',baidu:'https://api.map.baidu.com/place/v3/polygon'};
const poiName=(url:string)=>url===poiEndpoints.baidu?'百度 POI':url===poiEndpoints.amap?'高德 POI':'POI 服务';
const connectionKind=(c:Tiles3dConnection)=>c.kind==='poi'?poiName(c.tilesetUrl??''):c.kind==='mvt'?'MVT 矢量服务':c.kind==='cesiumIon'?`Cesium Ion · Asset ${c.assetId}`:'3D Tiles';
type HeaderRow = { key: string; name: string; value: string };
const row = (name = ""): HeaderRow => ({ key: crypto.randomUUID(), name, value: "" });

/** Secrets are written directly to native Windows Credential Manager. */
export function Tiles3dConnections({ onClose, initialConnectionId,initialPoiProvider }: { onClose: () => void; initialConnectionId?: string;initialPoiProvider?:PoiProvider }) {
  const [connections, setConnections] = useState<Tiles3dConnection[]>([]), [loading, setLoading] = useState(true);
  const [selected, setSelected] = useState<Tiles3dConnection | null>(null), [editing, setEditing] = useState(false), [busy, setBusy] = useState(false);
  const [name, setName] = useState(""), [kind, setKind] = useState<Tiles3dConnection['kind']>("direct"), [url, setUrl] = useState(""), [assetId, setAssetId] = useState("");
  const [query,setQuery]=useState<HeaderRow[]>([]);
  const [token, setToken] = useState(""), [headers, setHeaders] = useState<HeaderRow[]>([]), [error, setError] = useState(""), [notice, setNotice] = useState("");
  const close=()=>{window.dispatchEvent(new CustomEvent("geod-data-connection-closed",{detail:{connectionId:initialConnectionId??selected?.id}}));onClose();};
  async function refresh() { const next = await invoke<Tiles3dConnection[]>("tiles3d_connections_list"); setConnections(next); return next; }
  function choose(connection: Tiles3dConnection | null) {
    setSelected(connection); setEditing(true); setError(""); setNotice(""); setToken("");
    setName(connection?.name ?? ""); setKind(connection?.kind ?? "direct"); setUrl(connection?.tilesetUrl ?? ""); setAssetId(connection?.assetId?.toString() ?? "");
    setQuery((connection?.requiredQuery??[]).map(name=>row(name)));
    setHeaders((connection?.requiredHeaders ?? []).map(name => row(name)));
  }
  function choosePoi(provider:PoiProvider){choose(null);setKind('poi');setUrl(poiEndpoints[provider]);setName(t(provider==='amap'?'高德 POI':'百度 POI'));setQuery([row(provider==='amap'?'key':'ak')]);}
  useEffect(() => { void refresh().then(next => { const target=next.find(c=>c.id===initialConnectionId); if(target)choose(target);else if(initialPoiProvider)choosePoi(initialPoiProvider); }).catch(cause=>setError(errorMessage(cause))).finally(()=>setLoading(false)); }, [initialConnectionId,initialPoiProvider]);
  async function save(test = false) {
    if (busy) return; setBusy(true); setError(""); setNotice("");
    try {
      const values: Record<string,string> = {}, names = new Set<string>();
      for (const header of headers) {
        const name=header.name.trim(); if(!name)throw new Error("请填写请求头名称，或移除空白行");
        if(names.has(name.toLowerCase()))throw new Error("请求头名称不能重复"); names.add(name.toLowerCase()); values[name]=header.value;
      }
      let connection = selected;
      if (!connection) {
        connection = await invoke<Tiles3dConnection>("tiles3d_connection_prepare", { draft: { name, kind, ...(kind==="cesiumIon"?{assetId:Number(assetId)}:{tilesetUrl:url}), requiredHeaders:Object.keys(values),requiredQuery:query.map(q=>q.name) } });
        setSelected(connection); // Retry a failed credential save against the same profile.
      }
      const removed=connection.requiredHeaders.filter(name=>!names.has(name.toLowerCase()));
      connection = await invoke<Tiles3dConnection>("tiles3d_connection_save", { connectionId:connection.id, token:token||null, headers:values, removeHeaders:removed,...(kind==="mvt"||kind==='poi'?{query:Object.fromEntries(query.map(q=>[q.name,q.value]))}:{}) });
      setSelected(connection); setToken("");setQuery((connection.requiredQuery??[]).map(n=>row(n))); setHeaders(connection.requiredHeaders.map(name=>row(name))); await refresh();
      if(test) {
        const result=await invoke<{connected:boolean;version:string}>("tiles3d_connection_test",{connectionId:connection.id});
        if(result.connected)setNotice(t("连接成功")+" · "+result.version);
        else setError(t("连接已保存，测试未通过。请检查地址、凭证和访问权限。"));
      } else setNotice(t("连接已保存，尚未测试。"));
    } catch(cause) { setError(errorMessage(cause)); } finally { setBusy(false); }
  }
  async function remove(connection: Tiles3dConnection) {
    setBusy(true); setError("");
    try { await invoke("tiles3d_connection_remove",{connectionId:connection.id}); await refresh(); if(selected?.id===connection.id){setEditing(false);setSelected(null);} }
    catch(cause){setError(errorMessage(cause));}finally{setBusy(false);}
  }
  return <Dialog.Root open onOpenChange={value=>{if(!value&&!busy)close();}}><Dialog.Portal><Dialog.Overlay className="dialog-backdrop"/><Dialog.Content className="dialog tiles3d-connections">
    <div className="dialog-head"><div><Dialog.Title>{editing ? selected?.name ?? t("添加数据连接") : t("POI、矢量瓦片与三维服务")}</Dialog.Title><Dialog.Description>{editing ? t("凭证保存在本机，AI 通过连接名称使用。") : t("管理 POI、MVT、Cesium Ion 和需要认证的 3D Tiles 服务。")}</Dialog.Description></div><Button variant="ghost" size="icon" disabled={busy} aria-label={t("关闭三维连接")} onClick={close}><X size={18}/></Button></div>
    <ScrollArea className="tiles3d-connections-scroll"><div className="dialog-body tiles3d-connections-body">
      {loading ? <p className="connection-muted"><Loader2 className="animate-spin" size={16}/>{t("正在读取连接…")}</p> : editing ? <>
        <Button variant="ghost" size="sm" className="connection-back" disabled={busy} onClick={()=>{setEditing(false);setToken("");setHeaders([]);setError("");setNotice("");}}><ArrowLeft size={14}/>{t("连接列表")}</Button>
        {!selected ? <>
          <label className="field"><span className="field-label">{t("连接名称")}</span><input value={name} onChange={e=>setName(e.target.value)} placeholder={t("例如：园区三维模型")} maxLength={80} disabled={busy}/></label>
          <div className="field"><span className="field-label" id="tiles3d-kind-label">{t("连接方式")}</span><Select.Root value={kind} disabled={busy} onValueChange={value=>{setToken('');setHeaders([]);setKind(value as typeof kind);if(value==='poi'){setUrl(poiEndpoints.amap);setQuery([row('key')]);if(!name.trim())setName(t('高德 POI'));}else setQuery([]);}}><Select.Trigger className="select-trigger" aria-labelledby="tiles3d-kind-label"><Select.Value/><Select.Icon><ChevronDown size={15}/></Select.Icon></Select.Trigger><Select.Portal><Select.Content className="select-content" position="popper" sideOffset={5}><Select.Viewport>{[{value:"poi",label:"POI 地点检索"},{value:"mvt",label:"MVT 矢量服务"},{value:"direct",label:"3D Tiles 服务地址"},{value:"cesiumIon",label:"Cesium Ion"}].map(option=><Select.Item key={option.value} value={option.value} className="select-item"><Select.ItemText>{localize(option.label)}</Select.ItemText></Select.Item>)}</Select.Viewport></Select.Content></Select.Portal></Select.Root></div>
          {kind==="cesiumIon"?<label className="field"><span className="field-label">Asset ID</span><input inputMode="numeric" value={assetId} onChange={e=>setAssetId(e.target.value)} placeholder={t("Cesium Ion 中的资产编号")} disabled={busy}/></label>:kind==='poi'?<div className="field"><span className="field-label" id="poi-provider-label">{t("POI 提供方")}</span><Select.Root value={url===poiEndpoints.baidu?'baidu':'amap'} disabled={busy} onValueChange={value=>{const provider=value as PoiProvider;setToken('');setHeaders([]);setName(current=>['高德 POI','百度 POI','Amap POI','Baidu POI'].includes(current)?t(poiName(poiEndpoints[provider])):current);setUrl(poiEndpoints[provider]);setQuery([row(provider==='amap'?'key':'ak')]);}}><Select.Trigger className="select-trigger" aria-labelledby="poi-provider-label"><Select.Value/><Select.Icon><ChevronDown size={15}/></Select.Icon></Select.Trigger><Select.Portal><Select.Content className="select-content" position="popper" sideOffset={5}><Select.Viewport>{([{value:'amap',label:'高德 POI'},{value:'baidu',label:'百度 POI'}] as const).map(p=><Select.Item value={p.value} key={p.value} className="select-item"><Select.ItemText>{t(p.label)}</Select.ItemText></Select.Item>)}</Select.Viewport></Select.Content></Select.Portal></Select.Root><small>{t("使用自有 Web 服务 Key，接口权限、配额和费用由提供方管理。")}</small></div>:<label className="field"><span className="field-label">{t("服务地址")}</span><input type="url" aria-label={t("服务地址")} value={url} onChange={e=>setUrl(e.target.value)} placeholder="https://example.com/tileset.json" disabled={busy}/><small>{t("MVT 使用含 {z}/{x}/{y} 的模板；3D Tiles 使用 tileset.json。认证值请填入凭证字段。")}</small></label>}
        </>:<div className="connection-source"><Network size={16}/><div><strong>{localize(connectionKind(selected))}</strong>{selected.tilesetUrl&&<p>{selected.tilesetUrl}</p>}</div><span className={selected.credentialReady?"connection-ready":"connection-pending"}>{selected.credentialReady?t("已配置"):t("待填写凭证")}</span></div>}
        {kind==="cesiumIon"&&<label className="field"><span className="field-label">Access Token</span><input type="password" autoComplete="new-password" value={token} onChange={e=>setToken(e.target.value)} placeholder={selected?.credentialReady?t("已保存，留空继续使用"):t("填写可访问此资产的 Token")} disabled={busy}/></label>}
        {(kind==="mvt"||kind==='poi')&&<section className="connection-headers"><div className="connection-section-heading"><h3>{kind==='poi'?t('Web 服务 Key'):t('查询参数凭证')}</h3><Button variant="ghost" size="sm" disabled={busy||query.length>=32||kind==='poi'} onClick={()=>setQuery(v=>[...v,row("access_token")])}><Plus size={14}/>{t("添加")}</Button></div>{query.map(q=><div className="field connection-header-row" key={q.key}><input aria-label={t("凭证参数名称")} value={q.name} disabled={busy||!!selected||kind==='poi'} onChange={e=>setQuery(v=>v.map(x=>x.key===q.key?{...x,name:e.target.value}:x))}/><input aria-label={t("凭证参数值")} type="password" autoComplete="new-password" value={q.value} placeholder={t("已保存时留空保留")} disabled={busy} onChange={e=>setQuery(v=>v.map(x=>x.key===q.key?{...x,value:e.target.value}:x))}/></div>)}<small>{kind==='poi'?t('申请提供方的 Web 服务或服务端 Key，并开通地点检索接口。密钥仅保存到本机，不进入聊天和下载计划。测试会发出一次北京小范围查询。'):t('例如 Mapbox 使用 access_token。值保存在本机凭据库，不会进入模型上下文或计划。')}</small></section>}
        <section className="connection-headers"><div className="connection-section-heading"><h3>{t("请求头")}<span>{t("可选")}</span></h3><Button variant="ghost" size="sm" disabled={busy||headers.length>=32} onClick={()=>setHeaders(values=>[...values,row()])}><Plus size={14}/>{t("添加")}</Button></div>
          {headers.length===0?<p className="connection-muted">{t("服务需要 Referer、X-API-Key 或其他认证头时可在此添加。")}</p>:headers.map((header,index)=><div className="field connection-header-row" key={header.key}><input aria-label={t("请求头 {0} 名称", {"0": index+1})} value={header.name} onChange={e=>setHeaders(values=>values.map(h=>h.key===header.key?{...h,name:e.target.value}:h))} placeholder={t("例如 Referer")} disabled={busy}/><input aria-label={t("请求头 {0} 内容", {"0": index+1})} type="password" autoComplete="new-password" value={header.value} onChange={e=>setHeaders(values=>values.map(h=>h.key===header.key?{...h,value:e.target.value}:h))} placeholder={selected?.requiredHeaders.includes(header.name)?t("已保存，留空保留"):t("请求头内容")} disabled={busy}/><Button variant="ghost" size="icon" aria-label={t("移除请求头 {0}", {"0": index+1})} disabled={busy} onClick={()=>setHeaders(values=>values.filter(h=>h.key!==header.key))}><X size={15}/></Button></div>)}
        </section>
      </> : <>
        <div className="connection-list-heading"><span>{connections.length?t("{0} 个连接", {"0": connections.length}):t("暂无数据连接")}</span><Button size="sm" variant="outline" onClick={()=>choose(null)}><Plus size={14}/>{t("添加连接")}</Button></div>
        {connections.length===0?<div className="connection-empty"><Network size={28}/><p>{t("添加一次连接，之后可直接告诉 AI")}<br/>{t("“用园区模型连接下载这个范围”。")}</p></div>:<div className="connection-list">{connections.map(connection=><div className="connection-list-row" key={connection.id}><Button variant="ghost" className="connection-list-select" onClick={()=>choose(connection)}><Network size={18}/><span><strong>{connection.name}</strong><small>{localize(connectionKind(connection))}</small></span><em className={connection.credentialReady?"connection-ready":"connection-pending"}>{connection.credentialReady?t("已配置"):t("待填写")}</em></Button><Button variant="ghost" size="icon" disabled={busy} aria-label={t("删除连接 {0}", {"0": connection.name})} onClick={()=>void remove(connection)}><Trash size={15}/></Button></div>)}</div>}
      </>}
      {notice&&<p className="connection-notice" role="status"><CheckCircle2 size={16}/>{localize(notice)}</p>}{error&&<p className="error-box" role="alert"><CircleAlert size={16}/>{localize(error)}</p>}
    </div></ScrollArea>
    <div className="dialog-actions">{editing?<><Button variant="outline" disabled={busy||(!selected&&(!name.trim()||(kind!=="cesiumIon"?!url.trim():!Number(assetId))))} onClick={()=>void save(true)}>{busy?<Loader2 size={14} className="animate-spin"/>:<Network size={14}/>}{t("保存并测试")}</Button><Button disabled={busy||(!selected&&(!name.trim()||(kind!=="cesiumIon"?!url.trim():!Number(assetId))))} onClick={()=>void save()}>{busy?t("处理中…"):t("保存连接")}</Button></>:<Button variant="outline" onClick={close}>{t("完成")}</Button>}</div>
  </Dialog.Content></Dialog.Portal></Dialog.Root>;
}
