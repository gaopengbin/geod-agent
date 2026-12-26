import * as Dialog from "@radix-ui/react-dialog";
import { Columns2, ChevronRight, Command, Clock3, CircleHelp } from "lucide-react";
import { useRef, useState, type KeyboardEvent, type RefObject } from "react";
import { WorkbenchSearch } from "./workbench-controls";
import * as Menu from "@radix-ui/react-dropdown-menu";
import { Button } from "@/components/motion/button/base";
import { ScrollArea } from "@/components/ui/scroll-area";
import { Archive, ArchiveRestore, DotsThree, ArrowDownToLine, PencilSimple, Pin, PinOff, Trash, X, File } from "./icons";
import { t, getLocale } from "./i18n";
import type { SavedChat } from "./pending-generations";
import { conversationTitle, searchConversations, conversationActivity } from "./conversation-history";
import { errorMessage } from "./app-error";

export type ConversationAction = "rename"|"pin"|"archive"|"restore"|"export-json"|"export-md"|"delete";
export function ConversationRow({ chat, active, time, running, onSelect, onBeside, onAction, menuHost }: {
  chat:SavedChat;active:boolean;time:string;running?:boolean;menuHost?:RefObject<HTMLDivElement|null>;onBeside?:()=>void;onSelect:()=>void;onAction:(action:ConversationAction)=>void;
}) {
  const [menu,setMenu]=useState(false);
  const [exportOpen,setExportOpen]=useState(false)
  const exportTrigger=useRef<HTMLDivElement>(null)
  const title=conversationTitle(chat,t("新对话"));
  const action=(value:ConversationAction)=>{setMenu(false);onAction(value);};
  const activity=conversationActivity(chat,running);
  const waiting=chat.display.some(message=>message.userInput?.status==="pending");
  return <div className={`conversation-row ${active?"is-active":""}`}>
    <button type="button" data-conversation-id={chat.conversationId} className={`conversation-item ${active?"active":""}`} aria-current={active?"page":undefined} onClick={event=>event.shiftKey&&onBeside?onBeside():onSelect()} title={title}>
      {waiting?<CircleHelp size={13} className="dock-wait" role="img" aria-label={t("待确认")}/>:activity==='running'?<Clock3 size={12} className="conversation-running-spinner" role="img" aria-label={t("正在回复")}/>:activity==='unread'?<span className="conversation-unread-dot" role="img" aria-label={t("有未读回复")}/>:chat.pinned?<Pin size={12} aria-label={t("置顶")}/>:null}
      <span className="conversation-title">{title}</span>{time&&<time dateTime={chat.updatedAt}>{time}</time>}
    </button>
    {/* Portal into the history dialog's focus scope, even when the result list scrolls. */}
    <Menu.Root open={menu} onOpenChange={next=>{setMenu(next);if(!next)setExportOpen(false)}} modal={false}>
      <div className="conversation-more-anchor">
        <Menu.Trigger type="button" className="conversation-more" aria-label={t("会话操作：{0}",{"0":title})}><DotsThree size={17}/></Menu.Trigger>
      </div>
      <Menu.Portal container={menuHost?.current}><Menu.Content className="dock-menu geo-row-menu"
        onEscapeKeyDown={event=>{if(menuHost&&!exportOpen){event.preventDefault();setMenu(false);}}} aria-label={title} align="end" sideOffset={5} collisionPadding={8}>
        <Menu.Label title={title}>{title}</Menu.Label>
        {onBeside&&<Menu.Item onSelect={onBeside}><Columns2/>{t("在旁边打开")}</Menu.Item>}
        <Menu.Item onSelect={()=>action("rename")}><PencilSimple/>{t("重命名")}</Menu.Item>
        <Menu.Item onSelect={()=>action("pin")}>{chat.pinned?<PinOff/>:<Pin/>}{t(chat.pinned?"取消置顶":"置顶")}</Menu.Item>
        <Menu.Sub open={exportOpen} onOpenChange={setExportOpen}>
          <Menu.SubTrigger ref={exportTrigger}><ArrowDownToLine/>{t("导出")}<ChevronRight className="dock-check"/></Menu.SubTrigger>
          <Menu.Portal container={menuHost?.current}><Menu.SubContent className="dock-menu" sideOffset={4} collisionPadding={8} onEscapeKeyDown={event=>{
            event.preventDefault()
            setExportOpen(false)
            exportTrigger.current?.focus()
          }}>
            <Menu.Item onSelect={()=>action("export-json")}><File/>{t("导出 JSON")}</Menu.Item>
            <Menu.Item onSelect={()=>action("export-md")}><File/>{t("导出 Markdown")}</Menu.Item>
          </Menu.SubContent></Menu.Portal>
        </Menu.Sub>
        <Menu.Item disabled={running} onSelect={()=>action(chat.archived?"restore":"archive")}>
          {chat.archived?<ArchiveRestore/>:<Archive/>}{t(chat.archived?"取消归档":"归档到会话历史")}
        </Menu.Item>
        <Menu.Separator/>
        <Menu.Item className="geo-menu-delete" disabled={running} onSelect={()=>action("delete")}><Trash/>{t("删除会话")}</Menu.Item>
      </Menu.Content></Menu.Portal>
    </Menu.Root>
  </div>;
}

export function ConversationHistory({ open,onOpenChange,chats,currentId,onSelect,onAction,onImport,onCommands,runningIds=[] }: {
  open:boolean;onOpenChange:(open:boolean)=>void;chats:SavedChat[];currentId:string;onSelect:(chat:SavedChat)=>void;
  onAction:(chat:SavedChat,action:ConversationAction)=>void;onImport:(file:File)=>Promise<void>;runningIds?:string[];onCommands?:()=>void;
}) {
  const [query,setQuery]=useState(""),[archived,setArchived]=useState(false),[limit,setLimit]=useState(30),[error,setError]=useState("");
  const file=useRef<HTMLInputElement>(null);
  const matches=searchConversations(chats,query,archived);
  const panel=useRef<HTMLDivElement>(null);
  const searchInput=()=>panel.current?.querySelector<HTMLInputElement>('.conversation-search-input input');
  function resetResults(){
    setLimit(30);
    panel.current?.querySelector('.geod-scroll-viewport')?.scrollTo(0,0);
  }
  function navigate(event:KeyboardEvent<HTMLDivElement>){
    if(event.nativeEvent.isComposing||event.keyCode===229||event.altKey||event.metaKey||event.ctrlKey)return;
    const source=event.target as HTMLElement;
    const fromSearch=source===searchInput();
    if(!fromSearch&&!source.matches('.conversation-item'))return;
    const rows=Array.from(event.currentTarget.querySelectorAll<HTMLButtonElement>('.conversation-item'));
    if(!rows.length)return;
    if(fromSearch&&event.key==='Enter'&&query.trim()){
      event.preventDefault();rows[0].click();return;
    }
    if(event.key!=='ArrowDown'&&event.key!=='ArrowUp')return;
    event.preventDefault();
    const index=fromSearch ? (event.key==='ArrowDown'?0:rows.length-1)
      : rows.indexOf(source as HTMLButtonElement)+(event.key==='ArrowDown'?1:-1);
    (rows[index]??searchInput())?.focus();
  }
  return <Dialog.Root open={open} onOpenChange={onOpenChange}><Dialog.Portal><Dialog.Overlay className="permission-dialog-overlay"/>
    <Dialog.Content className="permission-dialog conversation-history-dialog" ref={panel} onKeyDown={navigate}
      onOpenAutoFocus={e=>{e.preventDefault();searchInput()?.focus();}}
      onEscapeKeyDown={e=>{
        if(e.isComposing||e.keyCode===229||e.target===searchInput()&&query||
          panel.current?.querySelector('.conversation-more[aria-expanded="true"]'))e.preventDefault();
      }}>
      <div className="dialog-heading"><Dialog.Title>{t("会话历史")}</Dialog.Title>{onCommands&&<Button variant="ghost" size="sm" className="conversation-commands" onClick={()=>{onOpenChange(false);requestAnimationFrame(onCommands)}}><Command size={14}/>{t("命令面板")}</Button>}<Dialog.Close asChild><Button variant="ghost" size="icon" aria-label={t("关闭")}><X size={17}/></Button></Dialog.Close></div>
      <Dialog.Description className="sr-only">{t("搜索、管理或导入本机保存的会话。")}</Dialog.Description>
      <div className="conversation-search-input">
        <WorkbenchSearch aria-label={t("搜索标题或对话内容")} placeholder={t("搜索标题或对话内容")} value={query}
          onChange={value=>{setQuery(value);resetResults();}}/>
      </div>
      <div className="conversation-history-toolbar"><div className="workbench-options" role="group" aria-label={t("会话状态")}>
        <Button variant="ghost" size="sm" aria-pressed={!archived} onClick={()=>{setArchived(false);resetResults();}}>{t("全部会话")}</Button>
        <Button variant="ghost" size="sm" aria-pressed={archived} onClick={()=>{setArchived(true);resetResults();}}>{t("已归档")}</Button>
      </div><Button variant="ghost" size="sm" onClick={()=>file.current?.click()}><ArrowDownToLine size={14}/>{t("导入会话")}</Button>
      <input ref={file} hidden type="file" accept=".json,application/json" aria-label={t("选择会话 JSON 文件")} onChange={event=>{const chosen=event.target.files?.[0];event.target.value="";if(chosen)void onImport(chosen).then(()=>setError("")).catch(cause=>setError(errorMessage(cause)));}}/></div>
      {error&&<p role="alert" className="warning-text">{t(error)}</p>}
      <ScrollArea className="conversation-history-scroll"><div className="conversation-history-list">
        {!matches.length&&<p className="extension-empty-inline">{t("没有匹配的会话")}</p>}
        {matches.slice(0,limit).map(chat=><ConversationRow menuHost={panel} key={chat.conversationId} chat={chat} active={chat.conversationId===currentId} time={chat.updatedAt?new Date(chat.updatedAt).toLocaleDateString(getLocale()):""} running={runningIds.includes(chat.conversationId)} onSelect={()=>{onSelect(chat);onOpenChange(false);}} onAction={action=>onAction(chat,action)}/>)}
        {matches.length>limit&&<Button variant="ghost" size="sm" onClick={()=>setLimit(value=>value+30)}>{t("加载更多")}</Button>}
      </div></ScrollArea>
      <small role="status" className="conversation-history-count">{t("共 {0} 个会话",{"0":matches.length.toLocaleString(getLocale())})}</small>
    </Dialog.Content></Dialog.Portal></Dialog.Root>;
}

export function ConversationEditor({ chat,mode,running,onClose,onSave,onDelete }: {
  chat:SavedChat|null;mode:"rename"|"delete";running:boolean;onClose:()=>void;onSave:(title:string)=>void;onDelete:()=>void;
}) {
  const [draft,setDraft]=useState(chat?conversationTitle(chat):"");
  return <Dialog.Root open={!!chat} onOpenChange={open=>{if(!open)onClose();}}><Dialog.Portal><Dialog.Overlay className="permission-dialog-overlay"/>
    <Dialog.Content className="permission-dialog conversation-edit-dialog"><Dialog.Title>{t(mode==="rename"?"重命名会话":"删除本机对话记录？")}</Dialog.Title>
      <Dialog.Description>{mode==="delete"?t("将删除「{0}」的本机对话记录。此操作无法撤销，已保存的成果文件不会被删除。",{"0":chat?conversationTitle(chat):""}):t("输入此会话的新名称。")}</Dialog.Description>
      {mode==="rename"?<input autoFocus aria-label={t("会话名称")} value={draft} maxLength={120} onChange={event=>setDraft(event.target.value)} onKeyDown={event=>{if(event.key==="Enter"&&!event.nativeEvent.isComposing&&event.keyCode!==229&&draft.trim())onSave(draft.trim());}}/>:running?<p className="warning-text">{t("停止回复后可以删除此会话。")}</p>:null}
      <div className="permission-dialog-actions"><Dialog.Close asChild><Button variant="outline">{t("取消")}</Button></Dialog.Close><Button disabled={mode==="rename"?!draft.trim():running} className={mode==="delete"?"danger-action":undefined} onClick={()=>mode==="rename"?onSave(draft.trim()):onDelete()}>{t(mode==="rename"?"保存名称":"删除会话")}</Button></div>
    </Dialog.Content></Dialog.Portal></Dialog.Root>;
}
