import { getLocale, localize, t } from "./i18n";
// i18n: presentation strings migrated
import { useEffect, useState, useRef } from "react";
import * as Menu from '@radix-ui/react-dropdown-menu';
import { ChevronLeft, Clock3, Ellipsis, GitBranch, ListChecks, Terminal } from "lucide-react";
import { ListSkeleton, ReadFailure } from "./read-state";
import { ChevronDown, CircleAlert, FileCheck2, FolderOpen, Loader2, RefreshCw, X } from "./icons";
import { Button } from "@/components/motion/button/base";
import { Button as OrcaButton } from "@/orca/ui/button";
import { TaskPlanMetadata, TaskPlanProperties, TaskState, taskBytes as size } from "./task-inspector";
import { UiTooltip } from "./ui-tooltip";
import { displayPath } from "./path-display";
import { pendingPlanLabel } from "./agent-workflow";
import { api, errorMessage, desktopAvailable, type Job, type JobEvent, type Manifest, type StoredPlan, type WorkspaceSettings } from "./api";
import { jobExecutionState, type selectedTileProgress } from "./job-runtime";
import { generatingArtifacts, measuredProgress, TaskProgressBar } from "./task-progress";
import { UnifiedTaskQueueView } from "./unified-task-queue-view";
import { DataTaskDetails } from "./data-task-details";
import { useDataDownloads } from "./use-data-downloads";
import { DATA_DOWNLOAD_FOCUS, dataTaskEntry } from "./data-downloads";
import { PlanReviewCard } from "./plan-review-card";
import { type QueueTask, type TaskAction } from "./task-queue";
import { PanelTabs } from "./panel-tabs";
import { SchedulePanel } from "./schedule-panel";
import { AiSchedulePanel } from "./ai-schedule-panel";
import { BackgroundCommandPanel } from "./background-command-panel";
import { BACKGROUND_COMMAND_FOCUS, pendingCommandFocus } from "./background-commands";
import { AgentTaskPanel } from "./agent-task-panel";
import { AGENT_TASK_FOCUS, pendingAgentFocus } from "./agent-task-tools";
import { DataSchedulePanel } from "./data-schedule-panel";
import { SCHEDULE_FOCUS, pendingScheduleFocus } from "./schedule-navigation";
import { ImageryRecoveryActions, presentImageryRecovery } from "./imagery-recovery";
import type { ScheduleRun } from "./api";
import {ImageryNetworkFailure} from './imagery-network-failure';
import {ImageryDiskFailure} from './imagery-disk-failure';

const states: Record<string, string> = { queued: "排队中", downloading: "下载中", paused: "已暂停", processing: "生成成果", verifying: "核验中", completed: "已完成", partial: "部分完成", failed: "失败", cancelled: "已取消", interrupted: "已中断" };
const count = (n: number) => new Intl.NumberFormat("zh-CN").format(n);

// Tile checkpoints feed the live progress bar, not the user-facing activity history.
function taskMilestones(events: JobEvent[]) {
  const milestones: { event: JobEvent; label: string }[] = [];
  for (const event of events) {
    if (event.completedTiles !== undefined && !event.errorCode && !event.processingStage) continue;
    const previous = milestones.at(-1)?.event;
    if (previous?.state === event.state && previous.errorCode === event.errorCode && previous.processingStage === event.processingStage) continue;
    const labels: Record<string, string> = {
      queued: previous?.state === "paused" ? "恢复任务" : previous?.state === "failed" ? "重试任务" : "任务已创建",
      downloading: "开始下载", paused: "暂停任务", processing: event.processingStage === "assembling" ? "拼接影像" : event.processingStage === "writing" ? "写出成果" : event.processingStage === "reprojecting" ? "转换坐标系" : "生成成果", verifying: "核验成果",
      completed: "成果已核验", partial: "部分成果已保存", failed: "执行失败", cancelled: "取消任务",
    };
    milestones.push({ event, label: labels[event.state] ?? states[event.state] ?? event.state });
  }
  return milestones;
}

function Disclosure({ label, children }: { label: string; children: React.ReactNode }) {
  const [open, setOpen] = useState(false);
  return <section className="task-disclosure">
    <Button variant="ghost" size="sm" whileHover={undefined} whileTap={undefined} className="task-disclosure-trigger" aria-expanded={open} onClick={() => setOpen(!open)}>{localize(label)}<ChevronDown size={16} className={open ? "is-open" : ""} /></Button>
    {open && <div className="task-disclosure-content">{children}</div>}
  </section>;
}

export function TaskPanel({ inspectionError, previewError, onPreview, active=true, reading=false, readError="", readAt, onInspect, conversationId, onOpenScheduleRun, onOpenNetwork, onManageCache, plan: stored, permission, job, progress, events, manifest, activeJobs, working, error, notice, onClose, onClearError, onClearNotice, onRefresh, onResume, onPause, onCancel, tasks, focusPlanIds, onClearTaskFocus, onTaskSelect, onTaskAction, onStart, onDiscard }: {
  inspectionError?:string; previewError?:string; onPreview?:()=>void;
  active?:boolean; reading?:boolean; readError?:string; readAt?:number; onInspect?:(task:QueueTask)=>void;
  conversationId?:string; onOpenScheduleRun?:(run:ScheduleRun)=>void;
  onClose?: () => void;
  onOpenNetwork?: () => void;
  onManageCache?: () => void;
  permission?: WorkspaceSettings["permission"] | null;
  plan: StoredPlan | null; job: Job | null; progress: ReturnType<typeof selectedTileProgress>; events: JobEvent[]; manifest: Manifest | null; jobs?: Job[]; activeJobs: string[];
  working: boolean; error: string; notice: string; onClearError: () => void; onClearNotice: () => void;
  onRefresh: () => void; onSelect?: (job: Job) => void; onResume: () => void; onPause: () => void; onCancel: () => void;
  tasks: QueueTask[]; onTaskSelect: (task: QueueTask) => void; onTaskAction: (action: TaskAction, ids: string[]) => Promise<void>;
  focusPlanIds?: string[]; onClearTaskFocus?: () => void;
  onStart: (plan: StoredPlan) => Promise<void>; onDiscard: (plan: StoredPlan) => Promise<void>;
}) {
  const [view, setView] = useState<"task" | "results" | "schedule" | "commands" | "agents">(() => conversationId && pendingScheduleFocus(conversationId) ? "schedule" : conversationId && pendingAgentFocus(conversationId) ? "agents" : conversationId && pendingCommandFocus(conversationId) ? "commands" : "task");
  useEffect(() => {
    const focus = (event: Event) => { if ((event as CustomEvent).detail?.conversationId === conversationId) setView("commands"); };
    const agentFocus = (event: Event) => { if ((event as CustomEvent).detail?.conversationId === conversationId) setView("agents"); };
    const scheduleFocus = (event: Event) => { if ((event as CustomEvent).detail?.conversationId === conversationId) setView("schedule"); };
    window.addEventListener(BACKGROUND_COMMAND_FOCUS, focus);
    window.addEventListener(AGENT_TASK_FOCUS, agentFocus);
    window.addEventListener(SCHEDULE_FOCUS, scheduleFocus);
    return () => { window.removeEventListener(BACKGROUND_COMMAND_FOCUS, focus); window.removeEventListener(AGENT_TASK_FOCUS, agentFocus); window.removeEventListener(SCHEDULE_FOCUS, scheduleFocus); };
  }, [conversationId]);
  const data = useDataDownloads(conversationId);
  const [openingDirectory, setOpeningDirectory] = useState(false), [directoryError, setDirectoryError] = useState("");
  useEffect(() => { setDirectoryError(""); }, [job?.jobId]);
  async function openDirectory() {
    if (!conversationId || !job || openingDirectory) return;
    setOpeningDirectory(true); setDirectoryError("");
    try { await api.artifactOpenDirectory(conversationId, job.jobId); }
    catch (cause) { setDirectoryError(errorMessage(cause)); }
    finally { setOpeningDirectory(false); }
  }
  const directoryButton = conversationId && manifest?.assets.length && job && ["completed", "partial"].includes(job.state)
    ? <Button size="sm" variant="secondary" disabled={!desktopAvailable || openingDirectory} onClick={() => void openDirectory()}><FolderOpen size={16}/>{t("打开成果目录")}</Button> : null;
  // The queue and inspector share one surface, including in a narrow split.
  // A selection in another conversation cannot open a row in this one.
  const [listFor, setListFor] = useState<string | null>(null);
  const [dataTaskId, setDataTaskId] = useState<string | null>(null);
  const withinScope = (id:string) => !focusPlanIds?.length || focusPlanIds.includes(id);
  const imageryRows = tasks.filter(task=>withinScope(task.stored.planId));
  const dataRows = data.tasks.filter(task=>withinScope(task.id));
  const dataTask = dataRows.find(task => task.id === dataTaskId);
  const selectedId = dataTask?.id ?? (stored && withinScope(stored.planId) ? stored.planId : undefined);
  const hasRows = !!(imageryRows.length || dataRows.length);
  // Several ledgers share one background service. Report a shared outage once.
  const failure = [...new Set([...(readError ?? "").split(" · "), data.error].filter(Boolean))].join(" · ");
  const loading = !failure && (reading || !!(conversationId && desktopAvailable && !data.readAt));
  const secondary = view==="schedule" || view==="commands" || view==="agents";
  const listOpen = !secondary && hasRows && (!selectedId || selectedId === listFor);
  const resultAvailable = dataTask ? ["completed","partial"].includes(dataTask.status) :
    !!(manifest && job && ["completed","partial"].includes(job.state));
  const queueName = t(focusPlanIds?.length ? "本轮任务" : "任务列表");
  const queueCount = dataRows.length + imageryRows.length;
  const showDetail = () => { setListFor(null); setView("task"); };
  useEffect(() => {
    if (focusPlanIds?.length) setListFor(null);
  }, [focusPlanIds]);
  useEffect(() => {
    setListFor(null);
    setView(current => current === "results" ? "task" : current);
  }, [selectedId]);
  useEffect(() => {
    if (!resultAvailable && view === "results") setView("task");
  }, [resultAvailable, view]);
  const validData = dataRows.filter(row=>!row.cleaned);
  const validImagery = imageryRows.filter(row=>row.state!=="cleaned");
  const single = validData.length + validImagery.length === 1;
  const refresh = () => { onRefresh(); data.refresh(); };
  useEffect(() => { setDataTaskId(null); }, [stored?.planId]);
  // Inspect a unique, fully loaded row without opening a pane, approving or starting a task.
  useEffect(() => {
    if (!active || secondary || failure || loading || selectedId || !single || working) return;
    if (validData.length) setDataTaskId(validData[0].id);
    else onInspect?.(validImagery[0]);
  },[active,secondary,failure,loading,selectedId,single,working,validData,validImagery,onInspect]);
  useEffect(() => {
    const focus = (event: Event) => {
      const detail = (event as CustomEvent).detail;
      if (detail?.conversationId === conversationId) { setDataTaskId(detail.taskId); showDetail(); onClearTaskFocus?.(); data.refresh(); }
    };
    window.addEventListener(DATA_DOWNLOAD_FOCUS, focus);
    return () => window.removeEventListener(DATA_DOWNLOAD_FOCUS, focus);
  }, [conversationId, data.refresh, onClearTaskFocus]);
  const plan = stored?.plan;
  const title = tasks.find(task => task.stored.planId === stored?.planId)?.title ?? plan?.sourceName;
  const pendingRecovery = useRef<StoredPlan|null>(null);
  useEffect(() => {
    // A newly issued recovery plan must first be visible in the current ledger.
    const next = pendingRecovery.current;
    if (!next || stored?.planId !== next.planId) return;
    pendingRecovery.current = null;
    if (next.plan.planHash === stored.plan.planHash && !job && !working && !failure && !loading && permission === "fullAccess")
      void onStart(stored).catch(()=>{ /* The workspace shows the error and retains the plan. */ });
  }, [stored, job, permission, working, failure, loading, onStart]);
  const percent = progress.totalTiles ? Math.min(100, 100 * (progress.completedTiles ?? 0) / progress.totalTiles) : 0;
  const running = !!job && (tasks.find(task => task.job?.jobId === job.jobId)?.workerActive ?? activeJobs.includes(job.jobId));
  const executionState = job ? jobExecutionState(job, running) : null;
  const processing = executionState === "processing";
  const stage = processing ? events.at(-1)?.processingStage : undefined;
  const latestFailure = job?.state === "failed" ? [...events].reverse().find(event => event.jobId === job.jobId && event.errorCode) : undefined;
  const networkFailure = ["SOURCE_NETWORK","SOURCE_RATE_LIMITED","SOURCE_UNAUTHORIZED","SOURCE_CREDENTIAL_REJECTED","TILE_ACCESS_DENIED"].includes(latestFailure?.errorCode ?? "");
  const diskFailure = latestFailure?.errorCode === "DISK_INSUFFICIENT";
  const rejected = ["SOURCE_UNAUTHORIZED","SOURCE_CREDENTIAL_REJECTED","TILE_ACCESS_DENIED"].includes(latestFailure?.errorCode ?? "");
  const terminal = job?.state === "completed" || job?.state === "partial";
  const resultActions = directoryButton && <div className="task-actions">{directoryButton}
    {onPreview && <Button variant="ghost" size="sm" onClick={onPreview}>{t("地图预览")}</Button>}
  </div>;
  const generating = generatingArtifacts(executionState);
  const artifactBytes = manifest && job && ["completed", "partial"].includes(job.state)
    ? manifest.assets.reduce((sum, asset) => sum + asset.bytes, 0) : null;
  const outputDimensions=artifactBytes!==null?manifest!.assets.filter(asset=>asset.role==='analysis'&&asset.width&&asset.height).map(asset=>`${asset.width} × ${asset.height}`):[];
  const discarded = tasks.some(task => task.stored.planId === stored?.planId && task.state === "discarded");
  const cleaned = tasks.some(task => task.stored.planId === stored?.planId && task.state === "cleaned");
  const scheduledTemplate = tasks.some(task => task.stored.planId === stored?.planId && task.state === "scheduled");
  const visibleNotice = notice && !notice.startsWith("任务已入账") && !notice.startsWith("Agent 已生成计划");
  const milestones = taskMilestones(events);
  const state = terminal && !manifest ? (inspectionError ? "failed" : "verifying")
    : scheduledTemplate ? "scheduled" : discarded ? "discarded" : executionState ?? "pending";
  const stateText = terminal && !manifest ? (inspectionError ? t("核验异常") : t("核验中"))
    : scheduledTemplate ? t("定时模板") : discarded ? t("已丢弃") : !executionState ? localize(pendingPlanLabel(permission))
    : stage === "writing" ? t("写出成果") : stage === "assembling" ? t("拼接影像")
    : stage === "reprojecting" ? t("转换坐标系") : localize(states[executionState]);
  return <>
    <div className="task-panel-heading">
      {secondary ? <>
        <OrcaButton size="icon-xs" variant="ghost-muted" aria-label={t("返回任务列表")} onClick={()=>setView("task")}><ChevronLeft/></OrcaButton>
        <h2>{view==="schedule"?t("定时任务"):view==="commands"?t("后台命令"):t("子任务")}</h2>
      </> : selectedId && !listOpen && hasRows ? (
        <OrcaButton className="task-back" size="xs" variant="ghost-muted" aria-label={t("返回任务列表")}
          onClick={()=>{setView("task"); setListFor(selectedId);}}>
          <ChevronLeft/>{queueName}<span className="task-list-count">{queueCount}</span>
        </OrcaButton>
      ) : <h2><ListChecks size={15} aria-hidden/>{queueName}{hasRows && <span className="task-list-count">{queueCount}</span>}</h2>}
      <div className="task-heading-actions">
        {conversationId && <Menu.Root modal={false}>
          <Menu.Trigger asChild><OrcaButton size="icon-xs" variant="ghost-muted" aria-label={t("更多任务视图")}><Ellipsis/></OrcaButton></Menu.Trigger>
          <Menu.Portal><Menu.Content className="dock-menu" align="end" sideOffset={5} collisionPadding={8}>
            <Menu.Item onSelect={()=>setView("schedule")}><Clock3/>{t("定时任务")}</Menu.Item>
            <Menu.Item onSelect={()=>setView("commands")}><Terminal/>{t("后台命令")}</Menu.Item>
            <Menu.Item onSelect={()=>setView("agents")}><GitBranch/>{t("子任务")}</Menu.Item>
          </Menu.Content></Menu.Portal>
        </Menu.Root>}
        <UiTooltip content={t("刷新任务")} side="left">
          <OrcaButton variant="ghost-muted" size="icon-xs" aria-label={t("刷新任务")} disabled={!desktopAvailable || working} onClick={refresh}><RefreshCw/></OrcaButton>
        </UiTooltip>
        {onClose && <UiTooltip content={t("收起任务与成果")} side="left">
          <OrcaButton variant="ghost-muted" size="icon-xs" aria-label={t("收起任务与成果")} onClick={onClose}><X/></OrcaButton>
        </UiTooltip>}
      </div>
    </div>
    {!secondary && failure && <ReadFailure failure={failure} readAt={readAt && data.readAt ? Math.min(readAt,data.readAt) : undefined} refresh={refresh} pending={working}/>}
    {listOpen ? <>
      {error && <div className="task-feedback error-box" role="alert"><CircleAlert size={17}/><span>{localize(error)}</span><Button variant="ghost" size="icon" aria-label={t("关闭错误")} onClick={onClearError}><X size={16}/></Button></div>}
      <UnifiedTaskQueueView tasks={tasks} additionalTasks={data.tasks.map(dataTaskEntry)} selectedId={selectedId} permission={permission}
        working={working || !!failure || loading} focusPlanIds={focusPlanIds} onClearFocus={onClearTaskFocus}
        onSelect={task => { setDataTaskId(null); showDetail(); onTaskSelect(task); }} onAction={onTaskAction}
        onAdditionalSelect={id => { setDataTaskId(id); showDetail(); }} onAdditionalAction={data.action}/>
    </> : <>
    {!secondary && selectedId && resultAvailable && <PanelTabs label={t("选中任务视图")} value={view} onChange={setView} items={[{value:"task",label:"任务详情"},{value:"results",label:"成果"}]}/>}
    <ScrollArea key={JSON.stringify([selectedId,view])} className="task-detail-area" viewportClassName="task-detail-scroll panel-scroll" viewportProps={{role:!secondary && resultAvailable ? "tabpanel":"region", "aria-label":t({task:"任务详情",results:"成果",schedule:"定时任务",commands:"后台命令",agents:"独立子任务"}[view])}}>
    {error && <div className="task-feedback error-box" role="alert"><CircleAlert size={17} /><span>{localize(error)}</span><Button variant="ghost" size="icon" aria-label={t("关闭错误")} onClick={onClearError}><X size={16} /></Button></div>}
    {visibleNotice && <div className="task-feedback"><span>{localize(notice)}</span><Button variant="ghost" size="icon" aria-label={t("关闭提示")} onClick={onClearNotice}><X size={16} /></Button></div>}
    {directoryError && <p className="warning-text" role="alert">{localize(directoryError)}</p>}
    {view==='agents'&&conversationId?<AgentTaskPanel key={conversationId} conversationId={conversationId}/>:view==='commands'&&conversationId?<BackgroundCommandPanel key={conversationId} conversationId={conversationId} permission={permission}/>:view==='schedule'&&conversationId?<><AiSchedulePanel conversationId={conversationId}/><SchedulePanel conversationId={conversationId} plan={dataTask ? null : stored} title={title} onOpenRun={run=>{showDetail();onOpenScheduleRun?.(run);}} onChanged={onRefresh}/><DataSchedulePanel conversationId={conversationId} task={dataTask ?? null} onChanged={data.refresh}/></>:!selectedId ? (
        loading ? <ListSkeleton variant="tasks" label={t("正在读取任务")}/> :
        hasRows ? <p className="task-empty">{t("从列表中选择任务查看详情")}</p> :
        failure ? null : focusPlanIds?.length ? <div className="task-empty">{t("当前筛选没有匹配的任务")}<Button size="sm" variant="ghost" onClick={onClearTaskFocus}>{t("查看全部")}</Button></div> :
        <p className="task-empty">{t("当前会话还没有任务")}</p>
      ) : dataTask ? <DataTaskDetails stale={!!failure||loading} key={dataTask.id} task={dataTask} view={view === "schedule" || view === "commands" || view === "agents" ? "task" : view} permission={permission}/> : !plan ? null : <>
      {cleaned?<div className="task-discarded"><h3>{t("已清理")}</h3><p>{t("任务记录已移出列表，成果文件和缓存仍保留。恢复后可继续查看任务与成果。")}</p><Button variant="secondary" size="sm" disabled={working} onClick={()=>void onTaskAction('restore',[stored!.planId]).catch(()=>{})}>{t("恢复任务")}</Button></div>:<section className="task-overview">
        <div className="task-source">
          <h3>{title}</h3>
          <TaskState state={state}>{stateText}</TaskState>
        </div>
        {terminal && !manifest && (inspectionError ? <div className="task-network-failure" role="alert"><strong>{t("成果核验未通过")}</strong><p>{inspectionError}</p><Button size="sm" variant="secondary" onClick={refresh}>{t("重新核验")}</Button></div> : <p className="task-processing-hint" role="status">{t("正在读取并核验文件…")}</p>)}
        {manifest && job?.state === "partial" && <p className="warning-text">{t("已保留可用成果，缺失 {0} 张瓦片。",{"0":count(manifest.quality.missingTiles)})}</p>}
        {previewError && <details className="task-diagnostic"><summary>{t("预览未能加载，文件已核验")}</summary><p>{previewError}</p><Button size="sm" variant="ghost" onClick={refresh}>{t("重试预览")}</Button></details>}
        {view === "task" && networkFailure && <ImageryNetworkFailure key={job!.jobId + ":" + latestFailure?.seq} stored={stored!} onOpenNetwork={onOpenNetwork} failure={latestFailure}/>}
        {view === "task" && diskFailure && <ImageryDiskFailure event={latestFailure} onManageCache={onManageCache}/>}
        {view === "task" && job?.state==="failed" && !diskFailure && !networkFailure && <section className="task-network-failure"><p role="alert">{latestFailure?.errorCode ? errorMessage({code: latestFailure.errorCode}) : t("未能读取失败原因，请刷新任务记录。")}</p>
          {latestFailure?.errorCode && <details className="task-diagnostic"><summary>{t("诊断详情")}</summary><code>{latestFailure.errorCode}</code></details>}</section>}
        {view === "task" && <>
        {job && <div className="task-progress" aria-busy={generating}>
          <div className="task-progress-caption"><span>{generating && progress.completedTiles === progress.totalTiles && progress.totalTiles > 0 ? t("瓦片下载完成") : progress.completedTiles !== undefined ? t("{0} / {1} 瓦片{2}", {"0": count(progress.completedTiles), "1": count(progress.totalTiles), "2": progress.checkingCache && running ? " · 检查缓存" : ""}) : manifest ? t("文件已核验") : terminal ? t("等待文件核验") : t("等待进度")}</span>{generating ? <span className="task-generation-status" role="status"><Loader2 size={14} className="task-phase-spinner" aria-hidden="true"/>{processing ? stage === "reprojecting" ? t("转换坐标系中…") : stage === "writing" ? t("写出成果中…") : stage === "assembling" ? t("拼接影像中…") : t("生成成果中…") : t("核验中…")}</span> : progress.completedTiles !== undefined || !!manifest ? <strong>{measuredProgress(percent)}%</strong> : null}</div>
          {(progress.completedTiles !== undefined || generating || !!manifest) && <TaskProgressBar state={executionState} percent={percent}/>}
          {running && progress.checkingCache && progress.checkedTiles !== undefined && <p className="task-processing-hint">{t("本次已核验或重新获取 {0} 张瓦片。", {"0":count(progress.checkedTiles)})}</p>}
          {!running && (executionState === "failed" || executionState === "paused" || executionState === "interrupted") && progress.completedTiles !== undefined && <p className="task-processing-hint">{t("已记录 {0} 张，计划中还有 {1} 张未完成。恢复时会核验并复用可用缓存。", {"0":count(progress.completedTiles),"1":count(Math.max(0,progress.totalTiles-progress.completedTiles))})}</p>}
          {processing && <p className="task-processing-hint">{stage==="reprojecting" ? t("正在转换为 {0}，完成核验后发布成果…", {"0":plan.spec.exportOptions?.targetCrs ?? "EPSG:3857"}) : stage==="writing" ? t("正在保存成果文件与清单。") : t("写出文件后，将自动核验完整性。")}</p>}
          {executionState === "verifying" && <p className="task-processing-hint">{t("成果已生成，正在核验文件完整性。")}</p>}
          {["queued", "downloading", "processing", "paused", "verifying", "failed"].includes(job.state) && <div className="task-actions">
            {!running && <Button variant="secondary" size="sm" disabled={working || !!failure || loading} onClick={onResume}>{rejected ? t("核对授权后重试") : diskFailure ? t("重新检查空间并恢复") : job.state === "failed" ? t("重试") : job.state === "verifying" ? t("重新核验") : t("恢复")}</Button>}
            {["queued", "downloading", "processing"].includes(job.state) && running && <Button variant="secondary" size="sm" disabled={working} onClick={onPause}>{t("暂停")}</Button>}
            {!["failed", "verifying"].includes(job.state) && <Button variant="ghost" size="sm" disabled={working} onClick={onCancel}>{t("取消")}</Button>}
          </div>}
          {job.state === "downloading" && !running && <p className="warning-text">{t("下载已中断，可恢复已有进度。")}</p>}
        </div>}
        {job && conversationId && !running && ["partial","failed","cancelled","paused","downloading","queued"].includes(job.state) &&
          <details className="task-diagnostic" key={job.jobId} open={job.state==="partial" || undefined}>
            <summary>{t("补漏与缓存导出")}</summary>
            <ImageryRecoveryActions conversationId={conversationId} job={job} workerActive={running}
              disabled={working || !!failure || loading} missingTiles={manifest?.quality.missingTiles}
              onPlanned={result => {
                pendingRecovery.current=permission==="fullAccess" && result.permission==="fullAccess" && !result.requiresPlanConfirmation ? result.stored : null;
                presentImageryRecovery(conversationId, result);
              }}/>
          </details>}
        {resultActions}
        <TaskPlanProperties stored={stored!} title={title} dimensions={outputDimensions} artifactBytes={artifactBytes}/>
        <TaskPlanMetadata stored={stored!} jobId={job?.jobId}/>
        {!job && (scheduledTemplate?<div className="task-discarded"><p>{t("这是定时任务的范围和参数模板。到时会生成独立计划与成果目录。")}</p><Button variant="secondary" size="sm" onClick={()=>setView('schedule')}>{t("查看定时任务")}</Button></div>:discarded ? <div className="task-discarded"><p>{t("此计划已从待处理列表移出。")}</p><Button variant="secondary" size="sm" disabled={working} onClick={() => void onTaskAction("restore", [stored!.planId]).catch(() => {})}>{t("恢复计划")}</Button></div> : <PlanReviewCard key={stored!.planId} stored={stored!} compact externalErrors permission={permission} working={working || !!failure || loading} onStart={onStart} onDiscard={onDiscard}/>)}
        </>}
      </section>}
      {view === "results" && (manifest ? <section className="task-artifacts"><div className="task-section-heading"><FileCheck2 size={18} /><h3>{t("成果文件")}</h3><span>{manifest.quality.status === "partial" ? t("部分完成") : t("已核验")}</span></div>{resultActions}{manifest.assets.map(asset => <div className="task-asset" key={asset.id}><div><strong>{asset.kind}</strong><UiTooltip content={displayPath(asset.path)} side="left"><span tabIndex={0}>{displayPath(asset.path).split(/[\\/]/).at(-1)}</span></UiTooltip></div><span>{asset.role==="analysis" ? asset.crs+" · " : ""}{size(asset.bytes)}</span></div>)}{manifest.quality.missingTiles > 0 && <p className="warning-text">{t("缺失 ")}{count(manifest.quality.missingTiles)} {t(" 个瓦片")}</p>}{manifest.quality.warnings.map((warning, index) => <p key={index} className="warning-text">{warning}</p>)}</section> : terminal ? null : <p className="task-empty">{t("此任务尚无已核验的成果。完成后会显示文件和核验结果。")}</p>)}
      {view === "task" && !cleaned && <>
      {milestones.length > 0 && <Disclosure label={t("关键记录")}><div className="task-events">{milestones.slice(-20).map(({ event, label }) => <div key={event.seq}><span>{localize(label)}{event.errorCode ? ` · ${event.errorCode}` : ""}</span><time>{new Date(event.occurredAt).toLocaleTimeString(getLocale(), { hour12: false })}</time></div>)}</div></Disclosure>}</>}
    </>}
    </ScrollArea>
    </>}
  </>;
}
import { ScrollArea } from "@/components/ui/scroll-area";
