import type { DockTab } from './dock-model.ts'

export type ThreadEntry = {
  id: string
  title: string
  busy: boolean
  waiting: boolean
  unread: boolean
}
export type StripTab = DockTab | `thread:${string}` | `map:${string}` | `tasks:${string}`
export const threadTab = (id:string):StripTab => `thread:${id}`
export const threadId = (tab: string) => tab.startsWith('thread:') ? tab.slice(7) : undefined
export const ownerId = (tab: StripTab) => tab.includes(':') ? tab.slice(tab.indexOf(':')+1) : undefined
export const surface = (tab:StripTab):DockTab => threadId(tab) ? 'conversation' : tab.split(':',1)[0] as DockTab
export const scopedTab = (kind:DockTab, owner?:string):StripTab => {
  if (!owner) return kind
  if (kind === 'conversation') return threadTab(owner)
  return kind === 'map' || kind === 'tasks' ? `${kind}:${owner}` : kind
}

// Legacy tab lists contain IDs only. The dock tree now owns the order.
export function readThreads(raw:string|null):string[] {
  try {
    const value=raw&&raw.length<=100000 ? JSON.parse(raw) : []
    return Array.isArray(value) ? value.filter((id):id is string=>typeof id==='string' && !!id) : []
  } catch {return []}
}
