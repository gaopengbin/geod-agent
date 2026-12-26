import { getLocale, t, useLocale } from "./i18n";
// i18n: presentation strings migrated
import { localStateStore, flushLocalState } from "./local-state";
import { CacheManager } from "./cache-manager";
import { BackgroundDialog, BACKGROUND_OPEN } from "./background-dialog";
import { LanguageDialog, LANGUAGE_OPEN } from "./language-dialog";
import { DesktopSettingsDialog, DESKTOP_SETTINGS_OPEN, announceDesktopUpdate, type SettingsPage, type SettingsEntry } from "./desktop-settings-dialog";
import { MessageCenter } from "./message-center";
import { localTaskNotices, type LocalTaskNotice } from "./notification-items";
import {PaymentDialog,PAYMENT_OPEN} from './payment-dialog';
import { Tiles3dConnections } from "./tiles3d-connections";
import { TILES3D_CONNECTION_OPEN } from "./data-connection-tools";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Minus, Square, X } from "./icons";
import { useInspectedArtifacts } from "./task-review";
import { DataPreviewHost } from "./data-preview-host";
import { DATA_DOWNLOAD_FOCUS } from "./data-downloads";
import { BACKGROUND_COMMAND_FOCUS } from "./background-commands";
import { AGENT_TASK_FOCUS } from "./agent-task-tools";
import { SCHEDULE_FOCUS, consumeScheduleFocus } from "./schedule-navigation";
import { getCurrentWindow } from "@tauri-apps/api/window";
import geodSymbol from "./brand/geod-small.svg?inline";
import { handleTitlebarMouseDown } from "./window-titlebar";
import { UiTooltip } from "./ui-tooltip";
import { AgentPanel, useAgentHub, type AgentHub, type AgentMainView } from "./agent-panel";
import { useGeoDAuth } from "./geod-auth";
import { LoginScreen } from "./login-screen";
import { GeoDLogin } from "./geod-login";
import { StartupSplash, useStartupSplash } from "./startup-splash";
import { AIChannelsPage } from "./ai-channels-page";
import { MapView } from "./openlayers-map-view";
import { SourcePage } from "./source-page";
import { NetworkDialog } from "./network-dialog";
import { TaskPanel } from "./task-panel";
import { DockContext, GeoPane, useGeoDock, useDock } from "./orca/dock-context";
import { ownerId, surface } from "./orca/thread-strip";
import { chatPlanIds } from "./pending-generations";
import { CommandPalette, DockCanvas, DockStatus, SidebarResize, SidebarToggle, useTitlebarWidth } from "./orca/workbench";
import { selectedTileProgress } from "./job-runtime";
import { buildTaskQueue, runTaskBatch, type QueueTask, type TaskAction } from "./task-queue";
import { useDiscardedPlans, useImageryTaskRecords } from "./use-task-queue";
import { usePlanPresentations } from "./use-plan-presentations";
import { taskGroupTarget } from "./task-summary";
import { api, desktopAvailable, errorMessage, type Job, type JobEvent, type BoundaryImport, type PlanTileGrid, type StoredPlan, type SourceRegistrationDraft, type WorkspaceSettings, type ScheduleRun } from "./api";

const emptyTileGrids: PlanTileGrid[] = [];

export function App() {
  const locale = useLocale();
  useEffect(() => {
    if (desktopAvailable) void api.desktopTrayLocale(locale).catch(() => {});
  }, [locale]);
  const auth = useGeoDAuth();
  const loginRequired = !auth.ready || auth.status.state !== "connected";
  const [theme, setTheme] = useState<"light" | "dark">(() => {
    const stored = localStorage.getItem("geod-agent-theme");
    return stored === "light" || stored === "dark" ? stored : window.matchMedia("(prefers-color-scheme: dark)").matches ? "dark" : "light";
  });
  const [jobs, setJobs] = useState<Job[]>([]);
  const [activeJobs, setActiveJobs] = useState<string[]>([]);
  const [sourceDraft, setSourceDraft] = useState<SourceRegistrationDraft | null>(null);
  const [sourceReviewConversationId, setSourceReviewConversationId] = useState<string | null>(null);
  const [registeredSource, setRegisteredSource] = useState<{ eventId: string; conversationId: string; sourceId: string; displayName: string } | null>(null);
  const [cacheManagerOpen, setCacheManagerOpen] = useState(false);
  const [backgroundDialogOpen, setBackgroundDialogOpen] = useState(false);
  const [languageDialogOpen, setLanguageDialogOpen] = useState(false);
  const [settingsPage, setSettingsPage] = useState<SettingsPage|null>(null);
  const openSettings=(entry:SettingsEntry="general")=>{
    switch(entry){
      case "network": setNetworkDialogOpen(true); break;
      case "cache": setCacheManagerOpen(true); break;
      case "background": setBackgroundDialogOpen(true); break;
      case "language": setLanguageDialogOpen(true); break;
      default: setSettingsPage(entry);
    }
  };
  const [paymentDialogOpen,setPaymentDialogOpen]=useState(false);
  const [tiles3dConnections, setTiles3dConnections] = useState<{ connectionId?: string;poiProvider?:'amap'|'baidu' } | null>(null);
  const [networkDialogOpen, setNetworkDialogOpen] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  useEffect(() => {
    if (auth.status.state !== "connected" || auth.status.error) return;
    setError(current => ["请先登录 GeoD", "请重新登录 GeoD", "GeoD 授权已失效，请重新登录"].includes(current) ? "" : current);
  }, [auth.status]);
  useEffect(() => {
    const failed = (event: Event) => setError(errorMessage((event as CustomEvent).detail));
    window.addEventListener("geod-state-storage-error", failed);
    return () => window.removeEventListener("geod-state-storage-error", failed);
  }, []);
  const hub=useAgentHub(auth,jobs)
  const {accountId,selected:mapConversationId}=hub
  const startupVisible = useStartupSplash(auth.ready && (loginRequired || (!!mapConversationId && accountId===auth.status.userId) || !!hub.error))
  const workspaceControlsVisible = !loginRequired && !startupVisible;
  const layout=useGeoDock(accountId,hub.directory,workspaceControlsVisible,hub)
  // Keep both sides alive during zoom, resize, tab switches and in-flight
  // turns. Only reviewed or visible chats need live GIS components.
  const owners=new Set([mapConversationId,...hub.runningIds])
  for(const group of layout.state.groups){
    for(const entry of group.tabOrder){
      const id=ownerId(entry)
      if(id && (entry===group.activeTabId || surface(entry)!=='conversation'))owners.add(id)
    }
  }
  // Completed turns move to the front of the sidebar. Moving a live DOM
  // host in WebView2 also drops its editor focus and scroll position, even
  // with a React key. Keep host order stable and let dock anchors place it.
  const desks=hub.chatRecords.filter(c=>owners.has(c.conversationId) && !c.archived)
    .sort((a,b)=>a.conversationId.localeCompare(b.conversationId))
  const livePlans=new Set(jobs.filter(job=>activeJobs.includes(job.jobId)).map(job=>job.planId))
  const runningByOwner=livePlans.size ? hub.available.flatMap(row=>{
    const chat=hub.chatRecords.find(c=>c.conversationId===row.id)
    const count=chat?chatPlanIds(chat).filter(id=>livePlans.has(id)).length:0
    return count?[{owner:row.id,title:row.title,count}]:[]
  }):[]
  useEffect(()=>{
    setSourceDraft(null)
    setSourceReviewConversationId(null)
    setRegisteredSource(null)
    setNotice("")
  },[accountId])
  const chrome = useTitlebarWidth();
  const setMainView = layout.show;
  useEffect(() => {
    const open = () => setBackgroundDialogOpen(true);
    window.addEventListener(BACKGROUND_OPEN, open);
    return () => window.removeEventListener(BACKGROUND_OPEN, open);
  }, []);
  useEffect(() => {
    const open = () => setLanguageDialogOpen(true);
    window.addEventListener(LANGUAGE_OPEN, open);
    return () => window.removeEventListener(LANGUAGE_OPEN, open);
  }, []);
  useEffect(() => {
    const open = (e:Event) => {
      const target=(e as CustomEvent).detail;
      if(target==="network")setNetworkDialogOpen(true);
      else setSettingsPage(target==="privacy"?"privacy":"general");
    };
    window.addEventListener(DESKTOP_SETTINGS_OPEN, open);
    return () => window.removeEventListener(DESKTOP_SETTINGS_OPEN, open);
  }, []);
  useEffect(()=>{const open=()=>setPaymentDialogOpen(true);window.addEventListener(PAYMENT_OPEN,open);return()=>window.removeEventListener(PAYMENT_OPEN,open);},[]);
  useEffect(() => {
    if (!desktopAvailable) return;
    let disposed = false;
    void api.desktopSettings().then(async settings => {
      if (disposed || !settings.updateConfigured || !settings.automaticUpdateChecks) return;
      const last = settings.lastUpdateCheck ? new Date(settings.lastUpdateCheck).getTime() : 0;
      if (Number.isFinite(last) && Date.now() - last < 24 * 60 * 60 * 1000) return;
      const update = await api.desktopUpdateCheck();
      if (!disposed) announceDesktopUpdate(update);
    }).catch(() => { /* Manual checks display actionable errors in application settings. */ });
    return () => { disposed = true; };
  }, []);
  useEffect(() => {
    const open = (event: Event) => setTiles3dConnections({ connectionId: (event as CustomEvent).detail?.connectionId });
    window.addEventListener(TILES3D_CONNECTION_OPEN, open);
    return () => window.removeEventListener(TILES3D_CONNECTION_OPEN, open);
  }, []);

  // One ledger snapshot serves all desks. A polling failure never overwrites
  // the error of a user-initiated command or another conversation's schedule.
  const [ledgerError,setLedgerError]=useState("")
  const [ledgerAt,setLedgerAt]=useState<number>()
  const ledgerOwner=useRef(accountId)
  ledgerOwner.current=accountId
  const refreshing=useRef<Promise<void>|null>(null)
  const refreshJobs=useCallback(()=>{
    if(!accountId || ledgerOwner.current!==accountId)return Promise.resolve()
    if(!refreshing.current){
      const request=Promise.all([api.jobsList(),api.jobsActive()]).then(([list,active])=>{
        if(refreshing.current!==request||ledgerOwner.current!==accountId)return
        setJobs(list);setActiveJobs(active);setLedgerAt(Date.now());setLedgerError("")
      }).catch(cause=>{
        if(refreshing.current===request && ledgerOwner.current===accountId)setLedgerError(errorMessage(cause))
      }).finally(()=>{if(refreshing.current===request)refreshing.current=null})
      refreshing.current=request
    }
    return refreshing.current
  },[accountId])

  useEffect(() => {
    document.documentElement.dataset.theme = theme;
    document.documentElement.style.colorScheme = theme;
    localStorage.setItem("geod-agent-theme", theme);
  }, [theme]);

  useEffect(() => {
    refreshing.current=null
    setTaskNotice(null);setLedgerAt(undefined);setLedgerError("");setJobs([]);setActiveJobs([])
    if (!desktopAvailable || !accountId) return
    void refreshJobs()
    const timer=window.setInterval(()=>void refreshJobs(),5000)
    return ()=>window.clearInterval(timer)
  },[accountId,refreshJobs])

  const [taskNotice,setTaskNotice]=useState<(LocalTaskNotice & {accountId:string})|null>(null)
  const taskNotices=useMemo(()=>{
    if(!accountId||ledgerError||!ledgerAt)return []
    const titles=new Map(hub.available.map(row=>[row.id,row.title]))
    return localTaskNotices(hub.chatRecords.filter(c=>titles.has(c.conversationId)).map(c=>({
      owner:c.conversationId,title:titles.get(c.conversationId)!,plans:chatPlanIds(c)
    })),jobs,mapConversationId)
  },[jobs,hub.available,hub.chatRecords,mapConversationId,ledgerError,ledgerAt,accountId])
  const openNoticeTask=(item:LocalTaskNotice)=>{
    if(!accountId||!taskNotices.some(n=>n.owner===item.owner&&n.jobId===item.jobId&&n.planId===item.planId))return
    layout.openThread(item.owner)
    layout.show("tasks",undefined,item.owner)
    setTaskNotice({...item,accountId})
  }
  const windowControls = desktopAvailable && <div className="window-controls">
    <UiTooltip content={t("最小化")} side="bottom"><button type="button" aria-label={t("最小化")} onClick={() => void getCurrentWindow().minimize()}><Minus size={16} /></button></UiTooltip>
    <UiTooltip content={t("最大化或还原")} side="bottom"><button type="button" aria-label={t("最大化或还原")} onClick={() => void getCurrentWindow().toggleMaximize()}><Square size={13} /></button></UiTooltip>
    <UiTooltip content={t("关闭窗口并留在托盘")} side="bottom"><button type="button" className="window-close" aria-label={t("关闭窗口并留在托盘")} onClick={() => void getCurrentWindow().close()}><X size={17} /></button></UiTooltip>
  </div>;

  return <DockContext.Provider value={layout}><div style={layout.style} className={`app-shell orca-shell${startupVisible ? " app-shell--starting" : ""}`}>
    {(!loginRequired || startupVisible) && <header className="app-header custom-titlebar" onMouseDown={handleTitlebarMouseDown}>
      <div className="brand"><img src={geodSymbol} alt="" /><strong>GeoD <span>Agent</span></strong></div>
      {workspaceControlsVisible && <SidebarToggle/>}
      <div ref={chrome.ref} className="header-right">
        {desktopAvailable&&workspaceControlsVisible&&<MessageCenter key={accountId} accountId={accountId} desktop={desktopAvailable} tasks={taskNotices} onOpenTask={openNoticeTask}/>}
        {!desktopAvailable && <UiTooltip content={t("浏览器仅用于界面预览，本机操作请使用桌面应用。")} side="bottom"><span className="preview-label">{t("界面预览")}</span></UiTooltip>}
        {windowControls}
      </div>
    </header>}
    {desktopAvailable && loginRequired && !startupVisible && <div className="login-window-drag-region" aria-hidden="true" onMouseDown={handleTitlebarMouseDown}/>}
    {desktopAvailable && loginRequired && !startupVisible && <div className="login-window-controls">{windowControls}</div>}
    {startupVisible && <StartupSplash/>}
    {loginRequired && <LoginScreen inert={startupVisible} theme={theme} onNetwork={() => setNetworkDialogOpen(true)} onLanguage={() => setLanguageDialogOpen(true)} onTheme={() => setTheme(current => current === "light" ? "dark" : "light")}><GeoDLogin auth={auth}/></LoginScreen>}
    <div hidden={loginRequired} inert={startupVisible} ref={layout.ref}
      data-compact={layout.compact} data-sidebar-visible={layout.sidebarVisible}
      data-sidebar-expanded={layout.overlay} data-resizing={layout.resizing}
      className="workspace ai-workspace resizable-workspace orca-workspace">
      <DockCanvas reservedWidth={chrome.width}/>
      {!loginRequired && !desks.length && hub.error && <section className="desk-restore-error" role="alert">
        <strong>{t("本机记录暂时无法打开")}</strong><p>{hub.error}</p>
        <button type="button" onClick={()=>window.location.reload()}>{t("重新加载")}</button>
      </section>}
      {accountId===auth.status.userId && desks.map(chat=><ConversationDesk key={JSON.stringify([accountId,chat.conversationId])}
        hub={hub} owner={chat.conversationId} auth={auth} jobs={jobs} activeJobs={activeJobs} refreshJobs={refreshJobs}
        theme={theme} registeredSource={registeredSource} openSources={(draft,origin)=>{
          setSourceDraft(draft??null);setSourceReviewConversationId(origin??null);setMainView("sources")
        }}
        openNetwork={()=>setNetworkDialogOpen(true)} openCache={()=>setCacheManagerOpen(true)}
        toggleTheme={()=>setTheme(current=>current==="light"?"dark":"light")}
        noticeTask={taskNotice?.accountId===accountId&&taskNotice?.owner===chat.conversationId?taskNotice:null}
        onNoticeHandled={target=>setTaskNotice(current=>current===target?null:current)}
        ledgerAt={ledgerAt} ledgerError={ledgerError} globalError={error} clearGlobalError={()=>setError("")}
        globalNotice={chat.conversationId===mapConversationId?notice:""} clearGlobalNotice={()=>setNotice("")}
      />)}
      <GeoPane tab="sources"><SourcePage key={accountId} active={layout.visible("sources")} draft={sourceDraft} reviewing={!!sourceReviewConversationId} onOpenConnections={poiProvider => setTiles3dConnections({poiProvider})} onUseSource={id=>{window.dispatchEvent(new CustomEvent('geod:vector-source-chosen',{detail:{id,conversationId:mapConversationId}}));setMainView('conversation');}} onReturn={() => { setMainView("conversation"); setSourceDraft(null); setSourceReviewConversationId(null); }} onSaved={saved => {
        if (sourceReviewConversationId) {
          layout.openThread(sourceReviewConversationId);
          setRegisteredSource({ eventId: crypto.randomUUID(), conversationId: sourceReviewConversationId, sourceId: saved.id, displayName: saved.displayName });
          setSourceDraft(null); setSourceReviewConversationId(null);
        }
        setNotice(`已登记图源：${saved.displayName}。`);
      }} /></GeoPane>
      <GeoPane tab="models"><AIChannelsPage key={accountId} beforeClose={layout.beforeChannelClose} active={layout.visible("models")} accountId={accountId} conversationId={mapConversationId||undefined} onReturn={() => setMainView("conversation")}/>
      </GeoPane>
      <SidebarResize/>
      {layout.overlay && <button type="button" className="workspace-nav-scrim" aria-label={t("收起会话列表")} onClick={() => layout.setOverlay(false)}/>}
    </div>
    {workspaceControlsVisible && <>
      <DockStatus jobs={runningByOwner} failure={ledgerError} retry={()=>void refreshJobs()}/>
      <CommandPalette dark={theme==="dark"} onSettings={openSettings} onTheme={()=>setTheme(theme==="dark"?"light":"dark")}/>
    </>}
    {cacheManagerOpen && <CacheManager onClose={() => setCacheManagerOpen(false)}/>}
    {backgroundDialogOpen && <BackgroundDialog onClose={() => setBackgroundDialogOpen(false)}/>}
    <LanguageDialog open={languageDialogOpen} onOpenChange={setLanguageDialogOpen}/>
    {settingsPage && !cacheManagerOpen && !backgroundDialogOpen && !languageDialogOpen && !networkDialogOpen &&
      <DesktopSettingsDialog key={accountId} onClose={()=>setSettingsPage(null)} page={settingsPage}
        conversationId={mapConversationId} onPage={openSettings} privacy={{download:hub.downloadTelemetry,activity:hub.activityTelemetry}}/>}
    {paymentDialogOpen&&<PaymentDialog key={accountId??'signed-out'} accountId={accountId} onClose={()=>setPaymentDialogOpen(false)} onOpenChannels={()=>{setPaymentDialogOpen(false);setMainView('models');}}/>}
    {tiles3dConnections && <Tiles3dConnections initialConnectionId={tiles3dConnections.connectionId} initialPoiProvider={tiles3dConnections.poiProvider} onClose={() => setTiles3dConnections(null)}/>}
    {networkDialogOpen && <NetworkDialog onClose={() => setNetworkDialogOpen(false)} onSaved={status => setNotice(`网络连接方式已更新：${status.source}。`)} />}
  </div></DockContext.Provider>;
}

type DeskProps={
  hub:AgentHub
  auth:ReturnType<typeof useGeoDAuth>
  owner:string
  jobs:Job[]
  activeJobs:string[]
  refreshJobs:()=>Promise<void>
  theme:"light"|"dark"
  registeredSource:{eventId:string;conversationId:string;sourceId:string;displayName:string}|null
  openSources:(draft?:SourceRegistrationDraft,origin?:string)=>void
  openNetwork:()=>void
  openCache:()=>void
  toggleTheme:()=>void
  noticeTask:LocalTaskNotice|null
  onNoticeHandled:(target:LocalTaskNotice)=>void
  ledgerAt?:number
  ledgerError:string
  globalError:string
  clearGlobalError:()=>void
  globalNotice:string
  clearGlobalNotice:()=>void
}

// This subtree is keyed by account and conversation, never by the split's
// position. Moving a tab cannot transfer a map, task poller or approval.
function ConversationDesk({hub,auth,owner:mapConversationId,jobs,activeJobs,refreshJobs,theme,
  registeredSource,openSources,openNetwork,openCache,toggleTheme,ledgerAt,ledgerError,globalError,clearGlobalError,
  globalNotice,clearGlobalNotice,noticeTask,onNoticeHandled}:DeskProps){
  const layout=useDock()
  const { accountId, backgroundJobs:taskSnapshots, selectedRef }=hub
  const mainView:AgentMainView=layout.active
  const showTasks=useCallback(()=>{
    if(selectedRef.current===mapConversationId)layout.show('tasks',undefined,mapConversationId)
  },[layout.show,mapConversationId,selectedRef])
  // This desk is keyed by account + conversation. An attachment is viewable
  // before planning, and must never borrow another plan's grid or preview.
  const [attachedRange, setAttachedRange] = useState<BoundaryImport | null>(null);
  const [preferRange, setPreferRange] = useState(false);
  const revealMap=()=>{
    if(selectedRef.current===mapConversationId)layout.show('map',undefined,mapConversationId)
  }
  const [plan, setPlan] = useState<StoredPlan | null>(null);
  const [conversationPlanIds, setConversationPlanIds] = useState<string[]>([]);
  const [conversationPlans, setConversationPlans] = useState<StoredPlan[]>([]);
  const [scheduledPlans,setScheduledPlans]=useState<StoredPlan[]>([]);
  const [scheduleTemplateIds,setScheduleTemplateIds]=useState<string[]>([]);
  const [scheduleTitles,setScheduleTitles]=useState<Record<string,string>>({});
  const [job, setJob] = useState<Job | null>(null);
  const [events, setEvents] = useState<JobEvent[]>([]);
  const [taskFocusIds, setTaskFocusIds] = useState<string[]>([]);
  const [workspaceState, setWorkspaceState] = useState<{ conversationId: string; directory: string | null; permission: WorkspaceSettings["permission"] | null } | null>(null);
  const [working, setWorking] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  useEffect(() => {
    const focus = (event: Event) => {
      const detail = (event as CustomEvent).detail;
      if (detail?.conversationId !== mapConversationId || detail.reveal === false) return;
      setTaskFocusIds([]); showTasks();
    };
    window.addEventListener(DATA_DOWNLOAD_FOCUS, focus);
    return () => window.removeEventListener(DATA_DOWNLOAD_FOCUS, focus);
  }, [mapConversationId, showTasks]);
  useEffect(() => {
    const focus = (event: Event) => {
      if ((event as CustomEvent).detail?.conversationId !== mapConversationId) return;
      setTaskFocusIds([]); showTasks();
    };
    window.addEventListener(BACKGROUND_COMMAND_FOCUS, focus);
    window.addEventListener(AGENT_TASK_FOCUS, focus);
    return () => { window.removeEventListener(BACKGROUND_COMMAND_FOCUS, focus); window.removeEventListener(AGENT_TASK_FOCUS, focus); };
  }, [mapConversationId, showTasks]);
  useEffect(() => {
    const focus = () => {
      if (!consumeScheduleFocus(mapConversationId)) return;
      setTaskFocusIds([]); showTasks();
    };
    window.addEventListener(SCHEDULE_FOCUS, focus); focus();
    return () => window.removeEventListener(SCHEDULE_FOCUS, focus);
  }, [mapConversationId, mainView, showTasks]);
  const busy = useRef(false);
  const eventSeq = useRef(0);
  const conversationChoice = useRef(0);
  const selectedPlanId = useRef(plan?.planId);
  selectedPlanId.current = plan?.planId;
  const taskScope = useRef({ accountId, conversationId: mapConversationId });
  taskScope.current = { accountId, conversationId: mapConversationId };
  const discarded = useDiscardedPlans(accountId, mapConversationId);
  const imageryRecords = useImageryTaskRecords(accountId,mapConversationId);
  const presentations = usePlanPresentations(accountId, mapConversationId);
  const [scheduleError,setScheduleError]=useState("")
  const [schedulesReadAt,setSchedulesReadAt]=useState<number>()
  const [restoringPlans,setRestoringPlans]=useState(false)
  const [planReadError,setPlanReadError]=useState("")
  const [jobReadError,setJobReadError]=useState("")
  const [readRevision,requestRead]=useState(0)
  useEffect(()=>{
    if(!desktopAvailable||!accountId||!mapConversationId)return
    let disposed=false,loading=false
    async function load() {
      if(loading)return
      loading=true
      try {
        const [runs,schedules]=await Promise.all([api.schedulesRuns(mapConversationId),api.schedulesList(mapConversationId)])
        const ids=[...new Set(runs.map(run=>run.planId).filter((id):id is string=>!!id))]
        const plans=await Promise.all(ids.map(id=>api.plansGet(id)))
        if(disposed)return
        setScheduleTemplateIds(schedules.map(s=>s.templatePlanId).filter((id):id is string=>!!id))
        setScheduledPlans(plans.filter((plan):plan is StoredPlan=>!!plan))
        setScheduleTitles(Object.fromEntries(runs.filter(run=>run.planId).map(run=>[
          run.planId!, (schedules.find(schedule=>schedule.scheduleId===run.scheduleId)?.name??'定时影像')+
            ' · '+new Date(run.scheduledAt).toLocaleDateString(getLocale())
        ])))
        setScheduleError("");setSchedulesReadAt(Date.now())
      } catch(cause) {
        if(!disposed)setScheduleError(errorMessage(cause))
      } finally {loading=false}
    }
    void load()
    const timer=window.setInterval(()=>void load(),5000)
    return ()=>{disposed=true;window.clearInterval(timer)}
  },[accountId,mapConversationId,readRevision])
  useEffect(() => { setTaskFocusIds([]); }, [accountId, mapConversationId]);
  useEffect(()=>{
    const chat=hub.chatRecordsRef.current.find(c=>c.conversationId===mapConversationId)
    if(chat)void selectConversationPlan(chatPlanIds(chat),mapConversationId)
    return ()=>{conversationChoice.current++}
  },[accountId,mapConversationId])
  useEffect(() => {
    if (!job || !desktopAvailable) {setJobReadError("");return;}
    let stopped = false;
    let polling = false;
    async function refresh() {
      if (polling) return;
      polling = true;
      try {
        const [fresh, freshEvents] = await Promise.all([api.jobsGet(job!.jobId), api.jobsEvents(job!.jobId, eventSeq.current)]);
        if (stopped || !fresh) return;
        setJob(fresh);
        if (freshEvents.length) {
          eventSeq.current = freshEvents.at(-1)!.seq;
          setEvents(current => [...current, ...freshEvents].slice(-500));
        }
        if(!stopped)setJobReadError("");
      } catch (cause) { if (!stopped) setJobReadError(errorMessage(cause)); }
      finally { polling = false; }
    }
    void refresh();
    const timer = window.setInterval(() => void refresh(), 1800);
    return () => { stopped = true; window.clearInterval(timer); };
  }, [job?.jobId, readRevision]);

  async function taskAction(action: TaskAction, ids: string[]) {
    if (busy.current) throw new Error("正在处理任务，请稍候。");
    const account = accountId, conversation = mapConversationId;
    if (!account || !conversation) throw new Error("请先登录并选择会话。");
    const targets = [...new Set(ids)].map(id => allPlans.find(item => item.planId === id));
    if (!targets.length || targets.some(item => !item)) throw new Error("计划不属于当前会话，请刷新任务列表。");
    busy.current = true; setWorking(true); setError("");
    const currentScope = () => taskScope.current.accountId === account && taskScope.current.conversationId === conversation;
    try {
      if(action==='discard'){const runs=await api.schedulesRuns(conversation);for(const run of runs.filter(run=>run.planId&&ids.includes(run.planId)&&!run.jobId&&!['succeeded','failed','cancelled'].includes(run.state)))await api.schedulesCancelRun(run.runId);}
      const result = await runTaskBatch(api, localStateStore, account, conversation, targets as StoredPlan[], action,
        workspaceState?.conversationId === conversation && workspaceState.permission === "fullAccess");
      await flushLocalState();
      await refreshJobs();
      const refreshedPlans = action === "start" ? await Promise.all(result.succeeded.map(item => api.plansGet(item.planId))) : [];
      if (currentScope()) {
        const refreshed = new Map(refreshedPlans.filter((item): item is StoredPlan => item !== null).map(item => [item.planId, item]));
        if (refreshed.size) {
          setConversationPlans(current => current.map(item => refreshed.get(item.planId) ?? item));
          setScheduledPlans(current => current.map(item => refreshed.get(item.planId) ?? item));
          setPlan(current => current ? refreshed.get(current.planId) ?? current : current);
        }
        const updated = result.succeeded.find(item => item.planId === selectedPlanId.current);
        if (updated?.job) { setJob(updated.job); setEvents([]); eventSeq.current = 0; }
        if(action==='clean'&&result.succeeded.some(item=>item.planId===selectedPlanId.current)){setPlan(null);setJob(null);setEvents([]);}
        const labels = { start: "已启动", discard: "已丢弃", cancel: "已请求取消", restore: "已恢复计划", clean:"已清理任务记录，成果文件保留" };
        // The single inspector already shows live state. A retained "started"
        // banner would be stale as soon as the job finishes or pauses.
        if (action === "start" && targets.length === 1 && updated?.job) setNotice("");
        else if (result.succeeded.length) setNotice(`${labels[action]} ${result.succeeded.length} 项${action === "cancel" ? "，后台将在当前瓦片请求结束后停止。" : "。"}`);
      }
      if (result.failed.length) throw new Error(result.failed.map(item => `${presentations[item.planId]?.title ?? conversationPlans.find(plan => plan.planId === item.planId)?.plan.sourceName ?? "计划"}：${item.message}`).join("\n"));
    } catch (cause) { if (currentScope()) setError(errorMessage(cause)); throw cause; }
    finally { busy.current = false; setWorking(false); }
  }
  const startJob = (stored: StoredPlan) => {
    const current = allPlans.find(item=>item.planId === stored.planId);
    if (current?.plan.planHash !== stored.plan.planHash) {
      const message = t("计划已变更，请重新核对");
      setError(message);
      return Promise.reject(new Error(message));
    }
    return taskAction("start", [stored.planId]);
  };
  const discardPlan = (stored: StoredPlan) => taskAction("discard", [stored.planId]);

  async function selectJob(item: Job) {
    setPreferRange(false);
    setTaskFocusIds(current => current.includes(item.planId) ? current : []);
    const choice = ++conversationChoice.current;
    setRestoringPlans(true);setPlanReadError("");
    eventSeq.current = 0;
    setPlan(conversationPlans.find(stored => stored.planId === item.planId) ?? null);
    setError(""); setNotice(""); setEvents([]); setJob(item);
    try {
      const stored = await api.plansGet(item.planId);
      if (choice === conversationChoice.current && stored) setPlan(stored);
    } catch (cause) { if (choice === conversationChoice.current) setPlanReadError(errorMessage(cause)); }
    finally {if(choice===conversationChoice.current)setRestoringPlans(false)}
  }

  function selectTask(task: QueueTask, reveal=true) {
    setPreferRange(false);
    if(reveal)showTasks();
    if (selectedPlanId.current === task.stored.planId) return;
    ++conversationChoice.current;
    setRestoringPlans(false);setPlanReadError("");
    eventSeq.current = 0;
    setPlan(task.stored); setJob(task.job); setEvents([]); setError(""); setNotice("");
  }
  async function openScheduleRun(run:ScheduleRun){if(!run.planId)return;const scope=taskScope.current;const [stored,existing]=await Promise.all([api.plansGet(run.planId),api.jobsForPlan(run.planId)]);if(!stored||taskScope.current.conversationId!==scope.conversationId||taskScope.current.accountId!==scope.accountId)return;selectTask({stored,job:existing,state:'pending',title:scheduleTitles[run.planId]??'定时影像'} as QueueTask);}

  function openTaskGroup(planIds: string[]) {
    const target = taskGroupTarget(tasks, planIds, selectedPlanId.current);
    if (!target) return;
    setTaskFocusIds(planIds.filter(id => conversationPlanIds.includes(id)));
    selectTask(target);
  }

  async function selectConversationPlan(planIds: string[], conversationId: string) {
    if(conversationId!==mapConversationId)return;
    const choice = ++conversationChoice.current;
    setPlanReadError("");
    setConversationPlanIds(planIds);
    setConversationPlans([]);
    setTaskFocusIds([]);
    const planId = planIds.at(-1);
    eventSeq.current = 0;
    setPlan(null); setJob(null); setEvents([]); setNotice(""); setError("");
    if (!planId) {setRestoringPlans(false);return;}
    setRestoringPlans(true);
    try {
      const [storedPlans, existingJob] = await Promise.all([Promise.all(planIds.map(id => api.plansGet(id))), api.jobsForPlan(planId)]);
      if (choice !== conversationChoice.current) return;
      setConversationPlans(storedPlans.filter((item): item is StoredPlan => !!item));
      setPlan(storedPlans.at(-1) ?? null);
      setJob(existingJob);
      void refreshJobs();
    } catch (cause) { if (choice === conversationChoice.current) setPlanReadError(errorMessage(cause)); }
    finally { if(choice === conversationChoice.current)setRestoringPlans(false); }
  }

  async function cancelJob() {
    if (!job) return;
    try { await taskAction("cancel", [job.planId]); } catch { /* taskAction exposes the actual failure. */ }
  }

  async function pauseJob() {
    if (!job || busy.current) return;
    const selected = job;
    busy.current = true; setWorking(true); setError("");
    try {
      const paused = await api.jobsPause(selected.jobId);
      if (selectedPlanId.current === selected.planId) {
        setJob(paused);
        setNotice("已请求暂停；当前瓦片完成后保存检查点，再停止下载。");
      }
      await refreshJobs();
    } catch (cause) { setError(errorMessage(cause)); }
    finally { busy.current = false; setWorking(false); }
  }

  async function resumeJob() {
    if (!job || busy.current) return;
    const selected = job;
    const wasVerifying = job.state === "verifying";
    busy.current = true; setWorking(true); setError("");
    try {
      const resumed = await api.jobsResume(selected.jobId);
      if (selectedPlanId.current === selected.planId) {
        setJob(resumed);
        setNotice(wasVerifying ? resumed.state === "completed" ? "本机成果重新核验通过，作业已完成。" : resumed.state === "partial" ? "本机成果已核验，但仍有缺失瓦片；请查看成果清单。" : "成果核验未通过，请查看作业错误并检查输出文件。" : "已恢复作业；本机会核验瓦片检查点并只补取缺失瓦片。");
      }
      await refreshJobs();
    } catch (cause) { setError(errorMessage(cause)); }
    finally { busy.current = false; setWorking(false); }
  }

  const allPlans=[...new Map([...conversationPlans,...scheduledPlans,...imageryRecords.records.map(r=>r.stored)].map(plan=>[plan.planId,plan])).values()];
  const allPlanIds=allPlans.map(plan=>plan.planId);
  const conversationJobs = jobs.filter(item => allPlanIds.includes(item.planId));
  const queueJobs = job ? [...conversationJobs, job] : conversationJobs;
  const queue = buildTaskQueue(allPlans, queueJobs, activeJobs, discarded, taskSnapshots).map(task => ({ ...task, title: presentations[task.stored.planId]?.title ?? scheduleTitles[task.stored.planId] ?? task.stored.plan.sourceName, ...(scheduleTemplateIds.includes(task.stored.planId)&&!task.job?{state: 'scheduled'}:{}), ...(()=>{const record=imageryRecords.records.find(r=>r.stored.planId===task.stored.planId);return record&&record.recordState!=='visible'?{state:record.recordState}:{};})() }));
  // The native worker can start a plan while its review is already on screen.
  // Resolve against the ledger so a paused/running row can never keep an old Start action.
  const currentTask = queue.find(row=>row.stored.planId===plan?.planId);
  const ledgerJob = currentTask?.job;
  const displayJob = ledgerJob && job && ledgerJob.jobId === job.jobId && ledgerJob.planHash === job.planHash
    && ledgerJob.version >= job.version ? ledgerJob : job;
  const result = useInspectedArtifacts(displayJob,readRevision);
  const manifest = result.manifest ?? null, preview = result.preview ?? null;
  const progress = selectedTileProgress(displayJob, events, plan?.plan.totalTiles ?? 0,
    displayJob ? taskSnapshots[displayJob.jobId] : undefined, manifest?.quality.missingTiles);
  const tasks = queue.map(row => displayJob && row.job?.jobId === displayJob.jobId && row.stored.planId === displayJob.planId
    ? { ...row, completedTiles: progress.completedTiles } : row);
  useEffect(()=>{
    if(!noticeTask || noticeTask.owner!==mapConversationId || restoringPlans || !conversationPlanIds.length)return
    const target=tasks.find(row=>row.stored.planId===noticeTask.planId && row.job?.jobId===noticeTask.jobId)
    if(target){
      setTaskFocusIds([])
      selectTask(target,false)
    }else if(!planReadError){
      setNotice(t("这条任务记录已变化，请在当前会话核对最新状态。"))
    }
    onNoticeHandled(noticeTask)
  },[noticeTask,tasks,conversationPlanIds,mapConversationId,restoringPlans,planReadError,onNoticeHandled]);
  // A selected row must use the exact revision its Start action will submit.
  const visiblePlan = !job && currentTask ? currentTask.stored : plan;
  useEffect(()=>{
    if(!ledgerJob || (job && (ledgerJob.jobId===job.jobId || ledgerJob.version<=job.version)))return;
    eventSeq.current=0;
    setJob(ledgerJob);setEvents([]);
  },[ledgerJob,job])
  const inputRange = preferRange || !visiblePlan ? attachedRange : null;
  const mapCompletedTiles = displayJob ? progress.completedTiles ?? 0 : null;
  return <>
      <AgentPanel auth={auth} hub={hub} conversationId={mapConversationId} onOpenJob={item => { void selectJob(item); showTasks(); }}
        onMapRange={setAttachedRange} onMapRangeSelected={() => setPreferRange(true)}
        onWorkspaceChange={setWorkspaceState} registeredSource={registeredSource} onOpenSources={openSources}
        onToggleTheme={toggleTheme} mainView={mainView}
        onMainViewChange={view=>layout.show(view,undefined,mapConversationId)}
        theme={theme} onSelectConversation={(planIds, conversationId) => void selectConversationPlan(planIds, conversationId)}
        conversationTasks={tasks} onTaskGroupSelect={openTaskGroup} selectedJob={displayJob} onJobStarted={(started,originConversationId) => {
        if(taskScope.current.conversationId===originConversationId)void selectJob(started);
        void refreshJobs();
      }} onPlanned={(created,originConversationId, awaitingApproval) => {
        if(taskScope.current.conversationId!==originConversationId)return;
        setPreferRange(false);
        setTaskFocusIds([]);
        ++conversationChoice.current;
        setRestoringPlans(false);setPlanReadError("");
        setConversationPlans(current => current.some(item => item.planId === created.planId) ? current : [...current, created]);
        setConversationPlanIds(current => current.includes(created.planId) ? current : [...current, created.planId]);
        setPlan(created); setJob(null); setEvents([]); setError("");
        if (awaitingApproval) showTasks();
        else layout.preview(originConversationId);
        setNotice("Agent 已生成计划。执行方式按当前工作区权限处理。");
      }} />
      <GeoPane tab="map" owner={mapConversationId}><main className="map-column"><MapView
        key={mapConversationId} active={layout.visible("map",mapConversationId)} onOpenNetwork={openNetwork}
        conversationId={mapConversationId} inputName={inputRange?.name}
        bounds={inputRange?.bounds ?? visiblePlan?.plan.spec.bounds ?? null}
        boundary={inputRange?.geometry ?? visiblePlan?.plan.spec.boundary ?? null}
        tileGrids={inputRange ? emptyTileGrids : visiblePlan?.plan.tileGrids ?? emptyTileGrids}
        completedTiles={inputRange ? null : mapCompletedTiles} preview={inputRange ? null : preview}
        missingTiles={inputRange ? 0 : manifest?.quality.missingTiles ?? 0} theme={theme} /><DataPreviewHost key={`data-${mapConversationId}`} conversationId={mapConversationId} onShowMap={revealMap}/></main></GeoPane>
      <GeoPane tab="tasks" owner={mapConversationId}><aside className="right-panel task-panel panel-scroll" aria-label={t("任务与成果")}>
        <TaskPanel key={mapConversationId} conversationId={mapConversationId}
          active={layout.visible("tasks",mapConversationId)}
          inspectionError={result.inspectionError} previewError={result.previewError} onPreview={preview ? () => {setPreferRange(false);revealMap();} : undefined}
          reading={desktopAvailable && (!!(ledgerJob && !job) || restoringPlans || !ledgerAt || !imageryRecords.readAt || !schedulesReadAt)}
          readAt={ledgerAt && imageryRecords.readAt && schedulesReadAt ? Math.min(ledgerAt,imageryRecords.readAt,schedulesReadAt) : undefined}
          readError={[planReadError,imageryRecords.error,ledgerError,scheduleError,jobReadError].filter(Boolean).join(" · ")}
          onInspect={task=>selectTask(task,false)} onOpenScheduleRun={run=>void openScheduleRun(run).catch(cause=>setError(errorMessage(cause)))} tasks={tasks} focusPlanIds={taskFocusIds} onClearTaskFocus={() => setTaskFocusIds([])} onTaskSelect={selectTask} onTaskAction={taskAction} onStart={startJob} onDiscard={discardPlan} permission={workspaceState?.conversationId === mapConversationId ? workspaceState.permission : null} plan={visiblePlan} job={displayJob} progress={progress} events={events} manifest={manifest} jobs={conversationJobs} activeJobs={activeJobs.filter(id=>conversationJobs.some(j=>j.jobId===id))} working={working} error={error||globalError} notice={notice||globalNotice}
          onClose={() => layout.close("tasks",mapConversationId)} onClearError={() => error ? setError("") : clearGlobalError()} onClearNotice={() => {setNotice("");clearGlobalNotice()}}
          onOpenNetwork={openNetwork} onManageCache={openCache} onRefresh={() => {requestRead(n=>n+1); imageryRecords.refresh(); void refreshJobs()
            if(planReadError){if(job)void selectJob(job);else void selectConversationPlan(conversationPlanIds,mapConversationId)}}}
          onSelect={item => void selectJob(item)} onResume={() => void resumeJob()} onPause={() => void pauseJob()} onCancel={() => void cancelJob()} />
      </aside></GeoPane>
  </>
}
