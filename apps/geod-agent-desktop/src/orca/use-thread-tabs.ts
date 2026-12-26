import { useLayoutEffect, useMemo, useState } from 'react'
import {
  appendHistoryEntry, findNextLiveWorktreeHistoryIndex, findPrevLiveWorktreeHistoryIndex,
  type WorkspaceHistory
} from './layout/workspace-navigation-history'
import { ownerId, scopedTab, type StripTab, type ThreadEntry } from './thread-strip'
import { dockTabs, type DockGroup, type DockTab } from './dock-model'

type Options = {
  scope: string
  ready: boolean
  available: ThreadEntry[]
  selected: string
  current: StripTab
  activate: (tab:StripTab)=>void
  dismiss: (tab:StripTab)=>void
}
const freshHistory = ():WorkspaceHistory => ({worktreeNavHistory:[],worktreeNavHistoryIndex:-1})

export function useThreadTabs({scope,ready,available,selected,current,activate,dismiss}:Options) {
  const [record,setRecord]=useState(()=>({scope,visits:freshHistory()}))
  const visits=record.scope===scope?record.visits:freshHistory()
  const index=useMemo(()=>new Map(available.map(t=>[t.id,t])),[available])
  const live=useMemo(()=>new Set<string>([
    ...dockTabs,...available.flatMap(t=>['conversation','map','tasks'].map(kind=>scopedTab(kind as DockTab,t.id)))
  ]),[available])
  const history={...visits,live}
  const previous=findPrevLiveWorktreeHistoryIndex(history)
  const next=findNextLiveWorktreeHistoryIndex(history)
  useLayoutEffect(()=>{
    if (!ready || !live.has(current)) return
    setRecord(prev=>{
      const updated=appendHistoryEntry(prev.scope===scope?prev.visits:freshHistory(),current)
      return prev.visits===updated ? prev : {scope,visits:updated}
    })
  },[scope,ready,current,live])
  function visit(position:number|null){
    if(position===null)return
    const tab=visits.worktreeNavHistory[position] as StripTab
    setRecord({scope,visits:{...visits,worktreeNavHistoryIndex:position}})
    activate(tab)
  }
  return {
    current, activate, dismiss, order:(group:DockGroup)=>group.tabOrder,
    activeId:(tab:StripTab)=>ownerId(tab)?tab:scopedTab(tab as DockTab,selected),
    back:previous===null?undefined:()=>visit(previous), forward:next===null?undefined:()=>visit(next),
    get:(tab:StripTab)=>index.get(ownerId(tab)??'')
  }
}
