import { createContext } from 'react'

export type NativeChatViewTab = {
  tabId: string
  worktreeId: string
  /** The host and session the tab shows now; guards belong to it, so a tab switched to another chat starts clear. */
  conversation?: string
}
export const NativeChatViewTabContext = createContext<NativeChatViewTab | null>(null)
