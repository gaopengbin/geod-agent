# GeoD Agent 中的 Orca 工作台

上游为 [stablyai/orca 的 c10dcb5770 版本](https://github.com/stablyai/orca/tree/c10dcb57701fe7fa9270268f6240158a83481ba4)，采用 [MIT 许可](LICENSE)。桌面分发包的 [第三方声明](../../THIRD_PARTY_NOTICES.md) 中保留了完整版权和许可。此目录不依赖本机的 Orca 仓库。

## 复用与适配

- 应用栏使用 AppRailButton 和原键盘焦点算法。分栏由 TabGroupSplitNodeTree 与 PaneSplitResizeHandle 渲染。WorkspaceTabDragLayer 管理同一拖动范围内的碰撞、分屏、插入和预览。RetainedPaneHost 让标签切换与布局重排共用已挂载的视图。
- 会话采用 NativeChatTranscriptColumn、NativeChatUserMessageFold、NativeChatJumpToLatest、队列行操作、原生对话工具栏和主按钮。编辑器使用 TipTap 和原有的硬换行、输入法选区、撤销分组与长文本渲染扩展。附件、权限、模型选择、流式输出和审批仍由 GeoD 管理。
- 此目录的 workbench、dock-context、dock-model、thread-strip、use-thread-tabs、dock-icons 和 translate 负责 Tauri 窗口、会话历史、地图、任务、图源、设置和多语言适配。命令面板用 cmdk 分派 GeoD 已有动作。保留 GeoD 的窗口按钮、账号、网络、工具记录和 GIS 业务视图。未引入 Electron、PTY、SSH 或 Orca 的后台服务。
- 单击标签栏中的“并排新对话”可以新开独立对话。在左侧已有会话的菜单里选“在旁边打开”，或按住 Shift 点击同一工作区的会话。也可将标签拖到面板边缘。点击任意一侧即可切换侧栏、命令面板和快捷键的操作对象。
- 每个会话独立保留编辑器草稿、消息队列、模型上下文、地图和任务面板。共用的账号索引统一合并更新，工具和任务按会话编号路由。已保存的当前选区只记录编号，重新打开时在原会话内查找。草稿只保留在本次运行中。关闭标签不会删除会话或停止运行中的回复。
- 单对话时地图与任务默认共用第二组标签，双对话时优先在所属会话组内打开，也可拖动边缘分屏。缩窄和最大化仅临时改变显示，按账号与工作区保存的分屏树保持不变。损坏的布局自动退回单组对话，不改会话或任务数据。
- Ctrl+T 新建或复用空对话，Ctrl+K 搜索会话，Ctrl+Shift+P 打开命令面板，Ctrl+B 折叠侧栏。Ctrl+Tab 和 Ctrl+1 至 Ctrl+9 在当前组中切换，Ctrl+W 或中键关闭标签，Alt+方向键前后导航。双击标签或按 Ctrl+Shift+Enter 放大当前分屏，Esc 还原。

- 任务抽屉使用 Orca 的按钮、审批选项和状态图标，沿用 `components/native-chat/tools/tasks/NativeChatTaskList.tsx` 的状态区分与 `components/native-chat/prompts/NativeChatApprovalActions.tsx` 的安静操作行。列表、任务属性、核验和确认仍绑定 GeoD 的会话、计划版本和权限。确认按钮不默认获取焦点，也不绑定回车快捷键。

## 验证

从桌面应用目录运行 `npm test` 和 `npm run build`。然后运行 `npm run test:orca-ui -- <playwright/index.mjs 的路径>`。项目已能解析 Playwright 时可省略路径。Windows 默认使用 Edge，可通过 GEOD_TEST_CHANNEL 指定本机通道。

界面用例直接加载本地 dist，拦截 HTTP 请求并在独立浏览器上下文提供模拟的 Tauri 响应。覆盖标签、草稿、前进后退、拖动、分屏、缩窄还原、命令、组合输入事件、粘贴、模拟回复、队列、滚动与主题重载。传入 `--split-only` 可单独检查双会话的编辑、选区、逆序返回、任务状态、刷新错误恢复和布局恢复。它不验证真实模型、物理输入法、登录或文件下载。

## 来源对照

下表以此目录为本地根目录，以固定提交的仓库根目录为上游根目录。66 个导入文件中，33 个按 UTF-8 与 LF 统一后逐字一致，33 个调整了导入、类型、业务绑定或节选了必要的功能。下表之后另列重组的组件。

| 本地文件 | Orca 源文件 | 处理方式 |
| --- | --- | --- |
| `native-chat/prompts/NativeChatApprovalOption.tsx` | `src/renderer/src/components/native-chat/prompts/NativeChatApprovalOption.tsx` | 适配导入 |
| `ui/ButtonKeyHint.tsx` | `src/renderer/src/components/ui/ButtonKeyHint.tsx` | 原样 |
| `app-rail/AppRailButton.tsx` | `src/renderer/src/components/app-rail/AppRailButton.tsx` | 适配 |
| `app-rail/app-rail-roving-focus.ts` | `src/renderer/src/components/app-rail/app-rail-roving-focus.ts` | 原样 |
| `hooks/theme/usePrefersReducedMotion.ts` | `src/renderer/src/hooks/theme/usePrefersReducedMotion.ts` | 原样 |
| `hooks/use-media-query.ts` | `src/renderer/src/hooks/use-media-query.ts` | 原样 |
| `layout/pane-column-split-drop-no-op.ts` | `src/shared/workspace-layout/tab-groups/pane-column-split-drop-no-op.ts` | 适配 |
| `layout/tab-group-layout-tree.ts` | `src/shared/workspace-layout/tab-groups/tab-group-layout-tree.ts` | 原样 |
| `layout/tab-types.ts` | `src/shared/workspace-layout/tab-groups/tab-types.ts` | 适配 |
| `layout/workspace-navigation-history.ts` | `src/renderer/src/store/slices/ui/workspace-navigation-history.ts` | 适配 |
| `lib/class-names.ts` | `src/renderer/src/lib/class-names.ts` | 原样 |
| `lib/focus-keeping-press.ts` | `src/renderer/src/lib/overlay-interaction/focus-keeping-press.ts` | 原样 |
| `lib/ime-composition-keyboard-event.ts` | `src/renderer/src/lib/text-input/ime/ime-composition-keyboard-event.ts` | 原样 |
| `lib/list-row-interaction.ts` | `src/renderer/src/lib/list-interaction/list-row-interaction.ts` | 原样 |
| `lib/listener-set.ts` | `src/shared/collections/listener-set.ts` | 原样 |
| `lib/shared-resize-observer.ts` | `src/renderer/src/lib/dom/shared-resize-observer.ts` | 原样 |
| `native-chat/NativeChatTranscriptColumn.tsx` | `src/renderer/src/components/native-chat/NativeChatTranscriptColumn.tsx` | 适配 |
| `native-chat/composer/controls/NativeChatComposerPrimaryButton.tsx` | `src/renderer/src/components/native-chat/composer/controls/NativeChatComposerPrimaryButton.tsx` | 适配 |
| `native-chat/composer/controls/NativeChatComposerToolbar.tsx` | `src/renderer/src/components/native-chat/composer/controls/NativeChatComposerToolbar.tsx` | 适配 |
| `native-chat/composer/editor/markdown/native-chat-composer-undo-groups.ts` | `src/renderer/src/components/native-chat/composer/editor/markdown/native-chat-composer-undo-groups.ts` | 原样 |
| `native-chat/composer/editor/native-chat-hard-break-paragraphs.ts` | `src/renderer/src/components/native-chat/composer/editor/native-chat-hard-break-paragraphs.ts` | 适配 |
| `native-chat/composer/editor/native-chat-ime-commit-selection.ts` | `src/renderer/src/components/native-chat/composer/editor/native-chat-ime-commit-selection.ts` | 适配 |
| `native-chat/composer/editor/native-chat-prompt-extensions.ts` | `src/renderer/src/components/native-chat/composer/editor/native-chat-prompt-extensions.ts` | 适配 |
| `native-chat/composer/editor/native-chat-unkerned-run-decorations.ts` | `src/renderer/src/components/native-chat/composer/editor/native-chat-unkerned-run-decorations.ts` | 原样 |
| `native-chat/composer/editor/native-chat-unkerned-runs.ts` | `src/renderer/src/components/native-chat/composer/editor/native-chat-unkerned-runs.ts` | 原样 |
| `native-chat/composer/focus/native-chat-picker-focus-return.ts` | `src/renderer/src/components/native-chat/composer/focus/native-chat-picker-focus-return.ts` | 原样 |
| `native-chat/messages/rows/NativeChatUserMessageFold.tsx` | `src/renderer/src/components/native-chat/messages/rows/NativeChatUserMessageFold.tsx` | 适配 |
| `native-chat/messages/rows/native-chat-user-message-fold.ts` | `src/shared/native-chat/transcript/folding/native-chat-user-message-fold.ts` | 原样 |
| `native-chat/pane/ownership/native-chat-view-memory.ts` | `src/renderer/src/components/native-chat/pane/ownership/native-chat-view-memory.ts` | 适配 |
| `native-chat/pane/ownership/use-native-chat-shown-chat.ts` | `src/renderer/src/components/native-chat/pane/ownership/use-native-chat-shown-chat.ts` | 原样 |
| `native-chat/queue/NativeChatPendingIcon.tsx` | `src/renderer/src/components/native-chat/queue/NativeChatPendingIcon.tsx` | 适配 |
| `native-chat/queue/NativeChatQueuedMessageRowTools.tsx` | `src/renderer/src/components/native-chat/queue/NativeChatQueuedMessageRowTools.tsx` | 适配 |
| `native-chat/viewport/scroll/NativeChatJumpToLatest.tsx` | `src/renderer/src/components/native-chat/viewport/scroll/NativeChatJumpToLatest.tsx` | 适配 |
| `pane-resize/PaneSplitResizeHandle.tsx` | `src/renderer/src/components/pane-resize/PaneSplitResizeHandle.tsx` | 适配 |
| `pane-resize/pane-split-drag-ratio.ts` | `src/renderer/src/components/pane-resize/pane-split-drag-ratio.ts` | 原样 |
| `pane-resize/thin-seam-grab-segments.ts` | `src/renderer/src/components/pane-resize/thin-seam-grab-segments.ts` | 原样 |
| `styles/drop.css` | `src/renderer/src/assets/terminal.css` | 适配 |
| `styles/splits.css` | `src/renderer/src/assets/main.css` | 适配 |
| `tab-bar/strip/TabCloseGlyph.tsx` | `src/renderer/src/components/tab-bar/strip/TabCloseGlyph.tsx` | 原样 |
| `tab-bar/strip/TabStripScrollIndicator.tsx` | `src/renderer/src/components/tab-bar/strip/TabStripScrollIndicator.tsx` | 适配 |
| `tab-bar/strip/drop-indicator.ts` | `src/renderer/src/components/tab-bar/strip/drop-indicator.ts` | 原样 |
| `tab-bar/strip/middle-button-default-guard.ts` | `src/renderer/src/components/tab-bar/strip/middle-button-default-guard.ts` | 原样 |
| `tab-bar/strip/tab-strip-activation.ts` | `src/renderer/src/components/tab-bar/strip/tab-strip-activation.ts` | 适配 |
| `tab-bar/strip/tab-strip-pointer-gesture.ts` | `src/renderer/src/components/tab-bar/strip/tab-strip-pointer-gesture.ts` | 适配 |
| `tab-bar/strip/tab-strip-scroll-metrics.ts` | `src/renderer/src/components/tab-bar/strip/tab-strip-scroll-metrics.ts` | 原样 |
| `tab-bar/terminal-tabs/SortableTabCloseButton.tsx` | `src/renderer/src/components/tab-bar/terminal-tabs/SortableTabCloseButton.tsx` | 适配 |
| `tab-bar/terminal-tabs/use-sortable-tab-drag.ts` | `src/renderer/src/components/tab-bar/terminal-tabs/use-sortable-tab-drag.ts` | 原样 |
| `tab-group/TabGroupSplitNodeTree.tsx` | `src/renderer/src/components/tab-group/TabGroupSplitNodeTree.tsx` | 适配 |
| `tab-group/WorkspaceTabDragLayer.tsx` | `src/renderer/src/components/tab-group/WorkspaceTabDragLayer.tsx` | 适配 |
| `tab-group/drag/TabDragPreview.tsx` | `src/renderer/src/components/tab-group/drag/TabDragPreview.tsx` | 适配 |
| `tab-group/drag/TabGroupBodyDroppable.tsx` | `src/renderer/src/components/tab-group/drag/TabGroupBodyDroppable.tsx` | 原样 |
| `tab-group/drag/TabGroupDropOverlay.tsx` | `src/renderer/src/components/tab-group/drag/TabGroupDropOverlay.tsx` | 适配 |
| `tab-group/drag/TabPaneColumnSplitDragOverlay.tsx` | `src/renderer/src/components/tab-group/drag/TabPaneColumnSplitDragOverlay.tsx` | 原样 |
| `tab-group/drag/tab-drag-collision.ts` | `src/renderer/src/components/tab-group/drag/tab-drag-collision.ts` | 原样 |
| `tab-group/drag/tab-drag-context.tsx` | `src/renderer/src/components/tab-group/drag/tab-drag-context.tsx` | 原样 |
| `tab-group/drag/tab-drag-data.ts` | `src/renderer/src/components/tab-group/drag/tab-drag-data.ts` | 适配 |
| `tab-group/drag/tab-drag-pointer.ts` | `src/renderer/src/components/tab-group/drag/tab-drag-pointer.ts` | 原样 |
| `tab-group/drag/tab-drop-zone.ts` | `src/renderer/src/components/tab-group/drag/tab-drop-zone.ts` | 原样 |
| `tab-group/drag/tab-group-panel-split-target.ts` | `src/renderer/src/components/tab-group/drag/tab-group-panel-split-target.ts` | 适配 |
| `tab-group/drag/tab-insertion.ts` | `src/renderer/src/components/tab-group/drag/tab-insertion.ts` | 原样 |
| `tab-group/panel/tab-group-frame.ts` | `src/renderer/src/components/tab-group/panel/tab-group-frame.ts` | 适配 |
| `tab-group/retained-pane/RetainedPaneHost.tsx` | `src/renderer/src/components/tab-group/retained-pane/RetainedPaneHost.tsx` | 适配 |
| `tab-group/retained-pane/tab-group-body-anchor.ts` | `src/renderer/src/components/tab-group/retained-pane/tab-group-body-anchor.ts` | 原样 |
| `tab-group/retained-pane/tab-group-body-geometry.ts` | `src/renderer/src/components/tab-group/retained-pane/tab-group-body-geometry.ts` | 原样 |
| `tab-group/retained-pane/use-tab-group-overlay-frame.ts` | `src/renderer/src/components/tab-group/retained-pane/use-tab-group-overlay-frame.ts` | 适配 |
| `ui/button.tsx` | `src/renderer/src/components/ui/button.tsx` | 适配 |

## 重组的组件

以下路径相对于上游 src/renderer/src 目录。

| 本地文件 | 参考源文件 | 本地职责 |
| --- | --- | --- |
| `tab-group/TabGroupPanel.tsx` | `components/tab-group/TabGroupPanel.tsx`、`components/tab-bar/terminal-tabs/SortableTab.tsx` | 对话和 GIS 视图的选中、滚动、上下文菜单与关闭 |
| `tab-group/drag/useTabDragSplit.ts` | `components/tab-group/drag/useTabDragSplit.ts` | 串接原碰撞、插入及分屏判定代码与本地布局操作 |
| `native-chat/composer/editor/NativeChatPromptEditor.tsx` | `components/native-chat/composer/editor/NativeChatPromptEditor.tsx` | 纯文本、附件粘贴、草稿同步与输入法事件 |
| `desktop.css`、`styles/sidebar.css`、`styles/chat.css`、`styles/commands.css` | `assets/main.css` 及上表所列组件的类名 | 主题变量、窗口边缘、文字与面板尺寸 |
