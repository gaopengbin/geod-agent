import assert from 'node:assert/strict'

// Fault injection at the existing IPC boundary. The actual application, map,
// dialogs, tab routing and event queues run in Edge without contacting a server.
export async function verifyReadStates({page,show,go,q,btn,snap,wait}){
  await page.addInitScript(()=>{
   const tile=document.createElement("canvas");tile.width=tile.height=256;
   const c=tile.getContext('2d');c.fillStyle='#dfe8eb';c.fillRect(0,0,256,256)
   const img=tile.toDataURL().split(',')[1]
   window.mapLoads=0
   window.tileCase='fail'
   window.testNative=(key,params)=>{
    if(key==='osm_basemap_tile'){
      window.mapLoads++
      if(window.tileCase==='fail'||(window.tileCase==='partial'&&window.mapLoads%3===0))throw new Error('底图读取失败')
      if(window.tileCase==='slow')return new Promise(r=>setTimeout(()=>r(img),14200))
      return img
    }
    if(['sources_list','ai_schedules_list','ai_channels_list','imagery_tasks_list'].includes(key)){
     if(window.fail===key)return new Promise((_,reject)=>setTimeout(()=>reject(Error('暂时无法读取 '+key)),930))
     if(window.saved && key==='sources_list')return [{id:'qa-source',displayName:'测试影像',minZoom:1,maxZoom:20,tileSize:256,scheme:'XYZ',attribution:'Local'}]
    }
    if(key==='jobs_events')return []
   }
  })
  await go('?read-tests')
  for(let [tab,key,root,absent] of [['sources','sources_list','.source-page','.source-list-empty'],['schedules','ai_schedules_list','.schedules-page','.schedules-page-empty'],['models','ai_channels_list','.ai-channels-page','.ai-channel-hosted']]){
   await page.evaluate(k=>window.fail=k,key)
   await show(tab)
   const host=q(root+':visible')
   await host.locator('.read-skeleton').waitFor()
   await snap('qa-skeleton-'+tab,90)
   await host.locator('.read-failure').first().waitFor()
   assert.equal(await host.locator(absent).count(),0,tab)
   await snap('qa-error-'+tab)
   await page.evaluate(()=>window.fail='')
   await host.getByRole('button',{name:'重试'}).first().click()
   await host.locator(absent).waitFor()
   await snap('qa-retry-'+tab)
  }
  await btn('添加渠道').click()
  const name=q('.ai-channel-form input:not([type])').first()
  await name.fill('内存草稿验证')
  await q('.ai-channel-form input[type=password]').fill('test-only-disposable')
  await show('map');await show('models')
  assert.equal(await name.inputValue(),'内存草稿验证')
  assert.equal(await q('.ai-channel-form input[type=password]').inputValue(),'test-only-disposable')
  assert.equal(await page.evaluate(()=>[localStorage,sessionStorage].some(s=>JSON.stringify(s).includes('test-only-disposable'))),false)
  await btn('取消').click()
  await btn('继续编辑').click();await wait(280)
  assert.equal(await name.inputValue(),'内存草稿验证')
  await q('[data-tab-id=models]').press('Delete')
  await btn('放弃更改').click();await wait(350)
  await show('models');await btn('添加渠道').click()
  assert.notEqual(await name.inputValue(),'内存草稿验证')
  await btn('取消').click()
  await show("tasks");await snap("qa-empty-task")
  assert.equal(await q('.task-queue:visible').count(),0)
  assert.equal(await q('.task-empty:visible').innerText(),'当前会话还没有任务')
  await page.evaluate(()=>window.saved=true);await show("sources");await q('.source-row:visible').first().waitFor()
  await show('models');await page.evaluate(()=>window.fail='sources_list');await show('sources')
  await q('.read-failure:visible').first().waitFor()
  assert.equal(await q('.source-row:visible').count(),1)
  assert.equal(await q('.source-row:visible').getByRole('button',{name:'编辑'}).isDisabled(),true)
  await snap("qa-retained-source");console.log('Passed forms and reads')


  await show('map');page.setDefaultTimeout(18000)
  const h=state=>q('.map-health[data-state="'+state+'"]:visible').waitFor()
  const setTiles=async kind=>{await page.evaluate(k=>{window.tileCase=k;window.mapLoads=0},kind);await q('.map-health:visible').getByText("重试").click()}
  await h('offline');await snap("qa-map-offline");console.log('failed tiles',await page.evaluate(()=>window.mapLoads));
  await setTiles('partial');await h('partial');await snap("qa-map-partial")
  await setTiles('slow');await h('loading');await h('slow');await snap('qa-map-slow')
  await setTiles('ready');await page.waitForFunction(()=>window.mapLoads>=6);await wait(650);assert.ok(await page.evaluate(()=>window.mapLoads>2));assert.equal(await q('.map-health:visible').count(),0);
  await q('.map-attribution:visible').waitFor();await snap('qa-map-restored')
  console.log("Map verified")
}
