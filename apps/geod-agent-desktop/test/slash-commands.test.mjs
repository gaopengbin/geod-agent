import test from 'node:test'
import assert from 'node:assert/strict'
import { commands, matchCommands, slashInput } from '../src/orca/native-chat/composer/slash-commands.ts'
import { compactEarlierTurns } from '../src/conversation-context.ts'
import { conversationSessionSeed, ConversationSessions } from '../src/conversation-sessions.ts'

test('all nine commands are reachable by name, Chinese and pinyin', () => {
  const ids=['map','import','sources','tasks','model','skills','compact','new','status']
  assert.deepEqual(commands.map(c=>c.id),ids)
  for(const c of commands) {
    assert.equal(matchCommands(c.id)[0].id,c.id)
    assert.equal(matchCommands(c.label)[0].id,c.id)
    assert.equal(slashInput('/'+c.id)?.exact,c.id)
  }
  for(const [text,id] of [['／ＭＡＰ','map'],[' /地图 ','map'],['　／下载　','tasks'],['/moxing','model'],['/状态','status'],['/jineng','skills']]) {
    assert.equal(matchCommands(slashInput(text).query)[0]?.id,id)
  }
  assert.equal(matchCommands('not-a-command').length,0)
  assert.equal(slashInput('/skills 检查道路\n保留第二行').remainder,'检查道路\n保留第二行')
  assert.equal(slashInput('／ＭＯＤＥＬ　已有草稿').remainder,'已有草稿')
})

test('a command never captures file paths, protocols, newlines or a slash in a sentence', () => {
  for(const text of ['https://example.test/path','//server/share','C:\\temp\\map.tif','/home/geo/map','/map/tiles',
    '/map.json','导出 /tasks','/map\n检查一下','\n/map','/var projects','/path?query','/ 不是指令']) {
    assert.equal(slashInput(text),null,text)
  }
})

const user=content=>({role:'user',content})
const reply=content=>({role:'assistant',content})
const pair=(id, content)=>[
  {role:'assistant',content:null,tool_calls:[{id,type:'function',function:{name:'plans_get',arguments:'{"test":"never-copy-arguments"}'}}]},
  {role:'tool',tool_call_id:id,content:JSON.stringify(content)}
]

test('manual compact preserves the latest turn and strips old raw tool data, keeping only local references', () => {
  const latest=[{...user('继续刚才的任务'),images:[{id:'file-2'}]},...pair('new',{planId:'new-2',status:'approved'}),reply('检查完毕')]
  const history=[
    user('下载指定区域的瓦片'),...pair('old',{planId:'road-1',jobId:'job-1',status:'done',path:'private/path',extra:'private'.repeat(800)}),
    reply('已交付'),...latest
  ]
  const untouched=structuredClone(history)
  const result=compactEarlierTurns(history)
  assert.ok(result.after<result.before)
  assert.deepEqual(history,untouched)
  assert.deepEqual(result.messages.slice(1),latest)
  assert.match(result.messages[0].content,/planId=road-1 jobId=job-1 status=done/)
  assert.doesNotMatch(result.messages[0].content,/private|never-copy-arguments/)
  assert.equal(compactEarlierTurns(result.messages),null)
  const more=compactEarlierTurns([...result.messages,user('再来一个'),reply('已完成')])
  assert.ok(more)
  assert.equal(more.messages[0].content.match(/本机压缩的较早对话/g).length,1)
})

test('compact is a no-op if it would grow the history and never splits a non-BMP character', () => {
  for(const chat of [[],[user('你好')],[user('你好'),reply('好'),user('继续')],[user('一'.repeat(23000)),reply('只有一轮')]]) {
    assert.equal(compactEarlierTurns(chat),null)
  }
  const result=compactEarlierTurns([user('路'.repeat(1199)+'🗺️'.repeat(600)),reply('完成'),user('继续')])
  assert.ok(result.messages[0].content.isWellFormed())
  assert.ok(result.messages[0].content.length<=9100)
})

test('compressed revision, task pointers and read state remain scoped to one saved conversation', () => {
  const sessions=new ConversationSessions()
  const saved={conversationId:'a',messages:[user('继续')],display:[],planIds:['p1','p2'],activeBoundaryId:'west',contextRevision:'rev-a',contextCompressed:true,completedReplyId:'r1',readReplyId:'r1'}
  const session=sessions.get('account','a',conversationSessionSeed(saved))
  const restored=conversationSessionSeed({...saved,...session.snapshot()})
  assert.equal(restored.contextRevision,'rev-a')
  assert.equal(restored.activeBoundaryId,'west')
  assert.deepEqual(restored.planIds,saved.planIds)
  assert.equal(restored.readReplyId,'r1')
  assert.equal(sessions.get('account','b').snapshot().contextRevision,undefined)
  assert.equal(sessions.get('other','a').snapshot().contextRevision,undefined)
})
