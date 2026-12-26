import { useDock } from '../../dock-context'
import {
  ALL_OUTER_EDGES,
  resolveTabGroupEdgesById,
  tabGroupOuterEdgeAttributes,
  tabGroupPaneFrameAttributes,
  type TabGroupOuterEdgeAttributes,
  type TabGroupPaneFrameAttributes
} from '../panel/tab-group-frame'

/** Pane-card frame and outer-edge attributes derived once from the split tree for every worktree-level overlay host. */
export function useTabGroupOverlayFrame(
  _worktreeId: string,
  groupId?: string
): TabGroupPaneFrameAttributes & TabGroupOuterEdgeAttributes {
  const { layout } = useDock()
  const edges = (groupId && resolveTabGroupEdgesById(layout).get(groupId)) || ALL_OUTER_EDGES
  return {
    ...tabGroupPaneFrameAttributes(layout.type === 'split'),
    ...tabGroupOuterEdgeAttributes(edges)
  }
}
