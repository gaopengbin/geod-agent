import {useCallback,useEffect,useRef,useState} from 'react';
import {listen} from '@tauri-apps/api/event';
import {open} from '@tauri-apps/plugin-dialog';
import {Button} from '@/components/motion/button/base';
import {api,desktopAvailable,errorMessage,type RtkStatus,type RtkInstallProgress} from './api';
import {errorDetails} from './app-error';
import {ExternalLink,Loader2,Terminal} from './icons';
import {t} from './i18n';
import {InlineFailure} from './workbench-controls';
import {DESKTOP_SETTINGS_OPEN} from './desktop-settings-dialog';

type Problem={message:string;code?:string;usedDirect?:boolean};
const routeErrors=['RTK_NETWORK','RTK_PROXY','RTK_DOWNLOAD_TIMEOUT','RTK_INTERRUPTED'];
const phases:Record<string,string>={checking:'检查组件',downloading:'连接下载服务',verifying:'校验安装包',installing:'正在安装',ready:'安装完成'};
const problem=(cause:unknown,usedDirect=false):Problem=>({message:errorMessage(cause),code:errorDetails(cause).code,usedDirect});

export function RtkOutputComponent({active}:{active:boolean}){
  const [item,setItem]=useState<RtkStatus|null>(null);
  const [request,setRequest]=useState<string|null>(null);
  const [saving,setSaving]=useState(false);
  const [cancelling,setCancelling]=useState(false);
  const [failure,setFailure]=useState<Problem|null>(null);
  const [readFailure,setReadFailure]=useState('');
  const [linkError,setLinkError]=useState('');
  const [progress,setProgress]=useState('');
  const recovery=useRef<HTMLDivElement>(null);
  const owner=useRef<string|null>(null);
  const serial=useRef(0);
  const busy=saving||!!request;
  const refresh=useCallback(async()=>{
    if(owner.current||!desktopAvailable)return;
    const id=++serial.current;
    try{
      const value=await api.rtkStatus();
      if(id!==serial.current)return;
      setReadFailure('');setItem(value);setRequest(value.activeRequestId||null);
      if(!value.activeRequestId){setCancelling(false);setProgress('');}
    }catch(e){
      if(serial.current===id)setReadFailure(errorMessage(e));
    }
  },[]);
  useEffect(()=>{
    if(active)void refresh();
    return()=>{serial.current++};
  },[active,refresh]);
  // Reattach to an existing install without reporting progress from another request.
  useEffect(()=>{
    if(!active||!request||owner.current||readFailure)return;
    const timer=window.setTimeout(()=>void refresh(),1000);
    return()=>window.clearTimeout(timer);
  },[active,request,refresh,item,readFailure]);

  async function install(offline=false,directOnce=false){
    if(busy||owner.current)return;
    setSaving(true);setFailure(null);setLinkError('');setCancelling(false);serial.current++;
    let release:(()=>void)|undefined;
    let archive:string|null=null;
    try{
      if(offline){
        const selected=await open({multiple:false,directory:false,filters:[{name:'RTK ZIP',extensions:['zip']}],title:t('选择官方 RTK Windows 安装包')});
        if(typeof selected!=='string')return;
        archive=selected;
      }
      const id=crypto.randomUUID();
      owner.current=id;setRequest(id);setProgress(t('检查组件'));
      release=await listen<RtkInstallProgress>('geod:rtk-install-progress',({payload:p})=>{
        if(p.requestId!==id||owner.current!==id)return;
        setProgress(p.phase==='downloading'&&p.total>0?t('下载中 {0}%',{'0':Math.min(100,Math.floor(p.bytes/p.total*100))}):t(phases[p.phase]??'正在安装'));
      });
      setItem(await api.rtkInstall(id,archive,directOnce));
      setRequest(null);
    }catch(e){
      owner.current=null;setRequest(null);
      setFailure(problem(e,directOnce));await refresh();
    }finally{
      release?.();owner.current=null;setSaving(false);setCancelling(false);setProgress('');
    }
  }
  async function toggle(){
    if(!item||busy)return;
    serial.current++;setSaving(true);setFailure(null);
    try{setItem(await api.rtkSetEnabled(!item.enabled));}
    catch(e){setFailure(problem(e));}finally{setSaving(false);}
  }
  async function cancel(){
    if(!request||cancelling)return;
    setCancelling(true);
    try{
      const result=await api.rtkInstallCancel(request);
      if(!result.cancelled){setCancelling(false);await refresh();}
    }catch(e){setFailure(problem(e));setCancelling(false);}
  }
  useEffect(()=>{
    if(active&&failure)recovery.current?.scrollIntoView({block:'nearest'});
  },[failure,active]);
  const routeProblem=failure?.code&&routeErrors.includes(failure.code);
  const release=item?.sourceUrl==='https://github.com/rtk-ai/rtk/releases/tag/v'+item?.version?item?.sourceUrl:null;
  async function showRelease(){
    if(!release)return;
    setLinkError('');
    try{await api.agentMessageOpenLink(release);}
    catch(e){setLinkError(errorMessage(e));}
  }
  const blocked=busy||!item?.supported||!desktopAvailable||!!readFailure;
  const state=!item?readFailure?'读取失败':'加载中':!item.supported?'暂不支持':item.ready?item.enabled?'已启用':'已停用':item.installed?'需要修复':'未安装';
  return <article className="extension-tile rtk-output-tile" aria-busy={busy}>
    <div className="extension-tile-top"><span className="extension-tile-icon"><Terminal size={17}/></span>
      <strong>{t('命令输出精简（RTK）')}</strong>
      <span className={'extension-status'+(item?.ready&&item?.enabled?' enabled':'')}>{t(state)}</span>
    </div>
    <p className="extension-tile-description">{t('精简 Git、搜索和测试等命令返回模型的内容，减少输入消耗。原始输出保留在本机，失败和结构化数据保持原样。')}</p>
    {item&&<p className="extension-credential-label">
      {item.supported?<>RTK {item.version}{!item.ready&&<> · {item.downloadBytes>0?t('需下载 {0} MB',{'0':(item.downloadBytes/1_000_000).toFixed(1)}):t('组件已缓存')}</>} · {t('安装后 {0} MB',{'0':(item.installedBytes/1_000_000).toFixed(1)})}</>:t('此组件目前支持 Windows x64')}
    </p>}
    <div className="extension-tile-actions">
      {readFailure?<Button size="sm" variant="outline" onClick={()=>void refresh()}>{t('重新读取')}</Button>
        :request?<><Button size="sm" variant="ghost" disabled><Loader2 size={15} className="extension-spin"/>{cancelling?t('正在取消'):progress||t('正在安装')}</Button>
          <Button size="sm" variant="outline" disabled={cancelling} onClick={()=>void cancel()}>{t('取消安装')}</Button></>
        :item?.supported&&(item.ready?<Button size="sm" variant={item.enabled?'ghost':'outline'} disabled={blocked} onClick={()=>void toggle()}>{t(item.enabled?'停用':'启用')}</Button>
          :<><Button size="sm" variant="outline" disabled={blocked} onClick={()=>void install()}>{t(item.installed?'修复组件':'安装组件')}</Button>
            <Button size="sm" variant="ghost" disabled={blocked} onClick={()=>void install(true)}>{t('从本地安装')}</Button></>)}
    </div>
    {readFailure&&<InlineFailure message={readFailure}/>}
    {failure&&(failure.code==='RTK_INSTALL_CANCELLED'?<p className="extension-credential-label" role="status">{failure.message}</p>
      :<div className="extension-recovery" ref={recovery}>
        <InlineFailure message={failure.message} onDismiss={()=>setFailure(null)}/>
        {!request&&!item?.ready&&(routeProblem||release)&&<div className="extension-recovery-actions">
          {routeProblem&&item?.canTryDirect&&!failure.usedDirect&&!item.ready&&<Button size="sm" variant="outline" disabled={blocked} onClick={()=>void install(false,true)}>{t('仅本次直连')}</Button>}
          {routeProblem&&<Button size="sm" variant="ghost" disabled={busy} onClick={()=>window.dispatchEvent(new CustomEvent(DESKTOP_SETTINGS_OPEN,{detail:'network'}))}>{t('网络与代理')}</Button>}
          {release&&<Button size="sm" variant="ghost" disabled={busy} onClick={()=>void showRelease()}><ExternalLink size={14}/>{t('官方发布页')}</Button>}
        </div>}
        {linkError&&<InlineFailure message={linkError} onDismiss={()=>setLinkError('')}/>}
        {item?.archiveName&&!item.ready&&!request&&<p>{t('也可从本地选择 RTK {0} 的官方压缩包',{'0':item.version})} <code>{item.archiveName}</code></p>}
      </div>)}
  </article>;
}
