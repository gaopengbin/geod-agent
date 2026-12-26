import {
  buildSplitNode, findClosedGroupSuccessorId, moveGroupLeafBeside,
  removeGroupLayoutLeaf, replaceLeaf, updateSplitRatio
} from './layout/tab-group-layout-tree.ts'
import type { TabGroup, TabGroupLayoutNode } from './layout/tab-types.ts'
import { ownerId, scopedTab, surface, threadTab, type StripTab } from './thread-strip.ts'
import { conversationMinWidth } from '../workspace-layout.ts'

// Identifiers, never titles or file names. A pane has a single live owner in GeoD.
export const dockTabs = ['conversation', 'map', 'tasks', 'sources', 'models', 'schedules', 'extensions'] as const
export type DockTab = typeof dockTabs[number]
export type Side = 'left' | 'right' | 'up' | 'down'
export type Size = { width: number; height: number }
export type DockGroup = Omit<TabGroup, 'tabOrder' | 'activeTabId' | 'recentTabIds'> & {
  tabOrder: StripTab[]
  activeTabId: StripTab
  recentTabIds: StripTab[]
}
export type DockState = {
  layout: TabGroupLayoutNode
  groups: DockGroup[]
  focus: string
}
export type Drop = { groupId: string; zone: Side | 'center'; before?: StripTab; after?: StripTab }
export const workspaceId = 'geo'
export const isTab = (x: unknown): x is StripTab => dockTabs.includes(x as DockTab) ||
  (typeof x === 'string' && /^(thread|map|tasks):[^\s\x00-\x1f]{1,256}$/.test(x))
export function groupOf(state: DockState, tab: StripTab) {
  return state.groups.find(g => g.tabOrder.includes(tab))
}
export function current(state: DockState) {
  return state.groups.find(g => g.id === state.focus) ?? state.groups[0]
}
function group(id: string, tab: StripTab): DockGroup {
  return {id, worktreeId: workspaceId, activeTabId: tab, tabOrder: [tab], recentTabIds: [tab]}
}
export function initialDock(owner?:string): DockState {
  return {layout:{type:'leaf', groupId:'group1'}, focus:'group1', groups:[group('group1',scopedTab('conversation',owner))]}
}
export function orderOf(node: TabGroupLayoutNode): string[] {
  return node.type === 'leaf' ? [node.groupId] : [...orderOf(node.first), ...orderOf(node.second)]
}
export function activate(s: DockState, tab: StripTab, target = s.focus): DockState {
  const id = groupOf(s, tab)?.id ?? target
  if (!s.groups.some(g => g.id === id)) return s
  if (s.focus === id && current(s).activeTabId === tab) return s
  return {...s, focus:id, groups:s.groups.map(g => g.id !== id ? g : {
    ...g, activeTabId:tab, tabOrder:g.tabOrder.includes(tab) ? g.tabOrder : [...g.tabOrder,tab],
    recentTabIds:[...g.recentTabIds.filter(x => x !== tab),tab]
  })}
}
export function closeTab(s: DockState, tab: StripTab): DockState {
  const g = groupOf(s,tab)
  if (!g) return s
  const tabs = g.tabOrder.filter(x => x !== tab)
  if (!tabs.length) {
    const layout = removeGroupLayoutLeaf(s.layout,g.id)
    if (!layout) return initialDock()
    return {layout, groups:s.groups.filter(x => x !== g),
      focus:s.focus === g.id ? findClosedGroupSuccessorId(s.layout,g.id)! : s.focus}
  }
  const recent = g.recentTabIds.filter(x => x !== tab)
  return {...s, groups:s.groups.map(x => x !== g ? x : {
    ...g, tabOrder:tabs, recentTabIds:recent,
    activeTabId:g.activeTabId !== tab ? g.activeTabId : recent.at(-1) ?? tabs[0]
  })}
}
export function dropTab(s: DockState, tab: StripTab, drop: Drop): DockState {
  const source = groupOf(s,tab)
  const {groupId,zone,before,after} = drop
  if (!s.groups.some(g => g.id === groupId)) return s
  if (zone === 'center') {
    if (tab === before || tab === after) return s
    if (source?.id === groupId && !before && !after) return activate(s,tab)
    const base = source && source.id !== groupId ? closeTab(s,tab) : s
    const groups = base.groups.map(g => {
      if (g.id !== groupId) return g
      const tabOrder = g.tabOrder.filter(x => x !== tab)
      const anchor = before ?? after
      const index = anchor ? tabOrder.indexOf(anchor) : -1
      tabOrder.splice(index < 0 ? tabOrder.length : index + (after ? 1 : 0),0,tab)
      return {...g,tabOrder}
    })
    // Sorting an inactive tab in-place must not steal keyboard focus.
    return source?.id===groupId ? {...base,groups} : activate({...base,groups},tab)
  }
  if (source?.tabOrder.length === 1) {
    if (source.id === groupId) return s
    return {...s, focus:source.id, layout:moveGroupLeafBeside(s.layout,source.id,groupId,zone)}
  }
  const base = source ? closeTab(s,tab) : s
  let index=1
  while (base.groups.some(g => g.id === 'group'+index)) index++
  const id='group'+index
  const split = buildSplitNode(groupId,id,zone === 'left' || zone === 'right' ? 'horizontal':'vertical',
    zone === 'up' || zone === 'left' ? 'first':'second')
  return {focus:id,groups:[...base.groups,group(id,tab)],layout:replaceLeaf(base.layout,groupId,split)}
}
export function resizeDock(s: DockState,path: string,ratio: number) {
  if (!Number.isFinite(ratio)) return s
  return {...s, layout:updateSplitRatio(s.layout,path ? path.split('.') : [],Math.max(.15,Math.min(.85,ratio)))}
}
export function minimum(s: DockState, node = s.layout): Size {
  if (node.type === 'leaf') {
    const group = s.groups.find(g=>g.id===node.groupId)!
    const kind = surface(group.activeTabId)
    // A narrow chat strip must stay folded when its own inspector becomes
    // active. Otherwise the other thread suddenly appears beside that task.
    if (kind === 'conversation' || ((kind === 'map' || kind === 'tasks') &&
        group.tabOrder.some(tab => surface(tab) === 'conversation'))) {
      return {width:conversationMinWidth, height:330}
    }
    switch (kind) {
      case 'tasks': return {width:344,height:305}
      case 'map': return {width:320,height:270}
      default: return {width:620,height:405}
    }
  }
  const a=minimum(s,node.first), b=minimum(s,node.second)
  return node.direction === 'horizontal'
    ? {width:a.width+b.width+1,height:Math.max(a.height,b.height)}
    : {width:Math.max(a.width,b.width),height:a.height+b.height+1}
}
/** Measure the stored tree before projecting it. A wider frame must never
 * collapse editors just because a pinned sidebar became eligible to open. */
export function dockSpace(state: DockState, box: Size, sidebarWidth: number, collapsed: boolean) {
  const rail = 44, seam = 1
  const required = minimum(state).width
  const maxSidebar = Math.max(218, Math.min(410, box.width - seam - required))
  const compact = box.width < 1080 || box.width < required + seam + sidebarWidth
  const navWidth = compact || collapsed ? rail : sidebarWidth
  const height = box.height - seam
  return {
    compact, navWidth, maxSidebar,
    size: {width:box.width-navWidth-seam, height},
    // Evaluate proposed splits with the rail. Once committed, the sidebar
    // falls back to an overlay if the new panes need the extra room.
    room: {width:box.width-rail-seam, height}
  }
}
export function fits(s: DockState,size: Size) {
  const min=minimum(s)
  return min.width <= size.width && min.height <= size.height
}
// Narrow displays temporarily draw one strip. Neither zoom nor window resize changes the saved tree.
export function project(s: DockState, size: Size, zoom: boolean): DockState {
  if (s.layout.type === 'leaf' || (!zoom && fits(s,size))) return s
  const focused = current(s)
  const tabs = orderOf(s.layout).flatMap(id => s.groups.find(g=>g.id===id)!.tabOrder)
  return {focus:s.focus, layout:{type:'leaf',groupId:s.focus},
    groups:[{...focused,tabOrder:tabs}]}
}
export function showTab(s: DockState,tab: StripTab,size: Size,groupId?:string) {
  if (groupOf(s,tab) || groupId) return activate(s,tab,groupId)
  // The map and task inspector share the same second strip unless the user splits them.
  const kind=surface(tab), owner=ownerId(tab)
  if (kind === 'map' || kind === 'tasks') {
    const review = groupOf(s,scopedTab(kind === 'map' ? 'tasks' : 'map',owner))
    const chat = groupOf(s,scopedTab('conversation',owner))
    // An inactive inspector can live behind a different conversation after a drag.
    // Opening a plan from A must not cover the editor for B.
    if (review && (!chat || !ownerId(review.activeTabId) || ownerId(review.activeTabId)===owner))
      return activate(s,tab,review.id)
    if (chat && s.layout.type === 'leaf') {
      const split=dropTab(s,tab,{groupId:chat.id,zone:'right'})
      if (fits(split,size)) return resizeDock(split,'',Math.min(.59, Math.max(.42, 500/size.width)))
    }
    if (chat) return activate(s,tab,chat.id)
  }
  return activate(s,tab)
}

// Explicit tab clicks follow the user's layout. A command originating inside
// one editor should instead reuse that editor's group if its old inspector
// would displace the other side of a conversation split.
export function revealTab(s:DockState, tab:StripTab, size:Size, groupId?:string) {
  const owner=ownerId(tab)
  if (!groupId && owner && (surface(tab)==='map' || surface(tab)==='tasks')) {
    const review=groupOf(s,tab)
    const chat=groupOf(s,threadTab(owner))
    if (review && chat && review!==chat && ownerId(chat.activeTabId)===owner &&
        ownerId(review.activeTabId) && ownerId(review.activeTabId)!==owner)
      return dropTab(s,tab,{groupId:chat.id,zone:'center'})
  }
  return showTab(s,tab,size,groupId)
}

// Only the creation event may open a preview. Do not replace a visible chat,
// a task the user is reviewing, or an explicitly arranged/zoomed layout.
export function previewPlan(s: DockState, size: Size, owner?:string) {
  if (current(s).activeTabId !== scopedTab('conversation',owner) || s.layout.type !== 'leaf' ||
      groupOf(s,scopedTab('map',owner)) || groupOf(s,scopedTab('tasks',owner))) return s
  const split = showTab(s,scopedTab('map',owner),size)
  return split.groups.length > 1 ? {...split,focus:s.focus} : s
}

// Reject partial or stale storage atomically. Every leaf and every view must have exactly one owner.
export function parseDock(raw:string|null): DockState | undefined {
  if (!raw || raw.length>256000) return
  try {
    const s=JSON.parse(raw) as DockState
    if (!Array.isArray(s.groups) || s.groups.length<1 || s.groups.length>128) return
    const tabs=new Set<string>(), ids=new Set<string>()
    for (const g of s.groups) {
      if (!g || typeof g.id!=='string' || !/^group[1-9][0-9]{0,2}$/.test(g.id) || ids.has(g.id) ||
          g.worktreeId!==workspaceId || !Array.isArray(g.tabOrder) || !g.tabOrder.includes(g.activeTabId) ||
          !Array.isArray(g.recentTabIds) || new Set(g.recentTabIds).size !== g.recentTabIds.length ||
          g.recentTabIds.some(x=>!g.tabOrder.includes(x))) return
      ids.add(g.id)
      for (const tab of g.tabOrder) {
        if (!isTab(tab) || tabs.has(tab)) return
        tabs.add(tab)
      }
    }
    const valid=(n:TabGroupLayoutNode, depth=0):boolean => !!n && depth<s.groups.length &&
      (n.type==='leaf' ? ids.delete(n.groupId) : n.type==='split' &&
        (n.direction==='vertical'||n.direction==='horizontal') &&
        typeof n.ratio==='number' && n.ratio>=.15 && n.ratio<=.85 &&
        valid(n.first,depth+1) && valid(n.second,depth+1))
    if (ids.has(s.focus) && valid(s.layout) && !ids.size) return s
  } catch { /* A damaged layout must never prevent sign-in. */ }
}


/** Migrate the old shared slot once and remove stale IDs before rendering a
 * restored workspace. A closed tab is not a deleted conversation. */
export function bindWorkspace(s:DockState, live:Set<string>, selected:string, legacy:string[]=[]):DockState {
  if (!selected || !live.has(selected)) return initialDock()
  const owner=selected
  let next=s
  for (const g of s.groups) {
    for (const entry of g.tabOrder) {
      const id=ownerId(entry)
      if (id && !live.has(id)) next=closeTab(next,entry)
    }
  }
  const reserved=new Set(next.groups.flatMap(g=>g.tabOrder))
  const migrate=(entry:StripTab)=>scopedTab(surface(entry),ownerId(entry)??owner)
  if (!next.groups.some(g=>g.tabOrder.some(t=>migrate(t)!==t))) return next
  // A partially migrated layout with both encodings of one tab is ambiguous.
  if (next.groups.some(g=>g.tabOrder.some(t=>migrate(t)!==t && reserved.has(migrate(t))))) return initialDock(owner)
  const extra=[...new Set(legacy)].filter(id=>live.has(id)&&id!==owner&&!reserved.has(threadTab(id))).map(threadTab)
  return {...next,groups:next.groups.map(g=>({
    ...g,activeTabId:migrate(g.activeTabId),recentTabIds:g.recentTabIds.map(migrate),
    tabOrder:g.tabOrder.flatMap(t=>t==='conversation'?[...extra,migrate(t)]:[migrate(t)])
  }))}
}

/** Open a distinct editor. When a review split already occupies the remaining
 * space, keep its tabs and use that strip rather than hiding both editors. */
export function openBeside(s:DockState, id:string, groupId:string, size:Size):DockState {
  const tab=threadTab(id)
  const target=s.groups.find(g=>g.id===groupId) ?? current(s)
  const existing=groupOf(s,tab)
  if (existing && existing!==target) return activate(s,tab)
  if (target.tabOrder.length===1 && existing===target) return activate(s,tab)
  // A group may have a map and several editors in its recent-tab history.
  // Prefer the previous editor when moving the current one to the side.
  const first=target.activeTabId!==tab && surface(target.activeTabId)==='conversation'
    ? target.activeTabId
    : [...target.tabOrder,...target.recentTabIds].reverse().find(t=>t!==tab && surface(t)==='conversation')
  const pair=(next:DockState)=>{
    const destination=groupOf(next,tab)
    if(destination && destination.id!==target.id){
      // Reopening an existing chat beside this one also carries any of
      // its own inspector tabs that shared the original strip.
      for(const review of target.tabOrder){
        if(review!==tab && ownerId(review)===id && groupOf(next,review)?.id===target.id)
          next=dropTab(next,review,{groupId:destination.id,zone:'center'})
      }
    }
    if(first)next=activate(next,first)
    return activate(next,tab)
  }
  const right=pair(dropTab(s,tab,{groupId:target.id,zone:'right'}))
  const other=s.groups.find(g=>g.id!==target.id && !g.tabOrder.some(t=>surface(t)==='conversation'))
  if (other) {
    let reused=pair(dropTab(s,tab,{groupId:other.id,zone:'center'}))
    if (fits(reused,size)) {
      // When a single map inspector becomes the second editor, its old
      // reviews stay with the first conversation, including their history.
      for(const review of other.tabOrder){
        const owner=ownerId(review)
        if(!owner||owner===id||!target.tabOrder.includes(threadTab(owner)))continue
        reused=dropTab(reused,review,{groupId:target.id,zone:'center'})
      }
      return pair(reused)
    }
  }
  if (fits(right,size)) return right
  const below=pair(dropTab(s,tab,{groupId:target.id,zone:'down'}))
  return fits(below,size) ? below : right
}
