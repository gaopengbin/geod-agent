import {pathToFileURL} from 'node:url'
import {mkdirSync,existsSync} from 'node:fs'
import {independentPanes, installSplitFixture} from './orca-independent-panes.mjs'
import {verifyUtilities} from './orca-utilities.mjs'
import {verifyResults} from './orca-result-states.mjs'
import {verifyReadStates} from './orca-read-states.mjs'
import {verifyTitlebar} from './orca-titlebar.mjs'
import {verifySlash} from './orca-slash-commands.mjs'
import {verifyManagement} from './orca-management.mjs'
import {verifySurfaces} from './orca-surfaces.mjs'
import {verifyStartup} from './startup-splash-ui.mjs'
import {submitComposer} from './native-composer.mjs'
import {join,resolve,sep} from 'node:path'
import assert from 'node:assert/strict'
// Exercise built React code in a fresh browser. No network or native process.
const {chromium}=await import(process.argv[2]?pathToFileURL(process.argv[2]).href:'playwright')
const out=resolve(process.env.GEOD_ORCA_EVIDENCE??'../../artifacts/orca')
const taskOnly=process.argv.includes('--tasks-only')
mkdirSync(out, {recursive:true})
const browser=await chromium.launch({channel:process.env.GEOD_TEST_CHANNEL??(process.platform==='win32'?'msedge':undefined),headless:true,args:['--no-proxy-server']})
const page=await browser.newPage({serviceWorkers:'block',locale:'zh-CN',viewport:{width:1440,height:900}})
const errors=[]
page.on('pageerror',e=>{errors.push(e.message);console.log('pageerror',String(e.stack).slice(0,520))})
page.on('console',m=>{if(m.type()==='error'||m.type()==='warning')console.log(m.type(),m.text().slice(0,370))})
await page.route(/^https?:\/\/(?!127\.0\.0\.1:1420\/)/,route=>route.abort())
page.on('requestfailed',r=>{if(r.url().startsWith('http://127'))console.log('failed',r.url().slice(0,130))})
page.setDefaultTimeout(10000)
const wait=ms=>page.waitForTimeout(ms)
const snap=async (name,subject=page)=>{
  const delay=typeof subject==='number'?subject:300
  const target=typeof subject==='number'?page:subject
  await wait(delay)
  await target.screenshot({path:join(out,name+'.png')})
}
const q=s=>page.locator(s)
const btn=name=>page.getByRole('button',{name,exact:true})
const show=async tab=>{
 const item=q('[data-app-rail-item="'+tab+'"]:visible')
 if(!await item.count())await btn('更多应用').click()
 await item.first().click();await wait(250)
}


const dist=resolve('dist')
await page.route('http://127.0.0.1:1420/**',async r=>{
 const url=new URL(r.request().url())
 const p=resolve(dist,'.'+decodeURIComponent(url.pathname==='/'?'/index.html':url.pathname))
 if(!p.startsWith(dist+sep)||!existsSync(p))return r.fulfill({status:404,body:'missing'})
 return r.fulfill({path:p})
})

try {
  await page.addInitScript(()=>{
   window.isTauri=true
   const calls=window.__testInvokes=[]
   const auth={state:'connected',userId:location.search.includes('surfaces')?'isolated-surfaces':location.search.includes('slash')?(location.search.includes('split')?'isolated-slash-split':'isolated-slash'):location.search.includes('titlebar')?'isolated-titlebar':location.search.includes('split')?'independent-panes':location.search.includes('long')?'isolated-long-test':'isolated-ui-test',error:null}
   const workspace={directory:'G:\\GeoD\\示例工作区',permission:'confirmEach',defaultDirectory:'G:\\GeoD\\示例工作区'}
   const replies={
    auth_status:auth,account_profile:{accountId:auth.userId,email:'orca@example.test',nickname:'GeoD',avatar:null,avatarDataUrl:null},
    workspace_set:workspace,workspace_get:workspace,workspace_default:workspace,ai_channels_list:{channels:[],sponsors:[],usage:[],default:{channelId:'hosted',modelId:'hosted'}},
    jobs_list:[],jobs_active:[],sources_list:[],agent_status:auth,
    agent_payment_snapshot:{status:{billingMode:'prepaid',products:[]},wallet:null},
    codex_available:{available:true,requiredVersion:'0.159.2',development:true},agent_usage:null,desktop_settings_get:{checkUpdates:false},ai_model_selection:{channelId:'hosted',modelId:'hosted'},
    extensions_list:{connectors:[],skills:[]},ai_schedules_list:{schedules:[]},schedules_runs:[],desktop_runtime_capabilities:{version:'ui-test',exportCrs:true,conversationOutputCrs:true,exportOptions:['targetCrs','resampling']},ai_sponsors_refresh:{sponsors:[],channels:[],usage:[],default:{channelId:'hosted',modelId:'hosted'}},
   }
   window.__TAURI_INTERNALS__={metadata:{currentWindow:{label:'main'},currentWebview:{label:'main',windowLabel:'main'}},
   convertFileSrc:p=>p, transformCallback:()=>1, unregisterCallback:()=>{}, invoke:async (key,params)=>{
   calls.push(key)
   if(window.testNative){const result=window.testNative(key,params);if(result!==undefined)return result}
   if(window.__split){const result=window.__split.call(key,params);if(result!==undefined)return result}
   if(key==='codex_turn'){
     window.__turnInput=params.input
     return new Promise(resolve=>{window.__finishTurn=()=>resolve({status:'completed',text:'模拟对话已完成。',durationMs:700})})
   }
   if(key in replies)return replies[key]
   if(key.startsWith('plugin:'))return 1
   if(key.endsWith('list')||key.endsWith('history'))return []
   return {}
   }}
   window.__TAURI_EVENT_PLUGIN_INTERNALS__={unregisterListener(){}}

  const previews=[
   ['南京 · 跨省路网与兴趣点','下载南京和马鞍山的道路及 POI，合并到一个 GeoPackage。','可以。请先确认范围是两个城市的全部行政区，还是只要交界附近的区域？我会按范围选择数据包，保留道路和兴趣点两个图层。'],
   ['历史影像对比','查看同一区域不同年份的影像','请先在地图中框选一个范围。'],
   ['矢量格式转换','把工作区里的地块边界导出为 GeoJSON。','选择文件后就可以检查坐标系。']
  ]
  if(location.search.includes('titlebar')) {
   const titles=['北区 · Wayback 2025','任务 · 北区 · Wayback','南区 · Wayback 2024','地图 · 南区','北区影像 · Wayback 2022']
   previews.splice(0,previews.length,...titles.map(title=>[title,'请核对之前的计划。','已核对，未启动下载。']))
  }
  if(location.search.includes('surfaces'))previews[0][1]+='\n已附加边界：南京—马鞍山交界 · 1 个面'
  if(location.search.includes('slash') && !location.search.includes('split')) {
   previews[0][2]+='\n'+'较早的路网分析记录。'.repeat(96)
  }
  if(location.search.includes('long')) {
   previews[0][1]=(previews[0][1]+'\n').repeat(45)
   previews[0][2]=(previews[0][2]+'\n\n').repeat(52)
  }
  if(!localStorage.getItem('seeded-'+auth.userId)){
   localStorage.setItem('seeded-'+auth.userId,'true')
  localStorage.setItem("geod-agent-conversations-0.1:account:"+auth.userId,JSON.stringify(previews.map(([title,prompt,answer],index)=>({
     conversationId:(location.search.includes('long')?'long-test-':'ui-test-')+index,title,workspaceDirectory:workspace.directory,planIds:[],
     updatedAt:new Date(Date.now()-index*140000).toISOString(),
     messages:[{role:'user',content:prompt},{role:'assistant',content:answer}],
     display:[{id:'me-'+index,role:'user',content:prompt},{id:'bot-'+index,role:'assistant',content:answer}]
   }))))
   localStorage.setItem('geod-agent-theme',location.search.includes('style=light')?'light':'dark')
  }
  })
  await page.addInitScript(installSplitFixture)
  await page.goto("http://127.0.0.1:1420/",{waitUntil:"domcontentloaded"})
  await q('[data-native-chat-prompt-editor][contenteditable=true]').waitFor()
  await q('.orca-workspace:not([inert])').waitFor()
  await wait(200)
  const tab=(id)=>q('[data-tab-id="'+(['map','tasks'].includes(id)?id+':ui-test-0':id)+'"]')
  const pane=id=>q('[data-geo-pane="'+id+'"]')
  const box=async el=>{const b=await el.boundingBox();if(!b)throw new Error('element hidden: '+el.toString());return b}
  const drag=async (source,into,x=.5,y=.5,preview)=>{
   const a=await box(source),b=await box(into)
   const from={x:a.x+Math.min(.35*a.width,25),y:a.y+a.height/2}
   await page.mouse.move(from.x,from.y)
   await page.mouse.down()
   await page.mouse.move(from.x+8,from.y+2,{steps:3})
   await wait(100)
   await page.mouse.move(b.x+x*b.width,b.y+y*b.height,{steps:22})
   await wait(160)
   if(preview)await snap(preview)
   await page.mouse.up()
   await wait(200)
  }
  const order=()=>q('[role=tablist][data-tab-strip-scroller]').evaluateAll(roots=>roots.map(r=>Array.from(r.querySelectorAll('[data-tab-id]'),e=>e.dataset.tabId)))
  const editor=q('[data-native-chat-prompt-editor]')
  const saved=()=>page.evaluate(()=>Object.fromEntries(Object.entries(localStorage).filter(([k])=>k.includes('geod-dock')).map(([k,v])=>[k,JSON.parse(v)])))

  const text=()=>editor.evaluate(el=>[...el.querySelectorAll('p')].map(p=>p.textContent).join('\n'))
  const select=async id=>{await q('[data-conversation-id="ui-test-'+id+'"]').click();await wait(200)}
  const thread=id=>'thread:ui-test-'+id
  const press=async key=>{await page.keyboard.press(key);await wait(160)}
  const pick=async label=>{
   await press('Control+Shift+p')
   await q('[cmdk-input]').fill(label)
   await press('Enter')
   await q('[cmdk-input]').waitFor({state:'hidden'})
  }
  const point={position:{x:22,y:14}}

  const go=async suffix=>{
    await page.evaluate(()=>{ localStorage.clear(); sessionStorage.clear() })
    await page.goto('http://127.0.0.1:1420/'+suffix)
    await q('[data-native-chat-prompt-editor]:visible').first().waitFor()
    await wait(250)
  }

  const titlebarOnly=process.argv.includes('--titlebar-only')
  const startupOnly=process.argv.includes('--startup-only')
  const slashOnly=process.argv.includes('--slash-only')
  const surfaceOnly=process.argv.includes('--surface-only')
  const managementOnly=process.argv.includes('--management-only')
  const focusedRun=titlebarOnly||startupOnly||slashOnly||surfaceOnly||managementOnly
  const fullRun=!taskOnly&&!process.argv.includes('--split-only')&&!process.argv.includes('--utility-only')&&!focusedRun
  if(fullRun){
  assert.deepEqual(await order(),[[thread(0)]])
  await q('.agent-messages-viewport').hover()
  await page.mouse.wheel(0,-1000)
  await wait(180)
  assert.equal(await q('[data-native-chat-jump-latest]').getAttribute('data-shown'),'false')
  await editor.fill('第一份草稿')
  await select(1)
  assert.equal(await text(),'')
  await editor.fill('第二份草稿')
  await select(2)
  await editor.fill('第三份草稿')
  assert.deepEqual(await order(),[[thread(0),thread(1),thread(2)]])
  await snap('tabs-dark')
  await btn('后退').click()
  await wait(140)
  assert.equal(await text(),'第二份草稿')
  await btn('前进').click()
  await wait(140)
  assert.equal(await text(),'第三份草稿')
  await tab(thread(0)).click(point)
  await wait(160)
  assert.equal(await text(),'第一份草稿')
  await drag(tab(thread(2)),tab(thread(0)),.15,.55)
  assert.deepEqual(await order(),[[thread(2),thread(0),thread(1)]])
  await tab(thread(1)).click({button:'middle'})
  await wait(140)
  await press('Control+w')
  assert.deepEqual(await order(),[[thread(2)]])
  assert.equal(await text(),'第三份草稿')
  await select(0)
  assert.equal(await text(),'第一份草稿')
  await tab(thread(2)).click({button:'middle'})
  await wait(180)
  await editor.fill('')
  assert.equal(await text(),'','a fresh focus must preserve the selection used to replace a restored draft')

  await show('map')
  const mapHost=await pane('map').elementHandle()
  const editorHost=await editor.elementHandle()
  await show('tasks')
  assert.deepEqual(await order(),[[thread(0)],['map:ui-test-0','tasks:ui-test-0']])
  await drag(tab('tasks'),pane('conversation'),.55,.65)
  assert.deepEqual(await order(),[[thread(0),'tasks:ui-test-0'],['map:ui-test-0']])
  await drag(tab('tasks'),pane('map'),.5,.92)
  assert.deepEqual(await order(),[[thread(0)],['map:ui-test-0'],['tasks:ui-test-0']])
  assert.ok((await box(pane('tasks'))).y>(await box(pane('map'))).y)
  await q('.geo-pane-group:not([data-edge-top]) .dock-drag-space').click()
  assert.deepEqual(await page.evaluate(()=>window.__testInvokes.filter(key=>key==='plugin:window|start_dragging')),[])
  await drag(tab('tasks'),pane('map'),.5,.5)
  assert.deepEqual(await order(),[[thread(0)],['map:ui-test-0','tasks:ui-test-0']])
  await drag(q('.tab-group-split-resize-handle').first(),pane('conversation'),.05,.5)
  assert.ok((await box(pane('conversation'))).width>=480)
  await drag(q('.geo-sidebar-seam'),pane('conversation'),.21,.5)
  await press('Control+b')
  assert.equal((await box(pane('conversation'))).x,45)
  await press('Control+b')
  await q('.geo-sidebar-seam').dblclick()
  await wait(180)
  assert.equal((await box(pane('conversation'))).x,259)
  await snap('task-split')
  await tab(thread(0)).click({button:'right',...point})
  await page.getByRole('menuitem',{name:'最大化面板'}).click()
  await wait(150)
  assert.equal((await order()).length,1)
  await press('Escape')
  assert.equal((await order()).length,2)
  await tab('map').click(point)
  assert.ok(await mapHost.evaluate(el=>el.isConnected && !!el.getClientRects().length))
  assert.ok(await editorHost.evaluate(el=>el.isConnected))
  await tab('tasks').click(point)
  for (const id of ['sources','models','schedules','extensions']) {
   await show(id)
   await pane(id).waitFor()
   assert.ok(await pane(id).evaluate(el=>el.scrollWidth<=el.clientWidth+1))
  }
  await show('conversation')
  const wideState=await saved()
  await page.setViewportSize({width:960,height:660})
  await wait(270)
  assert.equal((await order()).length,1)
  assert.deepEqual(await saved(),wideState)
  await snap('narrow-dock')
  await press('Control+Shift+p')
  await q('[cmdk-input]').waitFor()
  await snap('command-palette')
  await press('Escape')
  await page.setViewportSize({width:1440,height:900})
  await wait(270)
  assert.equal((await order()).length,2)
  assert.deepEqual(await saved(),wideState)
  await tab('tasks').click(point)
  await editor.click()
  await press('Control+k')
  await page.getByRole('dialog').filter({hasText:'会话历史'}).waitFor()
  await press('Escape')
  await wait(150)
  await btn('添加附件或数据范围').click()
  await page.getByRole('dialog').filter({hasText:'添加图片'}).waitFor()
  await press('Escape')
  await wait(200)
  await q('.prompt-input-model-trigger').click()
  await page.getByRole('option').filter({hasText:'模型与渠道'}).first().waitFor()
  await press('Escape')
  await wait(200)

  await editor.click()
  await page.keyboard.insertText('第一行')
  await press('Shift+Enter')
  await page.keyboard.insertText('第二行')
  await press('Alt+Enter')
  await page.keyboard.insertText('第三行')
  const multiline='第一行\n第二行\n第三行'
  assert.equal(await text(),multiline)
  await editor.evaluate(el=>{
   const enter=()=>el.dispatchEvent(new KeyboardEvent('keydown',{key:'Enter',isComposing:true,keyCode:229,bubbles:true,cancelable:true}))
   el.dispatchEvent(new CompositionEvent('compositionstart',{bubbles:true,data:''}))
   enter()
   el.dispatchEvent(new CompositionEvent('compositionend',{bubbles:true,data:''}))
  })
  await wait(160)
  await editor.evaluate(el=>el.dispatchEvent(new KeyboardEvent('keydown',{key:'Enter',keyCode:229,bubbles:true,cancelable:true})))
  await wait(180)
  assert.equal(await text(),multiline)
  assert.equal(await page.evaluate(()=>window.__testInvokes.includes('codex_turn')),false)
  await press('Control+Shift+Enter')
  assert.equal((await order()).length,1)
  assert.equal(await text(),multiline)
  await press('Escape')
  assert.equal((await order()).length,2)
  await editor.evaluate(el=>{
   const data=new DataTransfer()
   data.setData('text/plain','<b>文本</b>\r\n粘贴')
   data.setData('text/html','<b>文本</b><br>粘贴')
   el.dispatchEvent(new ClipboardEvent('paste',{clipboardData:data,bubbles:true,cancelable:true}))
  })
  await wait(140)
  assert.equal(await text(),multiline+'<b>文本</b>\n粘贴')
  assert.equal(await editor.locator('b').count(),0)
  await editor.fill('')
  await wait(140)
  await submitComposer(code=>page.evaluate(code),'帮我看一下这个范围。')
  await page.waitForFunction(()=>!!window.__finishTurn)
  assert.ok(await page.evaluate(()=>window.__turnInput.includes('帮我看一下这个范围。')))
  await btn('停止回复').waitFor()
  assert.equal(await q('.message-queue').count(),0)
  await editor.fill('只保留河流和道路')
  await editor.press('Enter')
  await q('.message-queue-item').hover()
  await btn('待发送消息更多操作').click()
  await btn('编辑消息').click()
  await page.getByLabel('编辑待发送消息',{exact:true}).fill('只保留道路')
  await btn('保存修改').click()
  await btn('立即发送：只保留道路').waitFor()
  await q('.message-queue-item').hover()
  await snap('queued-message')
  await btn('待发送消息更多操作').click()
  await btn('移除待发送消息').click()
  await q('.message-queue-entry').waitFor({state:'detached'})
  await page.evaluate(()=>window.__finishTurn())
  await page.getByText('模拟对话已完成。',{exact:true}).first().waitFor()
  assert.equal(await page.evaluate(()=>window.__testInvokes.filter(k=>k==='codex_turn').length),1)
  await pick('合并所有面板')
  assert.equal((await order()).length,1)
  await pick('切换浅色模式')
  await show('conversation')
  assert.equal(await q('html').getAttribute('data-theme'),'light')
  const previous=await order()
  await page.reload()
  await editor.waitFor()
  await q('.orca-workspace:not([inert])').waitFor()
  assert.deepEqual(await order(),previous)
  assert.equal(await q('html').getAttribute('data-theme'),'light')
  await snap('tabs-light')

  await page.goto('http://127.0.0.1:1420/?long')
  await q('.orca-workspace:not([inert])').waitFor()
  const viewport=q('.agent-messages-viewport')
  await viewport.hover()
  await wait(640)
  await page.mouse.wheel(0,-20000)
  await wait(300)
  const latest=q('[data-native-chat-jump-latest]')
  assert.equal(await latest.getAttribute('data-shown'),'true')
  await btn('展开完整消息').click()
  await btn('收起').waitFor()
  await latest.click()
  await wait(750)
  assert.ok(await viewport.evaluate(el=>el.scrollHeight-el.scrollTop-el.clientHeight<4))
  assert.deepEqual(errors,[])
  console.log('Passed: dock, tabs, compact layout, dialogs, editor, simulated turn/queue, restore, history scroll')
  }
  if(!focusedRun&&!taskOnly&&!process.argv.includes('--utility-only'))await independentPanes({page,wait,snap,q,btn,show,box,tab,drag,order,select,thread,press,errors})
  if(!focusedRun&&!process.argv.includes('--split-only')){
    if(!process.argv.includes('--utility-only')){
      if(!taskOnly)await verifyReadStates({page,show,go,q,btn,snap,wait})
      await verifyResults({page,show,go,q,btn,snap,wait})
    }
    if(!taskOnly)await verifyUtilities({page,show,go,q,btn,snap,wait,press})
    assert.deepEqual(errors,[])
  }
  if(titlebarOnly||fullRun){
    await verifyTitlebar({page,go,wait,snap,q,btn,select,tab,thread,order,box,show})
    assert.deepEqual(errors,[])
  }
  if(slashOnly||fullRun){
    await verifySlash({page,wait,snap,q,press,go,select,drag,tab,thread,order,errors})
    assert.deepEqual(errors,[])
  }
  if(surfaceOnly||fullRun){
    await verifySurfaces({page,go,snap,wait,q,btn,press,show,pane,box,errors})
  }
  if(managementOnly||fullRun){
    await verifyManagement({page,go,q,btn,show,wait,press,snap,errors})
    await page.setViewportSize({width:1440,height:900})
  }
  if(startupOnly||fullRun){
    await verifyStartup({page,q,snap})
    assert.deepEqual(errors,[])
  }
} catch (error) {
  await snap("ui-failure").catch(()=>{})
  throw error
} finally {
  await browser.close()
}
