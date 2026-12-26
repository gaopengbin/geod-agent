import type { StripTab } from '../../thread-strip'
import type { TabGroup } from '@/orca/layout/tab-types'
import type { Side as TabSplitDirection } from '../../dock-model'
export type TabDropZone = 'center' | TabSplitDirection

export type TabDragItemData = {
  isPinned?: boolean
  pinEdge?: () => { visibleTabId: string; unifiedTabId: string; side: 'left' | 'right' }
  kind: 'tab'
  worktreeId: string
  groupId: string
  unifiedTabId: string
  visibleTabId: string
  tabType: StripTab
  label: string
  iconPath?: string
  color?: string | null
  /** Shared leading icon spec from the tab itself so the drag preview matches its resting icon and status. */
  leadingIcon?: React.ReactNode
  /** A bot's Home: first in its group, so it does not drag and nothing drops before it. */
  fixedFirst?: true
}

export type TabPaneDropData = {
  kind: 'pane-body'
  worktreeId: string
  groupId: string
}

export function canDropTabIntoPaneBody({
  activeDrag,
  groupsByWorktree,
  overGroupId,
  worktreeId
}: {
  activeDrag: TabDragItemData | null
  groupsByWorktree: Record<string, TabGroup[]>
  overGroupId: string
  worktreeId: string
}): boolean {
  if (!activeDrag || activeDrag.worktreeId !== worktreeId) {
    return false
  }

  const overGroup = (groupsByWorktree[worktreeId] ?? []).find((group) => group.id === overGroupId)
  if (!overGroup) {
    return false
  }

  return activeDrag.groupId !== overGroupId || overGroup.tabOrder.length > 1
}

export function isTabDragData(value: unknown): value is TabDragItemData {
  return Boolean(value) && typeof value === 'object' && (value as TabDragItemData).kind === 'tab'
}

export function isPaneDropData(value: unknown): value is TabPaneDropData {
  return (
    Boolean(value) && typeof value === 'object' && (value as TabPaneDropData).kind === 'pane-body'
  )
}
