import { useLayoutEffect, useRef, useState } from 'react'
import * as Menu from '@radix-ui/react-dropdown-menu'
import * as ContextMenu from '@radix-ui/react-context-menu'
import { SortableContext, horizontalListSortingStrategy } from '@dnd-kit/sortable'
import {
  Check, ChevronLeft, ChevronRight, Columns2, Ellipsis, GripHorizontal, LayoutPanelLeft, Maximize2,
  Minimize2, Plus, Rows2, SquarePen, X, GitBranch, Combine
} from 'lucide-react'
import { t } from '@/i18n'
import { desktopAvailable } from '@/api'
import { handleTitlebarMouseDown } from '@/window-titlebar'
import { UiTooltip } from '@/ui-tooltip'
import { useDock,tabNames } from '../dock-context'
import { dockTabs,groupOf,type DockGroup } from '../dock-model'
import { ownerId,scopedTab,surface,type StripTab } from '../thread-strip'
import { DockIcon } from '../dock-icons'
import { Button } from '../ui/button'
import { useSortableTabDrag } from '../tab-bar/terminal-tabs/use-sortable-tab-drag'
import { SortableTabCloseButton } from '../tab-bar/terminal-tabs/SortableTabCloseButton'
import { TabStripScrollIndicator } from '../tab-bar/strip/TabStripScrollIndicator'
import { getDropIndicatorClasses,getTabRootStateClasses,type DropIndicator } from '../tab-bar/strip/drop-indicator'
import { preventMiddleButtonDefault } from '../tab-bar/strip/middle-button-default-guard'
import { useTabStripActivation } from '../tab-bar/strip/tab-strip-activation'
import { attachSidewaysWheel,computeTabStripOverflowState,EMPTY_TAB_STRIP_OVERFLOW_STATE,
  sameTabStripOverflowState } from '../tab-bar/strip/tab-strip-scroll-metrics'
import { TabGroupBodyDroppable } from './drag/TabGroupBodyDroppable'
import { resolveTabIndicatorEdges,type HoveredTabInsertion } from './drag/tab-insertion'
import { tabGroupBodyAnchorName } from './retained-pane/tab-group-body-anchor'
import { registerTabGroupBody } from './retained-pane/tab-group-body-geometry'
import { tabGroupOuterEdgeAttributes,type TabGroupEdgeTouch } from './panel/tab-group-frame'
import type { TabDragItemData } from './drag/tab-drag-data'

function Actions({entry,group,context=false}:{entry:StripTab;group:DockGroup;context?:boolean}){
  const tab=surface(entry)
  const dock=useDock()
  const owner=ownerId(entry)??dock.selected
  const Item=context?ContextMenu.Item:Menu.Item
  const Separator=context?ContextMenu.Separator:Menu.Separator
  return <>
    {tab==='conversation' && <Item disabled={entry!==dock.strip.activeId(tab) || !dock.actions.current?.fork}
      onSelect={()=>{if(entry===dock.strip.activeId(tab))dock.actions.current?.fork?.()}}>
      <GitBranch/>{t('创建会话分支')}
    </Item>}
    <Item onSelect={()=>dock.actions.current?.newChat(group.id)}>
      <Columns2/>{t('并排新对话')}
    </Item>
    {(['right','down'] as const).map(zone=>{
      const drop={groupId:group.id,zone}
      const other = tab==='conversation'?'map':'conversation'
      const target = group.tabOrder.length>1 ? entry : scopedTab(other,owner)
      const label = group.tabOrder.length>1?t(tabNames[tab]):t(tabNames[other])
      return <Item key={zone} disabled={!dock.canDrop(target,drop)} onSelect={()=>dock.move(target,drop)}>
        {zone==='right'?<Columns2/>:<Rows2/>}{zone==='right'?t('向右分屏'):t('向下分屏')}<span>{label}</span>
      </Item>
    })}
    {dock.state.groups.length>1 && <>
      <Item disabled={dock.single&&!dock.zoom} onSelect={()=>dock.toggleZoom(group.id)}>
        {dock.zoom?<Minimize2/>:<Maximize2/>}{dock.zoom?t('还原分屏'):t('最大化面板')}
      </Item>
      <Item onSelect={dock.mergeAll}><Combine/>{t('合并所有面板')}</Item>
    </>}
    <Item onSelect={dock.reset}><LayoutPanelLeft/>{t('重置布局')}</Item>
    <Separator/>
    <Item disabled={dock.state.groups.length===1 && dock.strip.order(group).length===1 && tab==='conversation'} onSelect={()=>dock.strip.dismiss(entry)}>
      <X/>{t('关闭标签页')}<span>Ctrl W</span>
    </Item>
  </>
}

// Adapted from Orca terminal-tabs/SortableTab. GeoD supplies one identity for each retained surface.
function SortableTab({group,entry,indicator}:{group:DockGroup;entry:StripTab;indicator:DropIndicator}){
  const dock=useDock()
  const tab=surface(entry)
  const thread=dock.strip.get(entry)
  const order=dock.strip.order(group)
  const isActive=dock.strip.activeId(group.activeTabId)===entry
  const tabTitle=thread ? (tab==='conversation'?thread.title:`${dock.title(tab)} · ${thread.title}`) : dock.title(tab)
  const owners=[...new Set(order.map(ownerId).filter(Boolean))]
  const duplicate=thread && owners.filter(id=>dock.chatInfo.available.find(item=>item.id===id)?.title===thread.title).length>1
  const suffix=duplicate?' · '+(owners.indexOf(thread.id)+1):''
  const brief=tab==='tasks'?t('任务'):dock.title(tab)
  const label=thread && (tab==='tasks'||tab==='map')
    ? (owners.length<=1 ? brief : brief+' · '+thread.title.slice(0,10)) : tabTitle
  const close=()=>dock.strip.dismiss(entry)
  const data:TabDragItemData={kind:'tab', worktreeId:group.worktreeId,groupId:group.id,
    tabType:entry,label:tabTitle,unifiedTabId:entry,visibleTabId:entry,leadingIcon:<DockIcon tab={tab} thread={tab==='conversation'?thread:undefined}/>,
    fixedFirst:dock.single?true:undefined}
  const {attributes,listeners,setNodeRef}=useSortableTabDrag(entry,data)
  const activate=()=>dock.strip.activate(entry)
  const {onPointerDown,onKeyDown}=useTabStripActivation({onActivate:activate})
  const only=order.length===1 && dock.groups.length===1 && tab==='conversation'
  return <ContextMenu.Root modal={false}>
    <ContextMenu.Trigger asChild>
      <div ref={setNodeRef} data-tab-id={entry} data-surface={tab} data-tab-title={tabTitle} data-active={isActive}
        aria-label={tabTitle+suffix} {...attributes} role="tab" aria-selected={isActive} tabIndex={isActive?0:-1}
        className={`geo-tab group relative flex items-center h-pill px-2 text-xs cursor-pointer select-none ${getDropIndicatorClasses(indicator)} ${getTabRootStateClasses(isActive)}`}
        onDoubleClick={e=>{e.stopPropagation();dock.toggleZoom(group.id)}}
        onClick={e=>{if(!e.detail)activate()}}
        onPointerDown={e=>onPointerDown(e,listeners?.onPointerDown as ((event:React.PointerEvent<Element>)=>void)|undefined)}
        onKeyDown={event=>{
          if(event.target!==event.currentTarget || event.ctrlKey || event.metaKey || event.altKey || event.nativeEvent.isComposing)return
          const i=order.indexOf(entry)
          const n=order.length
          const next=event.key==='ArrowLeft'?(i+n-1)%n:event.key==='ArrowRight'?(i+1)%n:
            event.key==='Home'?0:event.key==='End'?n-1:-1
          if(next>=0){
            event.preventDefault()
            dock.strip.activate(order[next])
            event.currentTarget.parentElement?.querySelectorAll<HTMLElement>('[role=tab]')[next]?.focus()
          }else if(event.key==='Delete'&&!only){event.preventDefault();close()}
          else onKeyDown(event)
        }}
        onMouseDown={preventMiddleButtonDefault} onMouseUp={preventMiddleButtonDefault}
        onAuxClick={e=>{if(e.button===1){e.preventDefault();e.stopPropagation();if(!only)close()}}}>
        <DockIcon tab={tab} thread={tab==='conversation'?thread:undefined}/>
        <span className="truncate" title={tabTitle+suffix}>{label+suffix}</span>
        {tab==='conversation'&&(thread??dock.chatInfo).unread&&!isActive&&<i className="geo-tab-unread"/>}
        {!only&&<SortableTabCloseButton tabTitle={tabTitle} isActive={isActive} isPinned={false} onClose={close}/>}
      </div>
    </ContextMenu.Trigger>
    <ContextMenu.Portal><ContextMenu.Content className="dock-menu" collisionPadding={8}>
      <Actions group={group} entry={entry} context/>
    </ContextMenu.Content></ContextMenu.Portal>
  </ContextMenu.Root>
}

function revealActiveTab(el:HTMLDivElement|null){
  const item=el?.querySelector<HTMLElement>('[data-active="true"]')
  if(!el||!item||!el.clientWidth||el.scrollWidth<=el.clientWidth)return
  const bounds=el.getBoundingClientRect(),rect=item.getBoundingClientRect()
  if(rect.left<bounds.left || rect.width>bounds.width)el.scrollLeft+=rect.left-bounds.left-4
  else if(rect.right>bounds.right)el.scrollLeft+=rect.right-bounds.right+4
}

function TabStrip({group,insertion,windowGrip}:{group:DockGroup;insertion:HoveredTabInsertion|null;windowGrip:boolean}){
  const dock=useDock()
  const scroller=useRef<HTMLDivElement>(null)
  const [metrics,setMetrics]=useState(EMPTY_TAB_STRIP_OVERFLOW_STATE)
  const order=dock.strip.order(group)
  const active=group.activeTabId
  const owner=ownerId(active)??dock.selected
  const orderKey=JSON.stringify(order)
  const edges=resolveTabIndicatorEdges(order,insertion)
  useLayoutEffect(()=>{
    const el=scroller.current
    if(!el)return
    const refresh=()=>{
      const next=computeTabStripOverflowState(el)
      setMetrics(prev=>sameTabStripOverflowState(prev,next)?prev:next)
    }
    const observer=new ResizeObserver(entries=>{
      // A narrower strip can still overflow both before and after a resize.
      // Don't snap back when the user scrolls away to find another tab.
      if(entries.some(entry=>entry.target===el))revealActiveTab(el)
      refresh()
    })
    observer.observe(el)
    for (const child of Array.from(el.children))observer.observe(child)
    const detach=attachSidewaysWheel(el)
    el.addEventListener('scroll',refresh)
    refresh()
    return ()=>{observer.disconnect();detach?.();el.removeEventListener('scroll',refresh)}
  },[orderKey])
  useLayoutEffect(()=>revealActiveTab(scroller.current),[active,metrics.hasOverflow,orderKey])
  return <>
    {metrics.hasOverflow && <Button variant="ghost" size="icon-xs" aria-label={t('向左滚动标签')} disabled={!metrics.canScrollStart} onClick={()=>scroller.current?.scrollBy({left:-140})}><ChevronLeft/></Button>}
    <div className="geo-tab-list group/tab-strip">
      <div ref={scroller} className="geo-tabs" data-tab-strip-scroller="" role="tablist" aria-label={t('工作台视图')}>
        <SortableContext items={order} strategy={horizontalListSortingStrategy}>
          {order.map(tab=><SortableTab group={group} entry={tab} key={tab} indicator={edges.find(e=>e.visibleTabId===tab)?.side??null}/>)}
        </SortableContext>
      </div>
      <TabStripScrollIndicator hasOverflow={metrics.hasOverflow} scrollContainerRef={scroller}/>
    </div>
    {metrics.hasOverflow && <Button variant="ghost" size="icon-xs" aria-label={t('向右滚动标签')} disabled={!metrics.canScrollEnd} onClick={()=>scroller.current?.scrollBy({left:140})}><ChevronRight/></Button>}
    {surface(active)==='conversation' && <UiTooltip content={t('并排新对话')} side="bottom">
      <Button variant="ghost" size="icon-xs" aria-label={t('并排新对话')} onClick={()=>dock.actions.current?.newChat(group.id)}><Columns2/></Button>
    </UiTooltip>}
    <Menu.Root modal={false}>
      <Menu.Trigger asChild><Button variant="ghost" size="icon-xs" aria-label={t('打开视图')}><Plus/></Button></Menu.Trigger>
      <Menu.Portal><Menu.Content className="dock-menu" align="start" sideOffset={5} collisionPadding={8}>
        <Menu.Item onSelect={()=>dock.actions.current?.newChat(undefined,group.id)}><SquarePen/>{t('新对话')}<span>Ctrl T</span></Menu.Item>
        <Menu.Separator/>
        {dockTabs.map(tab=><Menu.Item key={tab} onSelect={()=>dock.show(tab,group.id,owner)}>
          <DockIcon tab={tab}/>{t(tabNames[tab])}{groupOf(dock,scopedTab(tab,owner))&&<Check className="dock-check"/>}
        </Menu.Item>)}
      </Menu.Content></Menu.Portal>
    </Menu.Root>
    <div className="dock-drag-space" data-window-grip={windowGrip?'':undefined}
      title={windowGrip?t('拖动窗口，双击最大化或还原'):undefined}>
      {windowGrip&&metrics.hasOverflow&&<GripHorizontal size={16} aria-hidden="true"/>}
    </div>
    {dock.zoom&&<UiTooltip content={t('还原分屏')} side="bottom"><Button variant="ghost" size="icon-xs" aria-label={t('还原分屏')} onClick={()=>dock.toggleZoom(group.id)}><Minimize2/></Button></UiTooltip>}
    <Menu.Root modal={false}>
      <Menu.Trigger asChild><Button variant="ghost" size="icon-xs" aria-label={t('面板操作')}><Ellipsis/></Button></Menu.Trigger>
      <Menu.Portal><Menu.Content className="dock-menu" align="end" sideOffset={5} collisionPadding={8}>
        <Actions group={group} entry={active}/>
      </Menu.Content></Menu.Portal>
    </Menu.Root>
  </>
}

export default function TabGroupPanel(props:{
  groupId:string;worktreeId:string;isFocused:boolean;isVisible:boolean;isTopEdge:boolean;isShellTopStrip:boolean
  hasSplitGroups:boolean;outerEdges:TabGroupEdgeTouch;markdownAnnotationsEnabled:boolean
  reserveClosedExplorerToggleSpace:boolean;reserveCollapsedSidebarHeaderSpace:boolean
  isTabDragActive:boolean;hoveredTabInsertion:HoveredTabInsertion|null;reservedRightWidth?:number
}){
  const dock=useDock()
  const group=dock.groups.find(g=>g.id===props.groupId)!
  const titlebar=desktopAvailable && props.isTopEdge
  const ref=useRef<HTMLDivElement>(null)
  const drop=useRef<((node:HTMLDivElement|null)=>void)|null>(null)
  useLayoutEffect(()=>{
    const el=ref.current
    if(el)return registerTabGroupBody(group.id,el)
  },[group.id])
  return <div className="geo-pane-group" {...tabGroupOuterEdgeAttributes(props.outerEdges)}
    data-unfocused-split-group={props.isFocused?undefined:''}>
    <div data-tab-group-strip-id={group.id} className="geo-tab-strip" data-titlebar={titlebar?'':undefined}
      style={{paddingRight:props.reservedRightWidth ? props.reservedRightWidth+4:undefined}}
      onMouseDown={event=>{
        // Radix menu events bubble through the React tree, even when the
        // pointer is outside the strip. Don't change owner midway through
        // a menu selection or move an action under the pointer.
        const target=event.target as Element
        if(!event.currentTarget.contains(target))return
        // Only the strip's own blank surfaces can move the window. The tabs,
        // their close buttons and the scroll thumb keep their drag gestures.
        if(titlebar && target.matches('.geo-tab-strip, .geo-tab-list, .geo-tabs, .dock-drag-space')){
          handleTitlebarMouseDown(event)
          return
        }
        if(!target.closest('button,[role="tab"]'))dock.focusGroup(group.id)
      }}
      onDoubleClick={event=>{if(!titlebar && event.target===event.currentTarget)dock.toggleZoom(group.id)}}>
      <TabStrip group={group} insertion={props.hoveredTabInsertion} windowGrip={titlebar && props.outerEdges.left}/>
    </div>
    <div ref={ref} data-tab-group-body-id={group.id} data-worktree-id={props.worktreeId}
      style={{anchorName:tabGroupBodyAnchorName(group.id)}} className="geo-tab-body">
      <TabGroupBodyDroppable groupId={group.id} worktreeId={props.worktreeId} bodyNodeRef={ref} setBodyDropRefRef={drop}/>
    </div>
  </div>
}
