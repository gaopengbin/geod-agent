import {useCallback, useEffect, useRef, useState} from 'react'
import {Button} from '@/components/motion/button/base'
import {CircleAlert, RefreshCw} from './icons'
import {errorMessage} from './app-error'
import {getLocale, localize, t} from './i18n'
import './read-state.css'

// Null means the first successful read has not arrived. Keep the last good
// value on refresh errors and ignore replies from superseded IPC requests.
// The component owning the snapshot must be keyed to its account.
export function useReadSnapshot<T>(active:boolean, read:()=>Promise<T>) {
  const generation=useRef(0)
  const [value,setValue]=useState<T|null>(null)
  const [pending,setPending]=useState(active)
  const [failure,setFailure]=useState('')
  const [readAt,setReadAt]=useState<number>()
  const refresh=useCallback(async()=>{
    if(!active)return
    const id=++generation.current
    setPending(true)
    try {
      const next=await read()
      if(generation.current!==id)return
      setValue(next)
      setReadAt(Date.now())
      setFailure('')
    } catch (cause) {
      if(id===generation.current)setFailure(errorMessage(cause)||t('读取失败'))
    } finally {
      if(id===generation.current)setPending(false)
    }
  },[active,read])
  useEffect(()=>{
    if(active)void refresh()
    else setPending(false)
    return ()=>{generation.current++}
  },[active,refresh])
  const update=useCallback((fn:(current:T)=>T)=>{
    ++generation.current
    setPending(false)
    setValue(prev=>prev===null?null:fn(prev))
  },[])
  return {value,pending,failure,readAt,refresh,update}
}

export function ListSkeleton({label,variant='list',rows=3}:{label:string;variant?:'sources'|'list'|'tasks'|'compact'|'cards';rows?:number}){
  const [visible,show]=useState(false)
  useEffect(()=>{
    const id=window.setTimeout(()=>show(true),180)
    return ()=>window.clearTimeout(id)
  },[])
  if(!visible)return null
  return <div role="status" className={'read-skeleton read-skeleton--'+variant} aria-label={label}>
    {Array.from({length:rows},(_,n)=><div key={n} aria-hidden="true">
      <i/><span><i style={{width:[48,62,38][n%3]+'%'}}/><i style={{width:[75,52,66][n%3]+'%'}}/></span><i/>
    </div>)}
  </div>
}

export function ReadFailure({failure,readAt,refresh,pending}:{failure:string;readAt?:number;refresh:()=>void;pending:boolean}){
  if(!failure)return null
  return <div role="alert" className="read-failure">
    <CircleAlert size={16}/><div>{localize(failure)}
      {readAt!=null&&<small>{t('保留上次读取结果 · {0}',{'0':new Date(readAt).toLocaleString(getLocale())})}</small>}
    </div>
    <Button type="button" size="sm" variant="ghost" disabled={pending} onClick={refresh}><RefreshCw size={14}/>{t('重试')}</Button>
  </div>
}
