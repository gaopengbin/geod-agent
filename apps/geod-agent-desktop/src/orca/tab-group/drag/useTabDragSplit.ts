import { useEffect, useRef, useState } from 'react'
import {
  PointerSensor, useSensor, useSensors, type CollisionDetection,
  type DragEndEvent, type DragMoveEvent, type DragOverEvent, type DragStartEvent
} from '@dnd-kit/core'
import { useDock } from '../../dock-context'
import type { Drop } from '../../dock-model'
import { isTabDragData, isPaneDropData, type TabDragItemData } from './tab-drag-data'
import { getDragPointer, recordTabDragPointer } from './tab-drag-pointer'
import { resolveTabDragCollisions } from './tab-drag-collision'
import { resolveTabInsertion, type HoveredTabInsertion } from './tab-insertion'
import {
  captureTabGroupPanelGeometrySnapshot, findTabGroupPanelUnderPointer,
  resolveActivePaneColumnSplitTarget, type TabGroupPanelGeometrySnapshot
} from './tab-group-panel-split-target'
import { resolvePaneColumnEdgeZone } from './tab-drop-zone'
import { isTab } from '../../dock-model'

export const getTabPaneBodyDroppableId=(id:string) => 'geo-body-'+id

// Orca's hit testing, insertion and split previews, backed by the local workspace.
// No Electron window transfer, PTY or remote-worktree ownership is involved.
export const TAB_DRAG_ACTIVATION_DISTANCE_PX = 6
type Drag = DragMoveEvent | DragOverEvent | DragEndEvent
type Destination = Drop & { panelRect?:DOMRect; insertion?:HoveredTabInsertion }
export function useTabDragSplit({worktreeId,enabled}:{worktreeId:string;enabled:boolean}){
  const dock=useDock()
  const sensors=useSensors(useSensor(PointerSensor,{activationConstraint:{distance:TAB_DRAG_ACTIVATION_DISTANCE_PX}}))
  const [activeDrag,setActive]=useState<TabDragItemData|null>(null)
  const isTabDragActiveRef=useRef(false)
  const [target,setTarget]=useState<Destination|null>(null)
  const geometry=useRef<TabGroupPanelGeometrySnapshot|null>(null)
  const root=useRef<HTMLDivElement|null>(null)
  const preview=useRef<HTMLDivElement|null>(null)
  const collisionDetection:CollisionDetection=args=>{
    recordTabDragPointer(args.pointerCoordinates)
    return resolveTabDragCollisions(args,worktreeId,geometry.current)
  }
  function clear(){
    recordTabDragPointer(null)
    isTabDragActiveRef.current=false
    geometry.current=null
    setActive(null)
    setTarget(null)
  }
  useEffect(()=>{
    if(!activeDrag)return
    const refresh=()=>{geometry.current=captureTabGroupPanelGeometrySnapshot(worktreeId)}
    const observer=new ResizeObserver(refresh)
    if(root.current)observer.observe(root.current)
    window.addEventListener('blur',clear)
    return ()=>{
      observer.disconnect()
      window.removeEventListener('blur',clear)
      recordTabDragPointer(null)
    }
  },[activeDrag,worktreeId])
  function onDragStart(event:DragStartEvent){
    const data=event.active.data.current
    if(!enabled || !isTabDragData(data))return
    geometry.current=captureTabGroupPanelGeometrySnapshot(worktreeId)
    isTabDragActiveRef.current=true
    setActive(data)
  }
  function destination(event:Drag):Destination|null{
    const active=event.active.data.current
    const pointer=getDragPointer(event)
    if(!enabled || !isTabDragActiveRef.current || !isTabDragData(active) || !pointer)return null
    const info=geometry.current
    const panel=findTabGroupPanelUnderPointer(worktreeId,pointer,{geometry:info})
    if(!panel)return null
    const split=resolveActivePaneColumnSplitTarget({event,worktreeId,getDragPointer,geometry:info,
      groupsByWorktree:{[worktreeId]:dock.groups},layoutByWorktree:{[worktreeId]:dock.layout}})
    if(split)return dock.canDrop(active.tabType,split) ? split : null
    const over=event.over?.data.current
    if(isPaneDropData(over) && panel.groupId!==active.groupId && panel.groupId===over.groupId){
      const rect=info?.byGroupId.get(panel.groupId)
      // The edge resolver intentionally returns null over the existing seam.
      // Treat only the true center as a merge, never a no-op edge.
      if(!rect || resolvePaneColumnEdgeZone(rect.panelRect,rect.bodyRect,pointer,false))return null
      return {groupId:panel.groupId,zone:'center',panelRect:rect.bodyRect}
    }
    const insertion=resolveTabInsertion(event,isTabDragData,getDragPointer)
    if(!insertion || insertion.groupId!==panel.groupId)return null
    const anchor = insertion.unifiedTabId
    if(!isTab(anchor))return null
    return {groupId:panel.groupId,zone:'center',insertion,
      [insertion.side==='left'?'before':'after']:anchor}
  }
  function hover(event:Drag){
    const next=destination(event)
    setTarget(prev=>prev?.groupId===next?.groupId && prev?.zone===next?.zone &&
      prev?.before===next?.before && prev?.after===next?.after &&
      prev?.insertion?.visibleTabId===next?.insertion?.visibleTabId && prev?.panelRect===next?.panelRect ? prev : next)
  }
  function onDragEnd(event:DragEndEvent){
    const drop=destination(event)
    const data=event.active.data.current
    if(drop && isTabDragData(data)){
      dock.move(data.tabType,drop)
    }
    clear()
  }
  return {sensors,collisionDetection,activeDrag,isTabDragActiveRef,onDragStart,
    onDragMove:hover,onDragOver:hover,onDragEnd,onDragCancel:clear,hoveredDropTarget:target,
    hoveredTabInsertion:target?.insertion??null,
    setDragRootNode:(el:HTMLDivElement|null)=>{root.current=el},
    setTabPreviewNode:preview}
}
