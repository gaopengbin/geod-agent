import { test } from 'node:test'
import assert from 'node:assert/strict'
import { localTaskNotices, nextReminder, reminderKey } from '../src/notification-items.ts'

const at = n => new Date(Date.UTC(2025,1,n)).toISOString()
const entry = (id,day,version='0.2.16') => ({
  id, revision:1, priority:'important', readAt:null, publishedAt:at(day), expiresAt:null,
  title:{zh:'GeoD Agent v'+version+' 更新'}, action:{kind:'update'}
})

test('a corrected announcement or duplicate campaign does not remind twice for a release', () => {
  const first=entry('first',1)
  const next=entry('second',2)
  const items=[first,next,{...first,revision:2}]
  assert.equal(nextReminder(items,[]).id,'second')
  assert.equal(nextReminder(items,[reminderKey(first)]),undefined)
  assert.equal(nextReminder(items,['first:1']),undefined)
  assert.equal(nextReminder([{...first,readAt:at(2)},next],[]),undefined)
  assert.equal(nextReminder([...items,entry('new',3,'0.2.17')],[reminderKey(first)]).id,'new')
})
test('unrelated important notices retain their own revisions, ignoring expired messages',()=>{
  const note={...entry('a',1),action:null}
  assert.equal(nextReminder([{...note,revision:2}],['a:1']).revision,2)
  assert.equal(nextReminder([{...note,expiresAt:at(2)}],[],Date.parse(at(3))),undefined)
  assert.equal(nextReminder([{...note,priority:'normal'}],[]),undefined)
})
test('notification targets require a unique local owner and the latest job for the same plan',()=>{
  const chats=[{owner:'a',title:'同名',plans:['a1','ambiguous','a2']},{owner:'b',title:'同名',plans:['b1','ambiguous']}]
  const job=(id,day,state='failed')=>({jobId:id+'-'+day,planId:id,state,createdAt:at(day)})
  const jobs=[job('orphan',1),job('ambiguous',2),job('a1',6),job('a2',2),job('a2',5,'cancelled'),job('b1',3,'completed'),job('b1',2)]
  const rows=localTaskNotices(chats,jobs,'b')
  assert.deepEqual(rows.map(r=>[r.owner,r.jobId,r.state]),[['b','b1-3','completed'],['a','a1-6','failed']])
  assert.equal(localTaskNotices([],jobs,'b').length,0)
})
