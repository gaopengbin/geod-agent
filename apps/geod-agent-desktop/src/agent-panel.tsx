import { useLayoutEffect as useDockLayoutEffect } from "react";
import { useDock, GeoPane } from "./orca/dock-context";
import { threadTab } from "./orca/thread-strip";
import { NavigationRail, SidebarFooter, WorkspaceHeading } from "./orca/workbench";
import type { DockTab } from "./orca/dock-model";
import { getLocale, t, localize, replyLanguageInstruction } from "./i18n";
import {continueTaskContext} from './continue-task';
import {inheritedImageryCrs,resolvedRevisionQuestions,revisionCrsForQuestions} from './imagery-revision';
// i18n: presentation strings migrated
import { localStateStore, flushLocalState } from "./local-state";
import { TILES3D_CONNECTION_ID, tiles3dConnectionTools, executeTiles3dConnectionTool, openTiles3dConnection } from "./data-connection-tools";
import { IMAGERY_RECOVERY_PLANNED, planImageryRecovery, type ImageryRecoveryPlan } from "./imagery-recovery";
import { executeDataScheduleTool, dataScheduleTools, executeCacheTool, cacheTools } from "./maintenance-tools";
import { useEffect, useMemo, useRef, useState, useSyncExternalStore, type ClipboardEvent } from "react";
import { ConversationSessions, conversationSessionSeed } from "./conversation-sessions";
import { useConversationState } from "./use-conversation-session";
import { motion, useReducedMotion } from "motion/react";
import * as Dialog from "@radix-ui/react-dialog";
import { Bot, ChevronDown, CircleAlert, DotsThree, File, Folder, FolderOpen, MapTrifold, PencilSimple, Plus, ShieldAlert, ShieldCheck, Trash, X } from "./icons";
import { open, save as saveFileDialog } from "@tauri-apps/plugin-dialog";
import { invoke } from "@tauri-apps/api/core";
import { ConversationRow, ConversationHistory, ConversationEditor, type ConversationAction } from "./conversation-manager";
import { conversationTitle as displayTitle, conversationActivity, orderedConversations, exportConversation, importConversation, canReuseEmptyConversation } from "./conversation-history";
import { Button } from "@/components/motion/button/base";
import { UiTooltip } from "./ui-tooltip";
import { PromptInput } from "@/components/agents/prompt-input";
import { MorphPopover, MorphPopoverContent, MorphPopoverTrigger } from "@/components/motion/popover-morph";
import { ContextWindow } from "./context-window";
import { MessageQueue } from "./message-queue";
import { inactiveInterrupt, queuedRequestId,queueLocked,editQueuedInput,receiptQueuedInputs,readyQueuedInput } from "./queued-inputs";
import { useAccountQuota, AccountMenu } from "./account-menu";
import type { GeoDAuth } from "./geod-auth";
import { useAIModels, modelValue,availableAIChannels,SPONSORED_CHANNELS_VISIBLE } from "./ai-channels";
import {ModelMigrationNotice} from './model-migration-notice';
import {vectorSourcePrompt}from './vector-source-catalog';
import { useDownloadTelemetry } from "./use-download-telemetry";
import {DownloadConsentNotice}from './download-consent-notice';
import { useActivityTelemetry } from "./use-activity-telemetry";
import { ChatTranscript } from "./chat-ui";
import {recordGenerationTokenUsage,type TurnTokenUsage} from './turn-token-usage';
import { ExtensionStorePage } from "./extension-store";
import { SchedulesPage } from "./schedules-page";
import { requestScheduleFocus } from "./schedule-navigation";
import { api, desktopAvailable, errorMessage, type AgentMessage, type AgentToolCall, type BoundaryImport, type DataInputRequest, type DataConnectionDraft, type DataConnectionResult, type Generation, type Job, type ModelUsage, type OnlineSkillCandidate, type RegistryMcpItem, type SkillSourceCandidate, type SourceRegistrationDraft, type StoredPlan, type WorkspaceSettings } from "./api";
import { crsFromAnswers, exportCrsQuestions, humanCrsIntent, isExportPlan, resolveExportCrs } from "./export-crs";
import {hasReusableCrsQuestion,knownCrsChoice,preservedTaskCrsChoice,requestCrsIntent,reuseCrsQuestions} from './export-crs-input';
import {ensureExportRuntime} from "./runtime-compatibility";
import {crsQuestionConflict,CrsQuestionConflict} from './crs-option-validation';
import {nativeToolExecutionId} from './tool-execution-id';
import {listen} from "@tauri-apps/api/event";
import {GisInstallCard} from "./gis-install-card";
import {GisInstallFlow,type GisInstallRequest} from "./gis-install-flow";
import {GisDependencyGate,gisRequirement,missingGisDependency,type GisRequirement} from "./gis-dependencies";
import type {GisInstallProgress} from "./api";
import {runtimeCompatibilityFailure, runtimeUpdateError} from "./app-error";
import { sourceRegistrationDraft, toolDisplay, userProvidedUrl, workspacePermissionContext } from "./agent-workflow";
import { configureSource, sourceCredentialRecovery, sourceCredentialPreflight } from "./source-configuration";
import { artifactResultForModel, modelMessagesWithoutArtifactPaths } from "./model-artifacts";
import {aiScheduleTools,executeAiScheduleTool,AI_SCHEDULE_ID} from "./ai-schedule-tools";
import { backgroundCommandTools, executeBackgroundCommandTool, BACKGROUND_COMMAND_ID } from "./background-command-tools";
import { memoryTools, executeMemoryTool, MEMORY_ID } from "./agent-memory";
import {agentTaskTools,executeAgentTaskTool,AGENT_TASK_ID} from "./agent-task-tools";
import { discoverExtensions } from "./extension-discovery";
import type { LocalAction } from "./orca/native-chat/composer/slash-commands";
import type { PromptModel } from "./components/agents/prompt-input";
import { boundedContext, compactEarlierTurns, contextWindowUsage, MAX_CONTEXT_CHARS } from "./conversation-context";
import { SOURCE_CREATOR_ID, skillDiscoveryText } from "./builtin-skills";
import { displayPath } from "./path-display";
import { runCodexTurn, type CodexEvent, type CodexTokenUsage } from "./codex-client";
import { reduceCodexItems } from "./codex-items";
import {completeCodexReply,orphanedReplyTurn,recoverCodexReply} from './codex-final-reply';
import { CodexRequestCard, type CodexRequest } from "./codex-request";
import { inputQuestions, validatedInputReply, UserInputGate } from "./user-input";
import {answeredCrsChoice,reusableInputReply,userInputReplyText,detachedUserInput,isDetachedUserInput,inputOrigin,type UserInputDraft} from './user-input-records';
import {userApprovedMcpUrl,reconcileMcpProposals} from './mcp-onboarding';
import {resolveMcpTarget,prepareMcpConnection} from './mcp-connection';
import {repairSavedMcpHistory,knownSavedMcpAddress} from './mcp-history-repair';
import {turnOutcomeMessage,outputFailureCode,modelResponseIssue,orphanedReasoningTurn,recoverTurnOutcome} from './turn-outcome';
import {terminalTaskFeedback,needsTerminalFeedback} from './task-feedback';
import {prepareCodexConversation,conversationBusyFailure,confirmedCreditRejection,inspectCodexCheckpoint,transportRecovery,failedBeforeModel} from './codex-recovery';
import { McpRequestQueue } from "./mcp-request-queue";
import { backgroundHandoff, backgroundRunning, backgroundStateLabels, type BackgroundSnapshot } from "./background-jobs";
import { jobExecutionState, jobStatusFacts } from "./job-runtime";
import { startPlanJob } from "./job-start";
import { recoverPlanReferences, loadHistoryWorkspace, planRecoveryProblem, recoveryFailure, isPlanRecoveryNotice, type PlanRecoveryProblem } from "./plan-reference-recovery";
import { HistoryRecovery } from "./history-recovery";
import { waitForPlanApproval as waitForNativeApproval } from "./plan-approval";
import { useBackgroundJobs } from "./use-background-jobs";
import { TranscriptTaskGroup } from "./transcript-plan-card";
import { assertPlanAvailable, discardedPlans, setPlanDiscarded, withPlanTaskLock, type QueueTask } from "./task-queue";
import { defaultPlanTitle, inferPlanPresentations, planCardAnchors, savePlanPresentations } from "./plan-presentation";
import { usePlanPresentations } from "./use-plan-presentations";
import { DataInputPanel, vectorAccept, vectorFiles } from "./data-input-panel";
import { DATA_INPUT_ID, dataInputTools, executeDataInputTool } from "./data-input-tools";
import { attachBoundaryLookup, rangeSummary, saveBoundary } from "./boundary-tools";
import { compactPlan, planImagery } from "./imagery-planning";
import {PlanningConflicts,planningConflictKey,conflictQuestions,isPlanningOutputQuestion,type PlanningContext} from './planning-conflicts';
import type { BoundarySummary } from "./api";
import { BoundaryPicker } from "./boundary-picker";
import {ImageAttachments,imageFiles,imageAccept} from "./image-attachments";
import {DocumentAttachments,documentFiles,documentAccept,documentContext} from "./document-attachments";
import {DocumentPasswordDialog,type DocumentPasswordRequest} from "./document-password-dialog";
import {AudioSetupDialog,AudioTranscriptDialog,audioAccept,audioFiles} from "./audio-attachments";
import {AudioLines,Loader2,Settings} from "./icons";
import { NativeChatViewTabContext } from "./orca/native-chat/pane/ownership/native-chat-view-memory";
import * as WorkspaceMenu from "@radix-ui/react-dropdown-menu";
import { Globe2, MapPinned, FolderInput, Image as ImageIcon } from "lucide-react";
import {SqlConnectionDialog} from "./sql-connections";
import type {SqlConnectionDraft,SqlConnectionResult} from "./api";
import type {ImageAttachment,DocumentAttachment} from "./api";
import { receiveBoundarySelection } from "./boundary-selection";
import { scheduleTools, SCHEDULE_CONNECTOR_ID } from "./schedule-tools";
import { dataDownloadTools, DATA_DOWNLOAD_ID, executeDataDownloadTool } from "./data-download-tools";
import {dataDownloads} from './data-downloads';
import { accountChatStore, chatPlanIds, CHAT_LIST_KEY, clearPending, commitPending, deleteStoredConversation, importLegacyChats, LEGACY_IMPORT_MARKER, legacyChats, pendingBoundary, persistCompletedChat, readPending, restorePendingChats, savePending, type DisplayMessage, type ExtensionProposal, type SavedChat, type QueuedInput,type FollowupReceipt } from "./pending-generations";

const WORKSPACE_LIST_KEY = "geod-agent-workspace-list-0.1";
const ACTIVE_CHAT_KEY = "geod-agent-active-conversation-0.1";
interface WorkspaceListView { names: Record<string, string>; hidden: string[] }
const emptyWorkspaceList = (): WorkspaceListView => ({ names: {}, hidden: [] });
function restoreWorkspaceList(store: Pick<Storage, "getItem">): WorkspaceListView {
  try {
    const value = JSON.parse(store.getItem(WORKSPACE_LIST_KEY) ?? "null") as Partial<WorkspaceListView> | null;
    if (!value || typeof value !== "object") return emptyWorkspaceList();
    const names = Object.fromEntries(Object.entries(value.names ?? {}).filter(([path, name]) => path && typeof name === "string" && name.trim().length > 0 && name.length <= 64));
    const hidden = Array.isArray(value.hidden) ? value.hidden.filter((path): path is string => typeof path === "string" && path.length > 0) : [];
    return { names, hidden };
  } catch { return emptyWorkspaceList(); }
}
function restoreChats(store: Pick<Storage, "getItem" | "setItem">): SavedChat[] {
  try {
    const value = JSON.parse(store.getItem(CHAT_LIST_KEY) ?? "null") as SavedChat[];
    if (Array.isArray(value) && value.length && value.every(item => typeof item.conversationId === "string" && Array.isArray(item.messages) && Array.isArray(item.display))) return restorePendingChats(store, value);
  } catch { /* An invalid account index starts a new conversation. */ }
  return restorePendingChats(store, [{ conversationId: crypto.randomUUID(), messages: [], display: [], updatedAt: new Date().toISOString() }]);
}
function chatTitle(chat: SavedChat) { return displayTitle(chat,t("新对话")); }
function chatTime(chat: SavedChat, now: number) {
  const time = chat.updatedAt ? Date.parse(chat.updatedAt) : NaN;
  if (!Number.isFinite(time)) return "";
  const minutes = Math.max(0, Math.floor((now - time) / 60_000));
  if (minutes < 1) return t("刚刚");
  const relative = new Intl.RelativeTimeFormat(getLocale(), {numeric:"always"});
  if (minutes < 60) return relative.format(-minutes, "minute");
  if (minutes < 24 * 60) return relative.format(-Math.floor(minutes / 60), "hour");
  if (minutes < 7 * 24 * 60) return relative.format(-Math.floor(minutes / (24 * 60)), "day");
  return new Date(time).toLocaleDateString(getLocale(), { month: "numeric", day: "numeric" });
}
function workspaceName(directory: string) { return displayPath(directory).split(/[\\/]/).filter(Boolean).at(-1) || displayPath(directory) || "默认工作区"; }
function modelUserText(value: string, boundary: BoundaryImport | null) {
  const text = value.trim();
  if (!text) return "";
  const language = replyLanguageInstruction(text);
  return language + (boundary ? `${text}\n[本机当前选择范围：${boundary.name}；boundaryId: ${boundary.boundaryId ?? "未保存"}。WGS84 范围：${boundary.bounds.join(", ")}；共 ${boundary.polygonCount} 个面。仅当此范围符合当前请求时使用。boundaries_list 可读取其他已保存范围，多地区可合并或拆分规划；几何由本机处理，GeoTIFF 边界外透明。请先读取已配置图源。]` : text);
}
function stringArg(value: unknown) { return typeof value === "string" && value.length > 0 && value.length <= 100 ? value : null; }
export type AgentMainView = DockTab;
/** Account services and the chat index have a single writer. Each editor
 * below owns its own ConversationSession, local refs and async callbacks. */
export function useAgentHub(auth:GeoDAuth,ledgerJobs:Job[]) {
  const { status }=auth
  const [error,setError]=useState("")
  const [accountId, setAccountId] = useState<string | null>(null);
  const [backgroundNotice, setBackgroundNotice] = useState<BackgroundSnapshot | null>(null);
  const [chatRecords,setIndex]=useState<SavedChat[]>([])
  const chatRecordsRef=useRef(chatRecords)
  const identity=useRef<string|null>(null)
  const selectedRef=useRef("")
  function replaceIndex(next:SavedChat[]) {
    chatRecordsRef.current=next
    setIndex(next)
  }
  // Synchronous read-modify-write: one pane may finish a turn while the other
  // queues an input or creates a tab in the very same React batch.
  function setChatRecords(update:SavedChat[]|((prev:SavedChat[])=>SavedChat[])) {
    if (!accountId || identity.current!==accountId) return
    const current=chatRecordsRef.current
    const next=typeof update==="function"?update(current):update
    if(next===current)return
    replaceIndex(next)
    accountChatStore(localStateStore,accountId).setItem(CHAT_LIST_KEY,JSON.stringify(next))
  }
  const [historyOpen,setHistoryOpen]=useState(false);
  const [conversationEditor,setConversationEditor]=useState<{chat:SavedChat;mode:"rename"|"delete"}|null>(null);
  const [visibleConversations,setVisibleConversations]=useState<Record<string,number>>({});
  const [conversationId, setConversationId] = useState("");
  const sessions = useRef(new ConversationSessions()).current;
  const sessionRevision = useSyncExternalStore(sessions.subscribe,sessions.getRevision,sessions.getRevision);
  function selectOwner(id:string) {
    if(identity.current===accountId && chatRecordsRef.current.some(c=>c.conversationId===id && !c.archived)){
      selectedRef.current=id
      setConversationId(id)
    }
  }
  const runningIds = sessions.running(accountId??"").map(session=>session.conversationId);
  const accountPlanIds = new Set(chatRecords.flatMap(chatPlanIds));
  const backgroundIds = [...ledgerJobs.filter(job => accountPlanIds.has(job.planId)).map(job => job.jobId), ...chatRecords.flatMap(chat => chat.display.flatMap(item => item.backgroundJob ? [item.backgroundJob.jobId] : []))];
  const backgroundJobs = useBackgroundJobs(accountId, backgroundIds, setBackgroundNotice);
  const downloadTelemetry = useDownloadTelemetry(accountId, backgroundJobs);
  const activityTelemetry = useActivityTelemetry(accountId);
  useEffect(() => setBackgroundNotice(null), [accountId]);
  useEffect(() => {
    if (!backgroundNotice) return;
    const timer = window.setTimeout(() => setBackgroundNotice(null), 8000);
    return () => window.clearTimeout(timer);
  }, [backgroundNotice]);
  const [defaultWorkspaceDirectory, setDefaultWorkspaceDirectory] = useState("");
  const sidebarScroll=useRef(0);
  const [closedGroups, setClosedGroups] = useState<string[]>([]);
  const [workspaceList, setWorkspaceList] = useState<WorkspaceListView>(emptyWorkspaceList);
  const [workspaceMenu, setWorkspaceMenu] = useState<string | null>(null);
  const [renameDirectory, setRenameDirectory] = useState<string | null>(null);
  const [renameDraft, setRenameDraft] = useState("");
  const [removeDirectory, setRemoveDirectory] = useState<string | null>(null);
  const [accountMenuOpen, setAccountMenuOpen] = useState(false);
  const [codexAvailable, setCodexAvailable] = useState(false);
  const [clock, setClock] = useState(() => Date.now());
  const [legacyImportReady, setLegacyImportReady] = useState(false);
  const [usage, setUsage] = useState<ModelUsage | null>(null);
  const quota=useAccountQuota(status.state==="connected", status.userId, accountMenuOpen, usage);
  const [creatingConversation,setCreatingConversation]=useState(false);
  const creatingConversationRef=useRef(false);
  useEffect(() => {
    if (!desktopAvailable) return;
    void api.codexAvailable().then(value => setCodexAvailable(value.available)).catch(() => setCodexAvailable(false));
  }, []);
  useEffect(() => { if (status.state === "connected") void api.agentUsage().then(setUsage).catch(cause => setError(errorMessage(cause))); }, [status.state]);
  useEffect(() => {
    if (!desktopAvailable || !accountMenuOpen || status.state !== "connected") return;
    let cancelled = false;
    const refresh = () => void api.agentUsage().then(value => { if (!cancelled) setUsage(value); }).catch(() => {});
    refresh();
    const timer = window.setInterval(refresh, 15_000);
    return () => { cancelled = true; window.clearInterval(timer); };
  }, [accountMenuOpen, status.state, status.userId]);
  useEffect(() => { const timer = window.setInterval(() => setClock(Date.now()), 60_000); return () => window.clearInterval(timer); }, []);
  useEffect(() => {
    if (status.state !== "connected") return;
    void api.workspaceDefault().then(value => setDefaultWorkspaceDirectory(value.directory)).catch(cause => setError(errorMessage(cause)));
  }, [status.state, status.userId]);
  useEffect(() => {
    if (status.state !== "connected" || !status.userId) {
      if (accountId) {
        for(const running of sessions.running(accountId)){ running.ref("userInputGate",new UserInputGate()).current.cancelled=true; const replies=running.ref("codexRequestResolve",new Map<string,(value:unknown)=>void>()).current; for(const reply of replies.values())reply({answers:{}});replies.clear();running.set("codexRequests",[]); const run=running.ref<string|null>("codexRun",null).current;if(run)void api.codexCommand(run,{type:"interrupt"}).catch(()=>{});}
        sidebarScroll.current=0;
        identity.current=null; selectedRef.current="";setAccountId(null); replaceIndex([]); setConversationId(""); setWorkspaceList(emptyWorkspaceList()); setWorkspaceMenu(null);setLegacyImportReady(false);setDefaultWorkspaceDirectory("");setHistoryOpen(false);setConversationEditor(null);setError("");
      }
      return;
    }
    if (accountId === status.userId) return;
    try {
      const scoped = accountChatStore(localStateStore, status.userId);
      const restored = restoreChats(scoped);
      const list = restoreWorkspaceList(scoped);
      setWorkspaceList(list);
      const active = scoped.getItem(ACTIVE_CHAT_KEY);
      const first = restored.find(chat => chat.conversationId === active && !chat.archived && !list.hidden.includes(chat.workspaceDirectory ?? ""))
        ?? restored.find(chat => !chat.archived && !list.hidden.includes(chat.workspaceDirectory ?? "")) ?? restored[0];
      sessions.get(status.userId,first.conversationId,()=>conversationSessionSeed(first,readPending(scoped)?.[first.conversationId]));
      identity.current=status.userId; selectedRef.current=first.conversationId; replaceIndex(restored);setConversationId(first.conversationId);setAccountId(status.userId);
      setLegacyImportReady(legacyChats(localStateStore).length > 0 && scoped.getItem(LEGACY_IMPORT_MARKER) !== "1");
    } catch (cause) { setError(errorMessage(cause)); }
  }, [status.state, status.userId, accountId]);
  useEffect(() => {
    if(!accountId||status.state!=="connected"||status.userId!==accountId)return;
    const dirty=sessions.takeDirty(accountId);
    if(dirty.length)setChatRecords(current=>{
      let changed=false;const next=current.map(chat=>{const slot=dirty.find(slot=>slot.conversationId===chat.conversationId);if(!slot)return chat;
        const changes=slot.snapshot();if(Object.entries(changes).every(([key,value])=>Object.is(chat[key as keyof SavedChat],value)))return chat;
        changed=true;return {...chat,...changes};});return changed?next:current;
    });
  }, [accountId,status.state,status.userId,sessionRevision]);
  useEffect(() => {
    if (accountId && status.state === "connected" && status.userId === accountId && conversationId)
      accountChatStore(localStateStore, accountId).setItem(ACTIVE_CHAT_KEY, conversationId);
  },[accountId,status.state,status.userId,conversationId])
  const current=chatRecords.find(c=>c.conversationId===conversationId)
  const directory=current?.workspaceDirectory||defaultWorkspaceDirectory||null
  const runningKey=JSON.stringify(runningIds)
  const available=useMemo(()=>{
    const running=new Set<string>(JSON.parse(runningKey))
    return chatRecords.filter(c=>!c.archived&&(c.workspaceDirectory||defaultWorkspaceDirectory||null)===directory)
      .map(c=>({id:c.conversationId,title:chatTitle(c),busy:running.has(c.conversationId),
        waiting:c.display.some(m=>m.userInput?.status==='pending'),
        unread:conversationActivity(c,running.has(c.conversationId))==='unread'}))
  },[directory,defaultWorkspaceDirectory,runningKey,chatRecords])
  return {
    accountId, backgroundJobs, setBackgroundNotice, chatRecords, setChatRecords, chatRecordsRef,
    historyOpen, setHistoryOpen, conversationEditor, setConversationEditor, visibleConversations, setVisibleConversations,
    sessions, runningIds, downloadTelemetry, activityTelemetry, defaultWorkspaceDirectory, closedGroups, setClosedGroups,
    workspaceList, setWorkspaceList, workspaceMenu, setWorkspaceMenu, renameDirectory, setRenameDirectory, renameDraft,
    setRenameDraft, removeDirectory, setRemoveDirectory, accountMenuOpen, setAccountMenuOpen, codexAvailable, clock,
    legacyImportReady, setLegacyImportReady, usage, setUsage, quota, creatingConversation, setCreatingConversation, creatingConversationRef, backgroundNotice, selected:conversationId, selectedRef, selectOwner,
    directory, available, identity, error, setError,sidebarScroll
  }
}
export type AgentHub = ReturnType<typeof useAgentHub>

export function AgentPanel({ auth, hub, conversationId, onMapRange, onMapRangeSelected, conversationTasks, onTaskGroupSelect, onWorkspaceChange, registeredSource, onPlanned, onOpenSources, onToggleTheme, mainView, onMainViewChange, theme, onSelectConversation, selectedJob, onJobStarted, onOpenJob }: { auth: GeoDAuth; hub: AgentHub; conversationId: string; onMapRange: (range: BoundaryImport | null) => void; onMapRangeSelected: () => void; conversationTasks: QueueTask[]; onTaskGroupSelect: (planIds: string[]) => void; onWorkspaceChange?: (state: { conversationId: string; directory: string | null; permission: WorkspaceSettings["permission"] | null }) => void; registeredSource: { eventId: string; conversationId: string; sourceId: string; displayName: string } | null; onPlanned: (plan: StoredPlan, originConversationId: string, awaitingApproval?: boolean) => void; onOpenSources: (draft?: SourceRegistrationDraft, originConversationId?: string) => void; onToggleTheme: () => void; mainView: AgentMainView; onMainViewChange: (view: AgentMainView) => void; theme: "light" | "dark"; onSelectConversation: (planIds: string[], conversationId: string) => void; selectedJob: Job | null; onJobStarted: (job: Job, originConversationId: string) => void; onOpenJob?: (job: Job) => void }) {
  const { accountId, backgroundJobs, setBackgroundNotice, chatRecords, setChatRecords, chatRecordsRef,
    historyOpen, setHistoryOpen, conversationEditor, setConversationEditor, visibleConversations, setVisibleConversations,
    sessions, runningIds, downloadTelemetry, activityTelemetry, defaultWorkspaceDirectory, closedGroups, setClosedGroups,
    workspaceList, setWorkspaceList, workspaceMenu, setWorkspaceMenu, renameDirectory, setRenameDirectory, renameDraft,
    setRenameDraft, removeDirectory, setRemoveDirectory, accountMenuOpen, setAccountMenuOpen, codexAvailable, clock,
    legacyImportReady, setLegacyImportReady, usage, setUsage, creatingConversation, setCreatingConversation, creatingConversationRef }=hub
  const focused=hub.selected===conversationId
  const dock = useDock();
  const conversationVisible=dock.visible("conversation",conversationId)
  const reduceMotion = useReducedMotion();
  const session = sessions.get(accountId ?? "",conversationId,()=>conversationSessionSeed(
    chatRecords.find(chat=>chat.conversationId===conversationId),
    accountId?readPending(accountChatStore(localStateStore,accountId))?.[conversationId]:undefined));
  const aiModels = useAIModels(accountId, conversationId, chatRecords.some(c => c.conversationId === conversationId && c.messages.length > 0));
  const activeConversationRef = useRef({conversationId,accountId,mainView,conversationVisible});
  activeConversationRef.current = {conversationId,accountId,mainView,conversationVisible};
  const presentations = usePlanPresentations(accountId, conversationId);
  const [messages, setMessages] = useConversationState<AgentMessage[]>(session,"messages",[]);
  const [display, setDisplay] = useConversationState<DisplayMessage[]>(session,"display",[]);
  const displayRef = session.ref<DisplayMessage[]>("displayRef",display);
  const planningConflicts=session.ref('planningConflicts',new PlanningConflicts(localStateStore,planningConflictKey(accountId??'',conversationId))).current;
  const planningOutputSynced=session.ref<string|undefined>('planningOutputSynced',undefined);
  async function syncPlanningOutput(){
    const conditions=planningConflicts.projection(),serialized=JSON.stringify(conditions);
    if(planningOutputSynced.current===serialized)return;
    if(!accountId||!conversationId)throw new Error('账号与会话尚未就绪，规划条件已保留。');
    await flushLocalState();await api.planningOutputSet(accountId,conversationId,conditions);planningOutputSynced.current=serialized;
  }
  async function savePlanningQuestion(cause:unknown,toolCallId?:string){
    if(!cause||typeof cause!=='object'||!('planningConflict'in cause))return;
    const conflict=planningConflicts.view().active;if(!conflict)return;
    const id='planning-question-'+conflict.id,existing=displayRef.current.find(m=>m.id===id);
    if(!existing)appendDisplay({id,role:'tool',content:'规划条件需要确认',turnId:codexRun.current??undefined,userInput:{requestId:id,questions:conflictQuestions(conflict),status:'pending',userMessageId:conflict.origin,userText:conflict.userText,toolCallId,createdAt:new Date().toISOString(),resolution:{kind:'planningConflict',conflictId:conflict.id}}});
    else if(existing.userInput?.status==='cancelled')replaceDisplay(id,{userInput:{...existing.userInput,status:'pending',reply:undefined}});
    if(!existing||existing.userInput?.status==='pending'||existing.userInput?.status==='cancelled')setOpenInputId(id);
    await persistQuestionTranscript();
  }
  const registryCandidates = session.ref("registryCandidates",new Map<string, RegistryMcpItem>());
  const skillCandidates = session.ref("skillCandidates",new Map<string, OnlineSkillCandidate | SkillSourceCandidate>());
  const [pendingId, setPendingId] = useConversationState(session,"pendingId","");
  const [pendingNeedsReview, setPendingNeedsReview] = useConversationState(session,"pendingNeedsReview",false);
  const [transportReviewId, setTransportReviewId] = useConversationState(session,"transportReviewId","");
  const [queueSendingId,setQueueSendingId]=useConversationState<string|null>(session,"queueSendingId",null);
  const [stopping,setStopping]=useConversationState(session,"stopping",false);
  const [nativeRun,setNativeRun]=useConversationState<SavedChat['nativeRun']>(session,'nativeRun',null);
  const stopRequested=session.ref("stopRequested",false);
  const resumeQueueAfterStop=session.ref("resumeQueueAfterStop",false);
  const currentChat=chatRecords.find(chat=>chat.conversationId===conversationId);
  const queuedInputs=currentChat?.queuedInputs??[];
  const queuePaused=!!currentChat?.queuePaused;
  const queueSnapshot=session.ref<Pick<SavedChat,'queuedInputs'|'queuePaused'>|null>('queueSnapshot',null);
  function changeQueue(change:(chat:SavedChat)=>SavedChat){
    const chat=chatRecordsRef.current.find(chat=>chat.conversationId===conversationId);if(!chat)return;
    const next=change({...chat,...queueSnapshot.current});
    queueSnapshot.current={queuedInputs:next.queuedInputs??[],queuePaused:!!next.queuePaused};
    const update=queueSnapshot.current;
    setChatRecords(chats=>chats.map(chat=>chat.conversationId===conversationId?{...chat,...update}:chat));
  }
  const [planId, setPlanId] = useConversationState(session,"planId","");
  const planIdRef = session.ref("planIdRef",planId);
  const [planIds, setPlanIds] = useConversationState<string[]>(session,"planIds",[]);
  const [historyProblem,setHistoryProblem]=useConversationState<PlanRecoveryProblem|null>(session,"historyProblem",null);
  const planIdsRef = session.ref<string[]>("planIdsRef",planIds);
  const ownedTasks = conversationTasks.filter(task => planIds.includes(task.stored.planId));
  useEffect(() => {
    if (accountId && conversationId) savePlanPresentations(localStateStore, accountId, conversationId,
      inferPlanPresentations(display, ownedTasks.map(task => task.stored), messages));
  }, [accountId, conversationId, display, messages, conversationTasks]);
  const planAnchors = planCardAnchors(display, presentations);
  const planTitles = Object.fromEntries(Object.values(presentations).map(item => [item.planId, item.title]));
  const [workspace, setWorkspace] = useConversationState<WorkspaceSettings | null>(session,"workspace",null);
  function applyWorkspace(current: WorkspaceSettings | null, id = conversationId) {
    setWorkspace(current);
    if(activeConversationRef.current.conversationId===id)onWorkspaceChange?.({ conversationId: id, directory: current?.directory ?? null, permission: current?.permission ?? null });
  }
  const [fullAccessDialogOpen, setFullAccessDialogOpen] = useConversationState(session,"fullAccessDialogOpen",false);
  const [permissionMenuOpen, setPermissionMenuOpen] = useConversationState(session,"permissionMenuOpen",false);
  const extensionStoreOpen = dock.visible("extensions");
  const [contextCompressed, setContextCompressed] = useConversationState(session,"contextCompressed",false);
  const contextCompressedRef = session.ref("contextCompressedRef",contextCompressed);
  const [lastInputTokens, setLastInputTokens] = useConversationState<number | null>(session,"lastInputTokens",null);
  const [codexContext, setCodexContext] = useConversationState<CodexTokenUsage | null>(session,"codexContext",null);
  const codexRun = session.ref<string | null>("codexRun",null);
  const [codexRequests, setCodexRequests] = useConversationState<CodexRequest[]>(session,"codexRequests",[]);
  const codexRequest = codexRequests[0];
  const codexRequestResolve = session.ref("codexRequestResolve",new Map<string, (value: unknown) => void|Promise<void>>());
  const [openInputId,setOpenInputId]=useConversationState<string|null>(session,'openInputId',null);
  const userInputGate = session.ref("userInputGate",new UserInputGate());
  const humanRequestRevision=session.ref("humanRequestRevision",0);
  const gisDependencyGate=session.ref("gisDependencyGate",new GisDependencyGate());
  const [gisInstallRequest,setGisInstallRequest]=useConversationState<GisInstallRequest|null>(session,"gisInstallRequest",null);
  const gisInstallFlow=session.ref("gisInstallFlow",new GisInstallFlow({
    install:(id,requestId)=>api.gisSkillInstall(id,null,requestId),cancel:api.gisInstallCancel,
    subscribe:callback=>listen<GisInstallProgress>('geod:gis-install-progress',event=>callback(event.payload)),
    change:setGisInstallRequest,
    installed:offer=>appendDisplay({id:crypto.randomUUID(),role:"tool",content:`已安装技能 · ${offer.name}`}),
    failure:cause=>setError(errorMessage(cause)),errorMessage,
  }));
  function cancelGisInstall(){gisInstallFlow.current.cancel();}
  async function pauseUserWait(requestId:string|undefined,waiting:boolean){
    const run=codexRun.current;if(run&&requestId)await api.codexCommand(run,{type:'userInputState',requestId,waiting}).catch(()=>{});
  }
  async function ensureGis(requirement:GisRequirement,nativeRequestId?:string) {
    const result=await gisDependencyGate.current.ensure(()=>api.gisInstallPrepare(requirement.id,requirement.requireTools),offer=>{
      if(userInputGate.current.cancelled)return Promise.resolve(false);
      userInputGate.current.begin();setLiveActivity("等待确认组件安装…");
      void pauseUserWait(nativeRequestId,true);
      return gisInstallFlow.current.ask(offer,requirement.reason).then(accepted=>{
        void pauseUserWait(nativeRequestId,false);
        userInputGate.current.finishDependency(accepted);
        setLiveActivity(accepted?"正在继续原来的操作…":"已取消组件安装");
        return accepted;
      });
    });
    if(userInputGate.current.cancelled||result==='cancelled')return {error:"USER_INPUT_CANCELLED",message:"用户取消了组件安装，未继续本次操作。"};
    if(result==='pending')return {error:"USER_INPUT_PENDING",message:"正在等待所需组件安装，不重复发起安装或规划。"};
    return null;
  }
  const exportCrsPreferenceProcessed=session.ref<string|undefined>("exportCrsPreferenceProcessed",undefined);
  const exportCrsChoice = session.ref<{userMessageId?:string;crs:string;resampling?:"nearest"|"bilinear"|"cubic"}|null>("exportCrsChoice",null);
  async function rememberHumanCrsPreference(text: string, messageId?: string) {
    const intent = humanCrsIntent(text);
    if (intent.clear) await api.workspaceSetOutputCrs(conversationId, null);
    else if (intent.session && intent.crs) await api.workspaceSetOutputCrs(conversationId, intent.crs);
    exportCrsPreferenceProcessed.current = messageId;
    const id=messageId??crypto.randomUUID(),messages=displayRef.current.some(m=>m.id===id)?displayRef.current:[...displayRef.current,{id,role:'user' as const,content:text}];
    planningConflicts.observeHuman({messages,userMessageId:id});await syncPlanningOutput();
  }
  async function rememberCrsAnswer(questions: ReturnType<typeof inputQuestions>, reply: ReturnType<typeof validatedInputReply>,userMessageId=[...displayRef.current].reverse().find(item=>item.role==='user')?.id) {
    const choice=crsFromAnswers(questions,reply);
    if (!choice) return;
    exportCrsChoice.current={...choice,userMessageId};
    if(choice.session) await api.workspaceSetOutputCrs(conversationId,choice.crs);
  }
  async function establishedCrsInput(questions:ReturnType<typeof inputQuestions>,userMessageId?:string){
    // Do not query plan state for unrelated questions.
    if(!hasReusableCrsQuestion(questions))return reuseCrsQuestions(questions,null);
    try{const selected=planningConflicts.before({},{messages:displayRef.current,userMessageId}).targetCrs;if(selected)return reuseCrsQuestions(questions,{crs:selected,session:false,source:'acceptedAnswer'});}catch{/* An unresolved format/CRS pair still needs its own actual decision. */}
    const workspace=await api.workspaceGet(conversationId);
    const inherited=await revisionCrsForQuestions({messages:displayRef.current,userMessageId,planIds:planIdsRef.current,activeBoundary:boundaryRef.current},api.plansGet);
    return reuseCrsQuestions(questions,knownCrsChoice(displayRef.current,userMessageId,workspace.outputCrs,inherited));
  }
  async function persistQuestionTranscript(){
    const previous=chatRecordsRef.current.find(chat=>chat.conversationId===conversationId);
    setChatRecords(persistCompletedChat(chatStore(),{...previous,...session.snapshot(),conversationId,messages:session.get('messages',[]),display:displayRef.current,updatedAt:new Date().toISOString()}));
    await flushLocalState();
  }
  function saveTurnTokenUsage(id:string,tokenUsage:TurnTokenUsage){
    const item=displayRef.current.find(item=>item.id===id);
    if(!item||JSON.stringify(item.tokenUsage)===JSON.stringify(tokenUsage))return;
    replaceDisplay(id,{tokenUsage});
    void persistQuestionTranscript().catch(()=>{});
  }
  async function waitForPlanApproval(requestId:string|undefined,approved:()=>Promise<boolean>,activity="等待确认下载计划…"){
    await pauseUserWait(requestId,true);setLiveActivity(activity);
    try{await waitForNativeApproval(approved,()=>stopRequested.current||userInputGate.current.cancelled);}finally{await pauseUserWait(requestId,false);}
  }
  async function waitForUserInput(request: CodexRequest,nativeRequestId?:string,toolCallId?:string,nativeReply?:(value:unknown)=>Promise<void>): Promise<unknown> {
    const question=request.method==='item/tool/requestUserInput';
    if(question){
      const questions=inputQuestions(request.params.questions);
      if(questions.some(q=>q.isSecret))throw new Error('认证信息请通过对应的本机认证表单填写。');
      const human=[...displayRef.current].reverse().find(item=>item.role==='user');
      const id=`question-${request.requestId}`;
      appendDisplay({id,role:'tool',content:'补充需求',turnId:codexRun.current??undefined,userInput:{requestId:request.requestId,questions,status:'pending',userMessageId:human?.id,userText:human?.content,toolCallId,createdAt:new Date().toISOString()}});
      setOpenInputId(id);
      await persistQuestionTranscript();
    }
    await pauseUserWait(nativeRequestId??(question?request.requestId:undefined),true);
    try{return await new Promise(resolve => {
      codexRequestResolve.current.set(request.requestId,nativeReply?async value=>{const reply=value&&typeof value==='object'&&'decision' in value?value:{decision:'stop'};await nativeReply(reply);resolve(reply);}:resolve);
      if(!question)setCodexRequests(previous => [...previous, request]);setLiveActivity("等待你的回复…");
    });}finally{await pauseUserWait(nativeRequestId??(question?request.requestId:undefined),false);}
  }
  function updateInputDraft(id:string,value:UserInputDraft){
    const current=displayRef.current.find(item=>item.id===id)?.userInput;if(!current||current.status!=='pending'||JSON.stringify(current.draft)===JSON.stringify(value))return;
    replaceDisplay(id,{userInput:{...current,draft:value}});void persistQuestionTranscript().catch(cause=>setError(errorMessage(cause)));
  }
  async function replyToInput(id:string,value:unknown){
    const record=displayRef.current.find(item=>item.id===id)?.userInput;if(!record)return;
    if(record.status==='resolved'&&record.resolution?.kind==='existingPlanCrs'&&value&&typeof value==='object'&&'continueRevision' in value){
      if(busy||sending.current||inputOrigin(displayRef.current,[...displayRef.current].reverse().find(m=>m.role==='user')?.id)!==record.userMessageId)return;
      if(pendingId){const generation=await api.agentGenerationGet(pendingId);if(['reserved','streaming','pending_reconcile'].includes(generation.state))throw new Error('模型请求还在核对中，请稍后检查。');await releasePending();await persistQuestionTranscript();}
      await send('继续刚才的任务');return;
    }
    if(record.status!=='pending')return;
    const reply=validatedInputReply(record.questions,value),resolve=codexRequestResolve.current.get(record.requestId);
    if(!resolve&&(busy||sending.current))throw new Error('请等当前回复结束后，再回答这张历史问答卡。');
    if(!resolve&&reply&&pendingId){
      const generation=await api.agentGenerationGet(pendingId);
      if(['reserved','streaming','pending_reconcile'].includes(generation.state))throw new Error('模型请求还在核对中，请稍后检查。');
      await releasePending();
    }
    const planningDecision=planningConflicts.accept(record,reply);
    const planningAnswer=!planningDecision&&planningConflicts.observeAnswer(record,reply);
    if(planningDecision||planningAnswer)await syncPlanningOutput();
    if(!planningDecision)await rememberCrsAnswer(record.questions,reply,record.userMessageId);
    replaceDisplay(id,{userInput:{...record,status:reply?'answered':'cancelled',reply:reply??undefined,draft:undefined}});
    await persistQuestionTranscript();setOpenInputId(null);
    if(planningDecision==='deferred'||planningDecision==='unrecognized'){
      appendDisplay({id:'planning-deferred-'+crypto.randomUUID(),role:'assistant',phase:'final',content:planningDecision==='deferred'?'已保留原要求，未继续规划或下载。请明确说明新的格式或坐标系后再继续。':'这次回答尚未形成明确的新组合；原要求保留，未继续规划。请明确新的输出格式或坐标系。'});await persistQuestionTranscript();return;
    }
    if(resolve){codexRequestResolve.current.delete(record.requestId);if(reply)setLiveActivity("正在继续处理…");resolve(reply??{answers:{}});}
    else if(reply)await send(userInputReplyText(record,reply),undefined,false,undefined,crsFromAnswers(record.questions,reply));
    if(!reply&&resolve){userInputGate.current.cancelled=true;if(codexRun.current)void api.codexCommand(codexRun.current,{type:'interrupt'}).catch(cause=>setError(errorMessage(cause)));}
  }
  function cancelInputRequests(explicit=false) {
    cancelGisInstall();
    if(explicit){displayRef.current=displayRef.current.map(item=>item.userInput?.status==='pending'&&codexRequestResolve.current.has(item.userInput.requestId)?{...item,userInput:{...item.userInput,status:'cancelled'}}:item);setDisplay(displayRef.current);}
    for (const resolve of codexRequestResolve.current.values()) Promise.resolve(resolve(explicit?{ answers: {} }:detachedUserInput)).catch(()=>{});
    codexRequestResolve.current.clear(); setCodexRequests([]);
  }
  // Availability arrives asynchronously. A fresh chat must not persist legacy
  // merely because its first render preceded the native availability response.
  const engine = chatRecords.find(chat => chat.conversationId === conversationId)?.engine ?? "codex";
  const lastInputTokensRef = session.ref<number | null>("lastInputTokensRef",lastInputTokens);
  const [extensionApprovalBusy, setExtensionApprovalBusy] = useConversationState(session,"extensionApprovalBusy",false);
  const [draft, setDraft] = useConversationState(session,"draft","");
  useEffect(()=>{
    const choose=(event:Event)=>{const detail=(event as CustomEvent<{id:string;conversationId?:string}>).detail;
      if(!detail?.id || (detail.conversationId??hub.selectedRef.current)!==conversationId)return;
      try{const prompt=vectorSourcePrompt(detail.id);setDraft(current=>current.trim()?`${current}\n${prompt}`:prompt);}catch{/* Ignore unknown source identifiers; no model request is sent. */}
    };
    window.addEventListener('geod:vector-source-chosen',choose);return()=>window.removeEventListener('geod:vector-source-chosen',choose);
  },[conversationId,setDraft]);
  const [images,setImages]=useConversationState<ImageAttachment[]>(session,"images",[]);
  const [imagesBusy,setImagesBusy]=useConversationState(session,"imagesBusy",false);
  const imageFileInput=useRef<HTMLInputElement>(null);
  const [documents,setDocuments]=useConversationState<DocumentAttachment[]>(session,"documents",[]);
  const [documentsBusy,setDocumentsBusy]=useConversationState(session,"documentsBusy",false);
  const documentFileInput=useRef<HTMLInputElement>(null);
  const [documentPasswordRequest,setDocumentPasswordRequest]=useConversationState<DocumentPasswordRequest|null>(session,"documentPasswordRequest",null);
  const documentCancels=useRef(new Map<string,()=>void>());
  useEffect(()=>()=>{documentCancels.current.get(session.conversationId)?.();},[session]);
  const audioFileInput=useRef<HTMLInputElement>(null);
  const [audioSetupOpen,setAudioSetupOpen]=useConversationState(session,"audioSetupOpen",false);
  const [pendingAudioFiles,setPendingAudioFiles]=useConversationState<File[]>(session,"pendingAudioFiles",[]);
  const [audioBusy,setAudioBusy]=useConversationState(session,"audioBusy",false);
  const [reviewAudio,setReviewAudio]=useConversationState<DocumentAttachment|null>(session,"reviewAudio",null);
  const audioCancels=useRef(new Map<string,()=>void>());
  async function attachAudio(files:File[]){
    if(engine!=="codex")throw new Error("音频输入请使用 Codex 引擎");
    if(documentsBusy)throw new Error("请等当前附件添加结束");
    if(documents.length+files.length>8)throw new Error("每轮最多附加 8 个文件");
    if(documents.reduce((sum,file)=>sum+file.bytes,0)+files.reduce((sum,file)=>sum+file.size,0)>64*1024*1024)throw new Error("本轮附件总大小不能超过 64 MB");
    const origin=conversationId;setDocumentsBusy(true);let cancelled=false,request='';
    const cancel=()=>{cancelled=true;if(request)void api.audioTranscriptionCancel(origin,request).catch(cause=>setError(errorMessage(cause)));};audioCancels.current.set(origin,cancel);
    try{const settings=await api.audioSettings();if(!settings.models.find(item=>item.id===settings.model)?.available){setPendingAudioFiles(files);setAudioSetupOpen(true);return;}
      setAudioBusy(true);await audioFiles(files,origin,id=>{request=id;},()=>cancelled,file=>setDocuments(current=>[...current,file]));
    }finally{audioCancels.current.delete(origin);setAudioBusy(false);setDocumentsBusy(false);}
  }
  async function attachDocuments(files:File[]){
    if(engine!=="codex")throw new Error("文档输入请使用 Codex 引擎");
    if(documentsBusy)throw new Error("请等当前附件添加结束");
    if(documents.length+files.length>8)throw new Error("每轮最多附加 8 个文档");
    if(documents.reduce((sum,file)=>sum+file.bytes,0)+files.reduce((sum,file)=>sum+file.size,0)>64*1024*1024)throw new Error("本轮文档总大小不能超过 64 MB");
    setDocumentsBusy(true);const origin=conversationId;let cancelled=false,respond:((password:string|null)=>void)|null=null;
    const cancel=()=>{cancelled=true;respond?.(null);respond=null;setDocumentPasswordRequest(null);};
    documentCancels.current.set(origin,cancel);
    try{await documentFiles(files,origin,file=>setDocuments(current=>[...current,file]),{
      cancelled:()=>cancelled,
      requestPassword:(file,error)=>new Promise(resolve=>{
        if(cancelled){resolve(null);return;}
        respond=resolve;
        setDocumentPasswordRequest({id:crypto.randomUUID(),name:file.name,error,respond:password=>{respond=null;setDocumentPasswordRequest(null);resolve(password);}});
      }),
    });}finally{if(documentCancels.current.get(origin)===cancel)documentCancels.current.delete(origin);setDocumentPasswordRequest(null);setDocumentsBusy(false);}
  }
  async function attachImages(files:File[]){
    if(engine!=="codex")throw new Error("图片输入请使用 Codex 引擎");
    if(images.length+files.length>8)throw new Error("每轮最多附加 8 张图片");
    if(images.reduce((sum,image)=>sum+image.bytes,0)+files.reduce((sum,file)=>sum+file.size,0)>24*1024*1024)throw new Error("本轮图片总大小不能超过 24 MB");
    setImagesBusy(true);const origin=conversationId;
    try{const added=await imageFiles(files,origin);setImages(current=>[...current,...added]);}finally{setImagesBusy(false);}
  }
  const [boundary, setBoundary] = useConversationState<BoundaryImport | null>(session,"boundary",null);
  useEffect(() => { onMapRange(boundary); }, [boundary, onMapRange]);
  const [restoringBoundary] = useConversationState(session,"restoringBoundary",false);
  const [savedBoundaries, setSavedBoundaries] = useConversationState<BoundarySummary[]>(session,"savedBoundaries",[]);
  async function attachRange(found: BoundaryImport) {
    const saved = await saveBoundary(conversationId, found);
    boundaryRef.current = saved; setBoundary(saved);
    onMapRangeSelected();
    const items = await api.boundariesList(conversationId);
    setSavedBoundaries(items);
  }
  useEffect(() => {
    let cancelled = false;
    const id=session.get<string|undefined>("activeBoundaryId",undefined);
    const pauseRestoredQueue=()=>{
      if(chatRecordsRef.current.find(chat=>chat.conversationId===conversationId)?.queuedInputs?.length)
        changeQueue(chat=>({...chat,queuePaused:true}));
    };
    const canRestore=()=>!cancelled && session.get("restoringBoundary",false)
      && session.get<string|undefined>("activeBoundaryId",undefined)===id;
    if (desktopAvailable) void (async()=>{
      const items=await api.boundariesList(conversationId);
      if(cancelled)return;
      setSavedBoundaries(items);
      if(!id||!canRestore())return;
      // Never pick an arbitrary saved range or fall back to another pane.
      if(!items.some(item=>item.boundaryId===id)){
        pauseRestoredQueue();
        setBoundary(null);
        setError("上次选择的范围已不可用，请在本会话重新选择范围。");
        return;
      }
      const saved=await api.boundariesGet(conversationId,id);
      if(!canRestore())return;
      if(saved.boundaryId!==id)throw new Error("范围记录不匹配，请重新选择。");
      boundaryRef.current=saved;
      setBoundary(saved);
    })().catch(cause=>{
      if(!cancelled){
        if(canRestore()){
          pauseRestoredQueue();
          session.set("restoringBoundary",false);
        }
        setError(errorMessage(cause));
      }
    });
    else session.set("restoringBoundary",false);
    return () => { cancelled = true; };
  }, [conversationId,session]);
  const [dataInputOpen, setDataInputOpen] = useConversationState(session,"dataInputOpen",false);
  const [initialDataInput, setInitialDataInput] = useConversationState<DataInputRequest | null>(session,"initialDataInput",null);
  const [connectionAuthentication, setConnectionAuthentication] = useConversationState<Omit<DataConnectionDraft, "password"> | null>(session,"connectionAuthentication",null);
  const connectionResolve = session.ref<((value: DataConnectionResult) => void) | null>("connectionResolve",null);
  const [sqlAuthentication,setSqlAuthentication]=useConversationState<SqlConnectionDraft|null>(session,"sqlAuthentication",null);
  const sqlResolve=session.ref<((value:SqlConnectionResult)=>void)|null>("sqlResolve",null);
  function finishSqlAuthentication(value:SqlConnectionResult){sqlResolve.current?.(value);sqlResolve.current=null;setSqlAuthentication(null);}
  function finishConnectionAuthentication(value: DataConnectionResult) {
    connectionResolve.current?.(value); connectionResolve.current = null;
    setConnectionAuthentication(null); setDataInputOpen(false);
  }
  async function runDataTool(tool: string, args: Record<string, unknown>,nativeRequestId?:string) {
    const revision=humanRequestRevision.current;
    const userId=[...displayRef.current].reverse().find(item=>item.role==='user')?.id;
    const run=()=>executeDataInputTool(conversationId, tool, args, {
      attach: attachRange,
      authenticate: draft => new Promise<DataConnectionResult>(resolve => {
        connectionResolve.current = resolve; setConnectionAuthentication(draft); setInitialDataInput(null); setDataInputOpen(true); setLiveActivity("等待数据库认证…");
      }),
      authenticateSql: draft=>new Promise<SqlConnectionResult>(resolve=>{sqlResolve.current=resolve;setSqlAuthentication(draft);setLiveActivity("等待数据库认证…");}),
    });
    let result;
    try{result=await run();}catch(cause){if(!missingGisDependency(cause))throw cause;result=cause;}
    const requirement=missingGisDependency(result)?gisRequirement(tool,args,true):null;
    if(!requirement)return result;
    const blocked=await ensureGis(requirement,nativeRequestId);if(blocked)return blocked;
    if(revision!==humanRequestRevision.current||userId!==[...displayRef.current].reverse().find(item=>item.role==='user')?.id)return {error:"REPLAN_AFTER_USER_INPUT",message:"用户请求已更新，请重新读取当前请求。"};
    return await run();
  }
  const boundaryRef = session.ref<BoundaryImport | null>("boundaryRef",boundary);
  const { status } = auth;
  const [busy, setBusy] = useConversationState(session,"busy",false);
  const revisionQuestionState=JSON.stringify(display.filter(m=>m.userInput?.status==='pending'&&m.userInput.requestId.startsWith('crs-')).map(m=>[m.id,m.userInput?.draft]));
  useEffect(()=>{
    if(!desktopAvailable||!accountId||!conversationVisible||!displayRef.current.some(m=>m.userInput?.status==='pending'&&m.userInput.requestId.startsWith('crs-')))return;
    let cancelled=false;
    const original=displayRef.current;
    void resolvedRevisionQuestions(original,planIdsRef.current,boundaryRef.current,api.plansGet).then(async next=>{
      if(cancelled||next===original)return;
      const changed=next.filter((m,i)=>m!==original[i]).filter(m=>{const current=displayRef.current.find(n=>n.id===m.id);return current?.userInput?.status==='pending'&&JSON.stringify(current.userInput)===JSON.stringify(original.find(o=>o.id===m.id)?.userInput);});
      if(!changed.length)return;
      // A live old question belongs to the superseded implementation. Stop
      // that waiting turn without billing another generation or inventing answers.
      const runs=[...new Set(changed.map(m=>m.turnId).filter((id):id is string=>!!id))];
      displayRef.current=displayRef.current.map(m=>changed.find(n=>n.id===m.id)??m);
      setDisplay(displayRef.current);await persistQuestionTranscript();
      for(const run of runs){const proof=await api.billingRunSnapshot(run);if(proof.status==='running'&&proof.conversationId===conversationId){try{await api.codexCommand(run,{type:'interrupt'});}catch(cause){if(!(cause&&typeof cause==='object'&&'code' in cause&&cause.code==='CODEX_RUN_NOT_FOUND'))throw cause;}}}
      for(const m of changed){const r=m.userInput!;codexRequestResolve.current.get(r.requestId)?.(detachedUserInput);codexRequestResolve.current.delete(r.requestId);}
    }).catch(cause=>{if(!cancelled)setError(errorMessage(cause));});
    return ()=>{cancelled=true;};
  },[accountId,conversationId,conversationVisible,revisionQuestionState]);
  const resolvedRevisionState=JSON.stringify(display.filter(m=>m.userInput?.resolution?.kind==='existingPlanCrs').map(m=>[m.id,m.turnId]));
  useEffect(()=>{
    if(!accountId||busy||!pendingId||!resolvedRevisionState||!conversationVisible)return;
    let cancelled=false;
    const generationId=pendingId;
    const origin=inputOrigin(displayRef.current,[...displayRef.current].reverse().find(m=>m.role==='user')?.id);
    const records=displayRef.current.filter(m=>m.userInput?.resolution?.kind==='existingPlanCrs'&&m.userInput.userMessageId===origin&&m.turnId);
    void (async()=>{
      for(const record of records){const proof=await api.billingRunSnapshot(record.turnId!);
        if(proof.status==='running'||proof.conversationId!==conversationId||!proof.generations.some(g=>g.generationId===generationId))continue;
        const generation=await api.agentGenerationGet(generationId);
        if(generation.state!=='settled'||cancelled||session.get('pendingId','')!==generationId)return;
        await releasePending();await persistQuestionTranscript();return;
      }
    })().catch(cause=>{if(!cancelled)setError(errorMessage(cause));});
    return ()=>{cancelled=true;};
  },[accountId,conversationId,conversationVisible,busy,pendingId,resolvedRevisionState]);
  // Recheck restored/new cards without requesting connector state on every streamed delta.
  const mcpProposalState=JSON.stringify(display.filter(item=>item.extensionProposal?.kind==='mcp').map(item=>[item.id,item.extensionProposal!.id,item.extensionProposal!.detail,!!item.extensionProposal!.requiresKey]));
  useEffect(()=>{
    if(!desktopAvailable||!accountId||!conversationVisible)return;
    let cancelled=false;
    void api.extensionsList().then(installed=>{
      if(cancelled)return;
      const next=reconcileMcpProposals(busy?displayRef.current:repairSavedMcpHistory(displayRef.current,installed.connectors),installed.connectors);
      if(next!==displayRef.current){displayRef.current=next;setDisplay(next);void persistQuestionTranscript().catch(()=>{});}
    }).catch(()=>{});
    return ()=>{cancelled=true;};
  },[accountId,conversationId,conversationVisible,busy,mcpProposalState]);
  const orphanedTurn=orphanedReasoningTurn(display);
  const orphanedReply=orphanedReplyTurn(display);
  useEffect(()=>{
    if(!desktopAvailable||!accountId||busy||codexRun.current||!orphanedReply||!conversationVisible)return;
    let cancelled=false;
    void recoverCodexReply(displayRef.current,conversationId,api).then(next=>{
      if(cancelled||!next||session.get('busy',false)||codexRun.current||orphanedReplyTurn(displayRef.current)!==orphanedReply)return;
      // Native reads are asynchronous: retain any cards/monitor updates that
      // arrived while reading proof instead of replacing the whole transcript.
      const changes=new Map(next.filter(item=>item.turnId===orphanedReply&&(item.phase==='final'||item.itemType==='reasoning'&&item.toolStatus==='success')).map(item=>[item.id,item]));
      const ids=new Set(displayRef.current.map(item=>item.id));
      const repaired=displayRef.current.map(item=>changes.get(item.id)??item);
      repaired.push(...[...changes.values()].filter(item=>!ids.has(item.id)));
      displayRef.current=repaired;setDisplay(repaired);void persistQuestionTranscript().catch(()=>{});
    }).catch(()=>{});
    return()=>{cancelled=true;};
  },[accountId,conversationId,conversationVisible,busy,orphanedReply]);
  useEffect(()=>{
    if(!desktopAvailable||!accountId||busy||codexRun.current||!orphanedTurn||!conversationVisible)return;
    let cancelled=false;
    void recoverTurnOutcome(displayRef.current,conversationId,api).then(outcome=>{
      if(cancelled||!outcome||session.get('busy',false)||codexRun.current||orphanedReasoningTurn(displayRef.current)!==orphanedTurn)return;
      appendDisplay(outcome);void persistQuestionTranscript().catch(()=>{});
    }).catch(()=>{});
    return()=>{cancelled=true;};
  },[accountId,conversationId,conversationVisible,busy,orphanedTurn]);

  const [liveActivity, setLiveActivity] = useConversationState(session,"liveActivity","正在思考下一步…");
  const [error, setError] = useConversationState(session,"error","");
  useEffect(()=>{
    if(restoringBoundary||busy||sending.current||nativeRun||queueSendingId||pendingId||queuePaused||!queuedInputs.length||status.state!=="connected"||status.userId!==accountId||!workspace)return;
    const next=readyQueuedInput(queuedInputs);if(!next)return;const timer=window.setTimeout(()=>{if(sending.current||session.get('busy',false)||session.get('stopping',false))return;void send(next.text,next.images??[],true,next.documents??[],undefined,next.id);},80);
    return()=>window.clearTimeout(timer);
  },[restoringBoundary,busy,nativeRun,queueSendingId,pendingId,queuedInputs,queuePaused,conversationId,status.state,status.userId,accountId,workspace]);
  const [planReady, setPlanReady] = useConversationState(session,"planReady",false);
  const sending = session.ref("sending",false);
  const handledRegistration = session.ref<string | null>("handledRegistration",null);
  const emptyConversation = display.length === 0 && !pendingId && !planReady;
  const contextUsage = useMemo(() => contextWindowUsage(messages, modelUserText(draft, boundary)), [messages, draft, boundary]);

  useEffect(() => receiveBoundarySelection(conversationId, async found => {
    if (busy || pendingId || sending.current) throw new Error("请等当前回复结束后，再将地图范围用于对话。");
    await attachRange(found);
    onMainViewChange("conversation");
  }), [conversationId, busy, pendingId]);

  function changeEngine(value: string) {
    if (busy || pendingId || (value !== "codex" && value !== "legacy")) return;
    if(value==="legacy"&&images.length){setError("已附加图片，请使用 Codex 引擎发送，或先移除图片。");return;}
    if(value==="legacy"&&documents.length){setError("已附加文档，请使用 Codex 引擎发送，或先移除文档。");return;}
    setChatRecords(records => records.map(chat => chat.conversationId === conversationId ? { ...chat, engine: value } : chat));
  }
  async function checkHistory(cancelled=()=>false):Promise<PlanRecoveryProblem|null> {
    const historical=chatRecordsRef.current.find(item=>item.conversationId===conversationId);
    const requested=[...new Set([...planIdsRef.current,...historical?.unavailablePlanIds??[]])];
    try {
      const {workspace:current,claim}=await loadHistoryWorkspace(()=>api.workspaceGet(conversationId),ids=>api.imageryPlansClaim(conversationId,ids),requested,historical?.workspaceDirectory);
      if(cancelled())return null;
      // Do not let the unbound default folder replace a saved historical path.
      applyWorkspace(current);
      const legacy=discardedPlans(localStateStore,status.userId??null,conversationId);
      if(legacy.length){const records=await api.imageryTasksList(conversationId);const pending=records.filter(r=>legacy.includes(r.stored.planId)&&r.recordState==='visible'&&!r.job).map(r=>r.stored.planId);if(pending.length)await api.imageryTasksCleanup(conversationId,pending,'discard');}
      if(cancelled())return null;
      window.dispatchEvent(new Event('geod-task-queue-change'));
      const references=recoverPlanReferences({planId:planIdRef.current||undefined,planIds:planIdsRef.current,unavailablePlanIds:historical?.unavailablePlanIds},claim);
      const changed=JSON.stringify(planIdsRef.current)!==JSON.stringify(references.planIds);
      planIdsRef.current=references.planIds??[];setPlanIds(planIdsRef.current);
      planIdRef.current=references.planId??"";setPlanId(planIdRef.current);setPlanReady(!!planIdRef.current);
      if(changed)onSelectConversation(planIdsRef.current,conversationId);
      const problem=planRecoveryProblem(claim);setHistoryProblem(problem);
      setError(previous=>isPlanRecoveryNotice(previous)?"":previous);
      setChatRecords(records => records.map(item => item.conversationId === conversationId ? { ...item,...references, workspaceDirectory: current.directory } : item));
      return problem;
    }catch(cause){
      const problem=recoveryFailure(cause,requested.length);if(!cancelled()){setHistoryProblem(problem);setError(previous=>isPlanRecoveryNotice(previous)?"":previous);}return problem;
    }
  }
  useEffect(() => {
    if (status.state !== "connected" || !conversationId) return;
    let cancelled = false;
    void checkHistory(()=>cancelled);
    return () => { cancelled = true; };
  }, [status.state, status.userId, conversationId]);
  useEffect(()=>{onWorkspaceChange?.({conversationId,directory:workspace?.directory??currentChat?.workspaceDirectory??null,permission:workspace?.permission??null});},[conversationId,workspace?.directory,workspace?.permission,currentChat?.workspaceDirectory,onWorkspaceChange]);
  useEffect(()=>{
    const markViewed=()=>{
      if(accountId&&status.state==='connected'&&status.userId===accountId&&conversationId&&conversationVisible&&document.visibilityState==='visible'&&document.hasFocus())sessions.get(accountId,conversationId).markRead();
    };
    markViewed();window.addEventListener('focus',markViewed);document.addEventListener('visibilitychange',markViewed);
    return()=>{window.removeEventListener('focus',markViewed);document.removeEventListener('visibilitychange',markViewed);};
  }, [accountId, status.state, status.userId, conversationId,conversationVisible,sessions]);
  useEffect(() => {
    if (!registeredSource || registeredSource.conversationId !== conversationId || handledRegistration.current === registeredSource.eventId || status.state !== "connected" || busy || pendingId || sending.current) return;
    handledRegistration.current = registeredSource.eventId;
    displayRef.current = displayRef.current.map(item => item.sourceDraft?.source.id === registeredSource.sourceId
      ? { ...item, content: `登记图源 · ${registeredSource.displayName} 已保存`, toolStatus: "success" as const, sourceDraft: undefined }
      : item);
    setDisplay(displayRef.current);
    const latestHuman=[...displayRef.current].reverse().find(item=>item.role==='user');
    const origin=inputOrigin(displayRef.current,latestHuman?.id);
    void send(`我已核对并在本机登记图源「${registeredSource.displayName}」（ID：${registeredSource.sourceId}）。请继续刚才的任务。`,undefined,false,undefined,undefined,undefined,origin);
  }, [registeredSource, conversationId, status.state, busy, pendingId]);

  function chatStore() {
    if (!accountId) throw new Error("请先登录 GeoD 再读取本机对话。");
    return accountChatStore(localStateStore, accountId);
  }

  async function logout() {
    if (runningIds.length || auth.busy) return;
    if (await auth.logout()) setUsage(null);
  }
  function saveWorkspaceList(next: WorkspaceListView) {
    if (!accountId) return;
    accountChatStore(localStateStore, accountId).setItem(WORKSPACE_LIST_KEY, JSON.stringify(next));
    setWorkspaceList(next);
  }
  function workspaceLabel(directory: string) {
    return workspaceList.names[directory] || (directory === defaultWorkspaceDirectory || directory === "默认工作区" ? t("默认工作区") : workspaceName(directory));
  }
  async function openWorkspaceFolder(chatId: string) {
    setWorkspaceMenu(null);
    try { await api.workspaceOpenDirectory(chatId); }
    catch (cause) { setError(errorMessage(cause)); }
  }
  function saveWorkspaceName() {
    if (!renameDirectory) return;
    const name = renameDraft.trim();
    if (!name) return;
    saveWorkspaceList({ ...workspaceList, names: { ...workspaceList.names, [renameDirectory]: name } });
    setRenameDirectory(null);
  }
  async function hideWorkspace() {
    if (!removeDirectory || !accountId || busy || sending.current || removeDirectory === defaultWorkspaceDirectory) return;
    const directory = removeDirectory;
    const activeIsHere = chatRecords.some(chat => chat.conversationId === conversationId && (chat.workspaceDirectory || defaultWorkspaceDirectory || "默认工作区") === directory);
    if (activeIsHere) {
      const nextChat = chatRecords.find(chat => {
        const path = chat.workspaceDirectory || defaultWorkspaceDirectory || "默认工作区";
        return path !== directory && !workspaceList.hidden.includes(path);
      });
      if (nextChat) selectChat(nextChat);
      else {
        const fallback = defaultWorkspaceDirectory || (await api.workspaceDefault()).directory;
        if (!await newChat(fallback)) return;
      }
    }
    saveWorkspaceList({ ...workspaceList, hidden: [...new Set([...workspaceList.hidden, directory])] });
    setRemoveDirectory(null);
  }
  async function addWorkspace() {
    if (!desktopAvailable || !accountId || busy || sending.current) return;
    try {
      const selected = await open({ directory: true, multiple: false, title: "选择或创建文件夹作为 GeoD Agent 工作区" });
      if (typeof selected === "string") await newChat(selected);
    } catch (cause) { setError(errorMessage(cause)); }
  }
  async function changePermission(permission: WorkspaceSettings["permission"]) {
    if (!workspace || busy) return;
    if (permission === "fullAccess" && workspace.permission !== "fullAccess") { setFullAccessDialogOpen(true); return; }
    try { applyWorkspace(await api.workspaceSet(conversationId, workspace.directory, permission)); }
    catch (cause) { setError(errorMessage(cause)); }
  }
  async function confirmFullAccess() {
    if (!workspace || busy) return;
    setBusy(true);
    try { applyWorkspace(await api.workspaceSet(conversationId, workspace.directory, "fullAccess")); setFullAccessDialogOpen(false); }
    catch (cause) { setError(errorMessage(cause)); }
    finally { setBusy(false); }
  }
  function rememberPlan(stored: StoredPlan, origin?: { userMessageId?: string; toolMessageId?: string; dataName?: string }, showReview?: boolean) {
    if (origin && accountId) {
      savePlanPresentations(localStateStore, accountId, conversationId, [{ planId: stored.planId,
        title: defaultPlanTitle(origin.dataName, stored.plan.sourceName), userMessageId: origin.userMessageId, toolMessageId: origin.toolMessageId }]);
    }
    planIdRef.current = stored.planId; setPlanId(stored.planId);
    if (!planIdsRef.current.includes(stored.planId)) { planIdsRef.current = [...planIdsRef.current, stored.planId]; setPlanIds(planIdsRef.current); }
    setPlanReady(true); onPlanned(stored,conversationId,showReview);
  }
  async function newChat(directory?: string, forceNew=false, beside?:string, targetGroup?:string): Promise<boolean> {
    if(creatingConversationRef.current||!accountId)return false;
    const activeId=activeConversationRef.current.conversationId;
    const saved=chatRecordsRef.current.find(chat=>chat.conversationId===activeId);
    const activeSession=saved?sessions.get(accountId,activeId):null;
    const current=saved&&activeSession?{...saved,...activeSession.snapshot()}:null;
    const target=directory??current?.workspaceDirectory??workspace?.directory;
    if(!forceNew&&current&&canReuseEmptyConversation(current,target,activeSession?.get('busy',false)||activeSession?.ref('sending',false).current)){
      onMainViewChange("conversation");
      if(target){
        setClosedGroups(groups=>groups.filter(item=>item!==target));
        if(workspaceList.hidden.includes(target))saveWorkspaceList({...workspaceList,hidden:workspaceList.hidden.filter(item=>item!==target)});
      }
      requestAnimationFrame(()=>document.querySelector<HTMLElement>(`[data-pane-owner="${CSS.escape(activeId)}"] .geod-prompt-input [data-native-chat-prompt-editor]`)?.focus({preventScroll:true}));
      return true;
    }
    creatingConversationRef.current=true;
    setCreatingConversation(true);
    try {
      const id = crypto.randomUUID();
      const nextWorkspace = target ? await api.workspaceSet(id, target, "confirmEach") : await api.workspaceGet(id);
      if(hub.identity.current!==accountId)return false;
      const next: SavedChat = { conversationId: id, messages: [], display: [], planIds: [], workspaceDirectory: nextWorkspace.directory, updatedAt: new Date().toISOString() };
      setClosedGroups(current => current.filter(item => item !== nextWorkspace.directory));
      if (workspaceList.hidden.includes(nextWorkspace.directory)) saveWorkspaceList({ ...workspaceList, hidden: workspaceList.hidden.filter(path => path !== nextWorkspace.directory) });
      sessions.get(accountId,id,{...conversationSessionSeed(next),workspace:nextWorkspace});
      setChatRecords(records=>[next,...records])
      dock.openThread(id,beside,targetGroup)
      return true;
    } catch (cause) { setError(errorMessage(cause)); return false; }
    finally { creatingConversationRef.current=false;setCreatingConversation(false); }
  }
  async function forkChat(){
    if(busy||sending.current||pendingId||!workspace||!accountId||engine!=="codex")return;
    setBusy(true);setError("");
    try{
      const id=crypto.randomUUID();const nextWorkspace=await api.workspaceSet(id,workspace.directory,workspace.permission);
      const source={conversationId,messages,display:displayRef.current};
      const imageIds=[...new Set([...source.messages.flatMap(m=>m.images?.map(i=>i.id)??[]),...source.display.flatMap(m=>m.images?.map(i=>i.id)??[])])];
      const documentIds=[...new Set([...source.messages.flatMap(m=>m.documents?.map(file=>file.id)??[]),...source.display.flatMap(m=>m.documents?.map(file=>file.id)??[])])];
      const result=await api.codexFork(conversationId,id,imageIds,documentIds);
      const images=new Map(result.images);const replaceImages=(items:ImageAttachment[]|undefined)=>items?.map(image=>images.get(image.id)??image);
      const clonedDocuments=new Map(result.documents.map(file=>[file.id,file]));const replaceDocuments=(items:DocumentAttachment[]|undefined)=>items?.map(file=>clonedDocuments.get(file.id)??file);
      const forkMessages=source.messages.map(message=>({...message,images:replaceImages(message.images),documents:replaceDocuments(message.documents)}));
      const forkDisplay=source.display.map(({sourceDraft:_sourceDraft,extensionProposal:_extensionProposal,backgroundJob:_backgroundJob,...item})=>({...item,images:replaceImages(item.images),documents:replaceDocuments(item.documents)}));
      const next:SavedChat={conversationId:id,title:`${chatTitle(currentChat??source).slice(0,24)} · 分支`,forkFromConversationId:conversationId,engine:"codex",contextCompressed,contextRevision:session.get<string|undefined>("contextRevision",undefined),messages:forkMessages,display:forkDisplay,planIds:[],workspaceDirectory:nextWorkspace.directory,updatedAt:new Date().toISOString(),codexContext:codexContext??undefined};
      const active=boundary?await api.boundariesSave(id,boundary):null;
      next.activeBoundaryId=active?.boundaryId;
      sessions.get(accountId,id,{...conversationSessionSeed(next),workspace:nextWorkspace,boundary:active,restoringBoundary:false});
      if(hub.identity.current!==accountId)return;
      setChatRecords(persistCompletedChat(chatStore(),next));dock.openThread(id);
    }catch(cause){setError(errorMessage(cause));}finally{setBusy(false);}
  }
  function selectChat(chat: SavedChat, beside?:string) {
    if(!accountId || hub.identity.current!==accountId)return;
    const next=sessions.get(accountId,chat.conversationId,()=>conversationSessionSeed(chat,readPending(chatStore())?.[chat.conversationId]));
    next.markRead();dock.openThread(chat.conversationId,beside);
  }

  useEffect(() => {
    if(!focused)return;
    const search = (event: KeyboardEvent) => { if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === "k") { event.preventDefault();if (!document.querySelector('[role=dialog]') || historyOpen) setHistoryOpen(value=>!value); } };
    window.addEventListener("keydown",search);return()=>window.removeEventListener("keydown",search);
  }, [historyOpen,focused]);
  function changeConversation(chat: SavedChat, change: Partial<SavedChat>) {
    const updated=persistCompletedChat(chatStore(),{...chatRecordsRef.current.find(item=>item.conversationId===chat.conversationId)??chat,...change});
    setChatRecords(updated);void flushLocalState().catch(cause=>setError(errorMessage(cause)));
  }
  async function conversationAction(chat: SavedChat, action: ConversationAction) {
    if (action === "rename" || action === "delete") {setConversationEditor({chat,mode:action});return;}
    if (action === "pin") {changeConversation(chat,{pinned:!chat.pinned});return;}
    if (action === "archive" || action === "restore") {
      if (runningIds.includes(chat.conversationId)) {setError(t("停止回复后可以归档此会话。"));return;}
      changeConversation(chat,{archived:action==="archive"});
      if(action==="archive"&&chat.conversationId===conversationId){const next=chatRecords.find(item=>item.conversationId!==chat.conversationId&&!item.archived);if(next)selectChat(next);else await newChat(undefined,true);}
      return;
    }
    const format=action==="export-json"?"json":"markdown",content=exportConversation(chat,format);
    const filename=`${chatTitle(chat).replace(/[<>:"/\\|?*\x00-\x1f]/g,"_").slice(0,80)||"conversation"}.${format==="json"?"json":"md"}`;
    if(desktopAvailable){const path=await saveFileDialog({title:t("导出会话"),defaultPath:filename,filters:[{name:format==="json"?"JSON":"Markdown",extensions:[format==="json"?"json":"md"]}]});if(path)await invoke("conversation_export_save",{path,content});}
    else{const url=URL.createObjectURL(new Blob([content],{type:format==="json"?"application/json":"text/markdown"})),link=document.createElement("a");link.href=url;link.download=filename;link.click();setTimeout(()=>URL.revokeObjectURL(url),1000);}
  }
  async function importChat(file: File) {
    const imported=importConversation(await file.text(),crypto.randomUUID());
    const settings=await api.workspaceGet(imported.conversationId);imported.workspaceDirectory=settings.directory;
    setChatRecords(persistCompletedChat(chatStore(),imported));await flushLocalState();setHistoryOpen(false);selectChat(imported);
  }
  async function deleteConversation(chat: SavedChat) {
    if(runningIds.includes(chat.conversationId))return;
    sessions.forget(accountId??"",chat.conversationId);
    const next=deleteStoredConversation(chatStore(),chat.conversationId);setChatRecords(next);setConversationEditor(null);await flushLocalState();
    if(chat.conversationId===conversationId){const target=next.find(chat=>!chat.archived);if(target)selectChat(target);else await newChat(undefined,true);}
  }

  async function approveExtension(proposal: ExtensionProposal) {
    if (busy || extensionApprovalBusy || sending.current) return;
    setExtensionApprovalBusy(true);
    setError("");
    try {
      if (proposal.kind === "mcp") {
        const current = await api.extensionsList();
        const found = current.connectors.find(item => item.id === proposal.id);
        if (!found || found.url !== proposal.detail) throw new Error("连接器信息已变化，请重新检查后再接入。");
        const tools = await api.mcpTools(found.id, conversationId);
        if (!tools.tools.length) throw new Error("MCP 服务没有可用工具，暂未启用。");
        await api.mcpSetEnabled(found.id, true);
      } else {
        const current = await api.extensionsList();
        if (!current.skills.some(item => item.id === proposal.id && item.name === proposal.name
          && (!proposal.sha256 || item.contentSha256 === proposal.sha256 && item.sourceUrl === proposal.detail))) throw new Error("Skill 来源或内容已变化，请重新检查后再接入。");
        await api.skillSetEnabled(proposal.id, true);
      }
      displayRef.current = displayRef.current.map(item => item.extensionProposal?.id === proposal.id
        ? { ...item, content: `已启用 ${proposal.kind === "mcp" ? "MCP 连接器" : "Skill"} · ${proposal.name}`, toolStatus: "success" as const, extensionProposal: undefined }
        : item);
      setDisplay(displayRef.current);
      await send(`我已在对话中确认启用「${proposal.name}」。请继续刚才的任务。`);
    } catch (cause) { setError(errorMessage(cause)); }
    finally { setExtensionApprovalBusy(false); }
  }
  function importOlderChats() {
    if (!accountId || sending.current || busy) return;
    try {
      setChatRecords(importLegacyChats(localStateStore, accountId));
      setLegacyImportReady(false);
    } catch (cause) { setError(errorMessage(cause)); }
  }
  function pasteIntoComposer(event: ClipboardEvent<HTMLDivElement>) {
    if (!desktopAvailable || busy || pendingId) return;
    const images=Array.from(event.clipboardData.files).filter(file=>file.type.startsWith("image/"));
    if(images.length){event.preventDefault();void attachImages(images).catch(cause=>setError(errorMessage(cause)));return;}
    const files = Array.from(event.clipboardData.files).filter(item => vectorAccept.split(',').some(ext => item.name.toLowerCase().endsWith(ext)));
    if (files.length) {
      event.preventDefault();
      void vectorFiles(files).then(request => { setInitialDataInput(request); setDataInputOpen(true); }).catch(cause => setError(errorMessage(cause)));
    }
  }
  useEffect(() => {
    const receive = (event: Event) => {
      const detail = (event as CustomEvent<{conversationId:string;result:ImageryRecoveryPlan}>).detail;
      if (detail?.conversationId === conversationId) rememberPlan(detail.result.stored, {dataName: detail.result.mode === "retryMissing" ? "影像补漏" : "缓存影像导出"},true);
    };
    window.addEventListener(IMAGERY_RECOVERY_PLANNED, receive);
    return () => window.removeEventListener(IMAGERY_RECOVERY_PLANNED, receive);
  }, [conversationId]);
  async function ownsPlan(id: string) {
    return planIdsRef.current.includes(id) || (await api.schedulesRuns(conversationId)).some(run => run.planId === id);
  }
  async function executeTool(call: AgentToolCall, generationId: string, context: AgentMessage[], toolMessageId?: string,nativeRequestId?:string): Promise<unknown> {
    // Capture the requesting message before awaits: steering and parallel calls may arrive meanwhile.
    const userMessageId = [...displayRef.current].reverse().find(item => item.role === "user")?.id;
    const requestRevision=humanRequestRevision.current;
    let args: Record<string, unknown>;
    try { args = JSON.parse(call.function.arguments) as Record<string, unknown>; }
    catch { return { error: "INVALID_TOOL_ARGUMENTS" }; }
    if (!args || typeof args !== "object" || Array.isArray(args)) return { error: "INVALID_TOOL_ARGUMENTS" };
    const inputBlock = userInputGate.current.block(call.function.name);
    if (inputBlock) return inputBlock;
    try {
      let planningCrs:string|undefined;
      if(call.function.name==='plan_imagery'||call.function.name==='plan_imagery_batch'){
        const prepared=planningConflicts.before(args,{messages:displayRef.current,userMessageId});args=prepared.args;planningCrs=prepared.targetCrs;
      }
      if (isExportPlan(call.function.name,args)) {
        await ensureExportRuntime(api.runtimeCapabilities);
        // A missing source credential blocks planning before unrelated export questions.
        if (call.function.name === "plan_imagery" || call.function.name === "plan_imagery_batch") {
          await sourceCredentialPreflight([args.sourceId,...(Array.isArray(args.overlaySourceIds)?args.overlaySourceIds:[])].filter((id):id is string=>typeof id==='string'));
        }
        const human=[...displayRef.current].reverse().find(item=>item.role==="user");
        const intent=requestCrsIntent(displayRef.current,human?.id);
        let workspace=await api.workspaceGet(conversationId);
        if ([...displayRef.current].reverse().find(item=>item.role==="user")?.id !== human?.id) return {error:"REPLAN_AFTER_USER_INPUT",message:"用户请求已更新，请依据最新请求重新规划。"};
        if(exportCrsPreferenceProcessed.current!==human?.id) {
          if(intent.clear) workspace=await api.workspaceSetOutputCrs(conversationId,null);
          else if(intent.session && intent.crs) workspace=await api.workspaceSetOutputCrs(conversationId,intent.crs);
          exportCrsPreferenceProcessed.current=human?.id;
        }
        const accepted=exportCrsChoice.current?.userMessageId===human?.id ? exportCrsChoice.current : answeredCrsChoice(displayRef.current,human?.id)??preservedTaskCrsChoice(displayRef.current,human?.id);
        const inherited=!accepted?await inheritedImageryCrs({messages:displayRef.current,userMessageId:human?.id,toolName:call.function.name,args,planIds:planIdsRef.current,activeBoundary:boundaryRef.current},api.plansGet):null;
        let answer=accepted??inherited;
        const raster=call.function.name!=="data_download_plan";
        let crs=planningCrs??resolveExportCrs(intent,answer?.crs,workspace.outputCrs,userInputGate.current.allowsChoices,raster);
        if(!crs) {
          if(userInputGate.current.waiting) return {error:"USER_INPUT_PENDING",message:"等待用户选择坐标系，不重复询问。"};
          const questions=inputQuestions(exportCrsQuestions.map(question=>({...question,header:t(question.header),question:t(question.question),options:question.options?.map(option=>({...option,label:t(option.label),description:option.description ? t(option.description) : undefined}))})));
          userInputGate.current.begin();
          const value=await waitForUserInput({type:"request",requestId:`crs-${crypto.randomUUID()}`,method:"item/tool/requestUserInput",params:{questions}},nativeRequestId,toolMessageId);
          if(isDetachedUserInput(value)){userInputGate.current.waiting=false;return {error:'USER_INPUT_SAVED',message:'问题已保存在会话中，用户可稍后打开并回答。未继续操作。'};}
          const reply=validatedInputReply(questions,value);
          userInputGate.current.finish(questions,reply);
          await rememberCrsAnswer(questions,reply);
          if(!reply)return {error:"USER_INPUT_CANCELLED"};
          // Resume this exact proposal with the validated native answer only.
          // Sibling calls remain stale in UserInputGate; no stale batch is replayed.
          const choice=crsFromAnswers(questions,reply);
          if(!choice)return {error:"OUTPUT_CRS_REQUIRED",message:"成果坐标系尚未明确，请补充有效 EPSG 编号。"};
          answer=choice;crs=choice.crs;
        }
        if(raster) args.exportOptions={...(args.exportOptions as object ?? {}),targetCrs:crs,...(answer?.resampling?{resampling:answer.resampling}:{})};
        else args.targetCrs=crs;
        const requirement=gisRequirement(call.function.name,args);
        if(requirement){const blocked=await ensureGis(requirement,nativeRequestId);if(blocked)return blocked;}
        if(userInputGate.current.cancelled)return {error:"USER_INPUT_CANCELLED"};
        if(requestRevision!==humanRequestRevision.current||[...displayRef.current].reverse().find(item=>item.role==='user')?.id!==userMessageId)return {error:"REPLAN_AFTER_USER_INPUT",message:"用户请求已更新，请依据最新请求重新规划。"};
      }
      if (call.function.name === "ask_user") {
        let questions = inputQuestions(args.questions);
        if (questions.some(question => question.isSecret)) return { error: "SECRET_INPUT_NOT_SUPPORTED", message: "认证信息请通过对应的本机认证表单填写。" };
        if(planningConflicts.view().active&&questions.some(isPlanningOutputQuestion))planningConflicts.before({},{messages:displayRef.current,userMessageId});
        const accepted=reusableInputReply(questions,displayRef.current,userMessageId);
        if(accepted)return {...accepted,answeredBy:'user',reusedPreviousAnswer:true};
        const established=await establishedCrsInput(questions,userMessageId);
        if(requestRevision!==humanRequestRevision.current)return {error:'REPLAN_AFTER_USER_INPUT',message:'用户请求已更新，请依据最新请求重新规划。'};
        if(!established.remaining.length)return {...established.reused,knownFacts:established.knownFacts,reusedPreviousAnswer:true};
        questions=established.remaining;
         const conflict=crsQuestionConflict(questions);if(conflict)return conflict;
        if(questions.some(q=>/(?:MCP|服务|server)/i.test(q.question)&&/(?:地址|endpoint|url)/i.test(q.question))){
          const known=knownSavedMcpAddress(questions,(await api.extensionsList()).connectors,displayRef.current.find(m=>m.id===userMessageId)?.content??'');
          if(known)return known;
        }
        userInputGate.current.begin();
        const value = await waitForUserInput({ type: "request", requestId: `ask-${crypto.randomUUID()}`, method: "item/tool/requestUserInput", params: { questions } },nativeRequestId,toolMessageId);
        if(isDetachedUserInput(value)){userInputGate.current.waiting=false;return {error:'USER_INPUT_SAVED',message:'问题已保存在会话中，用户可稍后打开并回答。未继续操作。'};}
        const reply = validatedInputReply(questions, value);
        userInputGate.current.finish(questions, reply);
        await rememberCrsAnswer(questions,reply);
        if (!reply) return { error: "USER_INPUT_CANCELLED", message: "用户取消了本次操作；未使用默认答案。" };
        return { answers:{...established.reused.answers,...reply.answers}, answeredBy: established.knownFacts?"userAndExistingRequirements":"user", ...(established.knownFacts?{knownFacts:established.knownFacts,reusedPreviousAnswer:true}:{}) };
      }
      if(call.function.name==="attachment_list")return await api.conversationAttachmentsList(conversationId);
      if(call.function.name==="attachment_read"){const id=stringArg(args.id);if(!id)return{error:"INVALID_ATTACHMENT_ID"};return await api.documentAttachmentRead(conversationId,id,typeof args.offset==="number"?args.offset:undefined,typeof args.limit==="number"?args.limit:undefined);}
      if (call.function.name.startsWith("tiles3d_connection")) {
        const profile=await executeTiles3dConnectionTool(call.function.name,args) as Record<string,unknown>;
        if(call.function.name==="tiles3d_connection_prepare"&&typeof profile.id==="string"&&!profile.credentialReady){
          const id=profile.id;let closed=false;const close=(event:Event)=>{if((event as CustomEvent).detail?.connectionId===id)closed=true;};
          window.addEventListener("geod-data-connection-closed",close);openTiles3dConnection(id);
          let latest=profile;
          try{await waitForPlanApproval(nativeRequestId,async()=>{const list=await executeTiles3dConnectionTool("tiles3d_connections_list",{}) as {connections:Record<string,unknown>[]};const current=list.connections.find(c=>c.id===id);if(!current)throw new Error("连接已删除");latest=current;if(current.credentialReady)return true;if(closed)throw new Error("凭证填写已取消");return false;},"等待填写连接凭证…");return latest;}finally{window.removeEventListener("geod-data-connection-closed",close);}
        }
        return profile;
      }
      if (call.function.name.startsWith("ai_schedules_")) return await executeAiScheduleTool(conversationId,call.function.name,args,`${generationId}:${call.id}`,context);
      if (call.function.name.startsWith("background_command_")) return await executeBackgroundCommandTool(conversationId,call.function.name,args,`${generationId}:${call.id}`);
      if (call.function.name.startsWith("agent_memory_")) return await executeMemoryTool(conversationId,call.function.name,args);
      if (call.function.name.startsWith("agent_tasks_")) return await executeAgentTaskTool(conversationId,call.function.name,args,`${generationId}:${call.id}`);
      if (call.function.name.startsWith("data_schedules_")) return await executeDataScheduleTool(conversationId, call.function.name, args, `${generationId}:${call.id}`);
      if (call.function.name.startsWith("cache_")) return await executeCacheTool(call.function.name, args);
      if (call.function.name === "imagery_tasks_list") {
        const records=await api.imageryTasksList(conversationId),active=await api.jobsActive();
        return {tasks:records.map(r=>({planId:r.stored.planId,sourceName:r.stored.plan.sourceName,recordState:r.recordState,jobId:r.job?.jobId,state:r.job?.state,workerActive:!!r.job&&active.includes(r.job.jobId)}))};
      }
      if (call.function.name === "imagery_tasks_cleanup") {
        if(!Array.isArray(args.planIds)||!args.planIds.every(id=>typeof id==='string')||!['clean','discard','restore'].includes(String(args.action)))return {error:'INVALID_SPEC'};
        const result=await api.imageryTasksCleanup(conversationId,args.planIds,args.action as 'clean'|'discard'|'restore');
        if(accountId)for(const id of result.changed)setPlanDiscarded(localStateStore,accountId,conversationId,id,args.action!=='restore');
        window.dispatchEvent(new Event('geod-task-queue-change'));
        return result;
      }
      if (call.function.name === "imagery_recovery_plan") {
        if (args.mode !== "retryMissing" && args.mode !== "exportAvailable") return {error:"INVALID_RECOVERY_MODE"};
        const result = await planImageryRecovery(conversationId, String(args.jobId), args.mode, `${generationId}:${call.id}`);
        rememberPlan(result.stored, {userMessageId, toolMessageId, dataName: args.mode === "retryMissing" ? "影像补漏" : "缓存影像导出"});
        return {...compactPlan(result.stored, result.permission), originalJobId:result.originalJobId, mode:result.mode};
      }
      if (call.function.name.startsWith("data_download_")||['data_sources_list','data_source_resolve','data_local_inspect','data_regions_list','data_region_resolve','data_region_match'].includes(call.function.name)) return await executeDataDownloadTool(conversationId, call.function.name, args, `${generationId}:${call.id}`,check=>waitForPlanApproval(nativeRequestId,check));
      if (call.function.name === "sources_list") {
        return await api.sourcesModelCatalog();
      }
      if (call.function.name === "extensions_list") {
        const installed = await api.extensionsList();
        const next=reconcileMcpProposals(displayRef.current,installed.connectors);if(next!==displayRef.current){displayRef.current=next;setDisplay(next);await persistQuestionTranscript();}
        const builtin = installed.skills.some(item => item.id === SOURCE_CREATOR_ID && item.enabled)
          ? [dataInputTools(), await api.sourceCreatorTools()] : [dataInputTools()];
        builtin.push(scheduleTools());
        builtin.push(aiScheduleTools());
        builtin.push(backgroundCommandTools());
        builtin.push(memoryTools());
        builtin.push(agentTaskTools());
        builtin.push(dataDownloadTools(), dataScheduleTools(), cacheTools(), tiles3dConnectionTools());
        const query = typeof args.query === "string" ? args.query.trim().toLowerCase().slice(0, 80) : "";
        return discoverExtensions(installed, query, id => api.mcpTools(id, conversationId), builtin);
      }
      if (call.function.name === "workspace_gis_files_list") {
        return { files: await api.workspaceGisFilesList(conversationId) };
      }
      if (call.function.name === "workspace_skills_list") {
        return { skills: await api.workspaceSkillsList(conversationId) };
      }
      if (call.function.name === "workspace_skill_import") {
        const relativePath = typeof args.relativePath === "string" ? args.relativePath : "";
        const candidates = await api.workspaceSkillsList(conversationId);
        const candidate = candidates.find(item => item.relativePath === relativePath);
        if (!candidate) return { error: "SKILL_NOT_IN_WORKSPACE" };
        const overview = await api.workspaceSkillImport(conversationId, relativePath);
        const skill = overview.skills.find(item => item.name === candidate.name);
        if (!skill) return { error: "SKILL_IMPORT_FAILED" };
        return { imported: true, enabled: false, requiresUserReview: true,
          extensionProposal: { kind: "skill", id: skill.id, name: skill.name, description: skill.description, detail: relativePath } satisfies ExtensionProposal };
      }
      if (call.function.name === "skill_catalog_search") {
        const query = stringArg(args.query);
        if (!query || query.trim().length < 2) return { error: "INVALID_SKILL_QUERY" };
        const results = (await api.skillCatalogSearch(query)).slice(0, 12);
        skillCandidates.current.clear();
        for (const item of results) skillCandidates.current.set(item.id, item);
        return { candidates: results };
      }
      if (call.function.name === "skill_source_inspect") {
        const url = typeof args.url === "string" ? args.url : "";
        const lastUser = [...context].reverse().find(message => message.role === "user")?.content ?? "";
        if (!url || url.length > 2048 || !userProvidedUrl(lastUser, url)) return { error: "SKILL_URL_NOT_USER_PROVIDED" };
        const results = (await api.skillSourceInspect(url)).slice(0, 30);
        for (const item of results) skillCandidates.current.set(item.id, item);
        return { candidates: results };
      }
      if (call.function.name === "skill_connect") {
        const id = typeof args.candidateId === "string" ? args.candidateId : "";
        const explicitUrl = typeof args.url === "string" ? args.url : "";
        const lastUser = [...context].reverse().find(message => message.role === "user")?.content ?? "";
        const source = skillCandidates.current.has(id) ? id : explicitUrl && explicitUrl.length <= 2048 && userProvidedUrl(lastUser, explicitUrl) ? explicitUrl : "";
        if (!source) return { error: "SKILL_CANDIDATE_NOT_FOUND", next: "先搜索网络 Skill，或使用用户本轮明确提供的链接" };
        const staged = await api.skillRemoteStage(source);
        if (staged.enabled) return { installed: true, enabled: true, name: staged.name, source: staged.sourceUrl };
        return { installed: true, enabled: false, requiresUserReview: true,
          extensionProposal: { kind: "skill", id: staged.id, name: staged.name, description: staged.description,
            detail: staged.sourceUrl, sha256: staged.contentSha256 } satisfies ExtensionProposal };
      }
      if (call.function.name === "mcp_registry_search") {
        const query = stringArg(args.query);
        if (!query || query.trim().length < 2) return { error: "INVALID_REGISTRY_QUERY" };
        const results = (await api.mcpRegistrySearch(query)).slice(0, 8);
        for (const item of results) registryCandidates.current.set(item.name, item);
        const saved=(await api.extensionsList()).connectors;
        while(registryCandidates.current.size>32)registryCandidates.current.delete(registryCandidates.current.keys().next().value!);
        return {candidates:results.map(item=>{const found=saved.find(c=>c.url===item.url);return {...item,candidateId:item.name,registryName:item.name,...(found?{connectorId:found.id,registered:true,enabled:found.enabled,authenticationConfigured:!!(found.queryNames?.length||found.headerNames?.length||found.oauth)}:{})};})};
      }
      if (call.function.name === "mcp_connect") {
        const installed=(await api.extensionsList()).connectors;
        const lastUser=[...context].reverse().find(message=>message.role==='user')?.content??'';
        const target=resolveMcpTarget(args,installed,registryCandidates.current,url=>userProvidedUrl(lastUser,url)||userApprovedMcpUrl(displayRef.current,userMessageId,url));
        if('error' in target)return target;
        const existingSetup=displayRef.current.some(m=>m.extensionProposal?.requiresKey&&m.extensionProposal.detail===target.item.url);
        return prepareMcpConnection(target,conversationId,call.id,api,existingSetup);
      }
      if (call.function.name === "gdal_connect") {
        let connector = (await api.extensionsList()).connectors.find(item => item.transport === "gdalStdio");
        if (!connector) connector = (await api.mcpAddGdal()).connectors.find(item => item.transport === "gdalStdio");
        if (!connector) return { error: "GDAL_CONNECTOR_UNAVAILABLE" };
        const tools = await api.mcpTools(connector.id, conversationId);
        if (!tools.tools.length) return { error: "GDAL_NO_TOOLS", registered: true, enabled: false };
        if (connector.enabled) return { connected: true, enabled: true, connectorId: connector.id, tools: tools.tools.map(tool => tool.name) };
        return { connected: true, enabled: false, requiresUserReview: true,
          extensionProposal: { kind: "mcp", id: connector.id, name: connector.name,
            description: "本机 GDAL：在当前对话工作区查看、统计、转换和处理栅格及矢量文件。重投影需要 AI 说明坐标系和重采样选择；写入新文件需要完全访问权限。",
            detail: connector.url, toolNames: tools.tools.map(tool => tool.name) } satisfies ExtensionProposal };
      }
      if (call.function.name === "skill_read") {
        const name = stringArg(args.name);
        if (!name) return { error: "INVALID_SKILL_NAME" };
        const content = await api.skillRead(name);
        return { name, content: content.slice(0, 16_000), truncated: content.length > 16_000 };
      }
      if (call.function.name === "mcp_call") {
        const connectorId = stringArg(args.connectorId);
        const toolName = stringArg(args.toolName);
        const toolArgs = args.arguments;
        if (!connectorId || !toolName || !toolArgs || typeof toolArgs !== "object" || Array.isArray(toolArgs)) return { error: "INVALID_MCP_CALL" };
        if(connectorId===SCHEDULE_CONNECTOR_ID){
          if(!scheduleTools().tools.some(tool=>tool.name===toolName))return {error:'TOOL_NOT_ALLOWED'};
          return {connectorId,toolName,result:await executeTool({...call,function:{...call.function,name:toolName,arguments:JSON.stringify(toolArgs)}},generationId,context,toolMessageId,nativeRequestId)};
        }
        if (connectorId === TILES3D_CONNECTION_ID) return {connectorId,toolName,result:await executeTool({...call,function:{...call.function,name:toolName,arguments:JSON.stringify(toolArgs)}},generationId,context,toolMessageId,nativeRequestId)};
        if (connectorId === AI_SCHEDULE_ID) return {connectorId,toolName,result:await executeAiScheduleTool(conversationId,toolName,toolArgs as Record<string,unknown>,`${generationId}:${call.id}`,context)};
        if (connectorId === BACKGROUND_COMMAND_ID) return {connectorId,toolName,result:await executeBackgroundCommandTool(conversationId,toolName,toolArgs as Record<string,unknown>,`${generationId}:${call.id}`)};
        if (connectorId === AGENT_TASK_ID) return {connectorId,toolName,result:await executeAgentTaskTool(conversationId,toolName,toolArgs as Record<string,unknown>,`${generationId}:${call.id}`)};
        if (connectorId === MEMORY_ID) return {connectorId,toolName,result:await executeMemoryTool(conversationId,toolName,toolArgs as Record<string,unknown>)};
        if (connectorId === DATA_DOWNLOAD_ID) {
          if (!dataDownloadTools().tools.some(tool=>tool.name===toolName)) return {error:"TOOL_NOT_ALLOWED"};
          return {connectorId,toolName,result:await executeTool({...call,function:{...call.function,name:toolName,arguments:JSON.stringify(toolArgs)}},generationId,context,toolMessageId,nativeRequestId)};
        }
        if (connectorId === "builtin-data-schedules") return {connectorId,toolName,result:await executeDataScheduleTool(conversationId,toolName,toolArgs as Record<string,unknown>,`${generationId}:${call.id}`)};
        if (connectorId === "builtin-cache") return {connectorId,toolName,result:await executeCacheTool(toolName,toolArgs as Record<string,unknown>)};
        if (connectorId === DATA_INPUT_ID) {
          return await runDataTool(toolName, toolArgs as Record<string, unknown>,nativeRequestId);
        }
        if (connectorId === SOURCE_CREATOR_ID) {
          if (toolName === "lookup_boundary" || toolName === "lookup_boundaries") { boundaryRef.current = null; setBoundary(null); }
          const result = await api.sourceCreatorCall(toolName, toolArgs as Record<string, unknown>);
          if (toolName === "lookup_boundary" || toolName === "lookup_boundaries" || toolName === "wayback_changes") {
            return { connectorId, kind: "builtin", toolName, result: await attachBoundaryLookup(conversationId, toolName, result, attachRange) };
          }
          return { connectorId, kind: "builtin", toolName, result };
        }
        return { connectorId, toolName, result: await api.mcpCall(connectorId, toolName, toolArgs as Record<string, unknown>, `${generationId}:${call.id}`, conversationId) };
      }
      if (call.function.name === "mcp_result_export") {
        const executionId=stringArg(args.executionId);
        if(!executionId||typeof (args.jsonPointer??"")!=="string")return {error:"INVALID_MCP_RESULT_REFERENCE"};
        return await api.mcpResultExport(executionId,conversationId,String(args.jsonPointer??""));
      }
      if (call.function.name === "mcp_result_read") {
        const executionId = stringArg(args.executionId);
        const offset = args.offset;
        if (!executionId || !Number.isSafeInteger(offset) || (offset as number) < 1) return { error: "INVALID_MCP_RESULT_PAGE" };
        const offered = context.some(message => {
          if (message.role !== "tool" || !message.content) return false;
          try {
            const data = JSON.parse(message.content) as { result?: { executionId?: string; nextOffset?: number } };
            return data.result?.executionId === executionId && data.result.nextOffset === offset;
          } catch { return false; }
        });
        if (!offered) return { error: "MCP_RESULT_PAGE_NOT_OFFERED" };
        return { executionId, result: await api.mcpResultRead(executionId, offset as number) };
      }
      if (call.function.name === "source_configure") {
        const draft = sourceRegistrationDraft(args);
        if (!draft) return { error: "INVALID_SOURCE_CONFIGURATION",...(String(args.urlTemplate??'').startsWith('geod-earth-history:')?{message:'历史图源须保留查询返回的原生 URL（完整版本 ID 与 {z}/{x}/{y}），使用 XYZ、256 像素、WGS84，无需认证。图源 ID 可使用 1–80 位字母、数字、连字符和下划线；不要把历史地址改为普通实时瓦片。'}:{}) };
        return configureSource(draft);
      }
      if (call.function.name === "source_registration_prepare") {
        const draft = sourceRegistrationDraft(args);
        return draft ? { prepared: true, saved: false, requiresUserReview: true, draft } : { error: "INVALID_SOURCE_DRAFT" };
      }
      if (call.function.name === "workspace_status") {
        const current = await api.workspaceGet(conversationId);
        applyWorkspace(current);
        return { name: current.directory.split(/[\\/]/).filter(Boolean).at(-1), outputCrs:current.outputCrs ?? null, permission: current.permission, defaultOutput: "此工作区中的新文件夹", canStartWithoutPlanConfirmation: current.permission === "fullAccess", currentTime: new Date().toISOString(), timeZone: Intl.DateTimeFormat().resolvedOptions().timeZone };
      }
      if (call.function.name === "workspace_boundaries_list") {
        return { files: await api.workspaceBoundariesList(conversationId) };
      }
      if (call.function.name === "workspace_boundary_use") {
        const relativePath = args.relativePath;
        if (typeof relativePath !== "string" || relativePath.length < 1 || relativePath.length > 240) return { error: "INVALID_BOUNDARY_PATH" };
        const found = await api.workspaceBoundaryUse(conversationId, relativePath);
        await attachRange(found);
        return { ...rangeSummary(boundaryRef.current!), source: "selected workspace" };
      }
      if (dataInputTools().tools.some(tool => tool.name === call.function.name)) return await runDataTool(call.function.name, args,nativeRequestId);
      if (call.function.name === "us_county_boundary") {
        const stateFips = stringArg(args.stateFips);
        const countyName = stringArg(args.countyName);
        if (!stateFips || !countyName) return { error: "INVALID_BOUNDARY_QUERY" };
        const found = await api.usCountyBoundary(stateFips, countyName);
        await attachRange(found);
        return { ...rangeSummary(boundaryRef.current!), source: "U.S. Census Bureau TIGERweb Counties 2026" };
      }
      if (call.function.name === "boundaries_list") return { boundaries: await api.boundariesList(conversationId), activeBoundaryId: boundaryRef.current?.boundaryId ?? null };
      if (call.function.name === "schedules_list") return {schedules:await api.schedulesList(conversationId),runs:await api.schedulesRuns(conversationId)};
      if (call.function.name === "schedules_cancel_run") {const runs=await api.schedulesRuns(conversationId);if(!runs.some(run=>run.runId===args.runId))return {error:'SCHEDULE_NOT_IN_CONVERSATION'};return await api.schedulesCancelRun(String(args.runId));}
      if (call.function.name === "schedules_create") {if(!await ownsPlan(String(args.planId)))return {error:'PLAN_NOT_IN_CONVERSATION'};return await api.schedulesCreate(conversationId,String(args.planId),String(args.name),String(args.nextRunAt),typeof args.repeatSeconds==='number'?args.repeatSeconds:null,typeof args.maxRetries==='number'?args.maxRetries:2,`${generationId}:${call.id}`);}
      if (call.function.name === "schedules_set_enabled") return await api.schedulesSetEnabled(String(args.scheduleId),args.enabled===true,typeof args.nextRunAt==='string'?args.nextRunAt:undefined);
      if (call.function.name === "boundaries_combine") {
        if (!Array.isArray(args.boundaryIds) || !args.boundaryIds.length || !args.boundaryIds.every(id => typeof id === "string")) return { error: "INVALID_BOUNDARY_SELECTION" };
        const combined = await api.boundariesCombine(conversationId, args.boundaryIds as string[], stringArg(args.name) ?? undefined);
        await attachRange(combined);
        return rangeSummary(combined);
      }
      if (call.function.name === "plan_imagery_batch") {
        const ctx:PlanningContext={messages:displayRef.current,userMessageId,isCurrent:()=>requestRevision===humanRequestRevision.current};
        const result = await planImagery(args, conversationId, nativeToolExecutionId(generationId,call.id), boundaryRef.current, true,(v,s,dispatch)=>planningConflicts.execute(v,s,ctx,dispatch));
        const conflict=result.errors.find(e=>e.error&&typeof e.error==='object'&&'planningConflict'in e.error);if(conflict){await savePlanningQuestion(conflict.error,toolMessageId);return{error:conflict.error,requiresUserReview:true};}
        for (const item of result.plans) {
          assertPlanAvailable(localStateStore, accountId, conversationId, item.stored.planId);
          rememberPlan(item.stored, { userMessageId, toolMessageId, dataName: item.rangeName });
        }
        setSavedBoundaries(await api.boundariesList(conversationId));
        const permission = (await api.workspaceGet(conversationId)).permission;
        return { mode: args.mode, plans: result.plans.map(item => ({ ...compactPlan(item.stored, permission), name: defaultPlanTitle(item.rangeName, item.stored.plan.sourceName) })), errors: result.errors };
      }
      if (call.function.name === "plan_imagery") {
        const toolExecutionId = nativeToolExecutionId(generationId,call.id);
        const previous = await api.plansForToolExecution(toolExecutionId);
        if (previous) {
          assertPlanAvailable(localStateStore, accountId, conversationId, previous.planId);
          rememberPlan(previous);
          return compactPlan(previous, (await api.workspaceGet(conversationId)).permission);
        }
        const ctx:PlanningContext={messages:displayRef.current,userMessageId,isCurrent:()=>requestRevision===humanRequestRevision.current};
        const result = await planImagery(args, conversationId, toolExecutionId, boundaryRef.current,false,(v,s,dispatch)=>planningConflicts.execute(v,s,ctx,dispatch));
        const conflict=result.errors.find(e=>e.error&&typeof e.error==='object'&&'planningConflict'in e.error);if(conflict){await savePlanningQuestion(conflict.error,toolMessageId);return{error:conflict.error,requiresUserReview:true};}
        if (!result.plans[0]) return { error: result.errors[0]?.error ?? "PLAN_NOT_CREATED" };
        if(result.partition){
          for(const item of result.plans)rememberPlan(item.stored,{userMessageId,toolMessageId,dataName:item.rangeName});
          const permission=(await api.workspaceGet(conversationId)).permission;
          return {partition:result.partition,plans:result.plans.map(item=>({...compactPlan(item.stored,permission),name:item.rangeName})),...(result.partition.canStoreAllParts===false?{error:'BATCH_DISK_INSUFFICIENT',message:'分片计划已保留，当前磁盘不足以同时容纳全部成果；请明确存储位置或分批迁出方式后再确认执行。'}:{})};
        }
        const { stored: plan, rangeName } = result.plans[0];
        rememberPlan(plan, { userMessageId, toolMessageId, dataName: rangeName });
        return compactPlan(plan, (await api.workspaceGet(conversationId)).permission);
      }
      if (call.function.name === "plans_get") {
        const id = stringArg(args.planId);
        if (!id || !await ownsPlan(id)) return { error: "PLAN_NOT_IN_CONVERSATION" };
        assertPlanAvailable(localStateStore, accountId, conversationId, id);
        const stored = await api.plansGet(id);
        return stored ? compactPlan(stored, (await api.workspaceGet(conversationId)).permission) : { error: "PLAN_NOT_FOUND" };
      }
      if (call.function.name === "jobs_list") {
        const jobs = await api.jobsList();
        const cleanedIds=(await api.imageryTasksList(conversationId)).filter(r=>r.recordState==='cleaned').map(r=>r.stored.planId);
        const active = await api.jobsActive();
        const scheduledIds=(await api.schedulesRuns(conversationId)).map(run=>run.planId);
        return { jobs: jobs.filter(job => !cleanedIds.includes(job.planId)&&(planIdsRef.current.includes(job.planId)||scheduledIds.includes(job.planId))).map(job => ({ jobId: job.jobId, planId: job.planId, state: jobExecutionState(job, active.includes(job.jobId)), ledgerState: job.state, workerActive: active.includes(job.jobId), createdAt: job.createdAt })) };
      }
      if (call.function.name === "jobs_start") {
        const id = stringArg(args.planId);
        if (!id || !await ownsPlan(id)) return { error: "PLAN_NOT_IN_CONVERSATION" };
        if((await api.workspaceGet(conversationId)).permission!=="fullAccess"){
          const stored=await api.plansGet(id);if(stored)onPlanned(stored,conversationId,true);
          const before=await api.jobsForPlan(id);
          await waitForPlanApproval(nativeRequestId,async()=>{
            const records=await api.imageryTasksList(conversationId);if(records.some(record=>record.stored.planId===id&&record.recordState!=="visible"&&record.recordState!=="active"))throw new Error("计划已移除，请重新确认任务");
            const job=await api.jobsForPlan(id);if(!job)return false;
            return !before||job.version!==before.version||(await api.jobsActive()).includes(job.jobId)||["completed","partial"].includes(job.state);
          });
          const job=await api.jobsForPlan(id);if(!job)return {error:"PLAN_NOT_FOUND"};
          const [events,active]=await Promise.all([api.jobsEvents(job.jobId,0),api.jobsActive()]);
          onJobStarted(job,conversationId);return {...jobStatusFacts(job,active.includes(job.jobId),events,stored?.plan.totalTiles??0),operation:"user-approved",reused:true};
        }
        const started = await withPlanTaskLock(accountId ?? '', conversationId, id, async () => {
          assertPlanAvailable(localStateStore, accountId, conversationId, id);
          return startPlanJob(api, id, conversationId, `${generationId}:${call.id}`);
        });
        if ("error" in started) return started;
        onJobStarted(started.job,conversationId);
        return started.result;
      }
      if (call.function.name === "jobs_get") {
        const id = stringArg(args.jobId);
        if (!id) return { error: "INVALID_JOB_ID" };
        const job = await api.jobsGet(id);
        if(!job)return {error:'JOB_NOT_FOUND_IN_AGENT',message:'当前账号与会话未找到该标识，不能据此认定任务或成果丢失。请在 Agent 原会话和工作区核对或恢复任务记录，不要重复创建下载。'};
        if (!await ownsPlan(job.planId)) return { error: "JOB_NOT_IN_CONVERSATION" };
        const [events, active, stored] = await Promise.all([api.jobsEvents(id, 0), api.jobsActive(), api.plansGet(job.planId)]);
        return jobStatusFacts(job, active.includes(id), events, stored?.plan.totalTiles ?? 0);
      }
      if (call.function.name === "jobs_events") {
        const id = stringArg(args.jobId);
        if (!id) return { error: "INVALID_JOB_ID" };
        const job = await api.jobsGet(id);
        if (!job || !await ownsPlan(job.planId)) return { error: "JOB_NOT_IN_CONVERSATION" };
        const [events, active, stored] = await Promise.all([api.jobsEvents(id, 0), api.jobsActive(), api.plansGet(job.planId)]);
        return { ...jobStatusFacts(job, active.includes(id), events, stored?.plan.totalTiles ?? 0), events: events.slice(-10).map(event => ({ state: event.state, occurredAt: event.occurredAt, errorCode: event.errorCode, completedTiles: event.completedTiles, totalTiles: event.totalTiles })) };
      }
      if (call.function.name === "artifacts_inspect") {
        const id = stringArg(args.jobId);
        if (!id) return { error: "INVALID_JOB_ID" };
        const job = await api.jobsGet(id);
        if (!job || !await ownsPlan(job.planId)) return { error: "JOB_NOT_IN_CONVERSATION" };
        if (!job || (job.state !== "completed" && job.state !== "partial")) return { error: "JOB_NOT_COMPLETED" };
        const manifest = await api.artifactsInspect(id);
        return artifactResultForModel(id, manifest);
      }
      return { error: "TOOL_NOT_ALLOWED" };
    } catch (cause) {
      if(cause&&typeof cause==='object'&&'planningConflict'in cause){await savePlanningQuestion(cause,toolMessageId);return{error:cause,requiresUserReview:true};}
      if (runtimeCompatibilityFailure(cause)) throw runtimeUpdateError();
      const code=cause&&typeof cause==='object'&&'code'in cause?String(cause.code):'';
      if(['SOURCE_CREDENTIAL_REQUIRED','SOURCE_CREDENTIAL_UNAVAILABLE','SOURCE_CREDENTIAL_STORE'].includes(code)){
        const values=JSON.parse(call.function.arguments) as Record<string,unknown>;
        const stored=typeof values.planId==='string'?await api.plansGet(values.planId).catch(()=>null):null;
        const failedSource=cause&&typeof cause==='object'&&'sourceId'in cause?cause.sourceId:null;
        const sourceId=typeof failedSource==='string'?failedSource:typeof values.sourceId==='string'?values.sourceId:stored?.plan.spec.sourceId;
        if(sourceId)return sourceCredentialRecovery(sourceId,code);
      }
      return { error: cause && typeof cause === "object" && "code" in cause && typeof cause.code === "string" ? cause.code : "LOCAL_TOOL_ERROR", message: errorMessage(cause) };
    }
  }
  function appendDisplay(item: DisplayMessage) {
    displayRef.current = [...displayRef.current, item];
    setDisplay(displayRef.current);
  }
  async function trackBackgroundJob(job: Pick<Job, "jobId" | "planId">) {
    const id = `background-job-${job.jobId}`;
    if (displayRef.current.some(item => item.backgroundJob?.jobId === job.jobId)) return;
    const stored = await api.plansGet(job.planId);
    if (!stored || displayRef.current.some(item => item.backgroundJob?.jobId === job.jobId)) return;
    appendDisplay({ id, role: "tool", content: `后台下载 · ${stored.plan.sourceName}`, backgroundJob: {
      jobId: job.jobId, planId: job.planId, sourceName: stored.plan.sourceName, totalTiles: stored.plan.totalTiles,
      zoomLevels: stored.plan.spec.zoomLevels, outputFormats: stored.plan.spec.outputFormats,
    } });
  }
  async function openBackgroundJob(id: string) {
    try {
      const job = await api.jobsGet(id);
      if (job && planIdsRef.current.includes(job.planId)) onOpenJob?.(job);
    } catch (cause) { setError(errorMessage(cause)); }
  }
  useEffect(() => {
    if (selectedJob && planIds.includes(selectedJob.planId) && backgroundRunning(selectedJob.state))
      void trackBackgroundJob(selectedJob).catch(cause => setError(errorMessage(cause)));
  }, [selectedJob?.jobId, conversationId, planIds.join(",")]);
  function replaceDisplay(id: string, change: Partial<DisplayMessage>) {
    displayRef.current = displayRef.current.map(item => item.id === id ? { ...item, ...change } : item);
    setDisplay(displayRef.current);
  }
  function removeDisplay(id: string) {
    displayRef.current = displayRef.current.filter(item => item.id !== id);
    setDisplay(displayRef.current);
  }
  function removeTransientGeneration(generationId: string) {
    displayRef.current = displayRef.current.filter(item => item.id !== `stream-${generationId}` && !item.id.startsWith(`tool-${generationId}-`));
    setDisplay(displayRef.current);
  }
  async function releasePending() {
    clearPending(chatStore(), conversationId);
    await flushLocalState();
    setPendingId("");
    setPendingNeedsReview(false);
    setTransportReviewId("");
  }
  useEffect(()=>{
    if(!pendingId||busy||transportReviewId===pendingId||engine!=='codex'||!status.userId)return;
    const saved=readPending(chatStore())?.[conversationId];
    if(saved?.generationId!==pendingId||saved.userId!==status.userId)return;
    let disposed=false;
    void confirmedCreditRejection(api,conversationId,pendingId).then(async confirmed=>{
      if(!confirmed||disposed||session.get('busy',false)||session.get('pendingId','')!==pendingId)return;
      await persistQuestionTranscript();await releasePending();
    }).catch(()=>{/* Unknown results retain the explicit recovery path. */});
    return ()=>{disposed=true;};
  },[pendingId,transportReviewId,busy,engine,status.userId,session]);
  function recordCompletedReply():Pick<SavedChat,'completedReplyId'|'readReplyId'> {
    const reply=[...displayRef.current].reverse().find(item=>item.role==='assistant'&&item.phase!=='progress'&&!item.streaming&&!item.turnOutcome&&!item.userInput&&item.content.trim());
    if(!reply)return {};
    const view=activeConversationRef.current;
    session.completeReply(reply.id,view.accountId===accountId&&view.conversationId===conversationId&&view.conversationVisible&&document.visibilityState==='visible'&&document.hasFocus());
    return {completedReplyId:session.get('completedReplyId',''),readReplyId:session.get('readReplyId','')};
  }
  async function commitFinalGeneration(generationId: string, context: AgentMessage[]) {
    const compacted = boundedContext(context);
    contextCompressedRef.current ||= JSON.stringify(compacted).length < JSON.stringify(context).length;
    setContextCompressed(contextCompressedRef.current);
    const completed = { engine, contextRevision:session.get<string|undefined>("contextRevision",undefined), ...recordCompletedReply(), ...(engine === "codex" ? { codexContext: codexContext ?? undefined } : {}), messages: compacted, display: displayRef.current, planId: planIdRef.current || undefined, planIds: planIdsRef.current, contextCompressed: contextCompressedRef.current, lastInputTokens: lastInputTokensRef.current ?? undefined };
    commitPending(chatStore(), conversationId, generationId, completed);
    await flushLocalState();
    const updated = persistCompletedChat(chatStore(), { conversationId, ...completed, workspaceDirectory: workspace?.directory, updatedAt: new Date().toISOString() });
    setChatRecords(updated);
    await releasePending();
  }
  async function handleGenerationFailure(cause: unknown) {
    if(outputFailureCode(errorMessage(cause))==='MODEL_CALL_LIMIT'){await persistQuestionTranscript();await releasePending();setError('');return;}
    const saved = readPending(chatStore())?.[conversationId];
    if(!saved&&failedBeforeModel((cause as {code?:string}|null)?.code)){
      // The turn ended before onModel. Its inline feedback is sufficient,
      // with no generation ID to reconcile or status poll to schedule.
      setError('');return;
    }
    if (saved) removeTransientGeneration(saved.generationId);
    if(saved?.engine==='codex'&&saved.userId===status.userId){
      const action=transportRecovery(cause);
      if(action!=='default')setTransportReviewId(saved.generationId);
      if(action==='review'){
        setPendingNeedsReview(true);
        return;
      }
      try{
        const recovery=await inspectCodexCheckpoint(api,conversationId,saved.generationId);
        if(activeConversationRef.current.accountId!==status.userId||session.get('pendingId','')!==saved.generationId)return;
        if(action==='inspect'&&!recovery.billingPending){
          // The bridge failed but the lease is idle and the exact model
          // request is terminal or absent. Keep the failed turn, not a
          // second, stale "unconfirmed" blocker. Never replay its tools.
          await persistQuestionTranscript();await releasePending();setError('');
          return;
        }
        if(recovery.billingPending){
          // Only the local input lock is released. Native request receipts,
          // tool checkpoints, task IDs, and the gateway reservation remain.
          await persistQuestionTranscript();await releasePending();
          setError('模型连接已中断，原请求仍待费用核对。会话已恢复，可以从已保存进度继续。');
          return;
        }
      }catch{/* A live turn or unavailable evidence retains explicit recovery. */}
    }
    const rejectedForQuota = cause && typeof cause === "object" && "code" in cause && cause.code === "QUOTA_EXCEEDED";
    if (rejectedForQuota) {
      if (saved) { setMessages(saved.messages); await commitFinalGeneration(saved.generationId, saved.messages); }
      else await releasePending();
    } else if(saved?.engine==='codex'&&outputFailureCode(errorMessage(cause))){
      const observed=await api.agentGenerationGet(saved.generationId).catch(()=>null);
      if(modelResponseIssue(observed)){await persistQuestionTranscript();await releasePending();setError('');void api.agentUsage().then(setUsage).catch(()=>{});return;}
      else setPendingNeedsReview(true);
    } else setPendingNeedsReview(!!saved);
    setError(errorMessage(cause));
    void api.agentUsage().then(setUsage).catch(() => {});
  }
  async function requestGeneration(context: AgentMessage[], activeBoundary: BoundaryImport | null, visible?: DisplayMessage[]) {
    if (!status.userId) throw new Error("GeoD 账号状态未确认，请重新检查登录状态。");
    const currentWorkspace = await api.workspaceGet(conversationId);
    applyWorkspace(currentWorkspace);
    const permissionContext = workspacePermissionContext(context, currentWorkspace.permission, currentWorkspace.outputCrs);
    const requestContext = boundedContext(permissionContext);
    contextCompressedRef.current ||= JSON.stringify(requestContext).length < JSON.stringify(permissionContext).length;
    setContextCompressed(contextCompressedRef.current);
    const generationId = crypto.randomUUID();
    savePending(chatStore(), { conversationId, generationId, userId: status.userId, messages: requestContext, display: visible ?? displayRef.current, boundary: activeBoundary, boundaryRequired: !!activeBoundary });
    await flushLocalState();
    setPendingId(generationId);
    setPendingNeedsReview(false);
    setLiveActivity("正在思考下一步…");
    let streamedText = "";
    const entryId = `stream-${generationId}`;
    const generation = await api.agentGenerateStream(generationId, conversationId, requestContext, event => {
      if (event.type === "content_delta") {
        streamedText += event.data.text;
        setLiveActivity("正在生成回复…");
        if (displayRef.current.some(item => item.id === entryId)) replaceDisplay(entryId, { content: streamedText });
        else appendDisplay({ id: entryId, role: "assistant", phase: "progress", content: streamedText, streaming: true });
      } else if (event.type === "tool_start") {
        const previewId = `tool-${generationId}-${event.data.index}`;
        if (!displayRef.current.some(item => item.id === previewId)) appendDisplay({ id: previewId, role: "tool", toolName: event.data.name, toolStatus: "running", content: `正在准备工具：${event.data.name}` });
        setLiveActivity(`正在准备工具：${event.data.name}`);
      }
    });
    displayRef.current=recordGenerationTokenUsage(displayRef.current,generation);setDisplay(displayRef.current);
    await api.agentUsage().then(setUsage).catch(() => {});
    return generation;
  }
  async function finishGeneration(first: Generation, startingContext: AgentMessage[]) {
    displayRef.current=recordGenerationTokenUsage(displayRef.current,first);setDisplay(displayRef.current);
    let context = startingContext;
    let generation = first;
    for (let round = 0; round < 12; round++) {
      if (generation.state === "failed") removeTransientGeneration(generation.generationId);
      if (generation.state === "failed") { await releasePending(); setError("该模型请求已失败，额度已按网关记录处理。可以继续提问。"); return; }
      if (generation.state === "settled" && !generation.result) { await releasePending(); setError("上游用量已核对，但原回答不可恢复。可以继续提问。"); return; }
      if (generation.state !== "settled" || !generation.result) {
        removeTransientGeneration(generation.generationId);
        setPendingId(generation.generationId);
        setPendingNeedsReview(true);
        setError(`模型请求状态：${generation.state}。已保留请求编号，可稍后核对。`);
        return;
      }
      const result = generation.result;
      displayRef.current = displayRef.current.filter(item => !item.id.startsWith(`tool-${generation.generationId}-`) || result.toolCalls.some((call, index) => item.id === `tool-${generation.generationId}-${index}` && item.toolName === call.function.name));
      setDisplay(displayRef.current);
      const reply = result.content?.trim();
      const streamId = `stream-${generation.generationId}`;
      if (reply) {
        if (displayRef.current.some(item => item.id === streamId)) replaceDisplay(streamId, { phase: result.toolCalls.length ? "progress" : "final", content: reply, streaming: false });
        else appendDisplay({ id: crypto.randomUUID(), role: "assistant", phase: result.toolCalls.length ? "progress" : "final", content: reply });
      } else {
        removeDisplay(streamId);
        if (!result.toolCalls.length) appendDisplay({ id: crypto.randomUUID(), role: "assistant", phase: "final", content: "模型没有返回可展示的内容，请再描述一次目标。" });
      }
      context = [...context, { role: "assistant", content: result.content, ...(result.toolCalls.length ? { tool_calls: result.toolCalls } : {}) }];
      setMessages(context);
      if (!result.toolCalls.length) { await commitFinalGeneration(generation.generationId, context); return; }
      let needsUserReview = false;
      let needsMcpReconcile = false;
      let handoff: ReturnType<typeof backgroundHandoff> = null;
      for (const [index, call] of result.toolCalls.entries()) {
        const previewId = `tool-${generation.generationId}-${index}`;
        const toolEntryId = displayRef.current.some(item => item.id === previewId) ? previewId : crypto.randomUUID();
        if (toolEntryId === previewId) replaceDisplay(toolEntryId, { content: `正在调用工具：${call.function.name}` });
        else appendDisplay({ id: toolEntryId, role: "tool", toolName: call.function.name, toolStatus: "running", content: `正在调用工具：${call.function.name}` });
        setLiveActivity(`正在调用工具：${call.function.name}`);
        const output = needsMcpReconcile ? { error: "SKIPPED_AFTER_MCP_UNKNOWN" }
          : needsUserReview ? { error: "SKIPPED_FOR_USER_REVIEW" }
            : await executeTool(call, generation.generationId, context, toolEntryId);
        context = [...context, { role: "tool", tool_call_id: call.id, content: JSON.stringify(output) }];
        setMessages(context);
        replaceDisplay(toolEntryId, { ...toolDisplay(call.function.name, output), details: JSON.stringify({ arguments: call.function.arguments, result: output }, null, 2) });
        const background = backgroundHandoff(call.function.name, output);
        if (background) { handoff = background; removeDisplay(toolEntryId); }
        if (output && typeof output === "object" && "requiresUserReview" in output && output.requiresUserReview === true) needsUserReview = true;
        if (call.function.name === "mcp_call" && output && typeof output === "object" && "error" in output &&
          (output.error === "MCP_RESULT_UNKNOWN" || output.error === "MCP_EXECUTION_CONFLICT")) needsMcpReconcile = true;
      }
      if (needsMcpReconcile) {
        appendDisplay({ id: crypto.randomUUID(), role: "assistant", phase: "final", content: "MCP 工具的执行结果不明确，已停止后续自动操作。请到连接器对应的服务核对结果，再告诉我如何继续。" });
        await commitFinalGeneration(generation.generationId, context);
        return;
      }
      if (userInputGate.current.cancelled) { await commitFinalGeneration(generation.generationId, context); return; }
      if (Number.isSafeInteger(generation.inputTokens) && (generation.inputTokens ?? -1) >= 0) {
        lastInputTokensRef.current = generation.inputTokens!;
        setLastInputTokens(generation.inputTokens!);
      }
      if (needsUserReview) {
         appendDisplay({ id: crypto.randomUUID(), role: "assistant", phase: "final", content: "待确认的接入或图源草稿已放在对话中。核对后点击卡片上的按钮，我会继续任务。" });
        await commitFinalGeneration(generation.generationId, context);
        return;
      }
      if (handoff) {
        const job = await api.jobsGet(handoff.jobId).catch(() => null);
        if (job) onJobStarted(job,conversationId);
        await trackBackgroundJob(job ?? handoff);
      }
      if (round === 11) { appendDisplay({ id: crypto.randomUUID(), role: "assistant", phase: "final", content: "本轮工具处理已达到上限。当前结果已保留，可以继续让我处理这项任务。" }); await commitFinalGeneration(generation.generationId, context); return; }
      userInputGate.current.freshModelRound();
      generation = await requestGeneration(context, boundaryRef.current);
    }
  }
  async function checkPending() {
    if (!pendingId || busy) return;
    setPendingNeedsReview(false);
    setBusy(true); setError("");
    try {
      const saved = readPending(chatStore())?.[conversationId];
      if (!saved || saved.generationId !== pendingId) throw new Error("未找到本机请求记录，无法安全重试。请保留当前对话并检查任务记录。");
      const humanRequests=(saved.display ?? []).filter(item=>item.role==="user").map(item=>item.content);
      userInputGate.current.reset(humanRequests.at(-1) ?? "", humanRequests.slice(0,-1));
      if (saved.userId && saved.userId !== status.userId) throw new Error("此请求属于另一个 GeoD 账号，请切回原账号后核对。");
      if (saved.engine === "codex") {
        const recovery=await inspectCodexCheckpoint(api,conversationId,saved.generationId);
        if(activeConversationRef.current.accountId!==status.userId||session.get('pendingId','')!==saved.generationId)return;
        setMessages(saved.messages);
        await persistQuestionTranscript();
        await releasePending();
        setError(recovery.billingPending?'原请求仍待费用核对，记录已保留。会话已恢复，可以从已保存进度继续。':"模型请求已核对，会话已恢复，可以继续提问；本机任务以后台状态为准。");
        return;
      }
      if (saved.committed) {
        const updated = restorePendingChats(chatStore(), chatRecordsRef.current);
        setChatRecords(updated);
        setMessages(saved.committed.messages);
        setContextCompressed(!!saved.committed.contextCompressed); contextCompressedRef.current = !!saved.committed.contextCompressed;
        setLastInputTokens(saved.committed.lastInputTokens ?? null); lastInputTokensRef.current = saved.committed.lastInputTokens ?? null;
        displayRef.current = saved.committed.display;
        setDisplay(displayRef.current);
        planIdRef.current = saved.committed.planId ?? "";
        setPlanId(planIdRef.current);
        planIdsRef.current = saved.committed.planIds ?? (planIdRef.current ? [planIdRef.current] : []);
        setPlanIds(planIdsRef.current);
        setPendingId("");
        return;
      }
      const activeBoundary = pendingBoundary(saved);
      boundaryRef.current = activeBoundary; setBoundary(activeBoundary);
      let generation: Generation;
      try { generation = await api.agentGenerationGet(pendingId); }
      catch (cause) {
        if (!saved.userId || saved.userId !== status.userId || !cause || typeof cause !== "object" || !("code" in cause) || cause.code !== "GENERATION_NOT_FOUND") throw cause;
        generation = await api.agentGenerate(pendingId, conversationId, modelMessagesWithoutArtifactPaths(saved.messages));
      }
      await finishGeneration(generation, saved.messages);
      void api.agentUsage().then(setUsage).catch(() => {});
    }
    catch (cause) { await handleGenerationFailure(cause); }
    finally { setBusy(false); }
  }
  function applyFollowupReceipt(receipt:FollowupReceipt){
    let accepted:QueuedInput|undefined;
    changeQueue(chat=>{const applied=receiptQueuedInputs(chat.queuedInputs??[],receipt);accepted=applied.accepted;return {...chat,queuedInputs:applied.items.map(item=>item.delivery?.clientRequestId===receipt.clientRequestId&&receipt.state==='failed'&&receipt.result?.code==='CODEX_TURN_NOT_ACTIVE'?{...item,delivery:undefined}:item)};});
    if(accepted){const id=`queued-${accepted.id}`;if(!displayRef.current.some(row=>row.id===id)){appendDisplay({id,turnId:receipt.runId,role:'user',content:accepted.text,images:accepted.images,documents:accepted.documents});const message:AgentMessage={role:'user',content:receipt.result?.input??accepted.text,images:accepted.images,documents:accepted.documents};setMessages(previous=>[...previous,message]);}}
    if(receipt.state!=='sending')setQueueSendingId(null);
  }
  async function checkQueuedDelivery(item:QueuedInput){
    if(!item.delivery)return;
    try{applyFollowupReceipt(await api.codexFollowupStatus(conversationId,item.delivery.clientRequestId));}
    catch(cause){setError(errorMessage(cause));}
  }
  function moveQueuedInput(id:string,offset:number){changeQueue(chat=>{const items=[...(chat.queuedInputs??[])],index=items.findIndex(item=>item.id===id),target=index+offset;if(index<0||target<0||target>=items.length||queueLocked(items[index])||queueLocked(items[target]))return chat;[items[index],items[target]]=[items[target],items[index]];return {...chat,queuedInputs:items};});}
  async function stopReply() {
    if(session.get('stopping',false))return;
    stopRequested.current=true;resumeQueueAfterStop.current=false;setStopping(true);
    changeQueue(chat=>({...chat,queuePaused:true}));
    userInputGate.current.cancelled=true;cancelInputRequests(true);setLiveActivity('正在停止…');
    void api.mcpRequestsCancel(conversationId).catch(cause=>setError(errorMessage(cause)));
    if(connectionResolve.current)finishConnectionAuthentication({error:{code:'INPUT_CANCELLED',message:'数据库认证已取消'}});
    if(sqlResolve.current)finishSqlAuthentication({error:{code:'INPUT_CANCELLED',message:'数据库认证已取消'}});
    const run=codexRun.current??nativeRun?.id;
    if(run)try{await api.codexCommand(run,{type:'interrupt'});if(!busy)await reconnectNativeRun();}catch(cause){if(!inactiveInterrupt(cause))setError(`停止尚未确认：${errorMessage(cause)}`);setStopping(false);}
  }
  async function sendQueuedNow(item:QueuedInput) {
    if(session.get('queueSendingId',null)||session.get('stopping',false))return;
    const run=codexRun.current;
    if(queueLocked(item)){await checkQueuedDelivery(item);return;}
    if(!sending.current||!run){
      if(nativeRun){setError('请先重新连接原执行，再发送补充消息。');return;}
      changeQueue(chat=>({...chat,queuedInputs:[item,...(chat.queuedInputs??[]).filter(row=>row.id!==item.id)],queuePaused:false}));
      return;
    }
    if(!(await api.runtimeCapabilities()).followupReceipts){setError('请重启新版应用后再使用立即引导，待发送内容已保留。');return;}
    if(item.delivery?.state==='failed')item=editQueuedInput(item,item.text);
    const requestId=queuedRequestId(item),submitted={...item,delivery:{state:'sending' as const,clientRequestId:requestId,runId:run}};
    changeQueue(chat=>({...chat,queuedInputs:chat.queuedInputs?.map(row=>row.id===item.id?submitted:row)}));
    setQueueSendingId(item.id);
    try{await rememberHumanCrsPreference(item.text,`queued-${item.id}`);applyFollowupReceipt(await api.codexFollowupSend(run,conversationId,requestId,modelUserText(item.text,boundaryRef.current)+documentContext(item.documents??[]),item.text,item.images??[],item.documents??[]));}
    catch(cause){
      // An IPC rejection is not proof that Core rejected the message. Keep its ID locked until reconciliation.
      changeQueue(chat=>({...chat,queuedInputs:chat.queuedInputs?.map(row=>row.id===item.id?{...submitted,delivery:{...submitted.delivery,state:'outcome-unknown',message:errorMessage(cause)}}:row)}));setQueueSendingId(null);
    }
  }
  async function send(value: string,queuedImages?:ImageAttachment[],fromQueue=false,queuedDocuments?:DocumentAttachment[],inputCrsChoice?:ReturnType<typeof crsFromAnswers>,queuedId?:string,resumeOfUserMessageId?:string) {
    const text = value.trim()||(documents.length?"请阅读这些文档。":images.length?"请查看这些图片。":"");
    if (text && sending.current && engine === "codex" && !fromQueue) {
        if(queuedInputs.length>=20){setError("消息队列最多暂存 20 条，请先移除或等待发送。");return;}
        const item={id:crypto.randomUUID(),text,images:images.length?images:undefined,documents:documents.length?documents:undefined,createdAt:new Date().toISOString()};changeQueue(chat=>({...chat,queuedInputs:[...(chat.queuedInputs??[]),item]}));setDraft("");setImages([]);setDocuments([]);return;
    }
    if (!text || session.get("restoringBoundary",false) || sending.current || session.get('nativeRun',null) || session.get("pendingId","") || session.get("imagesBusy",false) || session.get("documentsBusy",false) || status.state !== "connected") return;
    const attachments=queuedImages??images;const attachedDocuments=queuedDocuments??documents;
    const selectedModel=availableAIChannels(aiModels.list).find(c=>c.id===aiModels.selection.channelId)?.models.find(m=>m.id===aiModels.selection.modelId);
    if(attachments.length&&selectedModel&&!selectedModel.inputModalities.includes("image")){setError("当前模型不支持读取图片，附件已保留，请选择支持图片的模型后发送。");return;}
    if(!fromQueue){setImages([]);setDocuments([]);}
    sending.current = true;stopRequested.current=false;resumeQueueAfterStop.current=false;setStopping(false); setBusy(true); setLiveActivity("正在思考下一步…"); setError(""); if(!fromQueue)setDraft("");
    if(queuedId)setQueueSendingId(queuedId);
    setChatRecords(current => current.map(chat => chat.conversationId === conversationId ? { ...chat, updatedAt: new Date().toISOString() } : chat));
    const userId=queuedId?`queued-${queuedId}`:crypto.randomUUID();
    const visible = [...displayRef.current.filter(item=>item.id!==userId), { id: userId, role: "user" as const, content:text, attachedBoundary:boundary ? {name:boundary.name,polygonCount:boundary.polygonCount} : null, ...(resumeOfUserMessageId?{resumeOfUserMessageId}:{}),...(attachments.length?{images:attachments}:{}),...(attachedDocuments.length?{documents:attachedDocuments}:{}) }];
    userInputGate.current.reset(text, displayRef.current.filter(item=>item.role==="user").map(item=>item.content));
    humanRequestRevision.current++;
    displayRef.current = visible;
    setDisplay(visible);
    if(inputCrsChoice)exportCrsChoice.current={...inputCrsChoice,userMessageId:visible.at(-1)?.id};
    try {
      await ensureExportRuntime(api.runtimeCapabilities);
      if(engine==='codex')await prepareCodexConversation(api,conversationId);
      await rememberHumanCrsPreference(text, visible.at(-1)?.id);
      const installed = await api.extensionsList();
      if(stopRequested.current){appendDisplay(turnOutcomeMessage(crypto.randomUUID(),{status:'interrupted',message:'已停止'}));await persistQuestionTranscript();return;}
      const activeBoundary = boundaryRef.current;
      const history=session.get<AgentMessage[]>("messages",[]);
      const mention = /^\$([^\s]+)(?:\s|$)/u.exec(text)?.[1];
      const skillName = mention && installed.skills.find(skill=>skill.enabled && skill.name===mention)?.name;
      const modelText = modelUserText(text, activeBoundary) + documentContext(attachedDocuments) + continueTaskContext(text,visible) + (engine === "codex" ? "" : skillDiscoveryText(installed.skills) + (skillName ? "\n请用 skill_read 读取指定技能 "+JSON.stringify(skillName)+"，遵循当前工作区的权限设置。" : ""));
      const context: AgentMessage[] = [...history, { role: "user", content: modelText, ...(attachments.length?{images:attachments}:{}),...(attachedDocuments.length?{documents:attachedDocuments}:{}) }];
      setMessages(context);
      if (engine === "codex") await sendWithCodex(modelText, history, context, activeBoundary,attachments,attachedDocuments,undefined,queuedId,skillName);
      else {const generation=await requestGeneration(context, activeBoundary, visible);if(queuedId)changeQueue(chat=>({...chat,queuedInputs:chat.queuedInputs?.filter(item=>item.id!==queuedId)}));await finishGeneration(generation, context);}
      void api.agentUsage().then(setUsage).catch(() => {});
    } catch (cause) { changeQueue(chat=>({...chat,queuePaused:true}));await handleGenerationFailure(cause); }
    finally {
      cancelInputRequests(); sending.current = false; setBusy(false);setStopping(false);setQueueSendingId(null);
    }
  }

  async function sendWithCodex(input: string, history: AgentMessage[], initial: AgentMessage[], activeBoundary: BoundaryImport | null,attachments:ImageAttachment[]=[],attachedDocuments:DocumentAttachment[]=[],resume?:NonNullable<SavedChat['nativeRun']>,queuedId?:string,skillName?:string) {
    const runId = resume?.id??crypto.randomUUID(); codexRun.current = runId;setNativeRun(resume??{id:runId,sequence:0});
    let current = initial;
    let lastGenerationId: string | null = null;
    let toolStopReason: "review" | "unknown" | null = null;
    let currentTokens: CodexTokenUsage | null = codexContext;
    const replyId = (id: string) => `codex-${runId}-${id}`;
    function onEvent(event: CodexEvent) {
      if(event.runId&&event.runId!==runId)return;
      if(event.sequence!==undefined){setNativeRun({id:runId,sequence:event.sequence});if(queuedId){changeQueue(chat=>({...chat,queuedInputs:chat.queuedInputs?.filter(item=>item.id!==queuedId)}));queuedId=undefined;setQueueSendingId(null);}}
      if(event.type==='connection'){
        const id=`connection-${runId}`;
        if(event.state==='connected'){removeDisplay(id);return;}
        const item:DisplayMessage={id,turnId:runId,role:'tool',content:'',connection:{state:event.state,attempt:event.attempt,details:event.details}};
        if(displayRef.current.some(row=>row.id===id))replaceDisplay(id,item);else appendDisplay(item);
        return;
      }
      // A click can precede native run registration. Forward it again once the
      // host is live; both native and Core interrupt handling are idempotent.
      if(stopRequested.current&&(event.type==='stage'||event.type==='event'&&event.method==='turn/started'))void api.codexCommand(runId,{type:'interrupt'}).catch(cause=>{if(!inactiveInterrupt(cause))setError(errorMessage(cause));});
      if (event.type === "stage") { setLiveActivity(stopRequested.current?'正在停止…':event.message); return; }
      if (event.type === "steered") {
        humanRequestRevision.current++;
        const queued=queueSnapshot.current?.queuedInputs?.find(item=>item.delivery?.clientRequestId===event.requestId);
        current=[...current,{role:'user',content:event.input??event.text,images:queued?.images,documents:queued?.documents}];
        if(event.requestId)applyFollowupReceipt({state:'accepted',clientRequestId:event.requestId,runId,result:event});else appendDisplay({id:crypto.randomUUID(),role:'user',content:event.text});
        return;
      }
      if (event.type === "commandError") {
        if(event.requestId){applyFollowupReceipt({state:event.outcomeUnknown?'outcome-unknown':'failed',clientRequestId:event.requestId,runId,result:event});return;}
        if(event.commandType==='interrupt'&&inactiveInterrupt(event)||event.commandType==='steer'&&event.code==='CODEX_TURN_NOT_ACTIVE')return;
        setError(event.message);return;
      }
      if (event.type !== "event") return;
      const params = event.params;
      if (event.method === "thread/tokenUsage/updated") {
        const usage = params.tokenUsage as { last: CodexTokenUsage; modelContextWindow: number | null };
        currentTokens = { inputTokens: usage.last.inputTokens, outputTokens: usage.last.outputTokens, cachedInputTokens: usage.last.cachedInputTokens, modelContextWindow: usage.modelContextWindow };
        setCodexContext(currentTokens); setLastInputTokens(currentTokens.inputTokens); lastInputTokensRef.current = currentTokens.inputTokens;
      } else {
        const reduced = reduceCodexItems(displayRef.current, runId, event.method, params);
        if (reduced !== displayRef.current) { displayRef.current = reduced; setDisplay(reduced); }
        if (event.method === "item/agentMessage/delta") setLiveActivity("正在生成回复…");
        else if (event.method.startsWith("item/reasoning")) setLiveActivity("正在思考下一步…");
        else if (event.method === "thread/compacted") setLiveActivity("上下文已压缩，继续处理…");
      }
    }
    try {
      const result = await runCodexTurn(runId, conversationId, input, history, {
        options:{contextRevision:session.get<string|undefined>("contextRevision",undefined),skillName},
        onEvent,
        followupAttachments:requestId=>queueSnapshot.current?.queuedInputs?.find(item=>item.delivery?.clientRequestId===requestId),
        onRequest: async (request,nativeReply) => {
          if(request.method==='geod/executionReview')return waitForUserInput(request,undefined,undefined,nativeReply);
          if (request.method !== "item/tool/requestUserInput") return waitForUserInput(request);
          let questions = inputQuestions(request.params.questions);
          if(questions.some(q=>q.isSecret))throw new Error('认证信息请通过对应的本机认证表单填写。');
          const userMessageId=[...displayRef.current].reverse().find(item=>item.role==='user')?.id;
          const accepted=reusableInputReply(questions,displayRef.current,userMessageId);
          if(accepted)return accepted;
          const established=await establishedCrsInput(questions,userMessageId);
          if(!established.remaining.length)return established.reused;
          questions=established.remaining;
           const conflict=crsQuestionConflict(questions);if(conflict)throw new CrsQuestionConflict(conflict);
          userInputGate.current.begin();
          const value = await waitForUserInput({...request,params:{...request.params,questions}});
          if(isDetachedUserInput(value)){userInputGate.current.waiting=false;return {answers:{}};}
          const reply = validatedInputReply(questions, value);
          userInputGate.current.finish(questions, reply);
          await rememberCrsAnswer(questions,reply);
          return reply ? {answers:{...established.reused.answers,...reply.answers}} : { answers: {} };
        },
        onModel: async (generationId, context) => {
          userInputGate.current.freshModelRound();
          savePending(chatStore(), { engine: "codex", conversationId, generationId, userId: status.userId, messages: context, display: displayRef.current, boundary: activeBoundary, boundaryRequired: !!activeBoundary });
          await flushLocalState();
          lastGenerationId = generationId; current = context; setMessages(current);
          setPendingId(generationId); setPendingNeedsReview(false); setLiveActivity("正在等待模型响应…");
        },
        onGeneration: generation => {
          if (generation.inputTokens != null) { lastInputTokensRef.current = generation.inputTokens; setLastInputTokens(generation.inputTokens); }
        },
        execute: async (call, executionId, context,nativeRequestId) => {
          const id = replyId(call.id);
          appendDisplay({ id, turnId: runId, role: "tool", toolName: call.function.name, toolStatus: "running", content: `正在调用工具：${call.function.name}`, details: call.function.arguments });
          setLiveActivity(`正在调用工具：${call.function.name}`);
          const output = toolStopReason ? { error: toolStopReason === "review" ? "SKIPPED_FOR_USER_REVIEW" : "SKIPPED_AFTER_MCP_UNKNOWN" } : await executeTool(call, executionId, context, id,nativeRequestId);
          replaceDisplay(id, { ...toolDisplay(call.function.name, output), details: JSON.stringify({ arguments: JSON.parse(call.function.arguments), result: output }, null, 2) });
          current = [...current, { role: "assistant", content: null, tool_calls: [call] }, { role: "tool", tool_call_id: call.id, content: JSON.stringify(output) }];
          setMessages(current);
          const handoff = backgroundHandoff(call.function.name, output);
          if (handoff) {
            removeDisplay(id); const job = await api.jobsGet(handoff.jobId).catch(() => null);
            if (job) onJobStarted(job,conversationId);
            await trackBackgroundJob(job ?? handoff);
          }
          if (output && typeof output === "object") {
            if ("requiresUserReview" in output && output.requiresUserReview) toolStopReason = "review";
            if ("error" in output && ["MCP_RESULT_UNKNOWN", "MCP_EXECUTION_CONFLICT"].includes(String(output.error))) toolStopReason = "unknown";
          }
          return { result: output };
        },
      },attachments,attachedDocuments,resume?.sequence);
      removeDisplay(`connection-${runId}`);setNativeRun(null);
      for(const item of queueSnapshot.current?.queuedInputs??[])if(item.delivery?.runId===runId&&item.delivery.state==='sending')await checkQueuedDelivery(item);
      const interrupted = result.status === "interrupted";
      if(result.status==='completed') {
        displayRef.current=completeCodexReply(displayRef.current,runId,result).map(item=>item.turnId===runId&&item.phase==='final'?{...item,turnDurationMs:result.durationMs,...(result.taskFeedback?{nativeFeedback:result.taskFeedback}:{})}:item);setDisplay(displayRef.current);
        if(needsTerminalFeedback(displayRef.current,runId)){
          setLiveActivity(getLocale()==='en'?'Checking the execution outcome…':'正在核对执行结果…');
          const feedback=await terminalTaskFeedback(displayRef.current,runId,{imagery:()=>api.imageryTasksList(conversationId),data:()=>dataDownloads.list(conversationId),active:api.jobsActive},{code:'MODEL_EMPTY_RESPONSE',english:getLocale()==='en'});
          const notice=turnOutcomeMessage(runId,{status:'incomplete',message:feedback.reason,code:'MODEL_EMPTY_RESPONSE',durationMs:result.durationMs,feedback});
          appendDisplay(displayRef.current.some(m=>m.id===notice.id)?{...notice,id:notice.id+'-final'}:notice);
        }
      }
      if (interrupted) {
        changeQueue(chat=>({...chat,queuePaused:!resumeQueueAfterStop.current}));
        displayRef.current = displayRef.current.map(item => item.id.startsWith(`codex-${runId}-`) ? { ...item, streaming: false, ...(item.toolStatus === "running" ? { toolStatus: "stopped" as const } : {}) } : item); setDisplay(displayRef.current);
        appendDisplay(turnOutcomeMessage(runId,{status:'interrupted',message:'已停止',durationMs:result.durationMs}));
      }
      if (result.text) current = [...current, { role: "assistant", content: result.text }];
      const completed: SavedChat = { conversationId, engine: "codex",nativeRun:null, contextCompressed:contextCompressedRef.current, contextRevision:session.get<string|undefined>("contextRevision",undefined), ...(result.status==='completed'?recordCompletedReply():{}), messages: current, display: displayRef.current, planId: planIdRef.current || undefined, planIds: planIdsRef.current, workspaceDirectory: workspace?.directory, lastInputTokens: lastInputTokensRef.current ?? undefined, codexContext: currentTokens ?? undefined, updatedAt: new Date().toISOString(),queuePaused:interrupted?!resumeQueueAfterStop.current:undefined };
      setMessages(completed.messages);
      if (lastGenerationId) commitPending(chatStore(), conversationId, lastGenerationId, completed);
      await flushLocalState();
      setChatRecords(persistCompletedChat(chatStore(), {...completed,...queueSnapshot.current})); await releasePending();
      await flushLocalState();
    } catch(cause) {
      if(['CODEX_CONNECTION_UNKNOWN','CODEX_TOOL_OUTCOME_UNKNOWN'].includes((cause as {code?:string})?.code??'')){
        const code=(cause as {code:string}).code;
        if(!displayRef.current.some(m=>m.id==='turn-outcome-'+runId)){
          const feedback=await terminalTaskFeedback(displayRef.current,runId,{imagery:()=>api.imageryTasksList(conversationId),data:()=>dataDownloads.list(conversationId),active:api.jobsActive},{code,english:getLocale()==='en'});
          appendDisplay(turnOutcomeMessage(runId,{status:'incomplete',message:feedback.reason,code,feedback}));
        }
        // Keep the durable run/callback identity. Feedback is provisional,
        // not permission to resubmit an operation or cancel a download.
        await persistQuestionTranscript();throw cause;
      }
      removeDisplay('connection-'+runId);
      setNativeRun(null);
      displayRef.current=displayRef.current.map(item=>item.id.startsWith(`codex-${runId}-`)?{...item,streaming:false,...(item.toolStatus==='running'?{toolStatus:'attention' as const}:{})}:item);
      setDisplay(displayRef.current);
      const message=errorMessage(cause),code=outputFailureCode(message);
      if(!conversationBusyFailure(cause)){
        const explicitCode=cause&&typeof cause==='object'&&'code'in cause&&typeof cause.code==='string'?cause.code:code??message.match(/\b[A-Z][A-Z0-9_]{4,}\b/)?.[0]??'';
        const feedback=await terminalTaskFeedback(displayRef.current,runId,{imagery:()=>api.imageryTasksList(conversationId),data:()=>dataDownloads.list(conversationId),active:api.jobsActive},{code:explicitCode,english:getLocale()==='en'});
        appendDisplay(turnOutcomeMessage(runId,{status:code?'incomplete':'failed',message:feedback.reason,code:explicitCode||code,generationId:lastGenerationId??undefined,feedback}));
      }
      await persistQuestionTranscript();
      throw cause;
    } finally {
      displayRef.current = displayRef.current.map(item => item.id.startsWith(`codex-${runId}-`) ? { ...item, streaming: false, ...(item.toolStatus === "running" ? { toolStatus: "attention" as const } : {}) } : item);
      setDisplay(displayRef.current); codexRun.current = null;
      if (connectionResolve.current) finishConnectionAuthentication({ error: { code: "INPUT_CANCELLED", message: "数据库认证已取消" } });
      cancelInputRequests();
    }
  }

  const groupDirectory = (chat: SavedChat) => chat.workspaceDirectory || defaultWorkspaceDirectory || "默认工作区";
  const directories = [...new Set(chatRecords.filter(chat=>!chat.archived).map(groupDirectory))].filter(directory => !workspaceList.hidden.includes(directory));
  async function reconnectNativeRun(){
    const saved=session.get<SavedChat['nativeRun']>('nativeRun',null);if(!saved||sending.current||busy)return;
    sending.current=true;setBusy(true);setStopping(false);stopRequested.current=false;setError('');
    const context=session.get<AgentMessage[]>('messages',[]);
    try{await sendWithCodex('',context,context,boundaryRef.current,[],[],saved);}
    catch(cause){setError(errorMessage(cause));}
    finally{sending.current=false;setBusy(false);setStopping(false);setQueueSendingId(null);}
  }
  // The native stop receipt ends visible activity immediately. Keep submission
  // locked until the local transcript and queue have finished saving.
  const settlingStop=stopping && display.at(-1)?.turnOutcome?.status==="interrupted";
  function runLocalCommand(command: LocalAction) {
    switch (command) {
      case 'map': dock.show('map',undefined,conversationId); return
      case 'import': setInitialDataInput(null); setDataInputOpen(true); return
      case 'sources': dock.show('sources',undefined,conversationId); return
      case 'tasks': dock.show('tasks',undefined,conversationId); return
      case 'new': void newChat(workspace?.directory); return
      case 'compact': {
        if (sending.current || busy || stopping || pendingId || nativeRun || queuedInputs.length ||
            codexRequest || gisInstallRequest || displayRef.current.some(item=>item.userInput?.status==='pending')) {
          return t('当前有未完成的请求，处理完再压缩上下文。')
        }
        const result=compactEarlierTurns(session.get<AgentMessage[]>('messages',[]))
        if (!result) return t('暂无可压缩的早期对话，最近一轮已保留。')
        // The native history has its own persistent index. Change its revision
        // only here, never on load, tab switches or ordinary automatic trimming.
        session.set('contextRevision',crypto.randomUUID())
        setMessages(result.messages)
        setContextCompressed(true)
        contextCompressedRef.current=true
        setCodexContext(null)
        setChatRecords(chats=>chats.map(chat=>chat.conversationId===conversationId ? {...chat,...session.snapshot()} : chat))
        return flushLocalState().then(()=>t('已在本机压缩上下文，{0} → {1} 字符。聊天记录和任务已保留。',{
          0:result.before.toLocaleString(getLocale()),1:result.after.toLocaleString(getLocale())
        })).catch(()=>t('已压缩本次上下文，但未能保存。请检查本机存储。'))
      }
    }
  }
  const composerModels: PromptModel[] = [{ value: modelValue("hosted", "hosted"), label: t("GeoD 托管"), shortLabel: t("GeoD 托管"), disabled: !codexAvailable || busy || aiModels.loading }, ...availableAIChannels(aiModels.list).flatMap(channel => channel.models.map(model => ({ value: modelValue(channel.id, model.id), label: `${channel.name} · ${model.name}${channel.id.startsWith("sponsor:") ? ` · ${t("赞助")}` : ""}`, shortLabel: channel.id.startsWith("sponsor:") ? `${model.name} · ${t("赞助")}` : model.name, disabled: busy || aiModels.loading || !codexAvailable }))), ...(aiModels.selection.channelId !== "hosted" && !availableAIChannels(aiModels.list).some(c => c.id === aiModels.selection.channelId && c.models.some(m => m.id === aiModels.selection.modelId)) ? [{ value: modelValue(aiModels.selection.channelId, aiModels.selection.modelId), label: t(!SPONSORED_CHANNELS_VISIBLE&&aiModels.selection.channelId.startsWith("sponsor:")?"已保存的模型 · 请选择":"原模型不可用 · 请选择"), shortLabel: t(!SPONSORED_CHANNELS_VISIBLE&&aiModels.selection.channelId.startsWith("sponsor:")?"已保存的模型":"模型不可用"), disabled: true }] : []), { value: "manage-models", label: t("模型与渠道…"), icon: <Bot size={15}/> }, { value: "legacy", label: t("GeoD 托管 · 兼容引擎"), disabled: busy }];
  const composerModel = engine === "legacy" ? "legacy" : modelValue(aiModels.selection.channelId, aiModels.selection.modelId);
  const statusTokens=codexContext ? codexContext.inputTokens+codexContext.outputTokens : null
  const contextLabel=engine==='codex'
    ? statusTokens!==null ? statusTokens.toLocaleString(getLocale())+' / '+(codexContext?.modelContextWindow?.toLocaleString(getLocale())??'—')+' tokens'
      : contextCompressed?t('已压缩，等待下一次请求'):t('等待首次模型请求')
    : t('{0} / {1} 字符',{0:contextUsage.sentChars.toLocaleString(getLocale()),1:MAX_CONTEXT_CHARS.toLocaleString(getLocale())})

  const composer = <>
    {documentPasswordRequest&&<DocumentPasswordDialog key={documentPasswordRequest.id} request={documentPasswordRequest}/>}
    {audioSetupOpen&&<AudioSetupDialog hasFiles={pendingAudioFiles.length>0} onClose={()=>setAudioSetupOpen(false)} onReady={()=>{setAudioSetupOpen(false);const files=pendingAudioFiles;setPendingAudioFiles([]);if(files.length)void attachAudio(files).catch(cause=>setError(errorMessage(cause)));}}/>}
    {reviewAudio&&<AudioTranscriptDialog conversationId={conversationId} file={reviewAudio} onClose={()=>setReviewAudio(null)} onSaved={updated=>setDocuments(current=>current.map(file=>file.id===updated.id?updated:file))}/>}
    <SqlConnectionDialog open={Boolean(sqlAuthentication)} conversationId={conversationId} initial={sqlAuthentication} onSaved={value=>finishSqlAuthentication(value)} onOpenChange={value=>{if(!value&&sqlResolve.current)finishSqlAuthentication({error:{code:"INPUT_CANCELLED",message:"数据库认证已取消"}});}}/>
    <DataInputPanel onDraw={()=>dock.show("map",undefined,conversationId)} key={conversationId} open={dataInputOpen} initialRequest={initialDataInput} initialConnection={connectionAuthentication} onConnection={connectionAuthentication ? value => finishConnectionAuthentication({ connection: { id: value.connection.id, name: value.connection.name }, layers: value.layers, tables: value.tables, mcp: value.mcp, readOnly: true }) : undefined} onOpenChange={value => { setDataInputOpen(value); if (!value) { setInitialDataInput(null); if (connectionResolve.current) finishConnectionAuthentication({ error: { code: "INPUT_CANCELLED", message: "数据库认证已取消" } }); } }} conversationId={conversationId} onBoundary={attachRange} />
    <BoundaryPicker items={savedBoundaries} active={boundary} disabled={busy || !!pendingId} onSelect={async id => { await attachRange(await api.boundariesGet(conversationId, id)); }} onCombine={async ids => { await attachRange(await api.boundariesCombine(conversationId, ids)); }} onClear={() => { boundaryRef.current = null; setBoundary(null); }} onError={cause => setError(errorMessage(cause))}/>
    <MessageQueue items={queuedInputs} paused={queuePaused} sendingId={queueSendingId} canSendNow={!stopping&&(!nativeRun||busy)} onSendNow={item=>void sendQueuedNow(item)} onRemove={id=>changeQueue(chat=>({...chat,queuedInputs:chat.queuedInputs?.filter(item=>item.id!==id||queueLocked(item))}))} onPausedChange={paused=>changeQueue(chat=>({...chat,queuePaused:paused}))} onEdit={(id,text)=>changeQueue(chat=>({...chat,queuedInputs:chat.queuedInputs?.map(item=>item.id===id?editQueuedInput(item,text):item)}))} onMove={moveQueuedInput} onCheck={item=>void checkQueuedDelivery(item)} onEditDraft={(id,text)=>changeQueue(chat=>({...chat,queuedInputs:chat.queuedInputs?.map(item=>item.id===id&&!queueLocked(item)?{...item,editDraft:text}:item)}))}/>
    <div className="agent-composer">
      <input ref={imageFileInput} type="file" accept={imageAccept} multiple hidden aria-label={t("选择图片附件")} onChange={event=>{const files=Array.from(event.target.files??[]);event.target.value="";void attachImages(files).catch(cause=>setError(errorMessage(cause)));}}/>
      <input ref={documentFileInput} type="file" accept={documentAccept} multiple hidden aria-label={t("选择文档附件")} onChange={event=>{const files=Array.from(event.target.files??[]);event.target.value="";void attachDocuments(files).catch(cause=>setError(errorMessage(cause)));}}/>
      <input ref={audioFileInput} type="file" accept={audioAccept} multiple hidden aria-label={t("选择音频附件")} onChange={event=>{const files=Array.from(event.target.files??[]);event.target.value="";void attachAudio(files).catch(cause=>setError(errorMessage(cause)));}}/>
      <div className="composer-images"><ImageAttachments images={images} onRemove={id=>setImages(current=>current.filter(image=>image.id!==id))}/>{imagesBusy&&<small role="status">{t("正在添加图片…")}</small>}</div>
      <div className="composer-documents"><DocumentAttachments documents={documents} onReview={setReviewAudio} onRemove={busy?undefined:id=>{setDocuments(current=>current.filter(file=>file.id!==id));void api.documentAttachmentDiscard(conversationId,id).catch(cause=>setError(errorMessage(cause)));}}/>{documentsBusy&&(audioBusy?<div className="composer-audio-status" role="status"><Loader2 size={14} className="animate-spin"/><span>{t("正在本机转写音频…")}</span><Button variant="ghost" size="sm" onClick={()=>audioCancels.current.get(conversationId)?.()}>{t("取消转写")}</Button></div>:<small role="status">{t("正在读取文档…")}</small>)}</div>
      {aiModels.error && <div className="ai-channel-error" role="alert"><CircleAlert size={15}/><span>{aiModels.error}</span><Button variant="ghost" size="sm" onClick={() => onMainViewChange("models")}>{t("检查模型配置")}</Button></div>}
      <ModelMigrationNotice notice={aiModels.selection.notice} onDismiss={()=>void aiModels.dismissNotice()}/>
      <NativeChatViewTabContext value={{tabId:threadTab(conversationId),worktreeId:"geo",conversation:conversationId}}>
      <PromptInput
        key={conversationId}
        value={draft}
        onValueChange={setDraft}
        hasAttachments={images.length>0||documents.length>0}
        onSubmit={value => void send(value)}
        commands={{
          visible:conversationVisible, startPage:emptyConversation,
          run:runLocalCommand,
          skills:async()=> (await api.extensionsList()).skills,
          manageSkills:()=>dock.show("extensions",undefined,conversationId),
          status:<dl>
            <dt>{t("当前模型")}</dt><dd>{composerModels.find(item=>item.value===composerModel)?.label??"—"}</dd>
            <dt>{t("上下文用量")}</dt><dd>{contextLabel}</dd>
            <dt>{hub.quota.legacyQuota?t("Token 配额"):t("GeoD 可用额度")}</dt><dd>{hub.quota.amount}</dd>
          </dl>
        }}
        models={composerModels}
        model={composerModel}
        onModelChange={value => { if (value === "manage-models") { onMainViewChange("models"); return; } if (value === "legacy") { changeEngine(value); return; } if (busy || aiModels.loading) return; const [channelId, modelId] = JSON.parse(value) as string[]; void aiModels.select(channelId, modelId).then(() => { changeEngine("codex"); setCodexContext(null); }).catch(cause => setError(errorMessage(cause))); }}
        loading={busy && !settlingStop && (engine === "codex" || !!codexRequest)}
        stopping={stopping}
        allowSteer={engine === "codex" && !!codexRun.current}
        loadingSubmitLabel="加入消息队列"
        onStop={!stopping && (engine === "codex" || codexRequest) ? () => void stopReply() : undefined}
        onPaste={pasteIntoComposer}
        placeholder={t("描述需求、添加数据，或输入 / 查看命令")}
        aria-label={t("发送给 GeoD Agent")}
        disabled={restoringBoundary || imagesBusy || documentsBusy || aiModels.loading || (engine !== "codex" && busy) || (!!pendingId && !busy) || !workspace || status.state !== "connected"}
        minRows={2}
        maxRows={6}
        className="geod-prompt-input"
        actions={[
          {group:"文件",value:"image",label:"添加图片",icon:<ImageIcon size={17}/>,disabled:engine!=="codex"||imagesBusy},
          {group:"文件",value:"document",label:"文档或扫描件",icon:<File size={17}/>,disabled:engine!=="codex"||documentsBusy},
          {group:"文件",value:"audio",label:"音频转写",icon:<AudioLines size={17}/>,disabled:engine!=="codex"||documentsBusy},
          {group:"文件",value:"audio-settings",label:"音频转写设置",icon:<Settings size={17}/>},
          {group:"地理范围",value:"data",label:"添加范围",description:"文件、在线数据、数据库或地图绘制",icon:<FolderInput size={17}/>},
          {group:"地理范围",value:"map",label:"地图选范围",icon:<MapTrifold size={17}/>},
        ]}
        onAction={action=>{if(action==="image")imageFileInput.current?.click();else if(action==="document")documentFileInput.current?.click();else if(action==="audio")audioFileInput.current?.click();else if(action==="map")runLocalCommand("map");else if(action==="audio-settings"){setPendingAudioFiles([]);setAudioSetupOpen(true);}else runLocalCommand("import");}}
        toolbarContent={<div className="composer-controls">
          <MorphPopover open={permissionMenuOpen} onOpenChange={setPermissionMenuOpen}>
            <MorphPopoverTrigger>
              <button type="button" className={`composer-permission-trigger${workspace?.permission === "fullAccess" ? " full-access" : ""}`} disabled={!workspace || busy} aria-label={t("工作区权限：{0}，点击切换", {"0": workspace?.permission === "fullAccess" ? "完全访问" : "每次确认"})}>
                {workspace?.permission === "fullAccess" ? <ShieldCheck size={16} /> : <ShieldAlert size={16} />}
                <span data-permission-label>{workspace?.permission === "fullAccess" ? t("完全访问") : t("每次确认")}</span><ChevronDown size={14} />
              </button>
            </MorphPopoverTrigger>
            <MorphPopoverContent side="top" align="start" className="composer-permission-menu">
              <strong>{t("工作区权限")}</strong>
              <button type="button" aria-pressed={workspace?.permission === "confirmEach"} onClick={() => { setPermissionMenuOpen(false); void changePermission("confirmEach"); }}><ShieldCheck size={17} /><span><b>{t("每次确认")}</b><small>{t("涉及写入的操作会请求确认")}</small></span></button>
              <button type="button" aria-pressed={workspace?.permission === "fullAccess"} onClick={() => { setPermissionMenuOpen(false); void changePermission("fullAccess"); }}><ShieldAlert size={17} /><span><b>{t("完全访问")}</b><small>{t("允许 Agent 在当前工作区执行操作")}</small></span></button>
            </MorphPopoverContent>
          </MorphPopover>
        </div>}
        contextAction={<ContextWindow accountId={accountId} conversationId={conversationId} usage={contextUsage} compressedBefore={contextCompressed} lastInputTokens={lastInputTokens} codex={engine === "codex" ? { usage: codexContext } : undefined} />}
      />
      </NativeChatViewTabContext>
    </div>
  </>;
  const chatHeading = currentChat ? chatTitle(currentChat) : t("新对话");
  const waitingForUser = display.some(m=>m.userInput?.status==="pending") || !!codexRequest || !!gisInstallRequest;
  const unreadReply = !!currentChat && conversationActivity(currentChat,busy)==="unread";
  const workspaceTitle = workspace?.directory ? workspaceLabel(workspace.directory) : "";
  const canFork = engine==="codex" && display.some(m=>m.role==="assistant"&&m.phase!=="progress") && !busy && !pendingId && !!workspace;
  const directory=workspace?.directory??currentChat?.workspaceDirectory??null;
  const available=hub.available
  const backgroundNotice=hub.backgroundNotice?.job && (
    planIds.includes(hub.backgroundNotice.job.planId) ||
    display.some(m=>m.backgroundJob?.jobId===hub.backgroundNotice?.job?.jobId)
  ) ? hub.backgroundNotice : null
  useDockLayoutEffect(()=>{
    if(!focused)return;
    dock.setInfo({id:conversationId,title:chatHeading,busy,waiting:waitingForUser,unread:unreadReply,workspace:workspaceTitle,directory,available});
  },[focused,dock.setInfo,conversationId,chatHeading,busy,waitingForUser,unreadReply,workspaceTitle,directory,available]);
  useDockLayoutEffect(()=>{
    if(!focused)return;
    dock.actions.current={
      select:id=>{const record=chatRecordsRef.current.find(chat=>!chat.archived&&chat.conversationId===id);if(record)selectChat(record);},
      newChat:(beside,target)=>{if(accountId&&!creatingConversation)void newChat(undefined,!!beside||!!target,beside,target);},
      history:()=>{dock.setOverlay(false);setHistoryOpen(true);},
      addWorkspace:()=>{if(!busy&&accountId)void addWorkspace();},
      fork:canFork?()=>void forkChat():undefined
    };
    return ()=>{dock.actions.current=null;};
  });
  const listRef=useRef<HTMLDivElement>(null);
  useDockLayoutEffect(()=>{
    if(focused&&listRef.current)listRef.current.scrollTop=hub.sidebarScroll.current;
  },[focused,hub.sidebarScroll]);
  return <>{focused&&<aside className="conversation-sidebar" aria-label={t("按工作区组织的对话列表")}>
    <NavigationRail creating={creatingConversation||!accountId}/>
    <div className="geo-sidebar-list">
    <WorkspaceHeading canAdd={!busy&&!!accountId} count={directories.length}/>
    <div className="conversation-list" ref={listRef} onScroll={event=>{hub.sidebarScroll.current=event.currentTarget.scrollTop}}>{directories.map(directory => {
      const collapsed = closedGroups.includes(directory);
      const chats = orderedConversations(chatRecords.filter(chat => !chat.archived&&groupDirectory(chat) === directory));
      const visible=chats.slice(0,visibleConversations[directory]??20);
      const selected=chats.find(chat=>chat.conversationId===conversationId);
      if(selected&&!visible.includes(selected))visible.push(selected);
      return <div className="workspace-group" key={directory}>
        <div className="workspace-group-title">
          <UiTooltip content={displayPath(directory)} side="right" align="start">
            <button type="button" className="workspace-collapse" aria-label={`${collapsed ? "展开" : "收起"}${workspaceLabel(directory)}`} aria-description={displayPath(directory)} aria-expanded={!collapsed} onClick={() => setClosedGroups(current => current.includes(directory) ? current.filter(item => item !== directory) : [...current, directory])}>{collapsed ? <Folder size={16} aria-hidden="true" /> : <FolderOpen size={16} aria-hidden="true" />}<span>{workspaceLabel(directory)}</span><em>{chats.length}</em></button>
          </UiTooltip>
          <WorkspaceMenu.Root modal={false} open={workspaceMenu===directory} onOpenChange={next=>setWorkspaceMenu(next?directory:null)}>
            <WorkspaceMenu.Trigger type="button" className="workspace-more" aria-label={t("{0}的更多操作", {"0": workspaceLabel(directory)})}><DotsThree size={18}/></WorkspaceMenu.Trigger>
            <WorkspaceMenu.Portal><WorkspaceMenu.Content className="dock-menu geo-row-menu" align="end" sideOffset={5} collisionPadding={8}>
              <WorkspaceMenu.Label title={workspaceLabel(directory)}>{workspaceLabel(directory)}</WorkspaceMenu.Label>
              <WorkspaceMenu.Item disabled={!chats[0]} onSelect={()=>{if(chats[0])void openWorkspaceFolder(chats[0].conversationId)}}><FolderOpen/>{t("打开文件夹")}</WorkspaceMenu.Item>
              <WorkspaceMenu.Item onSelect={()=>{setRenameDirectory(directory);setRenameDraft(workspaceLabel(directory))}}><PencilSimple/>{t("修改显示名称")}</WorkspaceMenu.Item>
              <WorkspaceMenu.Separator/>
              <WorkspaceMenu.Item disabled={busy || chats.some(chat=>runningIds.includes(chat.conversationId)) || directory===defaultWorkspaceDirectory || directory==="默认工作区"} onSelect={()=>setRemoveDirectory(directory)}>
                <Trash/>{t("从列表中移除")}
              </WorkspaceMenu.Item>
            </WorkspaceMenu.Content></WorkspaceMenu.Portal>
          </WorkspaceMenu.Root>
          <UiTooltip content={t("在此工作区新建对话")} side="right">
            <button type="button" className="workspace-add" aria-label={t("在{0}新建对话", {"0": workspaceLabel(directory)})} disabled={creatingConversation || !accountId} onClick={() => void newChat(directory === "默认工作区" ? defaultWorkspaceDirectory || undefined : directory)}><Plus size={15} /></button>
          </UiTooltip>
        </div>
        <motion.div className="workspace-conversations" role="group" aria-label={t("{0}的会话", {"0": workspaceLabel(directory)})} aria-hidden={collapsed} inert={collapsed} initial={false} animate={{ height: collapsed ? 0 : "auto", opacity: collapsed ? 0 : 1 }} transition={{ height: { duration: reduceMotion ? 0 : .22, ease: [.22, 1, .36, 1] }, opacity: { duration: reduceMotion ? 0 : .16 } }}>
          {visible.map(chat => <ConversationRow key={chat.conversationId} chat={chat} active={conversationVisible&&chat.conversationId===conversationId} running={runningIds.includes(chat.conversationId)} time={chatTime(chat,clock)} onSelect={()=>selectChat(chat)}
            onBeside={chat.conversationId!==conversationId&&groupDirectory(chat)===hub.directory?()=>selectChat(chat,dock.focus):undefined}
            onAction={action=>void conversationAction(chat,action).catch(cause=>setError(errorMessage(cause)))}/>)}
          {chats.length>visible.length&&<button type="button" className="conversation-load-more" onClick={()=>setVisibleConversations(current=>({...current,[directory]:(current[directory]??20)+20}))}>{t("加载更多")}</button>}
        </motion.div>
      </div>;
    })}</div>
    {legacyImportReady && <div className="conversation-legacy-import"><p>{t("发现旧版未归属账号的本机对话。")}</p><button type="button" onClick={importOlderChats} disabled={busy}>{t("导入到当前账号")}</button></div>}
    </div>
    <SidebarFooter>
    <AccountMenu quota={hub.quota} open={accountMenuOpen} onOpenChange={setAccountMenuOpen} connected={status.state === "connected"} userId={status.userId} profile={auth.profile} profileError={auth.profileError} onProfileRefresh={auth.refreshProfile} usage={usage} busy={busy||runningIds.length>0} theme={theme} onModels={() => onMainViewChange("models")} onTheme={onToggleTheme} onLogout={() => void logout()} privacy={{download:downloadTelemetry, activity:activityTelemetry}}/>
    </SidebarFooter>
  </aside>}<GeoPane tab="conversation" owner={conversationId}>
  <section data-native-chat-root="" className={`agent-panel agent-primary ${emptyConversation ? "agent-start" : ""}`} aria-label={t("GeoD Agent 智能助手")}>
    {focused&&status.state==='connected'&&downloadTelemetry.diagnostic?.noticePending===true&&<DownloadConsentNotice busy={downloadTelemetry.busy||activityTelemetry.busy} downloadEnabled={downloadTelemetry.diagnostic.diagnosticsEnabled===true} activityEnabled={activityTelemetry.ready?activityTelemetry.enabled:null} onAcknowledge={downloadTelemetry.acknowledge} onDisable={async()=>{const saved=await Promise.all([downloadTelemetry.decide(false),activityTelemetry.set(false)]);if(saved.every(Boolean))await downloadTelemetry.acknowledge();else setError(t('统计设置未全部保存，请在账号菜单确认开关状态。'));}}/>}
    {focused&&hub.error&&<div className="agent-error" role="alert"><CircleAlert size={16}/>{localize(hub.error)}</div>}
    {error && <div className="agent-error" role="alert"><CircleAlert size={16} />{localize(error)}</div>}
    {accountId&&conversationId&&<HistoryRecovery key={`${accountId}:${conversationId}`} conversationId={conversationId} planIds={[...new Set([...planIds,...currentChat?.unavailablePlanIds??[]])]} expectedDirectory={currentChat?.workspaceDirectory} problem={historyProblem} onRecheck={()=>checkHistory()} onTasks={()=>onTaskGroupSelect(planIdsRef.current)}/>}
    {(status.error || auth.error) && <div className="agent-error" role="alert"><CircleAlert size={16} />{localize(status.error || auth.error)}</div>}
    {!emptyConversation && desktopAvailable && status.state === "connected" && <>
      <ChatTranscript waiting={waitingForUser} onTokenUsage={saveTurnTokenUsage} openInputId={openInputId} onOpenInput={setOpenInputId} onInputReply={replyToInput} onInputDraft={updateInputDraft} canAnswerInput={id=>{const request=displayRef.current.find(item=>item.id===id)?.userInput;if(request?.resolution?.kind==='existingPlanCrs'&&inputOrigin(displayRef.current,[...displayRef.current].reverse().find(m=>m.role==='user')?.id)!==request.userMessageId)return false;return !!request&&(codexRequestResolve.current.has(request.requestId)||!busy&&!sending.current);}} planTitles={planTitles} afterEntry={id => {
        const group = (planAnchors[id] ?? []).flatMap(planId => {
          const task = ownedTasks.find(item => item.stored.planId === planId);
          return task ? [{ ...task, title: presentations[planId].title }] : [];
        });
        return <TranscriptTaskGroup key={`tasks-${id}`} tasks={group} permission={workspace?.permission} onOpen={onTaskGroupSelect}/>;
      }} backgroundJobs={backgroundJobs} onOpenJob={id => void openBackgroundJob(id)} conversationId={conversationId} messages={display} busy={(busy && !settlingStop) || extensionApprovalBusy} activeTurnId={codexRun.current} activity={liveActivity} onContinueTurn={()=>{if(!busy&&!pendingId&&!sending.current&&!nativeRun)void send('继续刚才的任务');}} canContinueTurn={!busy&&!pendingId&&!sending.current&&!nativeRun} onReviewSource={draft => onOpenSources(draft, conversationId)} onApproveExtension={proposal => void approveExtension(proposal)} onConfigureExtension={(old,next)=>{displayRef.current=displayRef.current.map(item=>item.extensionProposal?.id===old.id?{...item,content:`已连接 MCP · ${next.name}，等待确认启用`,extensionProposal:next}:item);setDisplay(displayRef.current);void persistQuestionTranscript().catch(cause=>setError(errorMessage(cause)));}} confirmation={<>
        {codexRequest ? <CodexRequestCard key={codexRequest.requestId} request={codexRequest} respond={async value => { await codexRequestResolve.current.get(codexRequest.requestId)?.(value); codexRequestResolve.current.delete(codexRequest.requestId); setCodexRequests(previous => previous.filter(item => item.requestId !== codexRequest.requestId)); if (codexRequest.method === "item/tool/requestUserInput" && !Object.keys((value as {answers?:object})?.answers ?? {}).length) { userInputGate.current.cancelled = true; if (codexRun.current) void api.codexCommand(codexRun.current, { type: "interrupt" }).catch(cause => setError(errorMessage(cause))); } }} />
        : gisInstallRequest ? <GisInstallCard key={gisInstallRequest.requestId} request={gisInstallRequest} onInstall={()=>void gisInstallFlow.current.install()} onCancel={cancelGisInstall}/>
        : <McpRequestQueue key={conversationId} conversationId={conversationId} accountId={accountId}/>}
      </>}>
        {nativeRun&&!busy&&<div className="agent-recovery-note" role="status"><CircleAlert size={17}/><span>{t('原执行连接已保留，可重新连接查看进度。')}</span><Button variant="ghost" size="sm" onClick={()=>void reconnectNativeRun()}>{t('重新连接')}</Button><Button variant="ghost" size="sm" disabled={stopping} onClick={()=>void stopReply()}>{t('停止原执行')}</Button></div>}
        {pendingId && pendingNeedsReview && !busy && !nativeRun && <div className="agent-recovery-note" role="status"><CircleAlert size={17} /><span>{t("上次请求尚未确认结果，可检查状态后继续。")}</span><Button variant="ghost" size="sm" onClick={checkPending}>{t("检查状态")}</Button></div>}
      </ChatTranscript>
      {backgroundNotice?.job && <div className="background-job-notice" role="status"><span>{t("后台影像任务")}{localize(backgroundStateLabels[backgroundNotice.job.state])}。{backgroundNotice.job.state === "completed" ? t("成果已核验，可在任务面板查看。") : t("可在任务面板查看详情。")}</span><UiTooltip content={t("关闭通知")}><Button variant="ghost" size="icon" aria-label={t("关闭后台任务通知")} onClick={() => setBackgroundNotice(null)}><X size={16}/></Button></UiTooltip></div>}
    </>}
    {/* Keep one editor host across the first send. Reparenting TipTap drops the
        selection and can interrupt composition in WebView2. */}
    <div className={emptyConversation ? "agent-start-screen" : "agent-prompt-area"}>
      <div className={emptyConversation ? "agent-start-content" : "agent-prompt-group"}>
        {emptyConversation && <div className="agent-start-heading">
          <Globe2 size={28} strokeWidth={1.4} aria-hidden="true"/>
          <h1>{t("需要什么地理数据？")}</h1>
        </div>}
        {composer}
        {emptyConversation && <div className="geo-chat-shortcuts">
          <button type="button" onClick={()=>dock.show("map",undefined,conversationId)}><MapPinned size={15}/>{t("地图选范围")}</button>
          <button type="button" onClick={()=>{setInitialDataInput(null);setDataInputOpen(true);}}><FolderInput size={15}/>{t("导入范围")}</button>
        </div>}
      </div>
    </div>
  </section></GeoPane>
    {focused&&<>
    <ConversationHistory onCommands={()=>dock.setPalette(true)} open={historyOpen} onOpenChange={setHistoryOpen} chats={chatRecords} currentId={conversationId} runningIds={runningIds} onSelect={selectChat} onAction={(chat,action)=>void conversationAction(chat,action).catch(cause=>setError(errorMessage(cause)))} onImport={importChat}/>
    {conversationEditor&&<ConversationEditor key={`${conversationEditor.mode}-${conversationEditor.chat.conversationId}`} chat={conversationEditor.chat} mode={conversationEditor.mode} running={runningIds.includes(conversationEditor.chat.conversationId)} onClose={()=>setConversationEditor(null)} onSave={title=>{changeConversation(conversationEditor.chat,{title});setConversationEditor(null);}} onDelete={()=>void deleteConversation(conversationEditor.chat).catch(cause=>setError(errorMessage(cause)))}/>}
    <Dialog.Root open={renameDirectory !== null} onOpenChange={next => { if (!next) setRenameDirectory(null); }}>
      <Dialog.Portal><Dialog.Overlay className="permission-dialog-overlay" /><Dialog.Content className="permission-dialog workspace-edit-dialog">
        <Dialog.Title>{t("修改工作区显示名称")}</Dialog.Title>
        <Dialog.Description>{t("仅修改侧边栏名称，文件夹路径和已有对话不会变化。")}</Dialog.Description>
        <input autoFocus aria-label={t("工作区名称")} maxLength={64} value={renameDraft} onChange={event => setRenameDraft(event.target.value)} onKeyDown={event => { if (event.key === "Enter"&&!event.nativeEvent.isComposing) saveWorkspaceName(); }} />
        <div className="permission-dialog-actions"><Dialog.Close asChild><Button variant="outline">{t("取消")}</Button></Dialog.Close><Button disabled={!renameDraft.trim()} onClick={saveWorkspaceName}>{t("保存名称")}</Button></div>
      </Dialog.Content></Dialog.Portal>
    </Dialog.Root>
    <Dialog.Root open={removeDirectory !== null} onOpenChange={next => { if (!next) setRemoveDirectory(null); }}>
      <Dialog.Portal><Dialog.Overlay className="permission-dialog-overlay" /><Dialog.Content className="permission-dialog workspace-edit-dialog">
        <Dialog.Title>{t("从列表中移除工作区？")}</Dialog.Title>
        <Dialog.Description>「{removeDirectory ? workspaceLabel(removeDirectory) : ""}{t("」及其对话会从侧边栏隐藏。本机文件、任务和对话记录不会删除；重新添加同一文件夹即可恢复。")}</Dialog.Description>
        <div className="permission-dialog-actions"><Dialog.Close asChild><Button variant="outline">{t("取消")}</Button></Dialog.Close><Button disabled={busy} onClick={() => void hideWorkspace().catch(cause => setError(errorMessage(cause)))}>{t("从列表中移除")}</Button></div>
      </Dialog.Content></Dialog.Portal>
    </Dialog.Root>
    <Dialog.Root open={fullAccessDialogOpen} onOpenChange={setFullAccessDialogOpen}>
      <Dialog.Portal><Dialog.Overlay className="permission-dialog-overlay" /><Dialog.Content className="permission-dialog">
        <div className="permission-dialog-icon"><ShieldAlert size={22} /></div>
        <Dialog.Title>{t("允许完全访问当前工作区？")}</Dialog.Title>
        <Dialog.Description>{t("启用后，GeoD Agent 可以在当前工作区创建下载任务和成果文件，包括影像、矢量与三维数据。本机会核对任务参数、资源用量和保存路径。")}</Dialog.Description>
        <div className="permission-dialog-path"><FolderOpen size={15} /><span>{workspace ? displayPath(workspace.directory) : ""}</span></div>
        <p>{t("此权限仅对当前对话生效，可随时切回“每次确认”。")}</p>
        <div className="permission-dialog-actions"><Dialog.Close asChild><Button variant="outline">{t("取消")}</Button></Dialog.Close><Button onClick={() => void confirmFullAccess()} disabled={busy}>{t("确认允许完全访问")}</Button></div>
      </Dialog.Content></Dialog.Portal>
    </Dialog.Root>
    <GeoPane tab="extensions"><ExtensionStorePage active={extensionStoreOpen} conversationId={conversationId} /></GeoPane>
    <GeoPane tab="schedules"><SchedulesPage active={dock.visible("schedules")} accountId={accountId} conversations={chatRecords.map(chat => ({ conversationId: chat.conversationId, title: chatTitle(chat) }))} currentConversationId={conversationId} onOpenConversation={id => { const chat = chatRecords.find(chat => chat.conversationId === id); if (chat) selectChat(chat); }} onManageDownload={id => { const chat = chatRecords.find(chat => chat.conversationId === id); if (chat) { selectChat(chat); requestScheduleFocus(id); } }}/></GeoPane>
    </>}
  </>;
}
