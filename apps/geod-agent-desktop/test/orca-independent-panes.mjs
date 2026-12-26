import assert from 'node:assert/strict'

// The regular UI harness supplies native account/workspace responses. Hold two
// model calls independently here so replies can arrive in the opposite order.
export function installSplitFixture(){
  if(!location.search.includes('split'))return
  const turns={},saved=JSON.parse(sessionStorage.getItem('ranges')||'{}'),resolved={},jobs=[]
  window.__split={turns,saved,resolved,jobs,call(key,params={}){
    const {conversationId:id}=params
    if(key==='codex_turn'){
      turns[id]={input:params.input,history:params.history,runId:params.runId}
      return new Promise(resolve=>{resolved[id]=text=>resolve({status:'completed',text,durationMs:780})})
    }
    if(key==='boundary_inspect'){
      const polygon=JSON.parse(params.text).features[0].geometry.coordinates
      const p=polygon[0]
      return {name:params.name,geometry:{polygons:[polygon]},polygonCount:1,bounds:[
        Math.min(...p.map(x=>x[0])),Math.min(...p.map(x=>x[1])),
        Math.max(...p.map(x=>x[0])),Math.max(...p.map(x=>x[1]))]}
    }
    if(key==='schedules_runs' && id===window.__split.readError)throw Error('仅甲方的定时任务暂不可读')
    if(key==='boundaries_save'){
      saved[id]={...params.boundary,inputIds:[],createdAt:new Date().toISOString(),boundaryId:'range-'+id}
      sessionStorage.setItem('ranges',JSON.stringify(saved))
      return saved[id]
    }
    if(key==='boundaries_get'){
      if(params.boundaryId!==saved[id]?.boundaryId)throw Error('foreign boundary')
      return saved[id]
    }
    if(key==='boundaries_list')return saved[id]?[saved[id]]:[]
    if(key==='imagery_tasks_list' && ['ui-test-0','ui-test-1'].includes(id)){
      const left=id==='ui-test-0'
      const plan={sourceName:left?'南京路网底图':'马鞍山历史影像',totalTiles:left?21:48,
        planHash:'test-'+id,createdAt:new Date().toISOString(),requiredFreeDiskBytes:1024,decodedRgbaBytes:512,attribution:'test',
        tileGrids:[{pixelWidth:left?1792:2048,pixelHeight:left?768:1536,columns:left?7:8,rows:left?3:6,actualBounds:[108,30,109,31],zoom:12}],spec:{outputDirectory:'example',bounds:[108,30,109,31],zoomLevels:[12],outputFormats:['geoTiff']}}
      return [{recordState:'visible',stored:{planId:'plan-'+id,plan},job:null}]
    }
    if(key==='jobs_events')return []
    if(key==='jobs_get')return jobs.find(j=>j.jobId===params.jobId)??null
    if(key==='jobs_list')return [...jobs]
  }}
}

export async function independentPanes({page,wait,snap,q,btn,show,box,tab,drag,order,select,thread,press,errors}){
  const a='ui-test-0', b='ui-test-1'
  const pane=(owner,kind='conversation')=>q(`[data-geo-pane="${kind}"][data-pane-owner="${owner}"]`)
  const editor=owner=>pane(owner).locator('[data-native-chat-prompt-editor]')
  const content=owner=>editor(owner).evaluate(el=>el.textContent)
  const isLive=async owner=>assert.equal(await pane(owner).getAttribute('aria-hidden'),'false')
  const focus=async owner=>{await editor(owner).click(); await wait(120)}
  const read=owner=>page.evaluate(id=>window.__split.turns[id],owner)
  const finish=(owner,answer)=>page.evaluate(([id,text])=>window.__split.resolved[id](text),[owner,answer])
  const send=async owner=>{await editor(owner).press('Enter');await page.waitForFunction(id=>!!window.__split.turns[id],owner)}
  await page.setViewportSize({width:1440,height:900})
  await page.goto('http://127.0.0.1:1420/?split')
  await q('.orca-workspace:not([inert])').waitFor()
  await editor(a).waitFor()
  await editor(a).fill('甲 甲-725')
  await select(1)
  await editor(b).fill('乙 乙-619')
  await drag(tab(thread(1)),pane(b),.94,.5,'two-thread-drop')
  assert.deepEqual(await order(),[[thread(0)],[thread(1)]])
  await isLive(a);await isLive(b)
  const left=await box(pane(a)),right=await box(pane(b))
  assert.ok(left.x+left.width<=right.x+1 && left.width>=480 && right.width>=480)
  assert.equal(await content(a),'甲 甲-725')
  assert.equal(await content(b),'乙 乙-619')
  // A wider window must not lose one editor when the rail expands.
  const sweep=[960,1004,1006,1050,1079,1080,1081,1130,1200,1219,1220,1221,1440]
  let count=1
  const widthsToCapture=new Set([960,1080,1220])
  for(const width of sweep.concat([...sweep].reverse())){
    await page.setViewportSize({width,height:900});await wait(120)
    const live=(await order()).length
    if(width>960 && count===2 && width>=1006)assert.equal(live,2,'split lost at '+width)
    assert.equal(live,width>=1006?2:1,'visible conversation count at '+width)
    if(widthsToCapture.delete(width))await snap('conversation-'+width)
    if(live===2){
      assert.ok((await box(pane(a))).width>=480 && (await box(pane(b))).width>=480)
      assert.equal(await content(a),'甲 甲-725');assert.equal(await content(b),'乙 乙-619')
    }
    count=live
  }
  await page.setViewportSize({width:1440,height:900});await wait(220)
  await snap('two-drafts')
  await focus(a)
  await show('map')
  await isLive(b)
  await focus(b)
  await show('map')
  assert.deepEqual(await order(),[[thread(0),'map:'+a],[thread(1),'map:'+b]])
  const draw=async (owner,ratio)=>{
    const map=pane(owner,'map')
    await map.getByRole('button',{name:'绘制矩形范围'}).click()
    const r=await box(map.locator('.map-canvas'))
    await page.mouse.move(r.x+r.width*ratio,r.y+r.height*.39)
    await page.mouse.down()
    await page.mouse.move(r.x+r.width*(ratio+.17),r.y+r.height*.54,{steps:14})
    await page.mouse.up()
    await map.getByRole('textbox',{name:'范围名称'}).waitFor()
  }
  await draw(a,.16)
  await draw(b,.58)
  const useRange=async (owner,title)=>{
    const map=pane(owner,'map')
    await map.getByRole('textbox',{name:'范围名称'}).fill(title)
    await map.getByRole('button',{name:'用于对话'}).click()
    await editor(owner).waitFor()
    await pane(owner).getByText(title,{exact:false}).first().waitFor()
  }
  await useRange(b,'乙方选区')
  await useRange(a,'甲方选区')
  const saved=await page.evaluate(()=>window.__split.saved)
  assert.notDeepEqual(saved[a].bounds,saved[b].bounds)
  await snap('two-selected')
  await send(a)
  await send(b)
  const ta=await read(a),tb=await read(b)
  for(const [owner,area] of [[a,'甲方选区'],[b,'乙方选区']]){
    const chip=pane(owner).locator('.message-boundary')
    await chip.waitFor()
    assert.equal(await chip.locator('bdi').innerText(),area)
    assert.equal(await chip.count(),1)
  }
  assert.notEqual(ta.runId,tb.runId)
  assert.match(ta.input,/甲-725/);assert.match(tb.input,/乙-619/)
  assert.match(ta.input,/甲方选区/);assert.match(tb.input,/乙方选区/)
  assert.match(JSON.stringify(ta.history),/南京/);assert.match(JSON.stringify(tb.history),/不同年份的影像/)
  assert.doesNotMatch(JSON.stringify(ta),/乙-619|乙方选区|不同年份的影像/)
  assert.doesNotMatch(JSON.stringify(tb),/甲-725|甲方选区|南京/)
  assert.equal(await btn('停止回复').count(),2)
  const spinner=owner=>q(`[data-conversation-id="${owner}"] .conversation-running-spinner`)
  await Promise.all([a,b].map(owner=>spinner(owner).waitFor({state:'visible',timeout:3000})))
  await editor(a).fill('左侧排队')
  await editor(a).press('Enter')
  await pane(a).locator('.message-queue-item').waitFor()
  assert.equal(await pane(b).locator('.message-queue-item').count(),0)
  await pane(a).locator('.message-queue-item').hover()
  await pane(a).getByRole('button',{name:"待发送消息更多操作"}).click()
  await btn('移除待发送消息').click()
  await editor(a).fill('左保留')
  await editor(b).fill('右保留')
  await snap('two-active')
  await finish(b,'仅回复乙-619。')
  await pane(b).getByText('仅回复乙-619。',{exact:true}).first().waitFor()
  // Rendering the last text can precede the turn's finally block and the sidebar update.
  await spinner(b).waitFor({state:'detached',timeout:3000})
  assert.equal(await spinner(a).count(),1)
  assert.equal(await pane(a).getByRole('button',{name:'加入消息队列',exact:true}).count(),1)
  assert.equal(await pane(b).getByRole('button',{name:'发送消息',exact:true}).count(),1)
  await finish(a,'仅回复甲-725。')
  await pane(a).getByText('仅回复甲-725。',{exact:true}).first().waitFor()
  await spinner(a).waitFor({state:'detached',timeout:3000})
  assert.equal(await btn('停止回复').count(),0)
  assert.equal(await content(a),'左保留');assert.equal(await content(b),'右保留')
  assert.doesNotMatch(await pane(a).innerText(),/仅回复乙/)
  assert.doesNotMatch(await pane(b).innerText(),/仅回复甲/)
  await focus(a)
  await show('tasks')
  await focus(b)
  await show('tasks')
  const inspect=async (owner,yes,no)=>{
    const tasks=pane(owner,'tasks')
    await tasks.getByText(yes,{exact:false}).first().waitFor()
    await tasks.locator('.task-source').getByText(yes,{exact:false}).first().waitFor()
    assert.ok(!(await tasks.innerText()).includes(no))
    assert.doesNotMatch(await tasks.innerText(),/生成计划后，在这里查看/)
    assert.equal(await tasks.getByRole('button',{name:'开始下载'}).count(),1)
    assert.equal(await page.evaluate(()=>window.__testInvokes.some(k=>/^(approvals_grant|jobs_start)/.test(k))),false)
  }
  await inspect(a,'南京路网底图','马鞍山历史影像')
  await inspect(b,'马鞍山历史影像','南京路网底图')
  await page.evaluate(id=>window.__split.jobs.push({
    jobId:'job-'+id,planId:'plan-'+id,state:'paused',approvalId:'test',planHash:'test',version:3,createdAt:new Date().toISOString()
  }),b)
  await pane(b,'tasks').getByRole('button',{name:'刷新任务',exact:true}).click()
  await pane(b,'tasks').locator('.task-queue-state.state-paused').waitFor()
  await pane(a,'tasks').locator('.task-queue-state.state-pending').waitFor()
  await pane(b,'tasks').getByRole('button',{name:'恢复',exact:true}).waitFor()
  assert.equal(await pane(b,'tasks').getByRole('button',{name:'开始下载'}).count(),0)
  assert.equal(await pane(a,'tasks').locator('.task-queue-state.state-paused').count(),0)
  await snap('two-tasks')
  const refresh=owner=>pane(owner,'tasks').getByRole('button',{name:'刷新任务',exact:true}).click()
  const readError=owner=>pane(owner,'tasks').getByText('仅甲方的定时任务暂不可读')
  await page.evaluate(id=>window.__split.readError=id,a)
  await refresh(a)
  await readError(a).waitFor()
  await refresh(b)
  assert.equal(await readError(b).count(),0)
  assert.equal(await readError(a).count(),1)
  await page.evaluate(()=>window.__split.readError=null)
  await refresh(a)
  await readError(a).waitFor({state:'hidden'})
  await tab(thread(0)).click()
  await tab(thread(1)).click()
  await press('Control+Shift+Enter')
  assert.equal((await order()).length,1)
  await press('Control+Shift+Enter')
  await page.setViewportSize({width:980,height:720});await wait(300)
  assert.equal((await order()).length,1)
  await tab(thread(0)).click()
  assert.equal(await content(a),'左保留')
  const checkRangeAlignment=async owner=>{
    const range=await box(pane(owner).locator('.boundary-picker'))
    const input=await box(pane(owner).locator('.geod-prompt-input'))
    assert.ok(Math.abs(range.x-input.x)<2 && Math.abs(range.width-input.width)<2, 'range and prompt should line up')
  }
  await checkRangeAlignment(a)
  for(const kind of ['tasks','map']){
    await tab(kind+':'+a).click()
    await pane(a,kind).waitFor()
    assert.equal((await order()).length,1,kind+' should stay folded at narrow width')
    assert.equal(await editor(b).isVisible(),false)
    if (kind==='tasks') await snap('narrow-owner-task')
    await tab(thread(0)).click()
    await editor(a).waitFor()
    assert.equal(await content(a),'左保留')
  }
  await page.setViewportSize({width:1440,height:900});await wait(300)
  await checkRangeAlignment(a);await checkRangeAlignment(b)
  await isLive(a);await isLive(b)
  assert.equal(await content(b),'右保留')
  const original=await order()
  await page.reload()
  await editor(a).waitFor();await editor(b).waitFor()
  assert.deepEqual(await order(),original)
  await pane(a).getByText('仅回复甲-725。',{exact:true}).first().waitFor()
  await pane(b).getByText('仅回复乙-619。',{exact:true}).first().waitFor()
  assert.doesNotMatch(await pane(a).innerText(),/仅回复乙/)
  assert.doesNotMatch(await pane(b).innerText(),/仅回复甲/)
  await pane(a).getByRole('button',{name:/甲方选区.*已保存/}).waitFor()
  await pane(b).getByRole('button',{name:/乙方选区.*已保存/}).waitFor()
  assert.equal(await pane(b).getByRole('button',{name:/甲方选区/}).count(),0)
  await snap('two-restored')
  // Check that both transcripts follow their own tail, and scrolling one
  // back to read old messages has no effect on the other.
  await q('.app-shell--starting').waitFor({state:'detached'})
  await editor(a).click()
  await page.keyboard.insertText('检查甲方长回复')
  await editor(b).click()
  await page.keyboard.insertText('检查乙方长回复')
  assert.equal(await content(a),'检查甲方长回复')
  assert.equal(await content(b),'检查乙方长回复')
  await send(a);await send(b)
  const long=tag=>Array.from({length:36},(_,i)=>tag+' 的第 '+i+' 段记录。').join('\n\n')
  const viewport=owner=>pane(owner).locator('.agent-messages-viewport')
  const atEnd=owner=>page.waitForFunction(id=>{
    const e=document.querySelector('[data-pane-owner="'+id+'"] .agent-messages-viewport')
    return e && e.scrollHeight>e.clientHeight+200 && e.scrollHeight-e.scrollTop-e.clientHeight<2
  },owner,{timeout:6000})
  await finish(a,long('甲方'))
  await spinner(a).waitFor({state:'detached',timeout:3000})
  await atEnd(a)
  await editor(a).click()
  await wait(360)
  const hostOrder=()=>page.evaluate(()=>Array.from(document.querySelectorAll('[data-geo-pane=conversation][aria-hidden=false]'),p=>p.dataset.paneOwner))
  const beforeFinish=await hostOrder()
  await finish(b,long('乙方'))
  await spinner(b).waitFor({state:'detached',timeout:3000})
  await atEnd(b)
  assert.deepEqual(await hostOrder(),beforeFinish,'recency order must not move live editors in the DOM')
  assert.ok(await editor(a).evaluate(e=>e.contains(document.activeElement)),'the idle editor must retain focus')
  assert.ok(await viewport(a).evaluate(e=>e.scrollHeight-e.scrollTop-e.clientHeight<2),'idle conversation must stay at bottom')
  await editor(b).click()
  await viewport(a).hover();await page.mouse.wheel(0,-460);await wait(400)
  assert.ok(await viewport(a).evaluate(e=>e.scrollHeight-e.scrollTop-e.clientHeight>100))
  await atEnd(b)
  // The right editor still owns the focus. A portal menu on the left
  // must not change the selected action between pointerdown and pointerup.
  await tab(thread(0)).click({button:'right'})
  await page.getByRole('menuitem',{name:'合并所有面板'}).click()
  await wait(250)
  assert.equal((await order()).length,1)
  assert.equal(await btn('还原分屏').count(),0)
  await tab(thread(0)).click()
  await q('[data-conversation-id="ui-test-1"]').click({modifiers:['Shift']})
  await editor(a).waitFor();await editor(b).waitFor()
  assert.deepEqual(await order(),[[thread(0),'map:'+a,'tasks:'+a],[thread(1),'map:'+b,'tasks:'+b]])
  await tab(thread(1)).click({button:'right'})
  await page.getByRole('menuitem',{name:'合并所有面板'}).click()
  await wait(220)
  assert.equal((await order()).length,1)
  await btn('并排新对话').click()
  await page.waitForFunction(()=>document.querySelectorAll('[data-geo-pane=conversation][aria-hidden=false]').length===2)
  const newGroup=(await order())[1]
  assert.strictEqual(newGroup.length,1)
  const fresh=newGroup[0].slice('thread:'.length)
  assert.notEqual(fresh,a);assert.notEqual(fresh,b)
  assert.equal(await content(fresh),'')
  await editor(fresh).fill('新草稿')
  await page.getByRole('button',{name:'并排新对话'}).last().click()
  await wait(360)
  assert.equal(await content(fresh),'新草稿')
  await snap('two-fresh')
  assert.deepEqual(errors,[])
  console.log('Passed: independent editors, map selections, reverse completion, queues, scoped tasks, resize, restoration, fresh split')
}
