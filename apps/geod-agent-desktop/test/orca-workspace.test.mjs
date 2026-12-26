import { test } from 'node:test'
import assert from 'node:assert/strict'
import {
  activate, closeTab, current, dockTabs, dropTab, dockSpace, fits, groupOf, initialDock, minimum,
  orderOf, parseDock, previewPlan, project, resizeDock, showTab, bindWorkspace, openBeside, revealTab
} from '../src/orca/dock-model.ts'
import {
  readThreads, ownerId, surface, threadTab, scopedTab
} from '../src/orca/thread-strip.ts'
import {
  appendHistoryEntry, findNextLiveWorktreeHistoryIndex, findPrevLiveWorktreeHistoryIndex
} from '../src/orca/layout/workspace-navigation-history.ts'
import { resolveDropZone } from '../src/orca/tab-group/drag/tab-drop-zone.ts'
import { conversationMinWidth } from '../src/workspace-layout.ts'

const wide = { width: 1320, height: 880 }
const compact = { width: 768, height: 660 }
const split = () => showTab(initialDock(), 'map', wide)
const tabs = state => state.groups.flatMap(g => g.tabOrder)

test('map and results share a second strip, close restores the most recent view', () => {
  const state = showTab(split(), 'tasks', wide)
  assert.deepEqual(state.groups.map(g => g.tabOrder), [['conversation'], ['map', 'tasks']])
  assert.equal(current(state).activeTabId, 'tasks')
  const closed = closeTab(state, 'tasks')
  assert.equal(current(closed).activeTabId, 'map')
  assert.deepEqual(closeTab(closed, 'map'), initialDock())
  assert.deepEqual(closeTab(initialDock(), 'conversation'), initialDock())
  const reordered = dropTab(state, 'tasks', {groupId: state.focus, zone: 'center', before: 'map'})
  assert.deepEqual(current(reordered).tabOrder, ['tasks', 'map'])
  const bg = activate(reordered, 'conversation')
  assert.equal(current(closeTab(bg, 'tasks')).activeTabId, 'conversation')
})

test('a new plan may reveal the map beside the conversation without taking its focus', () => {
  const start = initialDock()
  const view = previewPlan(start, wide)
  assert.equal(view.focus, start.focus)
  assert.equal(groupOf(view,'map').activeTabId, 'map')
  assert.equal(previewPlan(start, compact), start)
  assert.equal(previewPlan(view, wide), view)
  for (const tab of ['sources', 'models', 'tasks']) {
    const reviewing = showTab(start, tab, wide)
    assert.equal(previewPlan(reviewing, wide), reviewing)
  }
})

test('narrow/zoom projection keeps the underlying split tree, selection and minimum sizes', () => {
  const state = resizeDock(split(), '', .63)
  const min = minimum(state)
  assert.equal(min.width, conversationMinWidth + 1 + 320)
  assert.equal(fits(state, min), true)
  assert.equal(fits(state, {...min, width:min.width-1}), false)
  assert.equal(fits(state, {...min, height:min.height-1}), false)
  for (const folded of [project(state, compact, false), project(state, wide, true)]) {
    assert.equal(folded.groups.length, 1)
    assert.equal(current(folded).activeTabId, 'map')
    assert.deepEqual(tabs(folded), ['conversation','map'])
  }
  assert.equal(project(state, wide, false), state)
  assert.equal(state.layout.ratio, .63)
  assert.equal(resizeDock(state, '', NaN), state)
  assert.equal(resizeDock(state, '', -100).layout.ratio, .15)
  assert.equal(resizeDock(state, '', 100).layout.ratio, .85)
})

test('edge drops split the panel, a center drop reuses an existing group', () => {
  const rect = {left: 10, top: 20, width: 500, height: 600}
  for (const [x,y,zone] of [[11,320,'left'],[509,320,'right'],[260,21,'up'],[260,619,'down'],[260,320,'center']]) {
    assert.equal(resolveDropZone(rect, {x,y}), zone)
  }
  const s = showTab(split(),'tasks',wide)
  const bottom = dropTab(s,'tasks',{groupId:s.focus,zone:'down'})
  assert.equal(bottom.layout.second.direction,'vertical')
  assert.equal(minimum(bottom).height,minimum(bottom,bottom.layout.second.first).height+1+305)
  const merged = dropTab(bottom,'tasks',{groupId:s.focus,zone:'center'})
  assert.deepEqual(tabs(merged),tabs(s))
  assert.deepEqual(merged.layout,s.layout)
})

test('invalid layouts never recover a partial or duplicate pane', () => {
  for (const input of [null, '', '{', '{}', 'null', ' '.repeat(8300)]) assert.equal(parseDock(input), undefined)
  for (const edit of [
    s=>s.focus='missing', s=>s.layout.ratio=.01, s=>s.layout.type='row',
    s=>s.groups[0].tabOrder.push('unknown'), s=>s.groups[0].tabOrder.push('map'),
    s=>s.groups[0].recentTabIds.push('conversation'), s=>s.groups[1].worktreeId='other',
    s=>s.layout.second=s.layout.first, s=>s.groups[0].activeTabId='tasks'
  ]) {
    const state = split()
    edit(state)
    assert.equal(parseDock(JSON.stringify(state)), undefined)
  }
})

test('legacy layouts bind to the selected conversation and filter stale or foreign owners', () => {
  const live=new Set(['a','b','c'])
  const open=readThreads('["b","stale",8,"a","b"]')
  const state=bindWorkspace(showTab(split(),'tasks',wide),live,'c',open)
  assert.deepEqual(state.groups.map(g=>g.tabOrder),[['thread:b','thread:a','thread:c'],['map:c','tasks:c']])
  assert.equal(current(state).activeTabId,'tasks:c')
  assert.deepEqual(readThreads('garbage'),[])
  assert.equal(surface(threadTab('a')),'conversation')
  assert.equal(ownerId(scopedTab('map','a')),'a')
  assert.equal(ownerId(scopedTab('models','a')),undefined)
  assert.equal(bindWorkspace(state,live,'c'),state)
  assert.deepEqual(tabs(bindWorkspace(state,new Set(['b']),'b')),['thread:b'])
  const stale=bindWorkspace(state,new Set(['other']),'other')
  assert.deepEqual(tabs(stale),['thread:other'])
  assert.deepEqual(parseDock(JSON.stringify(stale)),stale)
})

test('adjacent editor keeps the first editor visible and owns its own inspectors',()=>{
  const withMap=showTab(initialDock('a'),'map:a',wide)
  const pair=openBeside(withMap,'b','group1',wide)
  assert.deepEqual(pair.groups.map(g=>g.activeTabId),['thread:a','thread:b'])
  assert.deepEqual(pair.groups.map(g=>g.tabOrder),[['thread:a','map:a'],['thread:b']])
  const views=revealTab(revealTab(pair,'tasks:a',wide),'tasks:b',wide)
  assert.deepEqual(views.groups.map(g=>g.activeTabId),['tasks:a','tasks:b'])
  const prev=activate(activate(initialDock('a'),'map:a'),'thread:b')
  const split=openBeside(prev,'b','group1',wide)
  assert.deepEqual(split.groups.map(g=>g.activeTabId),['thread:a','thread:b'])
  assert.deepEqual(parseDock(JSON.stringify(split)),split)
  const vertical=openBeside(initialDock('a'),'b','group1',{width:740,height:820})
  assert.equal(vertical.layout.direction,'vertical')
  assert.equal(project(vertical,compact,false).groups.length,1)
  assert.equal(project(vertical,wide,false).groups.length,2)
})

test('opening an inspector behind another editor does not replace the unrelated pane',()=>{
  const shown=showTab(initialDock('a'),'map:a',wide)
  const pair=activate(shown,'thread:b')
  assert.deepEqual(pair.groups.map(g=>g.activeTabId),['thread:a','thread:b'])
  for(const tab of ['map:a','tasks:a']){
    const next=revealTab(pair,tab,wide)
    assert.deepEqual(next.groups.map(g=>g.activeTabId),[tab,'thread:b'])
    assert.equal(tabs(next).filter(t=>t===tab).length,1)
  }
  // An explicit click follows the actual tab, even after a drag.
  assert.deepEqual(activate(pair,'map:a').groups.map(g=>g.activeTabId),['thread:a','map:a'])
})

test('a drag in a nonfocused strip does not steal focus or change the active chat',()=>{
  const s=openBeside(activate(initialDock('a'),'thread:c'),'b','group1',wide)
  const next=dropTab(s,'thread:a',{groupId:'group1',zone:'center',after:'thread:c'})
  assert.deepEqual(next.groups[0].tabOrder,['thread:c','thread:a'])
  assert.equal(next.groups[0].activeTabId,'thread:c')
  assert.equal(current(next).activeTabId,'thread:b')
})

test('navigation skips deleted threads, suppresses duplicates and drops a stale forward branch', () => {
  const s = ['thread:a','thread:b','thread:c','map'].reduce(appendHistoryEntry,
    {worktreeNavHistory:[], worktreeNavHistoryIndex:-1})
  assert.equal(appendHistoryEntry(s,'map'),s)
  const live = new Set(['thread:a','map'])
  assert.equal(findPrevLiveWorktreeHistoryIndex({...s,live}),0)
  const back = {...s,worktreeNavHistoryIndex:0}
  assert.equal(findNextLiveWorktreeHistoryIndex({...back,live}),3)
  assert.deepEqual(appendHistoryEntry(back,'tasks').worktreeNavHistory,['thread:a','tasks'])
})

test('arbitrary open, close, split and merge sequences preserve a single owner per panel', () => {
  let seed = 45
  const pick = a => a[(seed = (seed * 16807) % 2147483647) % a.length]
  let s = initialDock()
  for (let i=0; i<800; i++) {
    const tab = pick([...dockTabs, ...[1,2,3].flatMap(id=>[threadTab(id),`map:${id}`,`tasks:${id}`])])
    const groupId = pick(s.groups).id
    const before = JSON.stringify(s)
    const next = pick([
      ()=>showTab(s,tab,wide), ()=>closeTab(s,tab), ()=>activate(s,tab,groupId),
      ()=>dropTab(s,tab,{groupId,zone:pick(['up','down','left','right','center'])})
    ])()
    assert.equal(JSON.stringify(s),before)
    assert.deepEqual(parseDock(JSON.stringify(next)), next)
    assert.equal(new Set(tabs(next)).size, tabs(next).length)
    assert.equal(orderOf(next.layout).length,next.groups.length)
    s = next
  }
})

test('opening and resizing a split gives panes priority over the remembered sidebar', () => {
  const start=initialDock('a')
  const space=(width)=>({width,height:740})
  const state=openBeside(start,'b','group1',dockSpace(start,space(1080),258,false).room)
  assert.equal(state.layout.direction, 'horizontal')
  for(const sidebar of [218,258,410]){
    for(const collapsed of [true,false]){
      let count=1
      const saved=JSON.stringify(state)
      for(let w=920;w<=1490;w++) {
        const {size,navWidth,maxSidebar}=dockSpace(state,space(w),sidebar,collapsed)
        const next=project(state,size,false).groups.length
        assert.ok(next>=count,'pane count went backwards at '+w)
        count=next
        assert.equal(next,w<1006?1:2)
        assert.equal(navWidth,collapsed||w<Math.max(1080,962+sidebar)?44:sidebar)
        if(navWidth!==44)assert.ok(fits(state,{width:w-maxSidebar-1,height:size.height}))
      }
      assert.equal(JSON.stringify(state),saved)
    }
  }
  const nested=dropTab(state,'map:a',{groupId:state.focus,zone:'right'})
  const need=minimum(nested).width
  assert.equal(dockSpace(nested,space(need+258),258,false).compact,true)
  assert.equal(dockSpace(nested,space(need+259),258,false).compact,false)
})

test('switching to an inspector in a folded chat strip cannot unhide the other conversation', () => {
  const narrow = {width:915,height:660}
  const pair = openBeside(initialDock('a'),'b','group1',wide)
  for (const kind of ['map','tasks']) {
    const inspect = showTab(pair, scopedTab(kind,'a'), narrow)
    assert.equal(current(inspect).activeTabId, scopedTab(kind,'a'))
    assert.deepEqual(minimum(inspect),minimum(pair))
    assert.equal(project(inspect,narrow,false).groups.length,1)
    assert.equal(project(inspect,wide,false),inspect)
    // Stand-alone inspectors still fit next to one conversation.
    assert.equal(showTab(initialDock('a'),scopedTab(kind,'a'),narrow).groups.length,2)
  }
})
