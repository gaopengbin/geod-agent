import {useCallback,useEffect,useId,useRef,useState} from 'react';
import {listen} from '@tauri-apps/api/event';
import {open} from '@tauri-apps/plugin-dialog';
import {ArrowLeftRight, FileInput, Image, Loader2, ScanSearch, Shapes, Spline} from 'lucide-react';
import {Button} from '@/components/motion/button/base';
import {api,desktopAvailable,errorMessage,type GisSkill,type GisInstallProgress,type ExtensionOverview} from './api';
import {errorDetails} from './app-error';
import {gisInstallPhase} from './gis-install-card';
import {ListSkeleton,ReadFailure,useReadSnapshot} from './read-state';
import {InlineFailure} from './workbench-controls';
import {t} from './i18n';

const glyphs:Record<string,typeof Shapes>={
  'gis-import':FileInput,'gis-vector-convert':ArrowLeftRight,'gis-vector-analysis':Spline,
  'gis-raster-inspect':ScanSearch,'gis-raster-convert':Image
};
type Operation={id:string;requestId:string;toggle:boolean};
type Props={filter:string;showEmpty:boolean;onBusy:(busy:boolean)=>void;active:boolean;revision:string;onChanged:(items:ExtensionOverview)=>void;disabled:boolean};

export function GisSkills({active,revision,onChanged,disabled,filter,showEmpty,onBusy}:Props){
  const heading=useId();
  const [busy,setBusy]=useState<Operation|null>(null);
  const [notice,setNotice]=useState<{id:string;message:string;cancelled:boolean}|null>(null);
  const [progress,setProgress]=useState('');
  const [cancelling,setCancelling]=useState(false);
  const running=useRef<string|null>(null);
  const load=useCallback(()=>api.gisSkillsList(),[revision]);
  const read=useReadSnapshot(active&&desktopAvailable,load);
  const items=[...read.value??[]].filter(item=>!filter||[t(item.name),t(item.description),...item.tools].join(" ").toLowerCase().includes(filter)).sort((a,b)=>Number(b.installed)-Number(a.installed));
  const blocked=disabled||!!busy||!desktopAvailable||!!read.failure||read.pending;
  useEffect(()=>()=>{running.current=null;onBusy(false)},[onBusy]);

  async function change(item:GisSkill,offline=false){
    if(running.current||blocked)return;
    const toggle=item.installed&&item.ready;
    const requestId=crypto.randomUUID();
    running.current=requestId;onBusy(true);
    let release:(()=>void)|undefined;
    setBusy({id:item.id,requestId,toggle});setCancelling(false);setProgress('');setNotice(null);
    try{
      if(toggle){
        // Enabling a registered skill must never re-import it or reinstall its tools.
        if(!item.skillId)throw new Error(t('请刷新后再更改技能状态'));
        const next=await api.skillSetEnabled(item.skillId,!item.enabled);
        if(running.current===requestId)onChanged(next);
      }else{
        let directory:string|null=null;
        if(offline){
          const selected=await open({directory:true,multiple:false,title:t('选择 GIS 组件包目录')});
          if(typeof selected!=='string'||running.current!==requestId)return;
          directory=selected;
        }
        release=await listen<GisInstallProgress>('geod:gis-install-progress',event=>{
          const p=event.payload;
          if(running.current!==requestId||p.requestId!==requestId||p.featureId!==item.id)return;
          setProgress(p.phase==='downloading'&&p.total>0?Math.min(100,Math.round(p.bytes/p.total*100))+'%':gisInstallPhase(p.phase));
        });
        if(running.current!==requestId)return;
        await api.gisSkillInstall(item.id,directory,requestId);
        const next=await api.extensionsList();
        if(running.current===requestId)onChanged(next);
      }
      // A repair can leave the extension IDs and enabled flags unchanged.
      if(running.current===requestId)await read.refresh();
    }catch(e){
      if(running.current===requestId){
        setNotice({id:item.id,message:errorMessage(e),cancelled:errorDetails(e).code==='GIS_INSTALL_CANCELLED'});
        await read.refresh();
      }
    }finally{
      release?.();
      if(running.current===requestId){running.current=null;onBusy(false);setBusy(null);setProgress('');setCancelling(false);}
    }
  }
  async function cancel(op:Operation){
    setCancelling(true);
    try{
      const {cancelled}=await api.gisInstallCancel(op.requestId);
      if(!cancelled&&running.current===op.requestId)setCancelling(false);
    }catch(e){
      if(running.current===op.requestId){setCancelling(false);setNotice({id:op.id,message:errorMessage(e),cancelled:false});}
    }
  }

  if(filter&&!items.length&&!read.failure&&!read.pending)
    return showEmpty?<p role="status" className="extension-empty-inline">{t('没有匹配的技能。')}</p>:null;
  return <section className="extension-catalog-section gis-skills" aria-labelledby={heading}>
    <div className="extension-catalog-heading"><h3 id={heading}>{t('GIS 技能')}</h3><p>{t('按需安装，已下载的组件在本机共享。')}</p></div>
    <ReadFailure {...read}/>
    {!read.value&&read.pending&&<ListSkeleton label={t("正在读取 GIS 技能…")} variant="compact" rows={2}/>}
    <div className="extension-connector-grid">{items.map(item=>{
      const Icon=glyphs[item.id]??Shapes;
      const installed=item.installed&&item.ready;
      const operation=busy?.id===item.id?busy:null;
      const action=installed?(item.enabled?t('停用'):t('启用')):item.installed?t('修复'):t('安装技能');
      return <article className="extension-tile" data-feature={item.id} key={item.id} aria-busy={!!operation}>
        <div className="extension-tile-top">
          <span className="extension-tile-icon"><Icon size={17}/></span>
          <strong>{t(item.name)}</strong>
          <span className={'extension-status'+(installed&&item.enabled?' enabled':'')}>{t(item.installed?(item.ready?item.enabled?'已启用':'已停用':'需要修复'):'未安装')}</span>
        </div>
        <p className="extension-tile-description">{t(item.description)}
          {!installed&&<span className="extension-inline-note">{item.downloadBytes>0?t('需下载 {0} MB',{'0':(item.downloadBytes/1_000_000).toFixed(1)}):t('依赖已缓存')}</span>}
        </p>
        <div className="extension-tile-actions">
          {operation?<><span role="status" className="extension-action-status"><Loader2 size={15} className="extension-spin"/>{operation.toggle?t('处理中…'):cancelling?t('正在取消'):progress||t('正在安装…')}</span>
            {!operation.toggle&&<Button size="sm" variant="ghost" disabled={cancelling} onClick={()=>void cancel(operation)}>{t('取消安装')}</Button>}</>
            :<><Button size="sm" variant={installed&&item.enabled?'ghost':'outline'} disabled={blocked} onClick={()=>void change(item)}>{action}</Button>
              {!installed&&<Button size="sm" variant="ghost" disabled={blocked} onClick={()=>void change(item,true)}>{t('从本地安装')}</Button>}</>}
        </div>
        {notice?.id===item.id&&(notice.cancelled?<p role="status" className="extension-credential-label">{notice.message}</p>:<InlineFailure message={notice.message} onDismiss={()=>setNotice(null)}/>)}
      </article>;
    })}</div>
  </section>;
}
