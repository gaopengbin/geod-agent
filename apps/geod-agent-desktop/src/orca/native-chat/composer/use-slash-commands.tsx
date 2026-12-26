import { useEffect, useId, useLayoutEffect, useRef, useState, type ReactNode, type RefObject } from 'react'
import { createPortal } from 'react-dom'
import { autoUpdate, flip, offset, shift, size, useFloating } from '@floating-ui/react-dom'
import { Bot, ChartNoAxesColumn, Check, CornerDownLeft, FileInput, Layers, ListChecks, Map as MapIcon, Minimize2, Puzzle, Settings2, SquarePen } from 'lucide-react'
import { t } from '@/i18n'
import type { PromptModel } from '@/components/agents/prompt-input'
import type { PromptHandle } from './editor/NativeChatPromptEditor'
import { matchCommands, slashInput, type LocalAction } from './slash-commands'
import './slash-commands.css'

export interface ComposerCommands {
  visible: boolean
  startPage: boolean
  run: (id: LocalAction) => string | void | Promise<string | void>
  skills: () => Promise<Array<{id:string; name:string; description:string; enabled:boolean}>>
  manageSkills: () => void
  status: ReactNode
}

const icons = {map:MapIcon, import:FileInput, sources:Layers, tasks:ListChecks, model:Bot,
  skills:Puzzle, compact:Minimize2, new:SquarePen, status:ChartNoAxesColumn}
type Page = 'commands' | 'model' | 'skills'
type Choice = {id:string; label:ReactNode; hint?:string; icon:ReactNode; disabled?:boolean; checked?:boolean}
type Options = {
  commands?: ComposerCommands
  draft: string
  editor: RefObject<PromptHandle|null>
  update: (value:string)=>void
  models: PromptModel[]
  model?: string
  selectModel: (id:string)=>void
  disabled?:boolean
  loading:boolean
}

function bounds({elements:{reference}}:{elements:{reference:unknown}}) {
  const pane=reference instanceof HTMLElement ? reference.closest('[data-geo-pane]') : null
  return {padding:7,boundary:pane??'clippingAncestors' as const}
}

// Keep all transient state inside the owning prompt. Focus stays in ProseMirror
// when navigating suggestions, including when the popover is in a portal.
export function useSlashCommands({commands, draft, editor, update, models, model, selectModel, disabled, loading}: Options) {
  const popupId = useId()
  const focus = useRef(false)
  const focusFrame = useRef(0)
  const [focused, setFocused] = useState(false)
  const [composing, setComposing] = useState(false)
  const [dismissed, setDismissed] = useState<string|null>(null)
  const [picker, setPicker] = useState<{page:'skills'|'model'; draft:string}|null>(null)
  const [feedback, setFeedback] = useState<{draft:string; text?:string}|null>(null)
  const [skills, setSkills] = useState<Awaited<ReturnType<ComposerCommands['skills']>>|null>(null)
  const [failed, setFailed] = useState(false)
  const [selection, setSelection] = useState({key:'', index:0})
  const version = useRef(0)
  const active = !!commands?.visible && !disabled
  const parsed = slashInput(draft)
  const page:Page = picker?.draft === draft ? picker.page : 'commands'
  const key = page + ':' + draft
  const note = feedback?.draft === draft ? feedback : null
  const wantsMenu = note !== null || (!!parsed && dismissed!==draft)
  // Ordinary focus must not synchronously rerender the ProseMirror view while
  // the browser is installing its selection (e.g. select-all in a restored tab).
  useLayoutEffect(()=>{
    if (active && wantsMenu) setFocused(focus.current)
  },[active,wantsMenu])
  const visible = active && focused && !composing && wantsMenu
  const list = visible && !note
  const {refs, floatingStyles, placement, isPositioned} = useFloating({
    // Keep results on the same side when filtering down to one command.
    open:visible, placement:commands?.startPage?'bottom-start':'top-start',
    strategy:'fixed', whileElementsMounted:autoUpdate,
    middleware:[offset(7),flip(bounds),
      shift(bounds),size(state=>({...bounds(state),apply({elements,availableHeight,rects}) {
        const popup=elements.floating
        const space=Math.max(0,Math.floor(availableHeight))
        // Keep whole rows above the editor on the start page and in short splits.
        const root=popup.dataset.page==='commands'
        const rows=Math.max(1,Math.min(9,Math.floor((space-12)/26)))
        const height=root?Math.max(26,Math.min(34,Math.floor((space-12)/rows))):34
        Object.assign(popup.style,{
          width:rects.reference.width+'px',
          maxHeight:(root?Math.min(space,rows*height+12):space)+'px'
        })
        popup.style.setProperty('--slash-row-height',height+'px')
      }}))]
  })
  const reset = () => {
    ++version.current
    setPicker(null)
    setFeedback(null)
    setSelection({key:'', index:0})
  }
  const dismiss = () => { reset(); setDismissed(draft) }
  useEffect(()=>{
    if (!active) { reset(); setFocused(false) }
  },[active])
  useEffect(()=>()=>{ ++version.current; cancelAnimationFrame(focusFrame.current) },[])
  useEffect(()=>{
    if (draft!==dismissed) setDismissed(null)
    if (feedback && draft!==feedback.draft) setFeedback(null)
    if (picker && draft!==picker.draft) setPicker(null)
  },[draft])

  const matches = parsed ? matchCommands(parsed.query) : []
  const choices: Choice[] = page==='model'
    ? models.map(m=>({id:m.value,label:m.label,icon:m.value==='manage-models'?<Settings2/>:<Bot/>,
        checked:m.value===model,disabled:m.disabled || (loading && m.value!=='manage-models')}))
    : page==='skills'
      ? [...(skills??[]).map(s=>({id:s.id, label:s.name, hint:s.description, icon:<Puzzle/>})),
         {id:'',label:t('管理技能与连接器'),icon:<Settings2/>}]
      : matches.map(c=>{
          const Icon=icons[c.id]
          return {id:c.id, label:'/'+c.id, hint:t(c.label),icon:<Icon/>}
        })
  const index = selection.key===key && choices[selection.index] && !choices[selection.index].disabled
    ? selection.index : choices.findIndex(c=>!c.disabled)
  const selected = choices[index]
  const optionId = (i:number)=>popupId+'-'+i
  useLayoutEffect(()=>{
    if (!list || index<0 || !isPositioned) return
    const row = document.getElementById(optionId(index))
    const scroller = row?.parentElement
    if (!row || !scroller) return
    // Do not scroll the chat transcript or the entire workspace.
    const r=row.getBoundingClientRect(), box=scroller.getBoundingClientRect()
    if(r.bottom>box.bottom) scroller.scrollTop+=r.bottom-box.bottom
    else if(r.top<box.top) scroller.scrollTop-=box.top-r.top
  },[index,key,list,isPositioned,skills])

  function openPicker(id:'skills'|'model', text:string) {
    reset()
    setPicker({page:id, draft:text})
    setDismissed(null)
    editor.current?.focus()
    if (id==='model' || !commands) return
    const ticket = version.current
    setSkills(null)
    setFailed(false)
    void commands.skills().then(rows=>{
      if (version.current===ticket) setSkills(rows.filter(s=>s.enabled))
    }).catch(()=>{
      if (version.current===ticket) {setFailed(true);setSkills([])}
    })
  }

  function choose(choice: Choice, text:string, section:Page) {
    if (!commands || !active || choice.disabled) return
    const input=slashInput(text)
    if (!input) return
    const id=choice.id
    if(section==='commands' && (id==='skills'||id==='model')) {
      openPicker(id,text)
      return
    }
    reset()
    const rest=input.remainder
    if (section==='skills') {
      const skill = skills?.find(s=>s.id===id)
      if (skill) {
        update('$'+skill.name+' '+rest)
        editor.current?.focus()
      } else if (!id) { update(rest); commands.manageSkills() }
      return
    }
    update(rest)
    if (section==='model') { selectModel(id); return }
    if (id==='status') {setFeedback({draft:rest});return}
    const ticket=version.current
    const report=(message:string|void)=>{
      if (message && ticket===version.current) setFeedback({draft:rest,text:message})
    }
    try {
      const result=commands.run(id as LocalAction)
      if (result instanceof Promise) void result.then(report).catch(()=>report(t('操作未完成，请重试')))
      else report(result)
    } catch { report(t('操作未完成，请重试')) }
  }

  // Enter, Ctrl+Enter and the primary button share this boundary, before the
  // ordinary send/queue path. Resolve against the editor's live document so a
  // fast Enter directly after typing cannot dispatch a stale choice.
  function intercept(text:string) {
    const input=slashInput(text)
    if (!input || !commands) return false
    if (!active || composing) return true
    const current=text===draft
    if (current && list) {
      if(selected && !(page==='skills' && skills===null)) choose(selected,text,page)
      return true
    }
    if (current && dismissed===text) {
      if (input.query && !matchCommands(input.query).length) return false
      // Escape cancels selection. Never execute an invisible first result.
      setDismissed(null)
      editor.current?.focus()
      return true
    }
    const match=matchCommands(input.query)[0]
    if (match) choose({id:match.id,label:match.label,icon:null},text,'commands')
    else {setDismissed(null); editor.current?.focus()}
    return true
  }

  function keydown(event:KeyboardEvent, text:string) {
    if (!visible || event.defaultPrevented || event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return false
    if(event.key==='Escape') {
      if (page!=='commands') reset()
      else dismiss()
      return true
    }
    if (!list || text!==draft) return false
    if(event.key==='ArrowUp' || event.key==='ArrowDown') {
      const direction=event.key==='ArrowDown'?1:-1
      for(let i=1;i<=choices.length;i++) {
        const next=(index+direction*i+choices.length)%choices.length
        if(!choices[next]?.disabled){setSelection({key,index:next});break}
      }
      return true
    }
    if(event.key==='Tab' && selected) {
      if (page==='commands') {
        reset()
        update('/'+selected.id+(parsed?.remainder?' '+parsed.remainder:''))
      } else if (page!=='skills'||skills!==null) choose(selected,text,page)
      return true
    }
    return false
  }

  const title=page==='model'?t('切换模型'):page==='skills'?t('选择技能'):t('快捷命令')
  const hint=page==='skills' && !skills?.length
    ? failed?t('技能列表读取失败'):skills===null?t('正在读取技能…'):t('暂无已启用的技能')
    : !choices.length?t('未找到命令，按 Esc 后可作为文本发送'):null
  const popup=visible && createPortal(
    <div ref={refs.setFloating} style={{...floatingStyles,visibility:isPositioned?'visible':'hidden'}}
      className="geo-slash-popup" data-side={placement.split('-')[0]} data-page={note?'info':page}
      onMouseDown={e=>e.preventDefault()}>
      {note ? <div className="geo-slash-info" role="status">{note.text ?? commands.status}</div> :
        <>
          {page!=='commands' && <div className="geo-slash-title">{title}</div>}
          {hint && <div className="geo-slash-hint" role="status">{hint}</div>}
          <div id={popupId} className="geo-slash-list" role="listbox" aria-label={title}>
            {choices.map((choice,i)=><div key={choice.id} role="option" id={optionId(i)}
              aria-disabled={!!choice.disabled} aria-selected={i===index} data-command={page==='commands'?choice.id:undefined}
              onPointerMove={e=>{
                if(!choice.disabled && e.pointerType==='mouse' && (e.movementX||e.movementY) && i!==index) setSelection({key,index:i})
              }}
              onClick={()=>{if (editor.current?.read()===draft) choose(choice,draft,page)}}>
              {choice.icon}
              <span className="geo-slash-name">{choice.label}</span>
              {choice.hint && <span className="geo-slash-description" title={choice.hint}>{choice.hint}</span>}
              {choice.checked ? <Check className="geo-slash-return" aria-label={t('当前模型')}/> :
                i===index && <span className="geo-slash-return" aria-hidden>
                  {page==='commands' && parsed?.exact!==choice.id && <kbd>Tab</kbd>}
                  <CornerDownLeft size={14}/>
                </span>}
            </div>)}
          </div>
        </>}
    </div>,document.body)
  return {
    anchor:refs.setReference, popup, intercept,
    commandMode:!!commands && !!parsed && !(dismissed===draft && !matches.length),
    editorProps:{
      keydown, onComposing:setComposing,
      onEditorFocus:()=>{
        focus.current=true
        if (wantsMenu) focusFrame.current=requestAnimationFrame(()=>setFocused(focus.current))
      },
      onEditorBlur:()=>{
        cancelAnimationFrame(focusFrame.current)
        focus.current=false
        setFocused(false)
        reset()
      },
      listId:list?popupId:undefined, optionId:list&&selected?optionId(index):undefined
    }
  }
}
