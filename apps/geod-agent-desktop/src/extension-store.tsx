import * as Menu from "@radix-ui/react-dropdown-menu";
import {useEffect,useId,useLayoutEffect,useRef,useState} from 'react';
import {open} from '@tauri-apps/plugin-dialog';
import {BookOpen,Boxes,ChevronRight,Database,FileInput,Layers,Link,Loader2,Network,Plus,Puzzle,Terminal} from 'lucide-react';
import {Button} from '@/components/motion/button/base';
import {InlineFailure,WorkbenchDialog,WorkbenchSearch} from './workbench-controls';
import {ListSkeleton, ReadFailure,useReadSnapshot} from './read-state';
import {api,desktopAvailable,errorMessage,type ExtensionOverview,type McpConnector,type McpToolList,
  type RegistryMcpItem,type RemoteSkillStage,type SkillSourceCandidate,type SkillSummary} from './api';
import {AMAP_MCP_URL,mcpProvider,providerSetupProposal} from './mcp-provider-presets';
import {McpKeyDialog} from './mcp-key-dialog';
import {ConnectorActions} from './connector-actions';
import {ConnectorEditor,SkillLinkDialog} from './extension-editors';
import {SOURCE_CREATOR_ID,sourceCreatorContent,sourceCreatorSummary} from './builtin-skills';
import {dataInputTools} from './data-input-tools';
import {McpOAuthPanel} from './mcp-oauth-panel';
import {MemoryPanel} from './memory-panel';
import {PluginPanel} from './plugin-panel';
import {GisSkills} from './gis-skills';
import {RtkOutputComponent} from './rtk-output-component';
import {t} from './i18n';
import {ConnectorToolList} from './connector-tool-list';
import './extension-layout.css';

function connectorName(connector:McpConnector){
  return connector.transport==='gdalStdio'?t(connector.name):connector.name;
}
function connectorDescription(connector:McpConnector){
  if(connector.transport==='embedded')return t("内置 · {0}",{"0":t(connector.url)});
  if(connector.transport==='gdalStdio')return t("本机 · 当前对话工作区");
  if(connector.transport==='stdio')return t("本机 · {0} · {1} 个参数",{"0":connector.command,"1":connector.argumentCount??0});
  return publicAddress(connector.url);
}

const categories=[
  ['skills',Puzzle,'技能'],['mcp',Network,'连接器'],['memory',BookOpen,'记忆'],['plugins',Boxes,'插件']
] as const;
type Tab=typeof categories[number][0];
type Sheet=
  |{type:'link'|'custom'|'database'|'creator'}
  |{type:'credentials';address:string}
  |{type:'review';skill:RemoteSkillStage;preview:string}
  |{type:'tools';result:McpToolList;enable:boolean}
  |{type:'remove'|'oauth';connector:McpConnector};

function publicAddress(url?:string|null){
  return (url??'').split(/[?#]/)[0].replace(/(https?:\/\/)[^/]*@/i,'$1');
}

export function ExtensionStorePage({active,conversationId}:{active:boolean;conversationId:string}){
  const [tab,setTab]=useState<Tab>('skills');
  // The category is a navigation preference. Reviews, forms, credentials and approvals are scoped.
  return <Store key={conversationId} active={active} conversationId={conversationId} tab={tab} setTab={setTab}/>;
}

function Store({active,conversationId,tab,setTab}:{
  active:boolean;conversationId:string;tab:Tab;setTab:(next:Tab)=>void;
}){
  const read=useReadSnapshot(active&&desktopAvailable,api.extensionsList);
  const items:ExtensionOverview=read.value??{skills:[sourceCreatorSummary],connectors:[]};
  const setItems=(next:ExtensionOverview)=>read.update(()=>next);
  const pending=desktopAvailable&&!read.value;
  const [sheet,setSheet]=useState<Sheet|null>(null);
  const [error,setError]=useState('');
  const [mutating,setBusy]=useState(false);
  const running=useRef(false);
  // Capture the opener before a pending operation disables it. An IPC reply
  // after navigating away may update the list, but must not reopen a review.
  const live=useRef(active);
  const dismissed=useRef(false);
  const actionOpener=useRef<HTMLElement|null>(null);
  const [gisBusy,setGisBusy]=useState(false);
  const addButton=useRef<HTMLButtonElement>(null);
  const trigger=useRef<HTMLElement|null>(null);
  const scroll=useRef<HTMLDivElement>(null);
  const [query,setQuery]=useState('');
  const [skills,setSkills]=useState<SkillSourceCandidate[]|null>(null);
  const [results,setResults]=useState<RegistryMcpItem[]|null>(null);
  const [searching,setSearching]=useState(false);
  const [advanced,setAdvanced]=useState(false);
  const [hideRuntimeResult,setHideRuntimeResult]=useState(false);
  const runtimeId=useId();
  const [progress,setProgress]=useState<{id:string;mode:'inspect'|'enable'}|null>(null);
  const [connectorError,setConnectorError]=useState<{id:string;message:string}|null>(null);
  const [elapsed,setElapsed]=useState(0);
  const busy=mutating||gisBusy||!!read.failure||pending||!desktopAvailable;
  const isSkills=tab==='skills';
  const term=query.trim().toLowerCase();
  const matches=(...values:(string|undefined|null)[])=>!term||values.some(value=>value?.toLowerCase().includes(term));
  const runtimeMatch=matches('RTK',t('命令输出精简（RTK）'),t('本机运行组件'),t('高级设置'));
  const runtimeOpen=term ? runtimeMatch&&!hideRuntimeResult : advanced;
  const localSkills=items.skills.filter(s=>!s.id.startsWith('gis-')&&
    (s.id===SOURCE_CREATOR_ID?matches(s.name,t('图源 Creator'),t(s.description)):matches(s.name,s.description)));
  const localConnectors=items.connectors.filter(c=>matches(c.name,connectorName(c),connectorDescription(c),c.command));
  const databaseDescription=t("连接数据库，发现空间图层、读取字段和裁剪范围");
  const postgis=matches('PostgreSQL / PostGIS','pgEdge MCP',t('数据库'),databaseDescription);
  const selected=sheet?.type==='tools'?items.connectors.find(item=>item.id===sheet.result.connectorId):undefined;
  const oauth=sheet?.type==='oauth'?items.connectors.find(item=>item.id===sheet.connector.id):undefined;
  const count=(id:Tab)=>pending||read.failure?'—':id==='skills'?items.skills.length:items.connectors.length+1;

  useLayoutEffect(()=>{
    live.current=active;
    return()=>{live.current=false;dismissed.current=true;actionOpener.current=null;};
  },[active]);
  function canPresent(){return live.current&&(!running.current||!dismissed.current)}
  useEffect(()=>{if(!active){setSheet(null);setError('');}},[active]);
  useEffect(()=>{
    if(!progress)return;
    const started=Date.now();
    const timer=window.setInterval(()=>setElapsed(Math.floor((Date.now()-started)/1000)),1000);
    return()=>window.clearInterval(timer);
  },[progress]);

  const close=()=>{setError('');setSheet(null)};
  function present(next:Sheet,opener?:HTMLElement|null){
    if(!canPresent())return;
    if(!sheet)trigger.current=opener??actionOpener.current??document.activeElement as HTMLElement;
    setError('');setSheet(next);
  }
  function resetSearch(value=''){
    setQuery(value);setSkills(null);setResults(null);setError('');setHideRuntimeResult(false);
    scroll.current?.scrollTo({top:0});
  }
  function changeTab(next:Tab){
    if(next===tab||mutating)return;
    close();setConnectorError(null);resetSearch();setTab(next);
  }
  async function run(action:()=>Promise<void>){
    if(running.current||!live.current)return;
    dismissed.current=false;
    actionOpener.current=document.activeElement as HTMLElement;
    running.current=true;setBusy(true);setError('');
    try{await action();}
    catch(e){if(canPresent())setError(errorMessage(e));}
    finally{actionOpener.current=null;running.current=false;setBusy(false);}
  }
  function discover(){
    if(busy||term.length<2)return;
    void run(async()=>{
      setSearching(true);
      try{
        if(isSkills)setSkills(await api.skillCatalogSearch(query.trim()));
        else setResults(await api.mcpRegistrySearch(query.trim()));
        scroll.current?.scrollTo({top:0});
      }finally{setSearching(false);}
    });
  }
  async function importSkill(){
    const selected=await open({directory:true,multiple:false,title:t('选择包含 SKILL.md 的 Skill 文件夹')});
    if(typeof selected==='string'&&canPresent()){setItems(await api.skillImport(selected));resetSearch();}
  }
  async function review(skill:RemoteSkillStage){
    const preview=await api.skillPreview(skill.id);
    if(!preview.trim())throw new Error(t('未读到技能指令，暂时无法启用。'));
    present({type:'review',skill,preview});
  }
  async function stage(source:string){
    const staged=await api.skillRemoteStage(source);
    setItems(await api.extensionsList());
    if(canPresent())await review(staged);
  }
  async function toggle(skill:SkillSummary){
    if(!skill.enabled&&skill.sourceUrl){
      if(!skill.contentSha256)throw new Error(t('缺少技能校验信息，请重新获取并检查。'));
      await review({...skill,sourceUrl:skill.sourceUrl,contentSha256:skill.contentSha256,enabled:false});
    }else setItems(await api.skillSetEnabled(skill.id,!skill.enabled));
  }
  async function approve(skill:RemoteSkillStage){
    const current=(await api.extensionsList()).skills.find(item=>item.id===skill.id);
    if(!current||current.sourceUrl!==skill.sourceUrl||current.contentSha256!==skill.contentSha256)
      throw new Error(t('Skill 内容已变化，请重新检查来源和内容'));
    if(!canPresent())return;
    setItems(await api.skillSetEnabled(skill.id,true));close();resetSearch();
  }
  function inspect(connector:McpConnector,enable:boolean){
    setConnectorError(null);setElapsed(0);
    void run(async()=>{
      setProgress({id:connector.id,mode:enable?'enable':'inspect'});
      try{
        const result=await api.mcpTools(connector.id,conversationId);
        if(result.connectorId!==connector.id)throw new Error(t('工具清单与所选连接器不匹配，请重新检查。'));
        present({type:'tools',result,enable:enable&&result.tools.length>0});
      }catch(e){if(canPresent())setConnectorError({id:connector.id,message:errorMessage(e)});}
      finally{setProgress(null);}
    });
  }
  async function addConnector(item:RegistryMcpItem){
    if(mcpProvider(item.url)){present({type:'credentials',address:item.url});return;}
    setItems(await api.mcpAdd(item.title.slice(0,80),item.url));
  }

  const editorProps={busy:mutating,error,close,run};
  const dialogProps={busy:mutating,error,onClose:close,returnTo:trigger.current};
  const localizeStatus=(enabled:boolean)=><span className={'extension-status'+(enabled?' enabled':'')}>{enabled?t('已启用'):t('已停用')}</span>;
  const cancel=<Button type="button" variant="ghost" size="sm" disabled={mutating} onClick={close}>{t("取消")}</Button>;
  return <section className="extension-store" aria-label={t("技能与连接器")} hidden={!active} aria-busy={read.pending||mutating}>
    <header className="extension-page-title"><h1>{t("技能与连接器")}</h1></header>
    <div className="extension-store-head">
      <nav className="extension-store-tabs" aria-label={t("扩展类别")}>
        {categories.map(([id,Icon,name])=><Button key={id} variant="ghost" size="sm" className={tab===id?"active":""}
          aria-pressed={tab===id} disabled={mutating&&id!==tab} onClick={()=>changeTab(id)}>
          <Icon size={16}/>{t(name)}{(id==='skills'||id==='mcp')&&<span>{count(id)}</span>}
        </Button>)}
      </nav>
    </div>
    <div className="extension-store-body" ref={scroll}>
      {error&&!sheet&&<InlineFailure message={error} onDismiss={()=>setError('')}/>}
      {tab==='plugins'?<PluginPanel active={active} conversationId={conversationId} onChanged={()=>void read.refresh()}/>
        :tab==='memory'?<MemoryPanel active={active} conversationId={conversationId}/>
        :<>
          <div className="extension-catalog-toolbar">
            <form onSubmit={e=>{e.preventDefault();discover();}}>
              <WorkbenchSearch value={query} onChange={resetSearch} disabled={mutating} maxLength={80}
                placeholder={isSkills?t("筛选技能"):t("筛选连接器")} aria-label={isSkills?t("搜索技能"):t("搜索连接器")}/>
              <Button size="sm" variant="ghost" type="submit" title={t("输入至少两个字符，再搜索在线目录")} disabled={busy||term.length<2}>
                {searching&&<Loader2 size={14} className="extension-spin"/>}{t("在线搜索")}
              </Button>
            </form>
            {isSkills?<Menu.Root modal={false}>
              <Menu.Trigger asChild><Button size="sm" variant="outline" ref={addButton} disabled={busy}><Plus size={15}/>{t("添加技能")}</Button></Menu.Trigger>
              <Menu.Portal><Menu.Content className="dock-menu" align="end" sideOffset={5} collisionPadding={8}>
                <Menu.Item onSelect={()=>present({type:'link'},addButton.current)}><Link size={15}/>{t("通过链接添加")}</Menu.Item>
                <Menu.Item onSelect={()=>void run(importSkill)}><FileInput size={15}/>{t("导入本地")}</Menu.Item>
              </Menu.Content></Menu.Portal>
            </Menu.Root>:<Button size="sm" variant="outline" disabled={busy} onClick={()=>present({type:'custom'})}><Plus size={15}/>{t("自定义连接器")}</Button>}
          </div>
          <ReadFailure {...read}/>
          {read.pending&&pending&&<ListSkeleton label={t("正在读取已添加的技能与连接器…")}/>}
        </>}
      {!pending&&isSkills&&<>
        {skills&&<section className="extension-catalog-section">
          <div className="extension-catalog-heading"><h3>{t("发现技能")}</h3><Button size="sm" variant="ghost" onClick={()=>resetSearch()}>{t('返回全部')}</Button></div>
          {skills.length?<div className="extension-connector-grid">{skills.map(item=><article className="extension-tile" key={item.id}>
            <div className="extension-tile-top"><span className="extension-tile-icon"><Puzzle size={17}/></span><strong>{item.name}</strong></div>
            <p className="extension-tile-description">{publicAddress(item.source)}</p>
            <div className="extension-tile-actions"><Button size="sm" variant="outline" disabled={busy} onClick={()=>void run(()=>stage(item.id))}>{t("获取并检查")}</Button></div>
          </article>)}</div>:<p className="extension-empty-inline">{t("没有匹配的技能。")}</p>}
        </section>}
        <section className="extension-catalog-section" hidden={!!skills||!!term&&!localSkills.length}>
          <div className="extension-catalog-heading"><h3>{t("我的技能")}</h3></div>
          {localSkills.length?<div className="extension-connector-grid">{[...localSkills].sort((a,b)=>Number(b.enabled)-Number(a.enabled)).map(skill=>{
            const builtin=skill.id===SOURCE_CREATOR_ID;
            return <article className="extension-tile" key={skill.id}>
              <div className="extension-tile-top">
                <span className="extension-tile-icon">{builtin?<Layers size={17}/>:<Puzzle size={17}/>}</span>
                <strong>{builtin?t("图源 Creator"):skill.name}</strong>{localizeStatus(skill.enabled)}
              </div>
              <p className="extension-tile-description">{builtin?t(skill.description):skill.description||publicAddress(skill.sourceUrl)||t("Skill 指令")}</p>
              <div className="extension-tile-actions">
                {builtin&&<Button variant="ghost" size="sm" onClick={()=>present({type:'creator'})}>{t("查看指令")}</Button>}
                <Button variant={skill.enabled?"ghost":"outline"} size="sm" disabled={busy} onClick={()=>void run(()=>toggle(skill))}>
                  {skill.enabled?t("停用"):skill.sourceUrl?t("检查并启用"):t("启用")}
                </Button>
              </div>
            </article>;
          })}</div>:<p className="extension-empty-inline">{t("可从在线目录、链接或本地文件夹添加技能。")}</p>}
        </section>
      </>}
      {!pending&&<div hidden={!isSkills||!!skills} className="extension-local-tools">
        <GisSkills active={active&&isSkills} disabled={busy} filter={term} onBusy={setGisBusy}
          showEmpty={!localSkills.length&&!runtimeMatch&&!read.failure}
          revision={JSON.stringify([items.skills,items.connectors].map(group=>group.map(s=>[s.id,s.enabled])))}
          onChanged={setItems}/>
        <div className="extension-runtime-details" hidden={!runtimeMatch}>
          <button type="button" className="extension-runtime-disclosure" aria-expanded={runtimeOpen} aria-controls={runtimeId}
            onClick={()=>term?setHideRuntimeResult(v=>!v):setAdvanced(v=>!v)}>
            <ChevronRight size={15}/><span>{t("本机运行组件")}</span><small>{t("高级设置")}</small>
          </button>
          <div id={runtimeId} hidden={!runtimeOpen} className="extension-catalog-section">
            <RtkOutputComponent active={active&&isSkills&&!skills&&runtimeOpen}/>
          </div>
        </div>
      </div>}
      {!pending&&tab==='mcp'&&(results?<section className="extension-catalog-section">
        <div className="extension-catalog-heading"><h3>{t("发现连接器")}</h3><Button size="sm" variant="ghost" onClick={()=>resetSearch()}>{t('返回全部')}</Button></div>
        {results.length?<div className="extension-connector-grid">{results.map(item=>{
          const added=items.connectors.some(connector=>connector.url===item.url);
          return <article className="extension-tile" key={item.name}>
            <div className="extension-tile-top"><span className="extension-tile-icon"><Network size={17}/></span><strong>{item.title}</strong><span className="extension-status">MCP</span></div>
            <p className="extension-tile-description">{item.description||publicAddress(item.url)}</p>
            {item.description&&<p className="extension-credential-label">{publicAddress(item.url)}</p>}
            <div className="extension-tile-actions"><Button size="sm" variant="outline" disabled={busy||added} onClick={()=>void run(()=>addConnector(item))}>
              {added?t("已添加"):<><Plus size={15}/>{t("添加")}</>}
            </Button></div>
          </article>;
        })}</div>:<p className="extension-empty-inline">{t("没有匹配的连接器。")}</p>}
      </section>:<section className="extension-catalog-section">
        <div className="extension-catalog-heading"><h3>{t("我的连接器")}</h3></div>
        {!postgis&&!localConnectors.length&&<p className="extension-empty-inline">{t("没有匹配的连接器。")}</p>}
        <div className="extension-connector-grid">
          {postgis&&<article className="extension-tile">
            <div className="extension-tile-top"><span className="extension-tile-icon"><Database size={17}/></span><strong>PostgreSQL / PostGIS</strong><span className="extension-status">{t("内置")}</span></div>
            <p className="extension-tile-description">{databaseDescription}</p>
            <div className="extension-tile-actions"><Button variant="ghost" size="sm" onClick={()=>present({type:'database'})}>{t("查看用法")}</Button></div>
          </article>}
          {[...localConnectors].sort((a,b)=>Number(b.enabled)-Number(a.enabled)).map(connector=>{
            const checking=progress?.id===connector.id;
            const local=connector.transport==='gdalStdio';
            const provider=mcpProvider(connector.url);
            const credentials=[...connector.headerNames??[],...connector.queryNames??[]];
            return <article className="extension-tile" key={connector.id} aria-busy={checking}>
              <div className="extension-tile-top">
                <span className="extension-tile-icon">{local||connector.transport==='stdio'?<Terminal size={17}/>:<Network size={17}/>}</span>
                <strong>{connectorName(connector)}</strong>{localizeStatus(connector.enabled)}
              </div>
              <p className="extension-tile-description">{connectorDescription(connector)}</p>
              {connector.oauth?<span className="extension-credential-label">{t("已授权")}</span>:credentials.length?
                <p className="extension-credential-label">{t("已保存认证 · ")}{credentials.join("、")}</p>:provider&&<span className="extension-credential-label">{t("仍需配置")}</span>}
              {checking&&<div className="extension-tile-progress"><Loader2 size={15} className="extension-spin"/>
                <span role="status">{local?t("正在启动 GDAL 并读取工具"):t("正在连接并读取工具")}</span><span aria-hidden> · {elapsed} {t(" 秒")}</span>
              </div>}
              {connectorError?.id===connector.id&&<InlineFailure message={connectorError.message} onDismiss={()=>setConnectorError(null)}/>}
              <ConnectorActions connector={connector} busy={busy} progress={checking?progress.mode:undefined}
                onInspect={()=>inspect(connector,false)}
                onToggle={()=>connector.enabled?void run(async()=>{setItems(await api.mcpSetEnabled(connector.id,false))}):inspect(connector,true)}
                onKey={provider?()=>present({type:'credentials',address:connector.url}):undefined}
                onAuth={connector.transport==='http'&&connector.url!==AMAP_MCP_URL?()=>present({type:'oauth',connector}):undefined}
                onRemove={connector.transport!=='embedded'?()=>present({type:'remove',connector}):undefined}/>
            </article>;
          })}
        </div>
      </section>)}
    </div>
    {active&&sheet?.type==='link'&&<SkillLinkDialog {...editorProps} opener={addButton.current}
      found={hits=>{close();resetSearch();setSkills(hits)}}/>}
    {active&&sheet?.type==='custom'&&<ConnectorEditor {...editorProps} clearError={()=>setError('')}
      configure={address=>present({type:'credentials',address})} saved={next=>{setItems(next);close();resetSearch()}}/>}
    {active&&sheet?.type==='credentials'&&<McpKeyDialog proposal={providerSetupProposal(sheet.address,'provider-setup')}
      conversationId={conversationId} onClose={()=>setSheet(current=>current?.type==='credentials'?null:current)}
      onConnected={(connector,tools)=>{
        if(!live.current)return;
        resetSearch();
        void run(async()=>{
          setItems(await api.extensionsList());
          if(tools.connectorId!==connector.id)throw new Error(t('工具清单与所选连接器不匹配，请重新检查。'));
          present({type:'tools',result:tools,enable:!connector.enabled&&tools.tools.length>0});
        });
      }}/>}
    {active&&sheet?.type==='creator'&&<WorkbenchDialog {...dialogProps}
      title={t("图源 Creator · 内置技能")} closeLabel={t("收起 Creator 指令")} width="wide"
      description={t("在对话里提供影像服务网址或接入需求，Agent 会读取服务信息并保存图源配置。")}>
      <pre className="skill-instructions">{sourceCreatorContent}</pre>
    </WorkbenchDialog>}
    {active&&sheet?.type==='review'&&<WorkbenchDialog {...dialogProps} title={t("启用前检查 · ")+sheet.skill.name}
      closeLabel={t("关闭 Skill 检查")} width="wide" actions={<>
        <Button variant="ghost" size="sm" disabled={mutating} onClick={close}>{t("暂不启用")}</Button>
        <Button size="sm" disabled={busy||!sheet.preview} onClick={()=>void run(()=>approve(sheet.skill))}>{t("确认启用")}</Button>
      </>}>
      <p className="skill-source">{publicAddress(sheet.skill.sourceUrl)}<br/>SHA-256 · {sheet.skill.contentSha256}</p>
      <pre className="skill-instructions">{sheet.preview}</pre>
      <p className="workbench-note">{t("GitHub 与本地文件夹会保留脚本和参考资源，Codex 可在工作区权限范围内使用。其他 SKILL.md 链接只包含指令。")}</p>
    </WorkbenchDialog>}
    {active&&sheet?.type==='database'&&<WorkbenchDialog {...dialogProps} title="PostgreSQL / PostGIS · pgEdge MCP" closeLabel={t("收起数据库用法")}>
      <div className="database-guide">
        <p>{t("在对话中提供数据库地址、端口、库名和用户名，或指定工作区内的连接配置 JSON。密码请在本机认证弹窗中填写。")}</p>
        <blockquote>{t("连接我的 PostGIS，查看可用图层，读取边界表作为下载范围。")}</blockquote>
        <p className="workbench-note">{t("只读访问。密码保存在系统凭据库，几何数据留在桌面端。内置运行环境由应用管理，无需单独安装 MCP。")}</p>
        <div className="extension-tool-list">{dataInputTools().tools.map(tool=><span key={tool.name}>{tool.name}</span>)}</div>
      </div>
    </WorkbenchDialog>}
    {active&&oauth&&<WorkbenchDialog {...dialogProps} title={oauth.name+t(" · 浏览器授权")} closeLabel={t("收起 MCP 浏览器授权")}>
      <McpOAuthPanel key={oauth.id} connector={oauth} onUpdated={async()=>setItems(await api.extensionsList())}/>
    </WorkbenchDialog>}
    {active&&sheet?.type==='tools'&&selected&&<WorkbenchDialog {...dialogProps} title={connectorName(selected)} width={sheet.result.tools.length>5?'wide':'normal'}
      description={sheet.result.tools.length===1?t("当前会话已读取 1 个工具"):sheet.result.tools.length?t("当前会话已读取 {0} 个工具",{"0":sheet.result.tools.length}):t("当前会话未读到可用工具")}
      closeLabel={t("收起工具详情")} actions={sheet.enable&&<>{cancel}<Button size="sm" disabled={busy} onClick={()=>void run(async()=>{
        setItems(await api.mcpSetEnabled(selected.id,true));close();
      })}>{t("确认启用")}</Button></>}>
      <ConnectorToolList key={selected.id} connector={selected} tools={sheet.result.tools} review={sheet.enable}/>
    </WorkbenchDialog>}
    {active&&sheet?.type==='remove'&&<WorkbenchDialog {...dialogProps} width="small" title={t("移除连接器？")}
      actions={<><Button variant="ghost" data-initial-focus size="sm" onClick={close} disabled={mutating}>{t('取消')}</Button>
        <Button className="workbench-remove" size="sm" disabled={busy} onClick={()=>void run(async()=>{
          setItems(await api.mcpRemove(sheet.connector.id));close();setConnectorError(null);
        })}>{t("移除")}</Button></>}>
      <p>{t("移除「{0}」后，新的对话请求将不能使用它提供的工具。",{"0":connectorName(sheet.connector)})}</p>
    </WorkbenchDialog>}
  </section>;
}
