// Why: bound per-session history growth; 50 keeps goBack/goForward's linear scans cheap yet is never hit in normal use.
export const MAX_WORKSPACE_HISTORY = 50

export type WorktreeNavHistoryEntry = string
export type WorkspaceHistory = {worktreeNavHistory:string[];worktreeNavHistoryIndex:number}
export type WorkspaceVisits = WorkspaceHistory & { live:ReadonlySet<string> }

export function appendHistoryEntry(
  s: { worktreeNavHistory: WorktreeNavHistoryEntry[]; worktreeNavHistoryIndex: number },
  entry: WorktreeNavHistoryEntry
): { worktreeNavHistory: WorktreeNavHistoryEntry[]; worktreeNavHistoryIndex: number } {
  // Why: de-dup only against the current entry so A -> B -> A stays a valid stack.
  const current = s.worktreeNavHistory[s.worktreeNavHistoryIndex]
  if (current !== undefined && current === entry) {
    return s
  }

  // Truncate forward entries so appending starts a new branch.
  const end = s.worktreeNavHistoryIndex + 1
  const worktreeNavHistory = s.worktreeNavHistory.slice(
    Math.max(0, end + 1 - MAX_WORKSPACE_HISTORY),
    end
  )
  worktreeNavHistory.push(entry)
  return { worktreeNavHistory, worktreeNavHistoryIndex: worktreeNavHistory.length - 1 }
}

export function findPrevLiveWorktreeHistoryIndex(
  state: WorkspaceVisits
): number | null {
  for (let i = state.worktreeNavHistoryIndex - 1; i >= 0; i--) {
    if (state.live.has(state.worktreeNavHistory[i])) {
      return i
    }
  }
  return null
}
export function findNextLiveWorktreeHistoryIndex(
  state: WorkspaceVisits
): number | null {
  for (let i = state.worktreeNavHistoryIndex + 1; i < state.worktreeNavHistory.length; i++) {
    if (state.live.has(state.worktreeNavHistory[i])) {
      return i
    }
  }
  return null
}
