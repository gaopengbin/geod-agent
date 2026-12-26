import type { AppMessage, Job } from './api'

export interface LocalTaskNotice {
  owner: string
  title: string
  planId: string
  jobId: string
  state: Job['state']
  createdAt: string
}

// A remote announcement never supplies a task target. Only locally owned
// plan IDs with one unambiguous conversation are safe to navigate to.
export function localTaskNotices(
  chats: {owner:string; title:string; plans:string[]}[], jobs: Job[], selected:string
): LocalTaskNotice[] {
  const owners=new Map<string,typeof chats[number]|null>()
  for(const chat of chats) for(const id of new Set(chat.plans)) owners.set(id,owners.has(id)?null:chat)
  const latest=new Map<string,LocalTaskNotice>()
  for(const job of jobs){
    const chat=owners.get(job.planId)
    if(!chat || !job.jobId || !Number.isFinite(Date.parse(job.createdAt)))continue
    const previous=latest.get(job.planId)
    if(previous && Date.parse(previous.createdAt)>=Date.parse(job.createdAt))continue
    const {planId,jobId,state,createdAt}=job
    latest.set(planId,{owner:chat.owner,title:chat.title,planId,jobId,state,createdAt})
  }
  return [...latest.values()].filter(item=>item.state!=='cancelled')
    .sort((a,b)=>Number(b.owner===selected)-Number(a.owner===selected)||Date.parse(b.createdAt)-Date.parse(a.createdAt))
}

export const liveMessage=(item:AppMessage,now=Date.now())=>!item.expiresAt||Date.parse(item.expiresAt)>now
export const messageRevision=(item:AppMessage)=>`${item.id}:${item.revision}`
export function reminderKey(item:AppMessage){
  if(item.action?.kind==='update'){
    const version=/\bv?(\d+\.\d+\.\d+(?:-[\w.-]+)?)\b/i.exec([item.title.zh,item.title.en,item.id].join(' '))?.[1]
    // Editing the same release announcement must not interrupt work again.
    return 'update:'+(version||item.id)
  }
  return messageRevision(item)
}
export function nextReminder(messages:AppMessage[],seen:string[],now=Date.now()){
  const read=new Set(seen)
  for(const item of messages)if(item.readAt || read.has(messageRevision(item)))read.add(reminderKey(item))
  const recent=messages.filter(item=>liveMessage(item,now)).sort((a,b)=>Date.parse(b.publishedAt)-Date.parse(a.publishedAt))
  const newestUpdate=recent.find(item=>item.action?.kind==='update')
  return recent.find(item=>item.priority==='important'&&!item.readAt&&!read.has(reminderKey(item))&&
    (item.action?.kind!=='update' || item===newestUpdate))
}
