import {useEffect,useRef,useState,type ReactNode} from 'react';
import {invoke} from '@tauri-apps/api/core';
import {Button} from './components/motion/button/base';
import {api,desktopAvailable,errorMessage} from './api';
import {t,getLocale} from './i18n';
import * as Dialog from '@radix-ui/react-dialog';
import {ListSkeleton} from './read-state';
import {InlineFailure} from './workbench-controls';
import {X} from './icons';
import {ScrollArea} from './components/ui/scroll-area';

export interface ContextPreferences {contextWindowTokens:number|null;autoCompactPercent:number}
export interface Spending {budgetCredits:number|null;spentCredits:number;unknownRequests:number;recordedRequests:number}
export function isSpending(value:unknown):value is Spending {
  const s=value as Partial<Spending>|null;
  return !!s&&Number.isFinite(s.spentCredits)&&Number.isInteger(s.recordedRequests)
    &&Number.isInteger(s.unknownRequests)&&(s.budgetCredits===null||Number.isFinite(s.budgetCredits));
}
export interface ContextSettingsView {preferences:ContextPreferences;model:string;modelContextWindow:number;maxOutputTokens:number;effectiveContextWindow?:number;autoCompactTokenLimit?:number;configurationError?:string;spending?:Spending}
export interface ContextSettingsClient {
 get:(accountId:string,conversationId:string)=>Promise<ContextSettingsView>;
 set:(accountId:string,conversationId:string,preferences:ContextPreferences,budgetCredits:number|null)=>Promise<ContextSettingsView>;
}
async function ensureContextRuntime(){
 const capabilities=await api.runtimeCapabilities();
 if(capabilities.contextSettings!==true||capabilities.executionSafety!==true)throw new Error(t('上下文设置已更新，请在当前任务结束后重新启动应用。'));
}
export const contextSettings:ContextSettingsClient={
 get:async(accountId,conversationId)=>{await ensureContextRuntime();return invoke('context_settings_get',{accountId,conversationId});},
 set:async(accountId,conversationId,preferences,budgetCredits)=>{await ensureContextRuntime();return invoke('context_settings_set',{accountId,conversationId,preferences,budgetCredits});},
};
const changed='geod:context-settings-changed';
function checkedView(value:ContextSettingsView,conversation:string){
  // Never reset a conversation's budget on a partial or out-of-date reply.
  if(!value?.preferences||!Number.isInteger(value.preferences.autoCompactPercent)||
     (value.preferences.contextWindowTokens!==null&&!Number.isFinite(value.preferences.contextWindowTokens))||
     (conversation!=='default'||value.spending!==undefined)&&!isSpending(value.spending)){
    throw new Error(t('上下文设置读取不完整，请重新读取。'));
  }
  return value;
}
export function ContextSettingsDialog({open,onOpenChange,accountId,conversationId,client=contextSettings,trigger}:{open:boolean;onOpenChange:(open:boolean)=>void;accountId:string|null;conversationId:string;client?:ContextSettingsClient;trigger?:ReactNode}) {
 return <Dialog.Root open={open} onOpenChange={onOpenChange}>
  {trigger&&<Dialog.Trigger asChild>{trigger}</Dialog.Trigger>}
  <Dialog.Portal>
   <Dialog.Overlay className="permission-dialog-overlay"/>
   <Dialog.Content className="permission-dialog context-settings-dialog">
    <div className="dialog-heading">
     <Dialog.Title>{t('上下文设置')}</Dialog.Title>
     <Dialog.Close asChild><Button size="icon" variant="ghost" aria-label={t('关闭')}><X size={16}/></Button></Dialog.Close>
    </div>
    <Dialog.Description>{t('设置上下文容量、自动压缩时机，以及当前会话累计费用预算。')}</Dialog.Description>
    <ContextSettingsPanel heading={false} accountId={accountId} conversationId={conversationId} client={client}/>
   </Dialog.Content>
  </Dialog.Portal>
 </Dialog.Root>;
}
export function ContextSettingsPanel({accountId,conversationId='default',client=contextSettings,heading=true}:{accountId:string|null;conversationId?:string;client?:ContextSettingsClient;heading?:boolean}) {
 const [view,setView]=useState<ContextSettingsView|null>(null),[draft,setDraft]=useState<ContextPreferences>({contextWindowTokens:null,autoCompactPercent:90});
 const [budget,setBudget]=useState<number|null>(null);
 const [busy,setBusy]=useState(false),[error,setError]=useState(''),[notice,setNotice]=useState('');
 const epoch=useRef(0);
 const [revision,retry]=useState(0);
 useEffect(()=>{
  const current=++epoch.current;setView(null);setError('');setNotice('');setBusy(false);
  if(!accountId)return;
  let generation=0;
  const reload=()=>{
   const read=++generation;
   void client.get(accountId,conversationId).then(response=>{
    if(epoch.current!==current||read!==generation)return;
    const value=checkedView(response,conversationId);
    setView(value);setDraft(value.preferences);setBudget(value.spending?.budgetCredits??null);setError(value.configurationError??'');
   }).catch(cause=>{if(epoch.current===current&&read===generation)setError(errorMessage(cause));});
  };
  if(desktopAvailable||client!==contextSettings)reload();
  window.addEventListener(changed,reload);window.addEventListener('geod:ai-channels-changed',reload);
  return()=>{++epoch.current;window.removeEventListener(changed,reload);window.removeEventListener('geod:ai-channels-changed',reload);};
 },[accountId,conversationId,client,revision]);
 const tokensValid=draft.contextWindowTokens===null||Number.isInteger(draft.contextWindowTokens)&&draft.contextWindowTokens>=16000&&draft.contextWindowTokens<=4000000;
 const thresholdValid=Number.isInteger(draft.autoCompactPercent)&&draft.autoCompactPercent>=50&&draft.autoCompactPercent<=95;
 const budgetValid=budget===null||Number.isInteger(budget)&&budget>=1&&budget<=100000000;
 const valid=tokensValid&&thresholdValid&&budgetValid;
 const isChanged=!!view&&(JSON.stringify(draft)!==JSON.stringify(view.preferences)||budget!==(view.spending?.budgetCredits??null));
 const number=(value:number)=>Number.isFinite(value)?value.toLocaleString(getLocale()):t("未知");
 async function save(preferences=draft,credits=budget) {
  if(!accountId||busy)return;const current=epoch.current;setBusy(true);setError('');setNotice('');
  try {const saved=checkedView(await client.set(accountId,conversationId,preferences,credits),conversationId);if(current!==epoch.current)return;setView(saved);setDraft(saved.preferences);setBudget(saved.spending?.budgetCredits??null);setNotice(t('已保存。上下文设置下轮生效，费用预算在下次请求前检查。'));window.dispatchEvent(new Event(changed));}
  catch(cause){if(current===epoch.current)setError(errorMessage(cause));}
  finally{if(current===epoch.current)setBusy(false);}
 }
 const content=<>{!accountId?<p>{t('登录 GeoD 后配置上下文。')}</p>:<>
   {!view&&!error&&<ListSkeleton label={t('正在读取模型上限…')} rows={2}/>}
   {view&&<>
   <section className="budget-section">
    <h3>{t("账号上下文")}<small>{t("下一轮对话生效")}</small></h3>
    <div className="ai-channel-fields">
    <label className="field"><span className="field-label">{t('上下文预算（Token）')}</span><input aria-label={t('上下文预算（Token）')} type="number" min={16000} max={4000000} step={1} disabled={busy} aria-invalid={!tokensValid} value={draft.contextWindowTokens??''} placeholder={t('自动：使用模型上限')} onChange={event=>setDraft({...draft,contextWindowTokens:event.target.value===''?null:Number(event.target.value)})}/><small>{t('留空自动使用当前模型上限；切换模型时不会超过渠道声明的容量。')}</small></label>
    <label className="field"><span className="field-label">{t('自动压缩阈值（%）')}</span><input aria-label={t('自动压缩阈值（%）')} type="number" min={50} max={95} step={1} disabled={busy} aria-invalid={!thresholdValid} value={draft.autoCompactPercent} onChange={event=>setDraft({...draft,autoCompactPercent:Number(event.target.value)})}/><small>{t('范围 50–95%，默认 90%；同时为模型输出预留空间。')}</small></label>
    </div>
   <div className="context-settings-facts"><span>{t('当前模型')}：{view.model}</span><span>{t('模型上限')}：{number(view.modelContextWindow)} Token</span>{view.effectiveContextWindow!==undefined&&<span>{t('已生效预算')}：{number(view.effectiveContextWindow)} Token</span>}{view.autoCompactTokenLimit!==undefined&&<span>{t('自动压缩开始于')}：{number(view.autoCompactTokenLimit)} Token</span>}</div>
   {draft.contextWindowTokens!==null&&draft.contextWindowTokens>view.modelContextWindow&&<p className="context-settings-hint">{t('所填预算高于当前模型上限，实际按模型上限运行。更大窗口需使用支持该容量的渠道或调整托管服务配置。')}</p>}
   </section>
   {view.spending && <section className="budget-section">
    <h3>{t("费用预算")}<small>{t("仅当前会话")}</small></h3>
    <label className="field"><span className="field-label">{t('会话累计预算（Credits，可选）')}</span><input aria-label={t('会话累计预算（Credits，可选）')} type="number" min={1} max={100000000} step={1} disabled={busy} aria-invalid={!budgetValid} value={budget??''} placeholder={t('不设金额上限')} onChange={event=>setBudget(event.target.value===''?null:Number(event.target.value))}/><small>{t('仅用于当前会话，跨消息和重启累计。达到预算暂停确认；留空不设金额上限。每次结算后检查，单次请求可能超出预算。')}</small></label>
   {view.spending&&<div className="context-settings-facts"><span>{t('本会话已记录费用')}：{view.spending.spentCredits.toLocaleString(getLocale(),{maximumFractionDigits:2})} Credits</span><span>{t('已记录模型请求')}：{view.spending.recordedRequests}</span>{view.spending.unknownRequests>0&&<span>{t('费用待核对请求')}：{view.spending.unknownRequests}</span>}</div>}
    <p className="context-settings-hint">{t("费用从启用记录时起累计。自有渠道费用由对应服务商结算。")}</p>
   </section>}
   <details className="task-diagnostic"><summary>{t("执行与暂停规则")}</summary><p>{t("有进展的任务持续执行。同一操作反复返回相同结果时暂停确认，不按固定请求次数截断。")}</p></details>
   </>}
  </>}</>;
 return <section className="ai-channel-form context-settings-panel" aria-label={t('上下文设置')}>
  {heading&&<h2>{t('上下文设置')}</h2>}
  {heading?content:<ScrollArea className="context-settings-scroll">{content}</ScrollArea>}
  {error&&<div className="context-read-error">
    <InlineFailure message={error}/>
    {!view&&<Button size="sm" variant="outline" onClick={()=>retry(v=>v+1)}>{t("重新读取")}</Button>}
  </div>}
  {notice&&<p className="ai-channel-notice" role="status">{notice}</p>}
  {view&&<>
   {!valid&&<p role="alert" className="ai-channel-error">
     {!tokensValid?t('上下文预算需为 16,000–4,000,000 Token，或留空。')
       :!thresholdValid?t('自动压缩阈值需为 50–95%。'):t('会话预算需为 1–100,000,000 Credits，或留空。')}
   </p>}
   <div className="ai-channel-form-actions"><Button variant="outline" disabled={busy} onClick={()=>void save({contextWindowTokens:null,autoCompactPercent:90},null)}>{t('恢复自动')}</Button><Button disabled={busy||!valid||!isChanged} onClick={()=>void save()}>{t(busy?'正在保存…':'保存上下文设置')}</Button></div>
  </>}
 </section>;
}
