/** Adapted from Orca's NativeChatPromptEditor. GeoD owns each conversation's
 * draft and attachments, including while a request runs in the background. */
import { EditorContent, useEditor, type Editor, type JSONContent } from '@tiptap/react'
import { Slice } from '@tiptap/pm/model'
import { EditorState, TextSelection } from '@tiptap/pm/state'
import { useImperativeHandle, useLayoutEffect, useRef, type ClipboardEventHandler, type Ref } from 'react'
import { isImeOwnedKeyboardEvent } from '@/orca/lib/ime-composition-keyboard-event'
import { nativeChatPromptExtensions } from './native-chat-prompt-extensions'

function promptTextContent(text: string): JSONContent {
  return {
    type: 'doc',
    content: text.split(/\r\n?|\n/).map(line => ({
      type: 'paragraph',
      content: line ? [{ type: 'text', text: line }] : []
    }))
  }
}

function promptText(editor: Editor) {
  const {doc} = editor.state
  return doc.textBetween(0, doc.content.size, '\n', '\n')
}

export interface PromptHandle {
  read: () => string | null
  focus: () => void
}

interface Props {
  ref: Ref<PromptHandle>
  value: string
  label: string
  placeholder: string
  minRows: number
  maxRows: number
  disabled?: boolean
  onChange: (draft: string) => void
  onSubmit: (draft: string) => void
  onPaste?: ClipboardEventHandler<HTMLDivElement>
  keydown?: (event: KeyboardEvent, text:string) => boolean
  onComposing?: (active:boolean) => void
  onEditorFocus?: () => void
  onEditorBlur?: () => void
  listId?: string
  optionId?: string
}

export function NativeChatPromptEditor(props: Props) {
  const { ref, value, label, placeholder, minRows, maxRows, disabled, onPaste } = props
  const latest = useRef(props)
  const composing = useRef(false)
  const frame = useRef<number>(0)
  useLayoutEffect(() => { latest.current = props })
  useLayoutEffect(() => () => cancelAnimationFrame(frame.current), [])

  const publish = (current: Editor) => {
    if (current.isDestroyed || composing.current) return
    const text = promptText(current)
    if (text !== latest.current.value) latest.current.onChange(text)
  }
  const editor = useEditor({
    extensions: nativeChatPromptExtensions(),
    content: promptTextContent(value),
    editable: !disabled,
    shouldRerenderOnTransaction: false,
    editorProps: {
      attributes: {
        'data-native-chat-prompt-editor': 'true',
        role: 'textbox',
        'aria-multiline': 'true',
        'aria-label': label,
        'aria-disabled': String(!!disabled),
        'data-placeholder-text': placeholder,
        spellcheck: 'false',
        autocorrect: 'off',
        autocapitalize: 'off',
        class: 'whitespace-pre-wrap break-words [&_p]:m-0'
      },
      handleDOMEvents: {
        keydown(view, event) {
          // Returning true here skips ProseMirror's fallback keymaps WITHOUT
          // calling preventDefault. The IME still owns candidate selection,
          // and the workspace can receive its zoom shortcut from the editor.
          if (composing.current || view.composing || isImeOwnedKeyboardEvent(event)) return true
          if (view.editable && ['Tab','ArrowDown','ArrowUp','Escape'].includes(event.key) &&
            latest.current.keydown?.(event, view.state.doc.textBetween(0, view.state.doc.content.size, '\n', '\n'))) {
            event.preventDefault()
            event.stopPropagation()
            return true
          }
          return event.key === 'Escape' ||
            (event.key === 'Enter' && (event.ctrlKey || event.metaKey) && event.shiftKey && !event.altKey)
        }
      },
      handlePaste(view, event) {
        // Files are taken by GeoD's capture handler. Text never becomes rich HTML.
        if (event.defaultPrevented || !view.editable) return true
        const text = event.clipboardData?.getData('text/plain')
        if (!text) return true
        const content = view.state.schema.nodeFromJSON(promptTextContent(text))
        const tr = view.state.tr.replaceSelection(new Slice(content.content, 1, 1))
        view.dispatch(tr.scrollIntoView().setMeta('uiEvent', 'paste'))
        return true
      },
      handleKeyDown(view, event) {
        if (event.key !== 'Enter' || event.shiftKey || event.altKey || event.defaultPrevented) return false
        if (composing.current || view.composing || isImeOwnedKeyboardEvent(event)) return false
        if (!event.repeat && view.editable) {
          const doc = view.state.doc
          latest.current.onSubmit(doc.textBetween(0, doc.content.size, '\n', '\n'))
        }
        return true
      }
    },
    onFocus: () => latest.current.onEditorFocus?.(),
    onBlur: () => latest.current.onEditorBlur?.(),
    onUpdate: ({editor: current}) => publish(current)
  }, [])

  useLayoutEffect(() => {
    if (!editor || editor.isDestroyed) return
    if (editor.isEditable !== !disabled) editor.setEditable(!disabled, false)
    const dom = editor.view.dom
    dom.setAttribute('aria-label', label)
    dom.setAttribute('data-placeholder-text', placeholder)
    dom.setAttribute('aria-disabled', String(!!disabled))
  }, [editor, disabled, label, placeholder])

  useLayoutEffect(() => {
    if (!editor || editor.isDestroyed) return
    const dom = editor.view.dom
    const set = (name:string, value?:string) => value ? dom.setAttribute(name,value) : dom.removeAttribute(name)
    set('aria-autocomplete', props.listId ? 'list' : undefined)
    set('aria-controls', props.listId)
    set('aria-activedescendant', props.optionId)
  }, [editor,props.listId,props.optionId])

  useLayoutEffect(() => {
    if (!editor || editor.isDestroyed || composing.current || value === promptText(editor)) return
    // An external draft replacement (send, queue, restore) starts a fresh undo
    // history. Streaming rerenders never write over a live IME composition.
    const {schema, plugins} = editor.state
    const doc = schema.nodeFromJSON(promptTextContent(value))
    editor.view.updateState(EditorState.create({doc, plugins, selection: TextSelection.atEnd(doc)}))
  }, [editor, value])

  useImperativeHandle(ref, () => ({
    read: () => !editor || editor.isDestroyed || composing.current || editor.view.composing ? null : promptText(editor),
    focus: () => {
      if (editor && !editor.isDestroyed && editor.isEditable) editor.view.focus()
    }
  }), [editor])

  return <EditorContent
    editor={editor}
    className="geo-prompt-editor"
    style={{minHeight: `${minRows}lh`, maxHeight: `${maxRows}lh`}}
    onPasteCapture={disabled ? undefined : onPaste}
    onCompositionStartCapture={() => {
      cancelAnimationFrame(frame.current)
      composing.current = true
      latest.current.onComposing?.(true)
    }}
    onCompositionEndCapture={() => {
      composing.current = false
      cancelAnimationFrame(frame.current)
      frame.current = requestAnimationFrame(() => {
        if (editor) publish(editor)
        latest.current.onComposing?.(false)
      })
    }}
  />
}
