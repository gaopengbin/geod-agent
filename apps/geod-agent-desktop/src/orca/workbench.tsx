import { useLayoutEffect, useRef, useState, type ReactNode } from 'react'
import { Command } from 'cmdk'
import * as Dialog from '@radix-ui/react-dialog'
import * as Menu from '@radix-ui/react-dropdown-menu'
import {
  Columns2, Command as CommandIcon, PanelLeft, FolderPlus, Ellipsis, Search, SquarePen, Pin, PinOff, CircleAlert,
  Settings2, Combine, ListChecks, ArrowUpDown, CornerDownLeft, Sun, Moon, ArrowLeft, ArrowRight, Network, HardDrive, Server, ShieldCheck, Brain
} from 'lucide-react'
import { t } from '@/i18n'
import type { SettingsEntry } from '@/desktop-settings-dialog'
import { UiTooltip } from '@/ui-tooltip'
import { AppRailButton, type AppRailItemId } from './app-rail/AppRailButton'
import { nextAppRailFocusIndex } from './app-rail/app-rail-roving-focus'
import { tabNames,useDock } from './dock-context'
import { dockTabs,workspaceId } from './dock-model'
import { icons,DockIcon } from './dock-icons'
import { WorkspaceTabDragLayer } from './tab-group/WorkspaceTabDragLayer'
import { TabGroupSplitNodeTree } from './tab-group/TabGroupSplitNodeTree'
import { Button } from './ui/button'

export function DockCanvas({reservedWidth}:{reservedWidth:number}){
  const dock=useDock()
  return <WorkspaceTabDragLayer worktreeId={workspaceId} enabled={!dock.single}>
    {drag=><div className="tab-group-canvas" ref={drag.setDragRootNode} data-tab-dragging={drag.isTabDragActive}>
      <TabGroupSplitNodeTree layout={dock.layout} worktreeId={workspaceId} focusedGroupId={dock.focus}
        isWorktreeActive isTabDragActive={drag.isTabDragActive} hoveredTabInsertion={drag.hoveredTabInsertion}
        reservedTopRightWidth={reservedWidth}/>
    </div>}
  </WorkspaceTabDragLayer>
}

export function SidebarToggle(){
  const dock=useDock()
  const label=t(dock.sidebarVisible?'收起会话列表':'展开会话列表')
  return <>
    {dock.sidebarVisible && <div className="dock-history">
      <UiTooltip content={t('后退')+' · Alt+←'} side="bottom">
        <Button variant="ghost" size="icon-xs" aria-label={t('后退')} disabled={!dock.strip.back} onClick={dock.strip.back}><ArrowLeft/></Button>
      </UiTooltip>
      <UiTooltip content={t('前进')+' · Alt+→'} side="bottom">
        <Button variant="ghost" size="icon-xs" aria-label={t('前进')} disabled={!dock.strip.forward} onClick={dock.strip.forward}><ArrowRight/></Button>
      </UiTooltip>
    </div>}
    <UiTooltip content={label+' · Ctrl+B'} side="bottom">
    <Button variant="ghost" size="icon-xs" className="workspace-sidebar-toggle" aria-label={label} aria-expanded={dock.sidebarVisible} onClick={dock.toggleSidebar}><PanelLeft/></Button>
    </UiTooltip>
  </>
}

const utilities = ['models','schedules','extensions'] as const
type Utility = typeof utilities[number]
const pinKey='geod-rail-pins-v1'
function readPins(){
  try{
    const stored:unknown=JSON.parse(localStorage.getItem(pinKey) ?? '["extensions"]')
    return utilities.filter(id=>Array.isArray(stored)&&stored.includes(id))
  }catch{return []}
}
export function NavigationRail({creating}:{creating:boolean}){
  const dock=useDock()
  const [stop,setStop]=useState<AppRailItemId>('new')
  const [pins,setPins]=useState<Utility[]>(readPins)
  const togglePin=(id:Utility)=>{
    const next=pins.includes(id)?pins.filter(p=>p!==id):[...pins,id]
    setPins(next)
    try{localStorage.setItem(pinKey,JSON.stringify(next))}catch{/* In-memory preferences still work. */}
  }
  const shown=dockTabs.filter(tab=>!utilities.some(id=>id===tab)||pins.some(id=>id===tab))
  const currentStop=stop==='new'&&creating?'search':utilities.some(id=>id===stop)&&!shown.some(id=>id===stop)?'more':stop
  const item=(id:AppRailItemId,icon:ReactNode,label:string,click:()=>void,shortcut?:string,disabled=false)=>{
    const button=<AppRailButton key={id} icon={icon} itemId={id} tabStop={id===currentStop} label={t(label)}
      showLabel={dock.sidebarVisible} shortcut={shortcut} active={dock.active===id}
      disabled={disabled} onFocus={()=>setStop(id)} onClick={click}/>
    return dock.sidebarVisible?button:<UiTooltip key={id} side="right" content={t(label)+(shortcut?' · '+shortcut:'')}>{button}</UiTooltip>
  }
  return <nav className="geo-rail" aria-label={t('工作台导航')} onKeyDown={event=>{
    const target=(event.target as HTMLElement).closest<HTMLElement>('[data-app-rail-item]')
    if(!target||!event.currentTarget.contains(target))return
    const buttons=Array.from(event.currentTarget.querySelectorAll<HTMLButtonElement>('[data-app-rail-item]:enabled'))
    const next=nextAppRailFocusIndex(event.key,buttons.findIndex(b=>b===target),buttons.length)
    if(next!==null){event.preventDefault();buttons[next].focus()}
  }}>
    {item('new',<SquarePen/>, '新对话',()=>{dock.setOverlay(false);dock.actions.current?.newChat()},'Ctrl T',creating)}
    {item('search',<Search/>, '搜索会话',()=>{dock.setOverlay(false);dock.actions.current?.history()},'Ctrl K')}
    {shown.map(tab=>{
      const Icon=icons[tab]
      return item(tab,<><Icon/>{tab==='conversation'&&dock.chatInfo.waiting&&<i className="rail-alert"/>}</>,
        tab==='conversation'?'当前对话':tabNames[tab],()=>dock.show(tab))
    })}
    <Menu.Root modal={false}>
      <Menu.Trigger asChild><AppRailButton itemId="more" icon={<Ellipsis/>} label={t('更多应用')} showLabel={dock.sidebarVisible}
        title={dock.sidebarVisible?undefined:t('更多应用')} tabStop={currentStop==='more'} onFocus={()=>setStop('more')} active={!shown.includes(dock.active)}/></Menu.Trigger>
      <Menu.Portal><Menu.Content className="dock-menu rail-more" side="right" sideOffset={7} align="start" collisionPadding={8}>
        {utilities.map(id=>{
          const Icon=icons[id],pinned=pins.includes(id)
          return <div className="rail-more-row" key={id}>
            <Menu.Item data-app-rail-item={pinned?undefined:id} onSelect={()=>dock.show(id)}><Icon/>{t(tabNames[id])}</Menu.Item>
            <Menu.Item className="rail-pin" aria-label={t(pinned?'取消固定{0}':'固定{0}',{'0':t(tabNames[id])})}
              title={pinned?t('取消固定'):t('固定到侧栏')} onSelect={event=>{event.preventDefault();togglePin(id)}}>
              {pinned?<PinOff/>:<Pin/>}
            </Menu.Item>
          </div>
        })}
      </Menu.Content></Menu.Portal>
    </Menu.Root>
  </nav>
}

export function WorkspaceHeading({canAdd,count}:{canAdd:boolean;count:number}){
  const dock=useDock()
  return <div className="workspace-list-heading">
    <span>{t('工作区')}</span><span className="workspace-count">{count}</span>
    <UiTooltip content={t('添加工作区')} side="right">
      <Button variant="ghost" size="icon-xs" disabled={!canAdd} aria-label={t('添加工作区')} onClick={()=>dock.actions.current?.addWorkspace()}><FolderPlus/></Button>
    </UiTooltip>
  </div>
}

export function SidebarFooter({children}:{children:ReactNode}){
  const dock=useDock()
  return <footer className="geo-sidebar-footer">
    {children}
    <UiTooltip content={t('命令面板')+' · Ctrl Shift P'} side="right">
      <Button type="button" variant="ghost" size="icon-xs" data-app-rail-item="customize" aria-label={t('命令面板')} onClick={()=>{dock.setOverlay(false);dock.setPalette(true)}}><CommandIcon/></Button>
    </UiTooltip>
  </footer>
}
export function SidebarResize(){
  const dock=useDock()
  const start=useRef<{x:number;value:number;next:number}|null>(null)
  const enabled=dock.sidebarVisible && !dock.compact
  useLayoutEffect(()=>{
    if(!enabled || !dock.ref.current)return
    const frame=dock.ref.current.parentElement
    return ()=>{
      if(!start.current)return
      frame?.style.removeProperty('--dock-nav-drag')
      start.current=null
      dock.endResize()
    }
  },[dock.ref,dock.endResize,enabled])
  if(!enabled)return null
  function finish(){
    if(!start.current)return
    dock.ref.current?.parentElement?.style.removeProperty('--dock-nav-drag')
    dock.commitWidth(start.current.next)
    start.current=null
    dock.endResize()
  }
  return <div className="geo-sidebar-seam" role="separator" tabIndex={0} aria-orientation="vertical"
    aria-label={t('调整会话列表宽度')} aria-valuenow={dock.sidebarWidth} aria-valuemin={218} aria-valuemax={dock.maxSidebar}
    onDoubleClick={()=>dock.commitWidth(258)}
    onKeyDown={e=>{
      if(e.key!=='ArrowLeft'&&e.key!=='ArrowRight')return
      e.preventDefault()
      dock.commitWidth(dock.sidebarWidth+(e.key==='ArrowLeft'?-1:1)*(e.shiftKey?40:10))
    }}
    onPointerDown={e=>{
      if(e.button!==0||start.current)return
      e.preventDefault()
      start.current={x:e.clientX,value:dock.sidebarWidth,next:dock.sidebarWidth}
      e.currentTarget.setPointerCapture(e.pointerId)
      dock.startResize()
    }}
    onPointerMove={e=>{
      const drag=start.current
      if(!drag)return
      drag.next=Math.round(Math.max(218,Math.min(dock.maxSidebar,drag.value+e.clientX-drag.x)))
      dock.ref.current?.parentElement?.style.setProperty('--dock-nav-drag',drag.next+'px')
    }} onPointerUp={finish} onPointerCancel={finish} onLostPointerCapture={finish}/>
}

export function CommandPalette({onSettings,onTheme,dark}:{onSettings:(entry?:SettingsEntry)=>void;onTheme:()=>void;dark:boolean}){
  const dock=useDock()
  const action=(label:string,icon:ReactNode,fn:()=>void,key?:string,alias?:string)=>
    <Command.Item key={label} value={label} keywords={[label,t(label),alias??'']} onSelect={()=>{
      dock.setPalette(false)
      requestAnimationFrame(fn)
    }}>{icon}{t(label)}{key&&<kbd>{key}</kbd>}</Command.Item>
  return <Dialog.Root open={dock.palette} onOpenChange={dock.setPalette}>
    <Dialog.Portal>
      <Dialog.Overlay className="dock-palette-overlay"/>
      <Dialog.Content className="dock-palette" aria-describedby={undefined}>
        <Dialog.Title className="sr-only">{t('命令面板')}</Dialog.Title>
        <Command label={t('命令面板')} loop>
          <div className="dock-palette-input"><Search size={17}/><Command.Input placeholder={t('输入命令或查找视图…')} autoFocus/><kbd>Esc</kbd></div>
          <Command.List>
            <Command.Empty>{t('没有匹配的命令')}</Command.Empty>
            <Command.Group heading={t('工作区')}>
              {action('新对话',<SquarePen/>,()=>dock.actions.current?.newChat(),'Ctrl T','new chat')}
              {action('并排新对话',<Columns2/>,()=>dock.actions.current?.newChat(dock.focus),undefined,'split chat 右侧对话')}
              {action('搜索会话',<Search/>,()=>dock.actions.current?.history(),'Ctrl K','search')}
              {action('添加工作区',<FolderPlus/>,()=>dock.actions.current?.addWorkspace())}
              {action(dock.sidebarVisible?'收起会话列表':'展开会话列表',<PanelLeft/>,dock.toggleSidebar,'Ctrl B')}
              {dock.state.groups.length>1&&action('合并所有面板',<Combine/>,dock.mergeAll)}
              {action('重置布局',<Columns2/>,dock.reset)}
            </Command.Group>
            <Command.Group heading={t('工作台视图')}>
              {dockTabs.map(tab=>action(tabNames[tab],<DockIcon tab={tab}/>,()=>dock.show(tab),undefined,tab))}
            </Command.Group>
            <Command.Group heading={t('设置')}>
              {action(dark?'切换浅色模式':'切换深色模式',dark?<Sun/>:<Moon/>,onTheme)}
              {action('应用设置',<Settings2/>,onSettings)}
              {action('网络与代理',<Network/>,()=>onSettings('network'),undefined,'network proxy')}
              {action('下载缓存',<HardDrive/>,()=>onSettings('cache'),undefined,'storage cache 存储')}
              {action('后台运行',<Server/>,()=>onSettings('background'),undefined,'background')}
              {action('偏好与记忆',<Brain/>,()=>onSettings('memory'),undefined,'memory')}
              {action('隐私',<ShieldCheck/>,()=>onSettings('privacy'),undefined,'privacy 统计 诊断')}
            </Command.Group>
          </Command.List>
          <div className="dock-palette-footer"><ArrowUpDown/>{t('选择')}<CornerDownLeft/>{t('打开')}</div>
        </Command>
      </Dialog.Content>
    </Dialog.Portal>
  </Dialog.Root>
}

export function DockStatus({jobs,failure,retry}:{jobs:{owner:string;count:number;title:string}[];failure:string;retry:()=>void}){
  const dock=useDock()
  const waiting=dock.chatInfo.available.filter(chat=>chat.waiting&&!dock.visible('conversation',chat.id))
  const active=jobs.filter(row=>!dock.visible('tasks',row.owner))
  if(!waiting.length && !active.length && !failure)return null
  return <footer className="dock-status" aria-label={t("后台状态")}>
    {failure && <button type="button" title={failure} onClick={retry}><CircleAlert/>{t('任务状态读取失败，重试')}</button>}
    {waiting.map(chat=><button type="button" className="dock-wait" key={chat.id}
      onClick={()=>dock.show("conversation",undefined,chat.id)}><CircleAlert/><span>{chat.title}</span>{t("待确认")}</button>)}
    {active.map(row=><button type="button" key={row.owner}
      onClick={()=>dock.show('tasks',undefined,row.owner)}><ListChecks/><span>{row.title}</span>{t("{0} 项运行中",{"0":row.count})}</button>)}
  </footer>
}

export function useTitlebarWidth(){
  const ref=useRef<HTMLDivElement>(null)
  const [width,setWidth]=useState(174)
  useLayoutEffect(()=>{
    const el=ref.current
    if(!el)return
    const update=()=>setWidth(el.offsetWidth)
    const observer=new ResizeObserver(update)
    observer.observe(el)
    update()
    return ()=>observer.disconnect()
  })
  return {ref,width}
}
