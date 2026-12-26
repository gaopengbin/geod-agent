import {useEffect,useId,useRef,useState} from "react";
import {BookOpen, Folder, Globe, LockKeyhole, Pencil, Plus, SearchX, Trash2} from "lucide-react";
import {Button} from "@/components/motion/button/base";
import {t} from "./i18n";
import {errorMessage} from "./api";
import {memory,MEMORY_CHANGED,type MemoryDraft,type MemoryEntry,type MemoryPage} from "./agent-memory";
import {ListSkeleton,ReadFailure} from "./read-state";
import {InlineFailure,SettingSwitch,WorkbenchDialog,WorkbenchSearch} from "./workbench-controls";
import "./memory-panel.css";

const empty:MemoryPage={entries:[],total:0,nextOffset:null};
const fresh=():MemoryDraft=>({title:"",content:"",scope:"workspace",enabled:true});
const edit=(e:MemoryEntry):MemoryDraft=>({id:e.id,expectedRevision:e.revision,title:e.title,content:e.content,scope:e.scope,enabled:e.enabled});

export function MemoryPanel({active,conversationId}:{active:boolean;conversationId:string}){
  // A draft, a deletion confirmation and a response belong to exactly one workspace.
  return <ScopedMemory key={conversationId} active={active} conversationId={conversationId}/>;
}

function ScopedMemory({active,conversationId}:{active:boolean;conversationId:string}){
  const formId=useId();
  const [page,setPage]=useState<MemoryPage>(empty);
  const [query,setQuery]=useState("");
  const [draft,setDraft]=useState<MemoryDraft|null>(null);
  const [removing,setRemoving]=useState<MemoryEntry|null>(null);
  const [busy,setBusy]=useState(false);
  const [error,setError]=useState("");
  const [revision,setRevision]=useState(0);
  const [readAt,setReadAt]=useState<number>();
  const [readError,setReadError]=useState("");
  const [reading,setReading]=useState(true);
  const requests=useRef(0);
  const lastQuery=useRef("");
  const term=query.trim();
  const blocked=busy||reading||!!readError||!conversationId;
  useEffect(()=>{
    const changed=()=>setRevision(r=>r+1);
    window.addEventListener(MEMORY_CHANGED,changed);
    return()=>window.removeEventListener(MEMORY_CHANGED,changed);
  },[]);
  useEffect(()=>{
    if(!active||!conversationId)return;
    const request=++requests.current;
    setReading(true);
    const timer=window.setTimeout(()=>void memory.list(conversationId,term)
      .then(p=>{
        if(request!==requests.current)return;
        lastQuery.current=term;setPage(p);setReadAt(Date.now());setReadError("");
      }).catch(e=>{
        if(request!==requests.current)return;
        if(lastQuery.current!==term){setPage(empty);setReadAt(undefined);}
        setReadError(errorMessage(e));
      }).finally(()=>{if(request===requests.current)setReading(false)}),term?160:0);
    return()=>{window.clearTimeout(timer);requests.current++;};
  },[active,conversationId,term,revision]);
  function dismiss(){setError("");setDraft(null);setRemoving(null);}
  async function run(action:()=>Promise<unknown>){
    if(busy)return;
    setBusy(true);setError("");
    try{
      await action();
      dismiss();window.dispatchEvent(new CustomEvent(MEMORY_CHANGED));
    }catch(e){setError(errorMessage(e));}finally{setBusy(false);}
  }
  async function loadMore(){
    if(blocked||page.nextOffset==null)return;
    const request=requests.current;
    setBusy(true);setError("");
    try{
      const next=await memory.list(conversationId,term,page.nextOffset);
      if(request===requests.current)setPage(p=>({...next,entries:[...p.entries,...next.entries]}));
    }catch(e){if(request===requests.current)setError(errorMessage(e));}finally{setBusy(false);}
  }
  const save=()=>{
    if(draft?.title.trim()&&draft.content.trim())void run(async()=>{
      await memory.save(conversationId,{...draft,title:draft.title.trim(),content:draft.content.trim()});
      if(!draft.id)setQuery("");
    });
  };
  const editorTitle=draft?.id?t("编辑记忆"):t("添加记忆");
  const cancel=<Button type="button" size="sm" variant="ghost" data-initial-focus={removing?"":undefined} disabled={busy} onClick={dismiss}>{t("取消")}</Button>;
  return <section className="memory-panel" hidden={!active} aria-label={t("偏好与记忆")}>
    <div className="memory-heading">
      <div><h2>{t("偏好与记忆")}</h2><p>{t("只保存你明确要求记住的偏好。可随时修改、停用或删除。")}</p></div>
      <Button size="sm" variant="outline" disabled={busy||!conversationId} onClick={()=>{setError("");setDraft(fresh());}}><Plus size={15}/>{t("添加记忆")}</Button>
    </div>
    <div className="memory-search">
      <WorkbenchSearch aria-label={t("搜索记忆")} placeholder={t("搜索标题或内容")} value={query} maxLength={120} onChange={setQuery}/>
      <span aria-live="polite">{readAt&&!reading&&!readError?(page.total===1?t("1 条"):t("{0} 条",{"0":page.total})):"—"}</span>
    </div>
    {error&&!draft&&!removing&&<InlineFailure message={error} onDismiss={()=>setError("")}/>}
    <ReadFailure failure={readError} readAt={readAt} pending={reading} refresh={()=>setRevision(r=>r+1)}/>
    {reading&&!readAt&&<ListSkeleton label={t("正在读取记忆…")} variant="compact" rows={2}/>}
    <div className="memory-list" aria-busy={reading}>
      {!!readAt&&!reading&&!readError&&!page.entries.length&&<div className="memory-empty" role="status">
        {term?<SearchX aria-hidden/>:<BookOpen aria-hidden/>}
        <strong>{term?t("未找到相关记忆"):t("还没有保存的偏好")}</strong>
        <p>{term?t("换个关键词，或清空搜索查看全部。"):t("可以在对话里说「记住，默认将影像导出为 GeoTIFF」。")}</p>
      </div>}
      {page.entries.map(e=><article className="memory-row" key={e.id}>
        <div className="memory-row-copy">
          <div><strong>{e.title}</strong><span>{e.scope==="workspace"?t("仅此工作区"):t("此账号的全部工作区")}</span>{!e.enabled&&<span>{t("已停用")}</span>}</div>
          <p>{e.content}</p>
        </div>
        <div className="memory-row-actions">
          <SettingSwitch label={t("用于后续对话 · {0}",{"0":e.title})} disabled={blocked} checked={e.enabled} onChange={()=>void run(()=>memory.save(conversationId,{...edit(e),enabled:!e.enabled}))}/>
          <Button size="icon" variant="ghost" aria-label={t("编辑记忆 {0}",{"0":e.title})} title={t("编辑")} disabled={blocked} onClick={()=>{setError("");setDraft(edit(e));}}><Pencil size={15}/></Button>
          <Button size="icon" variant="ghost" aria-label={t("删除记忆 {0}",{"0":e.title})} title={t("删除")} disabled={blocked} onClick={()=>{setError("");setRemoving(e);}}><Trash2 size={15}/></Button>
        </div>
      </article>)}
    </div>
    {!reading&&!readError&&page.nextOffset!=null&&<Button size="sm" variant="ghost" disabled={busy} onClick={()=>void loadMore()}>{t("查看更多")}</Button>}
    <p className="memory-footnote"><LockKeyhole size={13} aria-hidden/>{t("记忆仅保存在本机，不保存密码或密钥。")}</p>
    {active&&draft&&<WorkbenchDialog title={editorTitle} busy={busy} error={error} formId={formId} onClose={dismiss}
      actions={<>{cancel}<Button size="sm" form={formId} type="submit" disabled={busy||!draft.title.trim()||!draft.content.trim()}>{busy?t("保存中…"):t("保存")}</Button></>}>
      <form className="workbench-form memory-editor" id={formId} onSubmit={e=>{e.preventDefault();save();}}>
        <div>
          <div className="memory-scope workbench-options" role="group" aria-label={t("记忆范围")}>
            <Button type="button" size="sm" variant="ghost" disabled={busy} aria-pressed={draft.scope==="workspace"} onClick={()=>setDraft({...draft,scope:"workspace"})}><Folder size={15}/>{t("当前工作区")}</Button>
            <Button type="button" size="sm" variant="ghost" disabled={busy} aria-pressed={draft.scope==="account"} onClick={()=>setDraft({...draft,scope:"account"})}><Globe size={15}/>{t("当前账号")}</Button>
          </div>
          <p className="workbench-note" aria-live="polite">{draft.scope==="workspace"?t("同一文件夹下的对话共享"):t("此账号的所有工作区共享")}</p>
        </div>
        <label>{t("标题")}<input data-initial-focus required disabled={busy} maxLength={120} value={draft.title} placeholder={t("例如，影像导出格式")} onChange={e=>setDraft({...draft,title:e.target.value})}/></label>
        <label><span className="workbench-label">{t("内容")}<small aria-hidden>{draft.content.length} / 4000</small></span>
          <textarea required disabled={busy} rows={4} maxLength={4000} value={draft.content} placeholder={t("例如，影像默认输出 GeoTIFF，并按行政区边界裁剪")} onChange={e=>setDraft({...draft,content:e.target.value})}/>
        </label>
        <div className="memory-enabled"><span>{t("用于后续对话")}</span><SettingSwitch disabled={busy} label={t("用于后续对话")} checked={draft.enabled} onChange={()=>setDraft({...draft,enabled:!draft.enabled})}/></div>
      </form>
    </WorkbenchDialog>}
    {active&&removing&&<WorkbenchDialog title={t("删除记忆？")} width="small" busy={busy} onClose={dismiss} error={error}
      actions={<>{cancel}<Button size="sm" className="workbench-remove" disabled={busy} onClick={()=>void run(()=>memory.remove(conversationId,removing.id,removing.revision))}>{t("删除")}</Button></>}>
      <p>{t("删除「{0}」后，后续对话将不再使用这条偏好。已有对话保持不变。",{"0":removing.title})}</p>
    </WorkbenchDialog>}
  </section>;
}
