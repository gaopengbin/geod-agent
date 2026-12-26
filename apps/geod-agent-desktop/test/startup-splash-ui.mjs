import assert from 'node:assert/strict'

// Use the built HTML and its complete stylesheet. Hold only the app module
// so we can inspect the first frame before any React code has executed.
export async function verifyStartup({page,q,snap}){
  const entry=/\/assets\/index-[^/]+\.js$/
  const boot=q('#geod-startup-boot')
  const calls=()=>page.evaluate(()=>window.__testInvokes)
  await page.addInitScript(()=>{
    const params=new URLSearchParams(location.search)
    localStorage.setItem('geod-agent-theme',params.get('style'))
    localStorage.setItem('geod-agent-language-v1',JSON.stringify({language:params.get('lang')}))
    if(params.has('login'))window.testNative=key=>{
      if(key==='auth_status')return {state:'disconnected',userId:null,error:null}
    }
    if(params.has('recovery'))indexedDB.open=()=>{throw new Error('Isolated local record error')}
  })
  for(const [target,theme,width,height,reduced,lang] of [
    ['workspace','light',960,660,false,'zh-CN'],
    ['login','dark',1440,900,false,'en'],
    ['recovery','dark',960,440,true,'zh-CN'],
    ['workspace','light',390,760,true,'en'],
  ]){
    await page.setViewportSize({width,height})
    await page.emulateMedia({colorScheme:theme==='light'?'dark':'light',reducedMotion:reduced?'reduce':'no-preference'})
    let first
    // A pending module request also blocks document.fonts.ready in WebView2.
    // Defer execution instead, so the boot frame can settle before the real import.
    await page.route(entry,route=>route.fulfill({
      contentType:'text/javascript',
      body:'window.__startWorkspace=()=>import('+JSON.stringify(route.request().url()+'?start')+')',
    }))
    const key='startup-'+target+'-'+width
    try {
      await page.goto('http://127.0.0.1:1420/?'+target+'&style='+theme+'&lang='+lang,{waitUntil:'commit'})
      await boot.waitFor()
      await page.waitForFunction(()=>window.__GEOD_STARTUP__?.startedAt>0)
      await page.waitForFunction(()=>typeof window.__startWorkspace==='function')
      await page.evaluate(()=>document.fonts.ready)
      first=await boot.evaluate(el=>{
        const mark=el.querySelector('.startup-wordmark').getBoundingClientRect()
        const logo=el.querySelector('.startup-sign svg')
        const css=getComputedStyle(el.querySelector('.startup-splash'))
        return {
          theme:document.documentElement.dataset.theme,scheme:document.documentElement.style.colorScheme,
          bg:css.backgroundColor,
          brand:el.querySelector('.startup-name').textContent,
          mark:logo.getAttribute('viewBox'),
          glint:getComputedStyle(logo.querySelector('.geod-glint')).opacity,
          bar:getComputedStyle(logo.querySelector('.geod-bar')).opacity,
          favicon:document.querySelector('link[rel=icon]').href,
          status:el.querySelector('[role=status]').getAttribute('aria-label'),
          motion:el.getAnimations({subtree:true}).length,
          fits:mark.left>=0&&mark.right<=innerWidth&&mark.top>38&&mark.bottom<innerHeight&&document.documentElement.scrollWidth<=innerWidth,
          size:[innerWidth,innerHeight],root:document.getElementById('root').childElementCount
        }
      })
      assert.deepEqual(first.size,[width,height])
      assert.equal(first.root,0)
      assert.equal(first.theme,theme)
      assert.equal(first.scheme,theme)
      assert.equal(first.bg,theme==='light'?'rgb(250, 250, 250)':'rgb(22, 22, 22)')
      assert.equal(first.status,lang==='en'?'Starting GeoD Agent':'正在启动 GeoD Agent')
      assert.equal(first.fits,true)
      assert.equal(first.motion===0,reduced)
      assert.deepEqual(await calls(),['desktop_boot_ready'])
      assert.equal(first.brand,'GeoD Agent')
      assert.equal(first.mark,'0 0 128 128')
      if(reduced){
        assert.equal(first.glint,'0')
        assert.equal(first.bar,'1')
      }else{
        const at=ms=>boot.evaluate((el,t)=>{
          for(const a of el.getAnimations({subtree:true})){a.pause();a.currentTime=t}
          const body=el.querySelector('.geod-body'),bar=el.querySelector('.geod-bar')
          const shine=el.querySelector('.geod-glint')
          return {
            opacity:Number(getComputedStyle(bar).opacity),
            body:Number(getComputedStyle(body).opacity),
            glint:Number(getComputedStyle(shine).opacity),
            x:bar.getBoundingClientRect().x,
          }
        },ms)
        const start=await at(0),middle=await at(705)
        await snap(key+'-drawing',0)
        const end=await at(1650)
        assert.ok(start.body>0 && start.opacity===0)
        assert.ok(start.x>end.x+10 && middle.opacity>0 && middle.glint>0)
        assert.deepEqual([end.body,end.opacity,end.glint],[1,1,0])
      }
      await snap(key,0)
      if(target==='login'){
        const bar=boot.locator('.startup-boot-titlebar')
        await bar.dblclick({position:{x:100,y:20}})
        for(const action of ['minimize','toggle_maximize','close'])await bar.locator('[data-boot-window="'+action+'"]').click()
        assert.deepEqual((await calls()).slice(1),['start_dragging','toggle_maximize','minimize','toggle_maximize','close'].map(a=>'plugin:window|'+a))
      }
    } finally {
      await page.unroute(entry)
    }
    await page.evaluate(()=>window.__startWorkspace())
    await boot.waitFor({state:'detached'})
    const destination=target==='login'?'.login-screen:not([inert])':target==='recovery'?'.local-state-recovery[role=alert]':'.orca-workspace:not([inert])'
    await q(destination).waitFor()
    await page.evaluate(()=>document.fonts.ready)
    if(target!=='recovery'){
      const logo=q(target==='login'?'.login-symbol':'.brand img').first()
      const actual=await logo.evaluate(async image=>{
        await image.decode()
        return {url:image.currentSrc,width:getComputedStyle(image).width}
      })
      if(target==='workspace'){
        assert.equal(actual.width,'24px')
        assert.equal(actual.url,first.favicon)
      }else{
        assert.equal(actual.width,'56px')
        assert.notEqual(actual.url,first.favicon)
      }
      const loads=await page.evaluate(url=>performance.getEntriesByName(url).length,actual.url)
      assert.equal(loads,actual.url.startsWith('data:')?0:1)
    }
    assert.equal(await q('.startup-splash').count(),0)
    assert.equal(await page.evaluate(()=>document.documentElement.dataset.theme),theme)
    assert.equal((await calls()).filter(k=>k==='desktop_boot_ready').length,1)
    assert.equal((await calls()).filter(k=>k==='auth_begin').length,0)
    console.log('Passed',key,theme,lang,reduced?'static':'animated')
  }
}
