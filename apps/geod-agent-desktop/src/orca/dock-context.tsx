import {
  createContext, useCallback, useContext, useEffect, useLayoutEffect, useMemo, useRef, useState,
  type CSSProperties, type ReactNode
} from 'react'
import { useThreadTabs } from './use-thread-tabs'
import { ownerId, readThreads, scopedTab, surface, threadTab, type StripTab, type ThreadEntry } from './thread-strip'
import { RetainedPaneHost } from './tab-group/retained-pane/RetainedPaneHost'
import { activate, bindWorkspace, openBeside, closeTab, current, dockSpace, dropTab, fits, groupOf, initialDock, minimum, parseDock,
  previewPlan, project, resizeDock, revealTab, showTab, workspaceId, type DockState, type DockTab, type Drop } from './dock-model'
import type { TabGroupLayoutNode } from './layout/tab-types'
import { t } from '@/i18n'

export const tabNames: Record<DockTab,string> = {
  conversation:'对话',map:'地图',tasks:'任务与成果',sources:'图源管理',models:'模型与渠道',
  schedules:'定时任务',extensions:'技能与连接器'
}

// Only panel positions go into preferences. Do not expose paths, message text or credentials in keys.
function layoutKey(scope: string) {
  let id = 2166136261
  for (let i=0;i<scope.length;i++) id=Math.imul(id ^ scope.charCodeAt(i),16777619)
  return 'geod-dock-v1-'+(id>>>0).toString(36)
}
function load(key:string) {
  try { return parseDock(localStorage.getItem(key)) ?? initialDock() }
  catch { return initialDock() }
}
function readWidth() {
  try { return Math.min(410, Math.max(218,Number(localStorage.getItem('geod-sidebar-width'))||258)) }
  catch {return 258}
}
export type ChatInfo = ThreadEntry & { workspace:string; directory:string|null; available:ThreadEntry[] }
export type ChatActions = { select:(id:string)=>void; newChat:(beside?:string,target?:string)=>void; history:()=>void; addWorkspace:()=>void; fork?:()=>void }
const defaultInfo:ChatInfo = {id:'',available:[],directory:null,title:'', busy:false,waiting:false,unread:false,workspace:''}
type Selection = { selected:string; available:ThreadEntry[]; selectOwner:(id:string)=>void }
export function useGeoDock(account:string | null, directory:string | null, enabled:boolean, {selected,available,selectOwner}:Selection) {
  const key = layoutKey(JSON.stringify([account,directory]))
  const [stored,setStored] = useState(()=>({key:'',state:initialDock()}))
  const live=useMemo(()=>new Set(available.map(t=>t.id)),[available])
  const ready=!!account && !!directory && live.has(selected)
  const state=useMemo(()=>{
    if (!ready) return initialDock(selected)
    if (stored.key===key) return bindWorkspace(stored.state,live,selected)
    let legacy:string[]=[]
    try {legacy=readThreads(localStorage.getItem(key+'-threads'))} catch { /* optional */ }
    const next=bindWorkspace(load(key),live,selected,legacy)
    // A navigation to another directory may have selected a different chat
    // from the one that was in front when the directory last closed.
    const active=ownerId(current(next).activeTabId)
    return (active && active!==selected) || !next.groups.some(g=>g.tabOrder.some(t=>ownerId(t)===selected))
      ? activate(next,threadTab(selected)) : next
  },[key,stored,ready,live,selected])
  const latest=useRef({key,state,selected,selectOwner})
  useLayoutEffect(()=>{ latest.current={key,state,selected,selectOwner} })
  const [zoom,setZoom] = useState(false)
  const [chatInfo,setInfo] = useState(defaultInfo)
  const actions = useRef<ChatActions | null>(null)
  const [palette,setPalette] = useState(false)
  const [sidebarWidth,setSidebarWidth] = useState(readWidth)
  const [collapsed,setCollapsed] = useState(()=>{
    try { return localStorage.getItem('geod-agent-sidebar-collapsed')==='true' }
    catch { return false }
  })
  const [overlay,setOverlay]=useState(false)
  const [resizing,setResizing] = useState(false)
  const ref=useRef<HTMLDivElement>(null)
  const [box,setBox]=useState({width:window.innerWidth,height:window.innerHeight})
  useLayoutEffect(()=>{
    if(!ready || (stored.key===key && stored.state===state))return
    setStored({key,state})
    if (stored.key===key) return
    setZoom(false)
    setOverlay(false)
    setPalette(false)
  },[key,ready,stored,state])
  useEffect(()=>{
    if (!ready || key!==stored.key) return
    try { localStorage.setItem(key,JSON.stringify(state)) } catch { /* Keep in memory. */ }
  },[ready,key,stored.key,state])
  useLayoutEffect(()=>{
    const root=ref.current
    if(!root)return
    const sync=()=>{
      const {clientWidth:width,clientHeight:height}=root
      if(width && height)setBox(prev=>prev.width===width && prev.height===height?prev:{width,height})
    }
    sync()
    const observer=new ResizeObserver(sync)
    observer.observe(root)
    return ()=>observer.disconnect()
  },[])
  const {compact,navWidth,maxSidebar,size,room}=dockSpace(state,box,sidebarWidth,collapsed)
  const sidebarVisible=compact?overlay:!collapsed
  const drawn=project(state,size,zoom)
  const single=drawn!==state
  const entry=current(drawn).activeTabId
  const active=surface(entry)
  const visible=(tab:DockTab,owner=selected)=>{
    const id=scopedTab(tab,owner)
    return groupOf(drawn,id)?.activeTabId===id
  }
  // Queue drag/focus changes against the latest tree, including when a new
  // conversation is created and focused before React flushes its index.
  const change=useCallback((fn:(state:DockState)=>DockState)=>{
    const currentLayout=latest.current
    if(currentLayout.key!==key)return
    const state=fn(currentLayout.state)
    if(currentLayout.state===state)return
    currentLayout.state=state
    setStored({key,state})
    const id=ownerId(current(state).activeTabId)
    if(id && id!==currentLayout.selected){
      currentLayout.selected=id
      currentLayout.selectOwner(id)
    }
  },[key])
  const openThread=useCallback((id:string,beside?:string,target?:string)=>{
    setOverlay(false)
    if(beside)setZoom(false)
    change(s=>beside?openBeside(s,id,beside,room):activate(s,threadTab(id),target))
  },[change,room.width,room.height])
  const show=useCallback((tab:DockTab,groupId?:string,owner=latest.current.selected)=>{
    setOverlay(false)
    change(s=>revealTab(s,scopedTab(tab,owner),room,groupId))
  },[change,room.width,room.height])
  const preview=useCallback((owner?:string)=>{
    if (!zoom) change(s=>previewPlan(s,room,owner))
  },[change,zoom,room.width,room.height])
  const beforeChannelClose=useRef<((close:()=>void)=>void)|null>(null)
  const dismissNow=(tab:StripTab)=>{
    change(s=>s.groups.length===1 && current(s).tabOrder.length===1
      ? (surface(tab)==='conversation' ? s : initialDock(selected)) : closeTab(s,tab))
    setZoom(false)
  }
  const dismiss=(tab:StripTab)=>{
    if(surface(tab)==='models' && beforeChannelClose.current){
      beforeChannelClose.current(()=>dismissNow(tab))
      return
    }
    dismissNow(tab)
  }
  const close=(tab:DockTab,owner=selected)=>dismiss(scopedTab(tab,owner))
  const strip=useThreadTabs({
    scope:key,ready,selected,available,current:entry,dismiss,
    activate:tab=>{ setOverlay(false); change(s=>showTab(s,tab,room)) }
  })
  const focus=useCallback((id:string)=>{
    change(s=>s.focus===id||!s.groups.some(g=>g.id===id)?s:{...s,focus:id})
  },[change])
  function toggleSidebar(){
    if(compact) {setOverlay(v=>!v);return}
    try { localStorage.setItem('geod-agent-sidebar-collapsed',String(!collapsed)) } catch { /* optional */ }
    setCollapsed(!collapsed)
  }
  useEffect(()=>{if(!compact)setOverlay(false)},[compact])
  function commitWidth(value:number){
    const width=Math.min(maxSidebar,Math.max(218,Math.round(value)))
    try {localStorage.setItem('geod-sidebar-width',String(width))} catch { /* optional */ }
    setSidebarWidth(width)
  }
  function toggleZoom(id:string) {
    if (state.groups.length<2)return
    focus(id)
    setZoom(!zoom)
  }
  function canDrop(tab:StripTab, drop:Drop) {
    if(single) return false
    const next=dropTab(state,tab,drop)
    return next!==state && (drop.zone==='center'||fits(next,room))
  }
  function move(tab:StripTab, drop:Drop) {
    if(canDrop(tab,drop))change(s=>dropTab(s,tab,drop))
  }
  const startResize=useCallback(()=>setResizing(true),[])
  const endResize=useCallback(()=>setResizing(false),[])
  const setRatio=useCallback((path:string,ratio:number)=>change(s=>resizeDock(s,path,ratio)),[change])
  const reset=()=>{setZoom(false);change(()=>showTab(initialDock(selected),scopedTab('map',selected),room))}
  function mergeAll(){
    setZoom(false)
    change(s=>{
      const tab=current(s).activeTabId
      return activate(s.groups.flatMap(g=>g.tabOrder).reduce((next,id)=>dropTab(next,id,{groupId:s.focus,zone:'center'}),s),tab)
    })
  }
  function title(tab:DockTab) {
    return tab==='conversation' ? chatInfo.title || t('新对话') : t(tabNames[tab])
  }
  useEffect(()=>{
    if(!enabled)return
    const keydown=(e:KeyboardEvent)=>{
      if(e.defaultPrevented || e.isComposing || e.keyCode===229 || document.querySelector('[role="dialog"][data-state="open"],[role="menu"][data-state="open"]'))return
      if(e.key==='Escape') {
        if(overlay)setOverlay(false)
        else if(zoom)setZoom(false)
        else return
      } else if (e.altKey&&!e.ctrlKey&&!e.metaKey&&!e.shiftKey && (e.key==='ArrowLeft'||e.key==='ArrowRight')){
        if ((e.target as HTMLElement)?.closest?.('input,textarea,[contenteditable=true]')) return
        const visit=e.key==='ArrowLeft'?strip.back:strip.forward
        if(!visit)return
        visit()
      } else if ((e.ctrlKey||e.metaKey)&&!e.altKey) {
        const key=e.key.toLowerCase()
        if(key==='b'&&!e.shiftKey)toggleSidebar()
        else if(key==='p'&&e.shiftKey)setPalette(true)
        else if(key==='t'&&!e.shiftKey)actions.current?.newChat()
        else if(key==='w'&&!e.shiftKey)strip.dismiss(strip.current)
        else if(key==='tab'){
          const tabs=strip.order(current(drawn))
          strip.activate(tabs[(tabs.indexOf(strip.current)+(e.shiftKey?-1:1)+tabs.length)%tabs.length])
        }else if(key==='enter'&&e.shiftKey)toggleZoom(drawn.focus)
        else if(/^[1-9]$/.test(key)&&!e.shiftKey){
          const tab=strip.order(current(drawn))[Number(key)-1]
          if(!tab)return
          strip.activate(tab)
        }else return
      }else return
      e.preventDefault()
    }
    window.addEventListener('keydown',keydown)
    return ()=>window.removeEventListener('keydown',keydown)
  })
  return {
    ref, state, ...drawn, active, show, openThread, preview, visible, focusGroup:focus, close, title, canDrop, move, size,
    single, compact, zoom, toggleZoom, mergeAll, reset, setRatio, startResize, endResize, resizing,
    minimum:(node:TabGroupLayoutNode)=>minimum(drawn,node),
    style:{'--dock-nav-width':'var(--dock-nav-drag, '+navWidth+'px)'} as CSSProperties,
    chatInfo, selected, setInfo, strip, actions, beforeChannelClose, palette, setPalette, sidebarWidth, maxSidebar, commitWidth,
    toggleSidebar, sidebarVisible, overlay, setOverlay
  }
}
export type GeoDock = ReturnType<typeof useGeoDock>
export const DockContext = createContext<GeoDock|null>(null)
export function useDock() {
  const dock=useContext(DockContext)
  if(!dock)throw new Error('Missing GeoD workspace')
  return dock
}
export function GeoPane({tab,owner,children}:{tab:DockTab;owner?:string;children:ReactNode}){
  const dock=useDock()
  const group=groupOf(dock,scopedTab(tab,owner))
  return <RetainedPaneHost worktreeId={workspaceId} groupId={group?.id} isVisible={dock.visible(tab,owner)}
    data-geo-pane={tab} data-pane-owner={owner} unfocusedSplitGroup={group?.id!==dock.focus} onFocusOwningGroup={dock.focusGroup}>
    {children}
  </RetainedPaneHost>
}
