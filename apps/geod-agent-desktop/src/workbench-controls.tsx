import * as Dialog from '@radix-ui/react-dialog';
import {useRef, type ReactNode, type InputHTMLAttributes} from 'react';
import {AlertCircle, Search, X} from 'lucide-react';
import {Button} from '@/components/motion/button/base';
import {localize,t} from './i18n';
import './workbench-controls.css';

/** Controlled Radix dialog. The opener may be inside a menu or another dialog. */
export function WorkbenchDialog({title,description,closeLabel,onClose,children,actions,busy=false,
  width='normal',error,formId,returnTo}:{
    title:string;description?:string;closeLabel?:string;onClose:()=>void;children?:ReactNode;actions?:ReactNode;
    busy?:boolean;width?:'small'|'normal'|'wide';error?:string;formId?:string;returnTo?:HTMLElement|null;
  }){
  const opener=useRef<HTMLElement|null>(null);
  return <Dialog.Root open onOpenChange={open=>{if(!open&&!busy)onClose()}}>
    <Dialog.Portal>
      <Dialog.Overlay className="permission-dialog-overlay workbench-shade"/>
      <Dialog.Content className={'workbench-dialog workbench-dialog-'+width} aria-busy={busy}
        onOpenAutoFocus={event=>{
          const panel=event.target as HTMLElement;
          opener.current=returnTo??(document.activeElement as HTMLElement|null);
          event.preventDefault();
          (panel.querySelector<HTMLElement>('[data-initial-focus]:not(:disabled)')??panel).focus({preventScroll:true});
        }}
        onCloseAutoFocus={event=>{
          const previous=opener.current;
          if(previous?.isConnected && previous.getClientRects().length){
            event.preventDefault();
            if(!document.querySelector('.workbench-dialog[data-state="open"]'))previous.focus({preventScroll:true});
          }
        }}
        onEscapeKeyDown={e=>{
          const input=document.activeElement;
          if(busy||e.isComposing||e.keyCode===229||
             (input instanceof HTMLInputElement&&input.value&&input.closest('.workbench-search')))e.preventDefault();
        }}
        onPointerDownOutside={e=>{if(busy||formId)e.preventDefault()}}>
        <header className="workbench-dialog-head">
          <div><Dialog.Title>{title}</Dialog.Title>
            <Dialog.Description className={description?'workbench-note':'sr-only'}>{description||title}</Dialog.Description>
          </div>
          <Dialog.Close asChild><Button size="icon" variant="ghost" type="button" disabled={busy} aria-label={closeLabel||t('关闭')}><X size={16}/></Button></Dialog.Close>
        </header>
        {children&&<div className="workbench-dialog-scroll">{children}</div>}
        {error&&<div className="workbench-dialog-error"><InlineFailure message={error}/></div>}
        {actions&&<div className="workbench-dialog-actions">{actions}</div>}
      </Dialog.Content>
    </Dialog.Portal>
  </Dialog.Root>
}

export function InlineFailure({message,onDismiss}:{message:string;onDismiss?:()=>void}) {
  return <div className="workbench-failure" role="alert">
    <AlertCircle size={15} aria-hidden/><span>{localize(message)}</span>
    {onDismiss&&<Button size="icon" type="button" variant="ghost" onClick={onDismiss} aria-label={t('关闭错误')}><X size={14}/></Button>}
  </div>;
}

type SearchProps=Omit<InputHTMLAttributes<HTMLInputElement>,'onChange'|'value'|'type'> & {
  value:string;onChange:(value:string)=>void;onClear?:()=>void;
};
export function WorkbenchSearch({value,onChange,onClear,...props}:SearchProps){
  const input=useRef<HTMLInputElement>(null);
  const clear=()=>{onChange('');onClear?.();input.current?.focus()};
  return <div className="workbench-search">
    <Search aria-hidden size={15}/>
    <input {...props} ref={input} value={value} type="text" inputMode="search" autoComplete="off"
      onChange={e=>onChange(e.target.value)}
      onKeyDown={e=>{
        if(e.nativeEvent.isComposing||e.keyCode===229){e.stopPropagation();return;}
        if(e.key==='Escape'&&value){e.preventDefault();e.stopPropagation();clear();}
      }}/>
    {value&&<Button type="button" variant="ghost" size="icon" aria-label={t('清空搜索')} disabled={props.disabled} onClick={clear}><X size={14}/></Button>}
  </div>;
}

export function SettingSwitch({checked,disabled,label,onChange}:{checked:boolean;disabled?:boolean;label:string;onChange:()=>void}){
  return <button type="button" role="switch" aria-checked={checked} aria-label={label} disabled={disabled}
    className="desktop-settings-switch" onClick={onChange}><span/></button>;
}
