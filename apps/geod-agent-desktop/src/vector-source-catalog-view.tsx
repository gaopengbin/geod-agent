import {useMemo,useState}from'react';
import {invoke}from'@tauri-apps/api/core';
import {Button}from'@/components/motion/button/base';
import {Database,ExternalLink,MapPin,Search,ChevronDown}from'./icons';
import { SlidersHorizontal, Import, Info } from "lucide-react";
import * as Popover from "@radix-ui/react-popover";
import "./source-catalog.css";
import {getLocale,t}from'./i18n';
import {errorMessage}from'./app-error';
import {vectorSourceEntries,vectorSourceName,vectorSourceMatches,type VectorSourceEntry}from'./vector-source-catalog';
import type{PoiProvider}from'./tiles3d-connections';

export function VectorSourceCatalog({query='',onUseSource,onConfigure}:{query?:string;onUseSource?:(id:string)=>void;onConfigure?:(provider:PoiProvider)=>void}){
 const[topic,setTopic]=useState('all'),[region,setRegion]=useState('all'),[access,setAccess]=useState('all'),[error,setError]=useState('');
 const[expanded,setExpanded]=useState<Set<string>>(()=>new Set());
 const [businessInfo,setBusinessInfo]=useState(false);
 const [filters,setFilters]=useState(false);
 const rows=useMemo(()=>vectorSourceEntries.filter(e=>vectorSourceMatches(e,{query,topic,region,access})),[query,topic,region,access]);
 const open=async(e:VectorSourceEntry)=>{try{setError('');await invoke('vector_source_open',{id:e.id});}catch(e){setError(errorMessage(e));}};
 return <section className="vector-catalog" aria-label={t('矢量与 POI 数据目录')}>
  <div className="vector-catalog-filters">
    <div role="group" aria-label={t('数据类别')}>{[['all','全部'],['poi','POI 与地名'],['transport','交通'],['buildings','建筑'],['water','水系'],['land','土地利用'],['boundaries','行政边界']].map(([value,label])=><Button key={value} size="sm" variant={topic===value?'secondary':'ghost'} aria-pressed={topic===value} onClick={()=>setTopic(value)}>{t(label)}</Button>)}</div>
    <div role="group" aria-label={t('覆盖区域')}>{[['all','全部区域'],['china','国内'],['global','全球']].map(([value,label])=><Button key={value} size="sm" variant={region===value?'secondary':'ghost'} aria-pressed={region===value} onClick={()=>setRegion(value)}>{t(label)}</Button>)}</div>
    <Popover.Root open={filters} onOpenChange={setFilters}>
      <Popover.Trigger asChild><Button variant={access==="all"?"ghost":"secondary"} size="sm" className="catalog-access-trigger"><SlidersHorizontal size={14}/>{t('筛选')}{access!=="all" && <b>1</b>}</Button></Popover.Trigger>
      <Popover.Portal><Popover.Content align="end" sideOffset={6} collisionPadding={10} className="catalog-filter-menu" aria-label={t("接入方式筛选")}>
        <div className="vector-catalog-access" role="group" aria-label={t('接入方式筛选')}>{[['all','全部来源'],['no-key','无需 Key 的预设'],['requires-key','需要自有 Key'],['channels','公开资源渠道']].map(([value,label])=><Button key={value} size="sm" variant={access===value?'secondary':'ghost'} aria-pressed={access===value} onClick={()=>{setAccess(value);setFilters(false)}}>{t(label)}</Button>)}</div>
      </Popover.Content></Popover.Portal>
    </Popover.Root>
  </div>
  <div className="vector-catalog-summary">
    <p className="vector-catalog-count">{t('匹配 {0} 个目录条目',{'0':rows.length})}</p>
    <Button variant="ghost" size="sm" className="vector-help" aria-label={t("导入与格式说明")} title={t("导入与格式说明")} aria-expanded={businessInfo} aria-controls="business-layer-instructions" onClick={()=>setBusinessInfo(value=>!value)}><Info size={14}/></Button>{onUseSource&&<Button variant="ghost" size="sm" onClick={()=>onUseSource('local-business-layer')}><Import size={14}/>{t('在对话中导入')}</Button>}
  </div>
  {businessInfo&&<div id="business-layer-instructions" className="vector-business-instructions"><p>{t('将 CSV、GeoJSON 或 GeoPackage 放入当前工作区，可导入消防设施等点、线、面。CSV 需明确坐标列和源坐标系；业务内容保留在本机。')}</p><p>{t('Shapefile ZIP 需要矢量组件；包含配套文件、字段映射和完整原始属性。')}</p></div>}
  {error&&<p className="error-box" role="alert">{error}</p>}
  <div className="vector-catalog-list">{rows.map(e=><article className="vector-catalog-row" key={e.id}>
   <div className="vector-catalog-symbol">{e.topic==='poi'?<MapPin size={19}/>:<Database size={19}/>}</div>
   <div className="vector-catalog-content"><div className="vector-catalog-title"><h3>{vectorSourceName(e)}</h3><span title={e.mode==='channel'?t('公开资源渠道需要先选择具体数据集。'):t("下载前仍需核对计划。")} className={'vector-source-state '+(e.mode==='channel'?'is-channel':'')}>{e.mode==='channel'?t('资源渠道'):e.requiresKey?t('需自有 Key'):t('可规划下载')}</span></div>
    <section className="vector-source-provenance"><Button variant="ghost" size="sm" aria-label={t('来源与使用范围')} title={t('来源与使用范围')} aria-expanded={expanded.has(e.id)} onClick={()=>setExpanded(current=>{const next=new Set(current);next.has(e.id)?next.delete(e.id):next.add(e.id);return next;})}><span>{e.provider}{e.snapshot?.representedYear?' · '+e.snapshot.representedYear:''}</span><ChevronDown size={13}/></Button>{expanded.has(e.id)&&<div className="vector-usage">
      <p>{getLocale()==='en'?(e.notesEn??e.notes):e.notes}</p>
      <div className="vector-catalog-meta"><span>{e.mode==='channel'?t('来源格式'):t('导出格式')} · {e.formats.join(' · ')}</span><span>{t('源坐标系')} · {e.sourceCrs==='inspect_selected_dataset'?t('坐标系需核对'):e.sourceCrs}</span>{e.snapshot&&<span>{t('固定版本')} · {e.snapshot.version}</span>}{e.snapshot?.representedYear&&<span>{t('数据表示年份')} · {e.snapshot.representedYear}</span>}{typeof e.sourceBytes==='number'&&<span>{t('源文件约')} · {e.sourceBytes<1048576?Math.ceil(e.sourceBytes/1024)+' KiB':(e.sourceBytes/1048576).toFixed(1)+' MiB'}</span>}{e.requiresRuntime&&<span>{t('需要矢量运行组件')}</span>}{e.verification?.kind==='unverified_transport'&&<span>{t('本次在线核验未完成')}</span>}</div>
      <p>{t("覆盖区域")} · {e.region==='china'?t("国内"):t("全球")} · {e.checkedAt} {t("目录核对")}</p>
      <p>{e.snapshot ? t("固定版本") + " · " + e.snapshot.version : e.mode === "channel" ? t("时效以选定的数据集为准") : t("数据时间以服务返回为准")}</p>
      <p>{e.provider} · {getLocale()==='en'?(e.licenceEn??e.licence):e.licence}</p><p>{t('目录记录不代表实时可用性、全量覆盖或提供方最新更新时间。')}</p></div>}</section>
   </div>
   <div className="vector-catalog-actions">{e.requiresKey&&e.connection?.kind==='poi'&&onConfigure&&<Button size="sm" variant="outline" onClick={()=>onConfigure(e.plan?.provider as PoiProvider)}>{t('配置 Key')}</Button>}{onUseSource&&<Button size="sm" variant="outline" onClick={()=>onUseSource(e.id)}>{e.mode==='channel'?t('在对话中查找'):t('在对话中使用')}</Button>}<Button size="sm" variant="ghost" aria-label={t("访问来源")} title={t("访问来源")} onClick={()=>void open(e)}><ExternalLink size={14}/></Button></div>
  </article>)}</div>
  {!rows.length&&<div className="source-list-empty"><Search size={24}/><p>{t('没有匹配的数据来源，请调整搜索或分类。')}</p></div>}
 </section>;
}
