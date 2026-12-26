import { getLocale, t as tr, localize } from "./i18n";
// i18n: presentation strings migrated
import { useEffect, useState } from "react";
import { Button } from "@/components/motion/button/base";
import { ScrollArea } from "@/components/ui/scroll-area";
import { ChevronDown, Trash, RotateCcw } from "./icons";
import { UiTooltip } from "./ui-tooltip";
import { errorMessage } from "./app-error";
import { canTaskAction, type QueueTask, type TaskAction } from "./task-queue";
import type { WorkspaceSettings } from "./api";
import { outputFormatLabel } from "./output-formats";
import { TaskStateIcon } from "./task-inspector";
import { TaskProgressBar } from "./task-progress";

export interface TaskListEntry {
  id: string; title: string; state: string; description: string; tooltip?: string;
  planHash?: string; progress?: number; actions: TaskAction[]; imagery?: QueueTask;
}
export const taskStateLabels: Record<string, string> = { cleaned: "已清理", scheduled: "已设定时", pending: "待确认", planned: "待确认", discarded: "已丢弃", queued: "排队中", downloading: "下载中", paused: "已暂停", processing: "生成成果", verifying: "核验中", completed: "已完成", partial: "部分完成", failed: "失败", cancelled: "已取消", interrupted: "已中断" };
const ended = (task: TaskListEntry) => ["discarded", "completed", "partial", "failed", "cancelled"].includes(task.state);
function imageryEntry(task: QueueTask): TaskListEntry {
  const p = task.stored.plan;
  return { id: task.stored.planId, planHash: p.planHash, title: task.title ?? p.sourceName, state: task.state, imagery: task,
    description: `Z${p.spec.zoomLevels.join(", ")} · ${p.spec.outputFormats.map(outputFormatLabel).join(" + ")} · ${task.completedTiles === undefined ? "" : `${task.completedTiles.toLocaleString(getLocale())}/`}${p.totalTiles.toLocaleString(getLocale())} 瓦片`,
    tooltip: `${p.sourceName} · ${new Date(p.createdAt).toLocaleString(getLocale())} · ${p.spec.bounds.map(n => n.toFixed(4)).join(", ")}`,
    progress: task.job && task.completedTiles !== undefined ? task.completedTiles / Math.max(1, p.totalTiles) : undefined,
    actions: (["start", "discard", "cancel", "restore", "clean"] as TaskAction[]).filter(a => canTaskAction(task, a)) };
}

/** One queue for imagery, vector and 3D jobs; the domain records stay separate. */
export function UnifiedTaskQueueView({ tasks, additionalTasks = [], selectedId, permission, working, focusPlanIds = [], onClearFocus, onSelect, onAction, onAdditionalSelect, onAdditionalAction }: {
  tasks: QueueTask[]; additionalTasks?: TaskListEntry[]; selectedId?: string; permission?: WorkspaceSettings["permission"] | null; working: boolean;
  focusPlanIds?: string[]; onClearFocus?: () => void; onSelect: (task: QueueTask) => void; onAction: (action: TaskAction, ids: string[]) => Promise<void>;
  onAdditionalSelect?: (id: string) => void; onAdditionalAction?: (action: TaskAction, ids: string[]) => Promise<void>;
}) {
  const all = [...additionalTasks, ...tasks.map(imageryEntry)];
  const scoped = focusPlanIds.length ? all.filter(t => focusPlanIds.includes(t.id)) : all;
  const [history, setHistory] = useState(false), [multi, setMulti] = useState(false), [selected, setSelected] = useState<string[]>([]);
  const [cleanedView,setCleanedView]=useState(false);
  const [reviewed, setReviewed] = useState(""), [action, setAction] = useState<TaskAction | null>(null), [error, setError] = useState("");
  const cleaned=scoped.filter(t=>t.state==='cleaned');
  const pending = scoped.filter(t => t.state!=='cleaned'&&!ended(t)), finished = scoped.filter(ended), visible = cleanedView?cleaned:history ? finished : pending;
  const selection = scoped.filter(t => selected.includes(t.id)), busy = working || action !== null;
  const eligible = (a: TaskAction) => selection.filter(t => t.actions.includes(a));
  const selectedEnded = scoped.some(t => t.id === selectedId && ended(t));
  const focusKey = focusPlanIds.join("|"), selectionKey = JSON.stringify([permission, selection.map(row=>[row.id,row.planHash,row.actions.includes("start")])]);
  const checked = reviewed === selectionKey;
  const setChecked = (value:boolean) => setReviewed(value?selectionKey:"");
  const selectedCleaned = cleaned.some(t=>t.id===selectedId);
  const showOnlyFinished = !pending.length && !!finished.length;
  const onlyCleaned = !pending.length && !finished.length && !!cleaned.length;
  useEffect(() => {
    setHistory(selectedId ? selectedEnded : showOnlyFinished);
    setCleanedView(selectedId ? selectedCleaned : onlyCleaned);
    setSelected([]);setMulti(false);
  }, [selectedId,selectedEnded,selectedCleaned,showOnlyFinished,onlyCleaned]);
  useEffect(() => { setSelected([]); setChecked(false); setMulti(false); }, [focusKey]);
  useEffect(() => setReviewed(""), [selectionKey]);
  async function run(kind: TaskAction, explicit?:TaskListEntry[]) {
    setAction(kind); setError("");
    const items = explicit??eligible(kind), errors: string[] = [];
    try {
      const imagery = items.filter(t => t.imagery).map(t => t.id), data = items.filter(t => !t.imagery).map(t => t.id);
      if (imagery.length) try { await onAction(kind, imagery); } catch (e) { errors.push(errorMessage(e)); }
      if (data.length) try { await onAdditionalAction?.(kind, data); } catch (e) { errors.push(errorMessage(e)); }
      if (!errors.length) setSelected([]); else setError(errors.join("；"));
    } finally { setAction(null); }
  }
  return <section className="task-queue" aria-label={tr("当前会话任务列表")} aria-busy={busy}>
    <div className="task-queue-heading">
      <div className="task-queue-tabs" role="tablist" aria-label={tr("任务状态")}>{[[false, "待处理", pending.length], [true, "已结束", finished.length]].map(([flag, label, count]) => <Button key={String(flag)} variant="ghost" size="sm" role="tab" aria-selected={!cleanedView&&history === flag} disabled={busy} onClick={() => { setCleanedView(false);setHistory(flag as boolean); setSelected([]); }}>{localize(label)} {count}</Button>)}{(cleaned.length > 0 || cleanedView) && <Button variant="ghost" size="sm" role="tab" aria-selected={cleanedView} disabled={busy} onClick={()=>{setCleanedView(true);setSelected([]);}}>{tr("已清理")} {cleaned.length}</Button>}</div>
      <div className="task-queue-heading-actions">{focusPlanIds.length > 0 && scoped.length < all.length && <Button variant="ghost" size="sm" disabled={busy} onClick={onClearFocus}>{tr("查看全部")}</Button>}{(visible.length > 0 || multi) && <Button variant="ghost" size="sm" disabled={busy} onClick={() => { setMulti(!multi); setSelected([]); setError(""); }}>{multi ? tr("完成选择") : tr("多选")}</Button>}</div>
    </div>
    {multi && visible.length > 0 && <label className="task-select-all check-row"><input type="checkbox" aria-label={tr("全选当前列表")} disabled={busy} checked={visible.every(t => selected.includes(t.id))} onChange={e => setSelected(e.target.checked ? visible.map(t => t.id) : [])} /><span>{tr("全选")}{selection.length ? tr(" · 已选 {0} 项", {"0": selection.length}) : ""}</span></label>}
    <ScrollArea className="task-queue-area" viewportClassName="task-queue-list" viewportProps={{ role: "tabpanel", "aria-label": tr(cleanedView ? "已清理" : history ? "已结束任务" : "待处理任务") }}>
      {!visible.length && <p className="task-queue-empty">{cleanedView?tr("暂无已清理的任务"):history ? tr("暂无已结束的任务") : tr("暂无待处理的任务")}</p>}
      {visible.map(t => <div key={t.id} className={`task-queue-row ${selectedId === t.id ? "is-selected" : ""}`}>
        {multi && <input className="task-row-checkbox" type="checkbox" aria-label={tr("选择 {0}", {"0": t.title})} checked={selected.includes(t.id)} disabled={busy} onChange={() => setSelected(v => v.includes(t.id) ? v.filter(id => id !== t.id) : [...v, t.id])} />}
        <UiTooltip content={t.tooltip ?? t.title} side="left"><Button variant="ghost" size="sm" className="task-queue-select" whileHover={undefined} whileTap={undefined} aria-current={selectedId === t.id ? "true" : undefined} onClick={() => t.imagery ? onSelect(t.imagery) : onAdditionalSelect?.(t.id)}>
          <span className="task-queue-row-head"><TaskStateIcon state={t.state}/><strong>{t.title}</strong><span className={`task-queue-state state-${t.state}`}>{["pending", "planned"].includes(t.state) && permission === "fullAccess" ? tr("待执行") : localize(taskStateLabels[t.state] ?? t.state)}</span></span>
          <span className="task-queue-row-meta"><span className="task-queue-row-description">{localize(t.description)}</span><ChevronDown size={14} /></span>
          {!ended(t) && (t.progress !== undefined || t.state === "processing" || t.state === "verifying") && <TaskProgressBar className="task-queue-progress" state={t.state} percent={(t.progress ?? 0) * 100} downloadLabel={t.imagery ? tr("瓦片下载进度") : tr("数据下载进度")}/>}
          {t.imagery?.connectionError && <span className="task-queue-sync">{tr("状态同步中…")}</span>}
        </Button></UiTooltip>
        {!multi&&(t.actions.includes('clean')||t.state==='cleaned')&&<UiTooltip content={tr(t.state==='cleaned'?'恢复任务':'清理记录，保留成果文件')} side="left"><Button variant="ghost" size="icon" aria-label={tr(t.state==='cleaned'?'恢复任务':'清理任务记录')} disabled={busy} onClick={()=>void run(t.state==='cleaned'?'restore':'clean',[t])}>{t.state==='cleaned'?<RotateCcw size={15}/>:<Trash size={15}/>}</Button></UiTooltip>}
      </div>)}
    </ScrollArea>
    {multi && selection.length > 0 && <div className="task-batch-actions">
      {eligible("start").length > 0 && permission !== "fullAccess" && <label className="check-row"><input type="checkbox" checked={checked} disabled={busy} onChange={e => setChecked(e.target.checked)} /><span>{tr("我已核对所选计划")}</span></label>}
      <div>{(["start", "discard", "cancel", "restore", "clean"] as TaskAction[]).map(kind => eligible(kind).length > 0 && <Button key={kind} size="sm" variant={kind === "start" ? "primary" : "secondary"} disabled={busy || (kind === "start" && (!permission || (permission !== "fullAccess" && !checked)))} onClick={() => void run(kind)}>{action === kind && <span className="task-spinner" />}{({ start: "开始", discard: "丢弃", cancel: "取消任务", restore: "恢复任务",clean:"清理记录" })[kind]} {eligible(kind).length}</Button>)}</div>
      {eligible('clean').length>0&&<p className="task-queue-empty">{tr("清理仅移出任务列表，成果文件和缓存保留，可在已清理中恢复。")}</p>}
    </div>}
    {error && <p className="warning-text" role="alert">{localize(error)}</p>}
  </section>;
}
