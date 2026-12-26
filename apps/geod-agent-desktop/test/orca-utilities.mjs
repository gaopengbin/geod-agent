import assert from 'node:assert/strict'

// Keep the native bridge isolated. No account preference or payment is changed.
export async function verifyUtilities({page,go,q,btn,snap,wait,press,show}){
  await page.setViewportSize({width:960,height:660})
  await page.addInitScript(()=>{
    if(!location.search.includes('utility'))return
    let down=true,activity=false
    window.testNative=(key,params)=>{
     if(key==='desktop_settings_get')return {development:true,version:'0.2.x',autostart:false,updateConfigured:false}
     if(key==='download_telemetry_status')return {enabled:down,diagnosticsEnabled:down,reason:down?'reported':'consent_disabled',queuedEvents:0}
     if(key==='agent_activity_status')return {enabled:activity}
     if(key==='download_telemetry_set'){down=params.enabled;return true}
     if(key==='agent_activity_set'){activity=params.enabled;return true}
     if(key==='network_get')return {settings:{mode:'auto',manualUrl:null},effectiveProxy:'http://127.0.0.1:1234',source:'系统代理'}
     if(key==='network_test')return {effectiveProxy:'http://127.0.0.1:1234',source:'系统代理',elapsedMs:72}
     if(key==='cache_inventory')return {directory:'G:/test/GeoD Agent Cache',activeJobs:[],inventory:{totalBytes:23344222,unreadableEntries:0,jobCaches:[],sharedCaches:[]}}
     if(key==='background_status')return {running:true,activeDownloads:1,activeCommands:0,activeAiTurns:1}
     if(key==='agent_memory_list')return {entries:[{id:'m',scope:'workspace',title:'范围偏好',content:'默认使用北京时间',enabled:true}],total:1,nextOffset:null}
    }

  })
  await go('?utility')
  const acct=btn('账号与设置'), menu=q('.conversation-account-menu:visible')
  await acct.click()
  await snap('account-mini')
  const size=await menu.evaluate(e=>[e.scrollHeight,e.clientHeight])
  assert.ok(size[0]<=size[1]+1,JSON.stringify(size))
  await menu.locator('.account-privacy').click()
  await snap('privacy')
  let switches=q('.desktop-settings-dialog [role=switch]')
  assert.equal(await switches.count(),2)
  const statuses=()=>switches.evaluateAll(els=>els.map(el=>el.getAttribute('aria-checked')))
  assert.deepEqual(await statuses(),['false','true'])
  await switches.first().click()
  await wait(150)
  assert.deepEqual(await statuses(),['true','true'])
  await switches.last().click()
  await wait(150)
  assert.deepEqual(await statuses(),['true','false'])
  let nav=q('.desktop-settings-nav')
  const setting=async name=>{await nav.getByRole('button',{name,exact:true}).click();await wait(260)}
  await setting('常规');await snap('app-directory')
  assert.equal(await q('.desktop-update-state p').count(),1,'only one development update status')
  await setting('偏好与记忆');await snap('app-memory')
  await setting('网络与代理');await btn('测试连接').click();await snap('app-network')
  assert.ok((await q('.network-dialog').innerText()).includes('仅测试边界服务'))
  assert.equal(await page.evaluate(()=>window.__testInvokes.filter(k=>k==='network_set').length),0)
  await press('Escape');await setting('下载缓存');await snap('app-storage')
  await press('Escape');await setting('后台运行');await snap('app-server')
  assert.ok(await btn('退出后台').isDisabled())
  assert.equal(await q('.network-dialog .field-hint:visible').count(),1)
  assert.ok(await q('.dialog-backdrop:visible').evaluate(el=>{
    const rect=el.getBoundingClientRect()
    return rect.width>=innerWidth && rect.height>=innerHeight && getComputedStyle(el).backgroundColor!=='rgba(0, 0, 0, 0)'
  }), 'background status must dim the workspace')
  await press('Escape');await setting('语言');await snap('app-language')
  await press('Escape');await press('Escape')
  await acct.focus();await press('ArrowDown');await wait(250)
  for(let i=0;i<8;i++){
   if(await q('.account-menu-logout:focus').count())break
   await page.keyboard.press('Tab')
  }
  assert.equal(await q('.account-menu-logout:focus').count(),1)
  await press('Escape')
  await press('Control+Shift+p')
  await q('.dock-palette input').fill('下载缓存')
  await press('Enter')
  await q('.cache-manager').waitFor()
  await press('Escape')
  await go('?utility&motion')
  // The composer exists under the startup layer before it can receive keyboard input.
  await q('.orca-workspace:not([inert]) [data-native-chat-prompt-editor][contenteditable=true]:visible').first().waitFor()
  const editor=q('[data-native-chat-prompt-editor]:visible').first()
  const sample=async function(label){
   await wait(340)
   const animator=await page.evaluate(()=>document.getAnimations().filter(a=>a.effect?.getTiming().iterations===Infinity).map(a=>{let target=a.effect?.target;return {name:a.animationName||'WA',state:a.playState,target:String(target?.getAttribute?.('class')||target?.tagName).slice(0,70),hidden:!!target?.closest?.('[aria-hidden=true][data-geo-pane]')}}))

   console.log(label,animator.map(a=>[a.name,a.state,a.target,a.hidden]))
   return animator.filter(a=>a.state==='running')
  }
  let samples={}
  samples.idle=await sample('idle')
  await page.evaluate(()=>window.testNative=(key,p)=>{
   if(key==='codex_turn'){return new Promise(resolve=>window.finishMotion=()=>resolve({status:'interrupted',text:'',durationMs:5400}))}
   if(key==='codex_command'){window.finishMotion?.();return true}
  })
  await editor.focus()
  await page.keyboard.insertText('查看这块区域的道路及河流')
  assert.equal(await editor.textContent(),'查看这块区域的道路及河流')
  await editor.press('Enter')
  await btn('停止回复').waitFor()
  samples.run=await sample('running')
  await snap('animation-run')
  await editor.fill('只保留河流')
  await editor.press('Enter')
  await q('.message-queue-item').waitFor()
  samples.queued=await sample('queued')
  await snap('animation-queue')
  await page.evaluate(()=>{Object.defineProperty(document,'hidden',{value:true,configurable:true});document.dispatchEvent(new Event('visibilitychange'))})
  samples.hidden=await sample('hidden')
  await page.evaluate(()=>{delete document.hidden;document.dispatchEvent(new Event('visibilitychange'))})
  samples.returned=await sample('back')
  await page.emulateMedia({reducedMotion:'reduce'})
  samples.reduced=await sample('reduced')
  await snap('animation-reduced')
  await page.emulateMedia({reducedMotion:'no-preference'})
  await show('models')
  samples.other=await sample('models')
  await show('conversation')
  await q('.message-queue-item').hover()
  await btn('待发送消息更多操作').click()
  await btn('移除待发送消息').click()
  await btn('停止回复').click()
  await page.evaluate(()=>window.finishMotion?.())
  await q('.agent-turn-stopped').first().waitFor()
  assert.equal(await q('.composer-stopping-icon:visible').count(),0)
  samples.stopped=await sample('stopped')
  await snap('animation-stop')
  assert.equal(samples.stopped.length,0)
  assert.equal(samples.reduced.length,0)
  assert.equal(samples.hidden.length,0)
  assert.equal(samples.idle.length,0)
  assert.equal(samples.other.filter(a=>a.hidden).length,0)
  assert.equal(await q('.agent-turn-outcome').count(),0)
  console.log('Passed active, queued, hidden, reduced and stopped animation states')
}
