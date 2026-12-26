import { Bot, CalendarClock, Layers3, ListChecks, Map, MessagesSquare, Puzzle, LoaderCircle, CircleHelp } from 'lucide-react'
import type { ThreadEntry } from './thread-strip'
import type { DockTab } from './dock-model'
import { useDock } from './dock-context'

export const icons={conversation:MessagesSquare,map:Map,tasks:ListChecks,sources:Layers3,models:Bot,schedules:CalendarClock,extensions:Puzzle}
export function DockIcon({tab,thread}:{tab:DockTab;thread?:ThreadEntry}) {
  const dock=useDock()
  const chatInfo=thread??dock.chatInfo
  const Icon=icons[tab]
  if (tab==='conversation') {
    if(chatInfo.waiting)return <CircleHelp className="dock-wait" size={14}/>
    if(chatInfo.busy)return <LoaderCircle className={thread&&!dock.visible("conversation",thread.id)?"geo-tab-working animate-spin":"geo-tab-working"} size={14}/>
  }
  return <Icon size={14} strokeWidth={1.7}/>
}
