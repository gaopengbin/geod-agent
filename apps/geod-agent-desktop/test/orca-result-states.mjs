import assert from 'node:assert/strict'

// Local IPC fixtures exercise the assembled UI, never the account or a real download.
export async function verifyResults({page,show,go,q,btn,snap,wait}){
  await page.setViewportSize({width:1060,height:705})
  await page.addInitScript(()=>{
    if(!location.search.includes('fixtureJob'))return
    const mode=new URLSearchParams(location.search).get('fixtureJob')
    const plan={sourceName:'南京 · 历史影像 2022',spec:{outputDirectory:'G:/测试成果/南京',bounds:[118.4,31.3,118.7,31.6],sourceId:'test',zoomLevels:[15],outputFormats:['geotiff'],exportOptions:{targetCrs:'EPSG:4326'}},planHash:'original',createdAt:new Date().toISOString(),expiresAt:new Date(Date.now()+300000).toISOString(),totalTiles:40200,requiredFreeDiskBytes:43490000000,decodedRgbaBytes:39000000000,attribution:'测试图源',license:'仅供测试',tileGrids:[{pixelWidth:51200,pixelHeight:51456,columns:200,rows:201,actualBounds:[118.4,31.3,118.7,31.6],zoom:15}]}
    const id='plan-one'
    if(mode==='approval'){
      localStorage.setItem('geod-agent-plan-presentation-1:isolated-ui-test:ui-test-0',JSON.stringify({[id]:{planId:id,title:'南区检验窗影像'}}))
      Object.assign(plan,{sourceName:'Esri Wayback 2024-12-12 (release 16453)',attribution:'Esri, Maxar, Earthstar Geographics — World Imagery Wayback',license:'Esri World Imagery Wayback (per Esri terms)',totalTiles:9,requiredFreeDiskBytes:26500000,decodedRgbaBytes:2359296})
      Object.assign(plan.spec,{outputDirectory:'G:\\GeoD Demo\\项目成果\\imagery-20261225-033733-2d397df2-南区检验窗',outputFormats:['geotiff'],exportOptions:{targetCrs:'EPSG:3857',resampling:'nearest',compression:'deflate',buildPyramid:false},bounds:[109.881615,22.722142,113.482896,25.608503]})
      const [a,b,c,d]=plan.spec.bounds
      plan.spec.boundary={polygons:[[[[a,b],[c,b],[c,d],[a,d],[a,b]]]]}
      plan.spec.zoomLevels=[8]
      Object.assign(plan.tileGrids[0],{columns:3,rows:3,pixelWidth:768,pixelHeight:768,zoom:8})
    }
    const active=['assembling','writing'].includes(mode)
    const job=mode==='approval'?null:{jobId:'job-one',planId:id,approvalId:'test',planHash:plan.planHash,state:active?'processing':mode==='partial'?'partial':['disk','denied','timeout'].includes(mode)?'failed':'completed',version:3,createdAt:plan.createdAt}
    const event={jobId:'job-one',seq:1,occurredAt:plan.createdAt,state:job?.state,completedTiles:active?40200:600,totalTiles:40200,processingStage:active?mode:undefined}
    if(mode==='disk')Object.assign(event,{errorCode:'DISK_INSUFFICIENT',failureDiagnostic:{kind:'storage',report:{volumes:[
     {locations:[{role:'cache',path:'C:/GeoD/缓存',requiredBytes:10e9}],requiredBytes:10e9,availableBytes:2e9,sufficient:false},
     {locations:[{role:'output',path:'G:/测试成果/南京',requiredBytes:33.49e9}],requiredBytes:33.49e9,availableBytes:635e9,sufficient:true}]}}})
    if(mode==='denied')Object.assign(event,{errorCode:'TILE_ACCESS_DENIED',failureDiagnostic:{kind:'sourceAccess',httpStatus:403,host:'tiles.example.org',sourceId:'test',authenticationConfigured:false}})
    if(mode==='timeout')Object.assign(event,{errorCode:'SOURCE_NETWORK',failureDiagnostic:{kind:'network',cause:'timeout'}})
    window.revise=()=>{plan.planHash='new';plan.spec.zoomLevels=[16]}
    window.testNative=(key,p)=>{
      if(key==='imagery_tasks_list')return [{recordState:'visible',stored:{planId:id,plan:structuredClone(plan)},job}]
      if(key==='jobs_list')return job?[job]:[]
      if(key==='jobs_active')return active?['job-one']:[]
      if(key==='jobs_get')return job
      if(key==='jobs_events')return p.afterSeq?[]:[event]
      if(key==='artifacts_inspect')return {assets:[{id:'a',kind:'GeoTIFF',path:'G:/测试成果/南京/南京.tif',width:480,height:421,role:'analysis',crs:'EPSG:4326',bytes:32e6}],quality:{status:mode==='partial'?'partial':mode==='mismatch'?'pending':'complete',missingTiles:mode==='partial'?7:0,warnings:[]}}
      if(key==='artifact_preview')return mode==='preview'?Promise.reject({code:'ARTIFACT_INCOMPLETE'}):null
    }
  })
  for (const [mode,expect] of Object.entries({disk:'缓存盘空间不足',denied:'图源拒绝了下载请求',timeout:'图源连接超时',preview:'预览未能加载',mismatch:'清单与任务状态不一致',partial:'缺失 7 张瓦片',writing:'写出成果中',approval:'核对图源、范围'})){
   await go('?fixtureJob='+mode)
   if(!await q('.task-panel:visible').count())await show('tasks')
   const el=q('.task-panel:visible').first()
   await el.getByText(expect).first().waitFor()
   if(mode==='denied'){await el.locator('.task-diagnostic summary').filter({hasText:'诊断详情'}).click();await el.getByText('HTTP 403').waitFor()}
   if(mode==='disk'){await el.getByText('8.00 GB').waitFor();await el.getByText('635.00 GB').waitFor()}
   const dirs=el.getByRole('button',{name:'打开成果目录'})
   assert.equal(await dirs.count(),['preview','partial'].includes(mode)?1:0)
    if(mode==='partial'){
      assert.equal(await el.getByRole('progressbar').getAttribute('aria-valuenow'),'99.9')
      await el.getByText('99.9%').waitFor()
    }
    if(mode==='approval'){
      assert.equal(await el.locator('.task-queue,.task-facts,[role=tablist]').count(),0)
      assert.equal(await el.getByText(/imagery-20261225/).count(),1)
      assert.equal(await el.getByText(/World Imagery Wayback/).count(),1)
      assert.equal(await el.getByText('计划 ID').isVisible(),false)
      assert.equal(await el.getByRole('button',{name:'确认并开始下载'}).isDisabled(),true)
      await el.getByRole('button',{name:'返回任务列表'}).click()
      await el.locator('.task-queue-row').waitFor()
      assert.equal(await el.locator('.task-overview').count(),0)
      await snap('inspector-list-dark',el)
      await el.locator('.task-queue-select').first().click()
      const check=el.getByRole('checkbox').last()
      await check.waitFor()
      await snap('inspector-dark',el)
      await el.locator('.task-metadata summary').click()
      await el.getByText('计划 ID').waitFor()
      await el.getByText('最近邻 · DEFLATE · 不建金字塔').waitFor()
      await el.locator('.task-metadata summary').click()
      await check.check()
      assert.equal(await el.getByRole('button',{name:'确认并开始下载'}).isEnabled(),true)
      await el.getByRole('button',{name:'确认并开始下载'}).waitFor()
      await page.evaluate(()=>window.revise());await btn('刷新任务').click();await wait(400)
      await el.getByText('计划已变更，请重新核对').waitFor()
      await el.getByText('层级 · Z8 → Z16').waitFor()
      assert.equal(await check.isChecked(),false)
      assert.ok(await el.getByRole('button',{name:'确认并开始下载'}).isDisabled())
   }
   await snap('result-'+mode)
   console.log('ok',mode)
  }
  await page.setViewportSize({width:1040,height:880})
  await go('?fixtureJob=approval&style=light')
  if(!await q('.task-panel:visible').count())await show('tasks')
  const inspector=q('.task-panel:visible').first()
  await inspector.locator('.task-approval').waitFor()
  for(const width of [455,320]){
    await inspector.evaluate((el,w)=>{el.style.width=w+'px';el.style.minWidth='0';el.style.maxWidth='100%';el.style.flex='none';el.style.height='100%'},width)
    await wait(150)
    const metrics=await inspector.evaluate(el=>({
      w:el.clientWidth,scroll:el.querySelector('.task-detail-scroll').scrollWidth,
      bottom:el.getBoundingClientRect().bottom,action:el.querySelector('.task-decision-actions').getBoundingClientRect().bottom
    }))
    assert.ok(metrics.w<=width&&metrics.w>=width-12,JSON.stringify(metrics))
    assert.ok(metrics.bottom>800&&metrics.scroll<=metrics.w+1&&metrics.action<=metrics.bottom+1,JSON.stringify(metrics))
    await snap('inspector-light-'+width,inspector)
  }
  assert.equal(await page.evaluate(()=>window.__testInvokes.some(k=>/^(approvals_grant|jobs_start)/.test(k))),false)
  console.log('ok inspector layout and approval guards')
}
