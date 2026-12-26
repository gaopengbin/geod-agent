import {useId,useState} from 'react';
import {Cloud,Terminal} from 'lucide-react';
import {Button} from '@/components/motion/button/base';
import {api, type ExtensionOverview,type SkillSourceCandidate} from './api';
import {t} from './i18n';
import {mcpProvider} from './mcp-provider-presets';
import {WorkbenchDialog} from './workbench-controls';

type EditorProps={
  busy:boolean;error:string;close:()=>void;run:(fn:()=>Promise<void>)=>Promise<void>;
};

export function SkillLinkDialog({busy,error,close,run,found,opener}:EditorProps&{
  found:(hits:SkillSourceCandidate[])=>void;opener:HTMLElement|null;
}){
  const form=useId();
  const [link,setLink]=useState('');
  return <WorkbenchDialog title={t('通过链接添加')} closeLabel={t('收起 Skill 链接')} returnTo={opener}
    description={t('检查链接后，可以先查看技能指令再决定是否启用。')}
    formId={form} busy={busy} error={error} onClose={close}
    actions={<><Button size="sm" variant="ghost" disabled={busy} onClick={close}>{t('取消')}</Button>
      <Button size="sm" type="submit" form={form} disabled={busy||!link.trim()}>{busy?t('检查中…'):t('检查链接')}</Button></>}>
    <form id={form} className="workbench-form" onSubmit={event=>{
      event.preventDefault();
      void run(async()=>{
        let url:URL;
        try{url=new URL(link.trim());}catch{throw new Error(t('请输入有效的 HTTPS 链接'));}
        if(url.protocol!=='https:'||url.username||url.password)throw new Error(t('请输入不含账号和密码的 HTTPS 链接'));
        const items=await api.skillSourceInspect(link.trim());
        if(!items.length)throw new Error(t('没有匹配的技能。'));
        found(items);
      });
    }}>
      <label>{t('技能链接')}<input data-initial-focus type="url" disabled={busy} autoComplete="off" required
        value={link} onChange={e=>setLink(e.target.value)} placeholder={t('https://skills.sh/... 或 GitHub / SKILL.md 链接')} aria-label={t('检查 Skill 链接')}/></label>
    </form>
  </WorkbenchDialog>;
}

function stringMap(value:string,label:string):Record<string,string>{
  if(!value.trim())return {};
  let parsed:unknown;
  try{parsed=JSON.parse(value);}catch{throw new Error(t('{0}应为 JSON 对象',{'0':label}));}
  if(!parsed||Array.isArray(parsed)||typeof parsed!=='object'||Object.values(parsed).some(item=>typeof item!=='string'))
    throw new Error(t('{0}应为键和值都是文本的 JSON 对象',{'0':label}));
  return parsed as Record<string,string>;
}

export function ConnectorEditor({busy,error,close,run,configure,saved,clearError}:EditorProps&{
  configure:(address:string)=>void;saved:(next:ExtensionOverview)=>void;clearError:()=>void;
}){
  const form=useId();
  const [transport,setTransport]=useState<'http'|'stdio'>('http');
  const [name,setName]=useState('');
  const [url,setUrl]=useState('');
  const [command,setCommand]=useState('');
  const [args,setArgs]=useState('');
  const [env,setEnv]=useState('');
  const [headers,setHeaders]=useState('');
  const local=transport==='stdio';
  const valid=!!name.trim()&&!!(local?command:url).trim();
  async function submit(){
    if(!valid)return;
    if(!local){
      if(mcpProvider(url.trim())){configure(url.trim());return;}
      saved(await api.mcpAdd(name.trim(),url.trim(),{headers:stringMap(headers,t('请求头'))}));
      return;
    }
    let parameters:unknown;
    try{parameters=JSON.parse(args.trim()||'[]');}catch{throw new Error(t('启动参数应为 JSON 文本数组'));}
    if(!Array.isArray(parameters)||parameters.some(v=>typeof v!=='string'))throw new Error(t('启动参数应为 JSON 文本数组'));
    saved(await api.mcpAdd(name.trim(),'',{command:command.trim(),args:parameters,env:stringMap(env,t('环境变量'))}));
  }
  return <WorkbenchDialog title={t('添加连接器')} closeLabel={t('收起自定义连接器')} onClose={close}
    formId={form} busy={busy} error={error} actions={<>
      <Button size="sm" variant="ghost" disabled={busy} onClick={close}>{t('取消')}</Button>
      <Button size="sm" type="submit" form={form} disabled={busy||!valid}>{busy?t('保存中…'):t('保存连接器')}</Button>
    </>}>
    <form className="workbench-form extension-editor" id={form} autoComplete="off" onSubmit={e=>{e.preventDefault();void run(submit);}}>
      <div className="workbench-options" role="group" aria-label={t('MCP 连接方式')}>
        <Button size="sm" variant="ghost" disabled={busy} type="button" aria-pressed={!local} onClick={()=>{clearError();setTransport('http');}}><Cloud size={15}/>{t('在线服务')}</Button>
        <Button size="sm" variant="ghost" disabled={busy} type="button" aria-pressed={local} onClick={()=>{clearError();setTransport('stdio');}}><Terminal size={15}/>{t('本机命令 · stdio')}</Button>
      </div>
      <label>{t('名称')}<input data-initial-focus disabled={busy} value={name} onChange={e=>setName(e.target.value)} placeholder={t('连接器名称')} maxLength={80} required/></label>
      {local?<><label>{t('可执行程序')}<input disabled={busy} value={command} onChange={e=>setCommand(e.target.value)} placeholder={t('node 或本机程序的完整路径')} required/></label>
        <label>{t('启动参数')}<textarea disabled={busy} rows={2} value={args} onChange={e=>setArgs(e.target.value)} spellCheck={false} aria-label={t('MCP 启动参数')} placeholder='["C:/tools/server.mjs"]'/></label>
        <label><span className="workbench-label">{t('环境变量')}<small>{t('可选')}</small></span><textarea className="extension-secret-input" disabled={busy} rows={2} value={env} onChange={e=>setEnv(e.target.value)} spellCheck={false} autoComplete="off" aria-label={t('MCP 环境变量')} placeholder='{"API_KEY":"…"}'/></label>
      </>:<><label>{t('服务地址')}<input disabled={busy} value={url} autoComplete="off" onChange={e=>setUrl(e.target.value)} placeholder="https://example.com/mcp" type={url.includes('?')||url.includes('@')?'password':'url'} required/></label>
        <label><span className="workbench-label">{t('认证请求头')}<small>{t('可选')}</small></span><textarea disabled={busy} rows={2} className="extension-secret-input" value={headers} onChange={e=>setHeaders(e.target.value)} spellCheck={false} autoComplete="off" aria-label={t('MCP 认证请求头')} placeholder='{"Authorization":"Bearer …"}'/></label>
      </>}
      <p className="workbench-note">{local?t('在当前对话工作区启动你信任的本机服务。参数和环境变量保存在系统凭据库。'):t('支持 Streamable HTTP。认证信息保存在系统凭据库，不会加入模型上下文。')}</p>
    </form>
  </WorkbenchDialog>;
}
