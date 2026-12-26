import StarterKit from '@tiptap/starter-kit'
import type { Extensions } from '@tiptap/react'
import { NativeChatUnkernedRunDecorations } from './native-chat-unkerned-run-decorations'
import { NativeChatHardBreakParagraphs } from './native-chat-hard-break-paragraphs'
import { NativeChatImeCommitSelection } from './native-chat-ime-commit-selection'
import { NativeChatComposerUndoGroups } from './markdown/native-chat-composer-undo-groups'

/** The composer's plain-text schema: paragraphs, hard breaks with GeoD attachments held separately;
 *  Markdown is styled over it, never parsed into it. */
export function nativeChatPromptExtensions(): Extensions {
  return [
    StarterKit.configure({
      paragraph: {
        HTMLAttributes: { dir: 'auto' }
      },
      blockquote: false,
      bold: false,
      bulletList: false,
      code: false,
      codeBlock: false,
      dropcursor: false,
      gapcursor: false,
      heading: false,
      horizontalRule: false,
      italic: false,
      link: false,
      listItem: false,
      orderedList: false,
      strike: false,
      underline: false,
      trailingNode: false
    }),
    NativeChatUnkernedRunDecorations,
    NativeChatHardBreakParagraphs,
    NativeChatImeCommitSelection,
    NativeChatComposerUndoGroups
  ]
}
