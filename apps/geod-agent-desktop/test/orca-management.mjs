import assert from 'node:assert/strict'

// Exercise real pane transitions with an isolated, initially incomplete IPC fixture.
export async function verifyManagement({page,go,q,btn,show,wait,press,snap,errors}) {
  await page.addInitScript(()=>{
    if(!location.search.includes('management'))return
    let first=true
    const context={preferences:{contextWindowTokens:null,autoCompactPercent:90},model:'示例模型',modelContextWindow:128000,maxOutputTokens:8192,effectiveContextWindow:128000,autoCompactTokenLimit:115200,spending:{budgetCredits:null,spentCredits:32.42,recordedRequests:12,unknownRequests:1}}
    window.testNative=(key,params)=>{
      if(key==='desktop_runtime_capabilities')return {version:'ui-test',exportCrs:true,conversationOutputCrs:true,exportOptions:['targetCrs','resampling'],contextSettings:true,executionSafety:true}
      if(key==='execution_spending_get')return {}
      if(key==='context_settings_get'){if(first){first=false;return {...context,spending:{}}}return context}
      if(key==='context_settings_set'){context.preferences=params.preferences;context.spending.budgetCredits=params.budgetCredits;return context}
    }
  })
  await page.setViewportSize({width:1180,height:742})
  await go('?management&style=light')
  await q('.orca-workspace:not([inert])').waitFor()
  const esc=()=>press('Escape')
  const shot=async name=>{
    await wait(145)
    const check=await page.evaluate(()=>{
      const issues=[]
      for(const e of document.querySelectorAll('.schedules-page,.schedule-form,.schedules-create,.schedules-page-head,.source-page,.source-page-head,.source-form,.source-form-actions,.source-page-body,.source-kind-switch,.source-page-toolbar,.ai-channel-form,.ai-channels-page-head,.ai-channels-body,.ai-channel-fields,.context-settings-panel,[role=dialog],.extension-store-body,.plugin-panel,.workbench-options')){
        if(!e.getClientRects().length)continue
        const r=e.getBoundingClientRect()
        if(e.scrollWidth>e.clientWidth+2)issues.push([e.className,Math.round(r.width),e.scrollWidth])
        if(e.matches('[role=dialog]')&&(r.bottom>innerHeight+1||r.top<0||r.right>innerWidth+1||r.left<0))issues.push(['dialog',r.toJSON()])
      }
      if(document.documentElement.scrollWidth>innerWidth)issues.push(['document',document.documentElement.scrollWidth])
      return issues
    })
    await snap('manage-'+name,65)
    assert.deepEqual(check,[],name)
  }
  await show('models'); await shot('models')
  await btn('上下文设置').click()
  await btn('重新读取').waitFor()
  assert.equal(await btn('保存上下文设置').count(),0)
  await shot('context-incomplete')
  await btn('重新读取').click()
  const capacity=q('.context-settings-dialog input').first()
  await capacity.waitFor()
  await shot('context')
  await capacity.fill('100')
  assert.ok(await btn('保存上下文设置').isDisabled())
  await capacity.fill('96000')
  await btn('保存上下文设置').click()
  await q('.context-settings-dialog [role=status]').filter({hasText:'已保存'}).waitFor()
  await esc()
  await btn('添加渠道').first().click()
  await shot('model-add')
  await q('.ai-model-advanced summary').first().click()
  const enabled=page.getByRole('switch',{name:'启用此渠道'})
  await enabled.click()
  assert.equal(await enabled.getAttribute('aria-checked'),'false')
  await shot('model-advanced')
  await btn('取消').first().click()
  await btn('继续编辑').waitFor()
  await shot('model-discard')
  await btn('继续编辑').click()
  assert.equal(await enabled.getAttribute('aria-checked'),'false')
  await show('sources');await shot('sources')
  await btn('添加图源').click()
  await btn('填入示例').click()
  await shot('source-create')
  await q('.source-more-trigger').click()
  await q('.source-more-trigger').scrollIntoViewIfNeeded()
  await shot('source-advanced')
  await show('schedules');await shot('schedules')
  await btn('新建任务').click()
  await shot('schedule')
  for(const width of [646,450]){
    await page.setViewportSize({width,height:512}); await wait(250)
    for(const type of ['schedules','sources','models']){
      await show(type)
      await shot(type+'-'+width)
    }
  }
  await btn('取消').first().click()
  await btn('放弃更改').click()
  await btn('上下文设置').click()
  await capacity.waitFor()
  assert.equal(await capacity.inputValue(),'96000')
  const saves=btn('保存上下文设置')
  const footer=()=>saves.evaluate(e=>{const r=e.getBoundingClientRect();return r.top>=0&&r.bottom<=innerHeight&&(e.disabled||e.contains(document.elementFromPoint(r.x+r.width/2,r.y+r.height/2)))})
  await capacity.fill('97000')
  await shot('context-short')
  assert.ok(await footer()&&await saves.isEnabled())
  await capacity.fill('100')
  assert.ok(await footer()&&await saves.isDisabled())
  assert.equal(await q('.context-settings-dialog [aria-invalid=true]').count(),1)
  await q('.context-settings-dialog .task-diagnostic summary').scrollIntoViewIfNeeded()
  await q('.context-settings-dialog .task-diagnostic summary').click()
  await shot('context-warning')
  await esc()
  assert.deepEqual(errors,[])
  console.log('Passed: management pages, partial budget recovery, sticky actions, validation and narrow form state')
}
