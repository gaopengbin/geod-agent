import { t, localize } from "./i18n";
import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { open } from "@tauri-apps/plugin-dialog";
import { Button } from "@/components/motion/button/base";
import { CircleAlert, FolderOpen, PuzzlePiece, Trash, X } from "./icons";
import { errorMessage, type RegisteredPluginApp } from "./api";
import { PluginRegisteredApps } from "./plugin-apps-ui";
import { ListSkeleton, ReadFailure } from "./read-state";
import { PluginCatalog } from "./plugin-catalog";
import { pluginSummary, PluginPreviewDialog, type PluginPreview, type PluginSource } from "./plugin-preview";
import { PluginHooksDialog, type PluginHooksReview } from "./plugin-hooks-ui";
import "./memory-panel.css";
import "./plugin-panel.css";
import {WorkbenchDialog} from "./workbench-controls";

interface Plugin {
  id: string; name: string; displayName: string; description: string; version: string; format: string; sha256: string;
  skillIds: string[]; connectorIds: string[]; enabledSkills: number; enabledConnectors: number; source?: PluginSource | null;
  hooksCount?: number; enabledHooks?: number; hooksReviewed?: boolean;
  registeredApps?: RegisteredPluginApp[];
}
export function PluginPanel({ active, conversationId, onChanged }: {
  active: boolean; conversationId: string; onChanged: () => void;
}) {
  const [removing,setRemoving]=useState<Plugin|null>(null);
  const [readAt,setReadAt]=useState<number>();
  const [readError,setReadError]=useState("");
  const [reading,setReading]=useState(true);
  const [plugins, setPlugins] = useState<Plugin[]>([]);
  const [preview, setPreview] = useState<{ path: string; bundle: PluginPreview } | null>(null);
  const [hookReview, setHookReview] = useState<PluginHooksReview | null>(null);
  const [busy, setBusy] = useState(false);
  const [catalogBusy, setCatalogBusy] = useState(false);
  const [tab, setTab] = useState<"installed" | "catalog">("installed");
  const [error, setError] = useState("");
  const [refresh, setRefresh] = useState(0);
  const scope = useRef(0);
  const inFlight = useRef(false);
  // Returning to the same conversation must not revive an old permission sheet.
  useLayoutEffect(() => {
    if (!active) { setRemoving(null); setPreview(null); setHookReview(null); setError(""); }
    return () => { scope.current++; };
  }, [active, conversationId]);
  useEffect(() => { setRemoving(null); setPreview(null); setHookReview(null); setPlugins([]); setReadAt(undefined); setReadError(""); setError(""); setBusy(false); }, [conversationId]);
  useEffect(() => {
    if (!active) return;
    let current = true;
    setReading(true);
    void invoke<{ plugins: Plugin[] }>("plugins_list").then(value => { if(current){setPlugins(value.plugins);setReadAt(Date.now());setReadError("");} })
      .catch(cause => { if (current) setReadError(errorMessage(cause)); })
      .finally(()=>{if(current)setReading(false);});
    return () => { current = false; };
  }, [active, conversationId, refresh]);
  async function run(action: () => Promise<unknown>, changed = true) {
    if (!active || inFlight.current) return;
    const origin = scope.current;
    inFlight.current = true; setBusy(true); setError("");
    try {
      await action();
      if (changed && scope.current === origin) { setRefresh(value => value + 1); onChanged(); }
    } catch (cause) { if (scope.current === origin) setError(errorMessage(cause)); }
    finally { inFlight.current = false; setBusy(false); }
  }
  function changed() { setRefresh(value => value + 1); onChanged(); }
  const locked = busy || catalogBusy || reading;
  return <section className="memory-panel plugin-panel" hidden={!active} aria-label={t("插件管理")}>
    <div className="memory-heading">
      <div><h2>{t("插件")}</h2><p>{t("将一组技能与工具一起添加、启用或移除。")}</p></div>
      <Button size="sm" variant="outline" disabled={locked} onClick={() => void run(async () => {
        const origin = scope.current;
        const path = await open({ directory: true, multiple: false, title: t("选择插件文件夹") });
        if (typeof path === "string" && scope.current === origin) {
          const bundle = await invoke<PluginPreview>("plugin_preview", { path });
          if (scope.current === origin) { setTab("installed"); setPreview({ path, bundle }); }
        }
      }, false)}><FolderOpen size={16} />{t("导入插件")}</Button>
    </div>
    <div className="plugin-tabs" role="group" aria-label={t("插件视图")}>
      <Button size="sm" variant="ghost" disabled={locked} aria-pressed={tab === "installed"} className={tab === "installed" ? "active" : ""} onClick={() => setTab("installed")}>{t("已安装")}<span>{readAt&&!readError?plugins.length:"—"}</span></Button>
      <Button size="sm" variant="ghost" disabled={locked} aria-pressed={tab === "catalog"} className={tab === "catalog" ? "active" : ""} onClick={() => setTab("catalog")}>{t("发现插件")}</Button>
    </div>
    <ReadFailure failure={readError} pending={reading} readAt={readAt} refresh={()=>setRefresh(r=>r+1)}/>
    {error && !preview && !hookReview && !removing && <div className="extension-error" role="alert"><CircleAlert size={16} /><span>{localize(error)}</span><Button size="icon" variant="ghost" aria-label={t("关闭插件错误")} onClick={() => setError("")}><X size={16} /></Button></div>}
    {removing&&active&&<WorkbenchDialog width="small" title={t("移除插件？")} busy={busy} error={error}
      onClose={()=>{setRemoving(null);setError("")}} actions={<>
        <Button size="sm" variant="ghost" data-initial-focus disabled={busy} onClick={()=>{setRemoving(null);setError("")}}>{t('取消')}</Button>
        <Button size="sm" className="workbench-remove" disabled={busy} onClick={()=>void run(async()=>{
          await invoke("plugin_remove",{id:removing.id});setRemoving(null);
        })}>{t("移除")}</Button>
      </>}>
      <p>{t("将移除「{0}」及其技能、工具和自动化。已有对话保持不变。",{"0":removing.displayName})}</p>
    </WorkbenchDialog>}
    {active && hookReview && <PluginHooksDialog review={hookReview} busy={busy} error={error} onClose={() => { setHookReview(null); setError(""); }} onSetEnabled={enabled => void run(async () => {
      const origin = scope.current;
      await invoke("plugin_hooks_set_enabled", { id: hookReview.id, expectedSha256: hookReview.sha256, enabled });
      if (scope.current === origin) setHookReview(null);
    })} />}
    {active && preview && <PluginPreviewDialog bundle={preview.bundle} busy={busy} error={error} onClose={() => { setPreview(null); setError(""); }} onInstall={(enabled, hooksApproved) => void run(async () => {
      const origin = scope.current;
      await invoke("plugin_import", { path: preview.path, expectedSha256: preview.bundle.sha256, enabled, hooksApproved });
      if (scope.current === origin) setPreview(null);
    })} />}
    {!readAt && reading ? <ListSkeleton label={t("正在读取插件…")} variant="compact"/> : tab === "catalog" && active && !readError ? <PluginCatalog conversationId={conversationId} installedNames={plugins.map(plugin => plugin.name)} onChanged={changed} onBusy={setCatalogBusy} /> : <>
      {!!readAt && !readError && !plugins.length && !preview && <div className="memory-empty">
        <PuzzlePiece size={21}/><strong>{t("还没有安装插件")}</strong><p>{t("从目录浏览插件，或导入本机插件文件夹。")}</p>
        <Button variant="outline" size="sm" onClick={()=>setTab("catalog")}>{t("浏览插件目录")}</Button></div>}
      <div className="memory-list">{plugins.map(plugin => {
        const enabled = plugin.enabledSkills + plugin.enabledConnectors + (plugin.enabledHooks ?? 0);
        const total = plugin.skillIds.length + plugin.connectorIds.length + (plugin.hooksCount ?? 0);
        const reviewHooks = () => void run(async () => {
          const origin = scope.current;
          const review = await invoke<PluginHooksReview>("plugin_hooks_preview", { id: plugin.id });
          if (scope.current === origin) setHookReview(review);
        }, false);
        return <article className="memory-row" key={plugin.id}>
          <PuzzlePiece size={19} />
          <div className="memory-row-copy">
            <div><strong>{plugin.displayName}</strong><span>{plugin.version}</span><span>{enabled ? t("{0}/{1} 已启用", { "0": enabled, "1": total }) : total ? t("已停用") : t("暂不可用")}</span></div>
            <p>{pluginSummary(plugin.skillIds.length,plugin.connectorIds.length)}{plugin.description && " · " + plugin.description}</p>
            {plugin.source && <small className="plugin-installed-source">{plugin.source.repository} · {plugin.source.commit.slice(0, 8)}</small>}
            <PluginRegisteredApps apps={plugin.registeredApps} compact />
          </div>
          <div className="memory-row-actions">
            {(plugin.hooksCount ?? 0) > 0 && <Button size="sm" variant="ghost" disabled={locked||!!readError} onClick={reviewHooks}>{t("自动化 {0}/{1}", { "0": plugin.enabledHooks ?? 0, "1": plugin.hooksCount ?? 0 })}</Button>}
            {plugin.skillIds.length + plugin.connectorIds.length > 0 && <Button size="sm" variant="ghost" disabled={locked||!!readError} onClick={() => void run(() => invoke("plugin_set_enabled", { id: plugin.id, enabled: !enabled }))}>{enabled ? t("停用") : t("启用")}</Button>}
            <Button size="icon" variant="ghost" aria-label={t("移除插件 {0}", { "0": plugin.displayName })} disabled={locked||!!readError} onClick={() => {setRemoving(plugin);setError("")}}><Trash size={15} /></Button>
          </div>
        </article>;
      })}</div>
      <p className="memory-footnote">{t("插件只属于当前 GeoD 账号。启用后会用于新一轮对话；停用与移除不改写已有回答。")}</p>
    </>}
  </section>;
}
