import assert from 'node:assert/strict'

// Real React UI in a fresh headless process. All native responses and credentials are fixtures.
async function initSurfaces(page){
  await page.addInitScript(()=>{
    if(!location.search.includes('surfaces'))return
    if(location.search.includes('english-tools'))localStorage.setItem('geod-agent-language-v1',JSON.stringify({language:'en'}))
    const features=[
      ['gis-import','多格式范围导入','读取 Shapefile、GeoPackage、KML、GML、FGB、WKT，检查图层和坐标系'],
      ['gis-vector-convert','矢量转换','矢量格式转换和坐标系重投影'],
      ['gis-vector-analysis','矢量分析','按范围裁剪、缓冲区和几何简化'],
      ['gis-raster-inspect','栅格检查','读取影像坐标系、波段、范围和像元统计'],
      ['gis-raster-convert','栅格转换','栅格格式转换、压缩、COG、金字塔和重投影']
    ].map(([id,name,description],i)=>({id,name,description,tools:[],skillId:'gis-test-'+id,installed:i===1||i===4,enabled:i===1||i===4,ready:true,downloadBytes:i===3?9850682:0,installedBytes:98712321}))
    const builtIn={id:'builtin-source-creator',name:'geod-source-creator',description:'配置网络影像图源；查询中国行政区边界并生成下载裁剪计划。',enabled:true}
    const connectors=[
      {id:'remote',name:'区域查询服务',url:'https://demo.invalid/mcp?key=PRIVATE-TEST-QUERY',enabled:false,transport:'http'},
      {id:'local-tools',name:'矢量转换',url:'gis:gis-vector-convert',enabled:true,transport:'gdalStdio'}
    ]
    const runtime={version:'0.40.0',supported:true,installed:false,ready:false,enabled:false,canTryDirect:true,downloadBytes:3884282,installedBytes:8754176,activeRequestId:null,archiveName:'rtk-x86_64-pc-windows-msvc.zip',sourceUrl:'https://github.com/rtk-ai/rtk/releases/tag/v0.40.0'}
    const memory=[]
    const plugin={id:'plugin-001',name:'geo-demo',displayName:'矢量数据质检',description:'检查几何有效性和字段类型',version:'1.0',skillIds:['qa'],connectorIds:[],enabledSkills:1,enabledConnectors:0,hooksCount:0,enabledHooks:0}
    const action={event:'Stop',matcher:null,handlers:[{type:'command',command:'echo review-only'}]}
    const bundle={...plugin,hooks:[action],sha256:'c'.repeat(64),skills:[{name:'示例工具',description:'检查字段',content:'读取字段，列出字段名称与类型。'}],connectors:[]}
    plugin.hooksCount=1
    const state=window.__surfaces={features,connectors,runtime,memory,requests:[],plugins:[plugin]}
    const fail=(code,message)=>Promise.reject({code,message})
    window.testNative=(key,params={})=>{
      if(key==='agent_message_open_link'){state.opened=params.url;return null}
      if(key==='network_get')return {settings:{mode:'auto',manualUrl:null},effectiveProxy:null,source:'未检测到代理，直连'}
      if(!/^(rtk_|gis_|mcp_|agent_memory_|skill_|plugin_|plugins_|extensions_|plugin:dialog)/.test(key))return undefined
      state.requests.push({key,params})
      switch(key){
        case 'extensions_list':return {skills:[builtIn,...features.filter(f=>f.installed).map(f=>({...f,id:f.skillId})),...(state.skill?[state.skill]:[])],connectors}
        case 'gis_skills_list':return features
        case 'gis_skill_install':{
          const item=features.find(f=>f.id===params.id)
          Object.assign(item,{enabled:true,ready:true,installed:true,downloadBytes:0})
          return {installed:true,id:item.id}
        }
        case 'skill_set_enabled':{
          const target=params.id===builtIn.id?builtIn:features.find(f=>f.skillId===params.id)??state.skill
          target.enabled=params.enabled
          return {}
        }
        case 'skill_catalog_search':
        case 'skill_source_inspect':return [{id:'link-1',name:'空间统计',source:'https://demo.invalid/skills/analysis'}]
        case 'skill_remote_stage':return state.skill={id:'skill-1',name:'空间统计',description:'面数据分组统计',sourceUrl:'https://demo.invalid/skills/analysis',contentSha256:'a'.repeat(64),enabled:false}
        case 'skill_preview':return state.failPreview?fail('SKILL_FAILED','读取指令失败'):'检查空间数据，按行政区分组统计。'
        case 'rtk_status':return state.failStatus?fail('RTK_STORAGE','无法读取本地记录'):runtime
        case 'rtk_install':{
          if(!params.directOnce)return fail('RTK_DOWNLOAD_TIMEOUT','连接 GitHub 超时，请检查网络与代理')
          return Object.assign(runtime,{installed:true,ready:true,enabled:true,downloadBytes:0})
        }
        case 'rtk_set_enabled':return Object.assign(runtime,{enabled:params.value})
        case 'mcp_tools':{
          const reply={connectorId:params.id,tools:state.noTools?[]:[{name:'area_lookup',description:'查询行政区范围'},{name:'area_export',description:'导出范围文件',annotations:{destructiveHint:true}}]}
          if(!state.holdTools)return reply
          return new Promise(resolve=>{state.releaseTools=()=>{state.holdTools=false;resolve(reply)}})
        }
        case 'mcp_set_enabled':connectors.find(c=>c.id===params.id).enabled=params.enabled;return {}
        case 'mcp_remove':connectors.splice(connectors.findIndex(c=>c.id===params.id),1);return {}
        case 'mcp_add':connectors.push({id:'added',name:params.name,url:params.url||'stdio:',transport:params.command?'stdio':'http',enabled:false});return {}
        case 'mcp_registry_search':return [{name:'poi',title:'兴趣点检索',description:'检索区域内的兴趣点',url:'https://poi.invalid/mcp'}]
        case 'agent_memory_list':{
          const entries=memory.filter(row=>[row.title,row.content].join(' ').includes(params.query??''))
          return {entries,total:entries.length,nextOffset:null}
        }
        case 'agent_memory_save':{
          if(state.saveFailure)return fail('SAVE','保存失败，请检查本机目录')
          const existing=memory.find(m=>m.id===params.draft.id)
          if(existing&&existing.revision!==params.draft.expectedRevision)return fail('CONFLICT','记录已更新')
          if(existing)return Object.assign(existing,params.draft,{revision:existing.revision+1})
          const row={...params.draft,id:'m-'+memory.length,revision:1}
          memory.push(row);return row
        }
        case 'agent_memory_remove':{
          const index=memory.findIndex(m=>m.id===params.id&&m.revision===params.expectedRevision)
          if(index<0)return fail('CONFLICT','记忆已更改')
          memory.splice(index,1);return {removed:true}
        }
        case 'plugins_list':return {plugins:state.plugins}
        case 'plugin:dialog|open':return 'G:/fixtures/sample-plugin'
        case 'plugin_preview':return bundle
        case 'plugin_hooks_preview':return {displayName:plugin.displayName,id:plugin.id,sha256:bundle.sha256,hooks:bundle.hooks,enabled:false,reviewed:false}
        case 'plugin_marketplace_prepare':return {stageId:'sample',bundle}
        case 'plugin_remove':state.plugins=[];return {}
        case 'plugin_marketplaces_list':return {marketplaces:[{
          name:'demo-catalog',id:'market',repository:'test/example',reference:'HEAD',displayName:'示例目录',commit:'abcde'.repeat(8),builtin:false,entries:[
            {name:'vector',displayName:'矢量批处理',developerName:'示例作者',description:'批量处理空间数据',category:'GIS',components:['skills'],unavailableReason:null,fileCount:3,bytes:4312,version:'1.0'}
          ]
        }]}
      }
    }
  })
}

export async function verifySurfaces({page,go,snap,wait,q,btn,press,show,pane,box,errors}) {
  await initSurfaces(page)
  const area=label=>q('.extension-store-tabs button').filter({hasText:label}).click()
  const esc=()=>press('Escape')
  const dialog=q('[role=dialog]:visible').last()
  const close=async()=>{
    await esc()
    await q('[role=dialog]:visible').waitFor({state:'hidden'})
  }
  const calls=key=>page.evaluate(k=>window.__surfaces.requests.filter(r=>r.key===k).map(r=>r.params),key)
  const nav=q('.conversation-sidebar:visible')
  const toggle=q('.workspace-sidebar-toggle')
  const row=(text)=>q('.extension-tile:visible').filter({hasText:text}).first()
  const named=(el,name)=>el.getByRole('button',{name,exact:true})
  const act=(el,name)=>named(el,name).click()
  const report=async name=>{
    await wait(130)
    const problems=await page.evaluate(()=>{
      const selector=['.extension-store-body','.extension-catalog-toolbar','.extension-tile','.memory-panel',
        '.workbench-dialog','.workbench-dialog-scroll','.workbench-dialog-actions','.geo-rail','.plugin-catalog-toolbar',
        '.plugin-catalog-row','.memory-row','.workbench-options','.workbench-form','.message-boundary','[role=dialog]']
      const visible=e=>e.getClientRects().length>0
      const bad=[]
      for(const el of document.querySelectorAll(selector.join(','))){
        if(!visible(el))continue
        if(el.scrollWidth>el.clientWidth+2)bad.push([el.className,el.scrollWidth,el.clientWidth])
        if(el.matches('[role=dialog]')){
          const r=el.getBoundingClientRect()
          if(r.left<0||r.right>innerWidth+1||r.top<0||r.bottom>innerHeight+1)bad.push(['offscreen',r.toJSON()])
        }
      }
      if(document.documentElement.scrollWidth>innerWidth)bad.push(['document',innerWidth])
      return bad
    })
    await snap('surface-'+name,70)
    assert.deepEqual(problems,[],name)
  }
  await page.setViewportSize({width:1440,height:900})
  await go('?surfaces&style=light')
  await q('.orca-workspace:not([inert])').waitFor()
  const actions=nav.locator('.geo-rail'),history=nav.locator('.geo-sidebar-list')
  assert.ok((await box(actions)).width>(await box(nav)).width-3)
  assert.ok((await box(actions)).y+(await box(actions)).height<=(await box(history)).y+1)
  await q('.message-boundary').getByText('南京—马鞍山交界').waitFor()
  assert.ok(!(await q('.geod-message-user').first().innerText()).includes('已附加边界：'))
  await report('chat')
  await toggle.click()
  await history.waitFor({state:'hidden'})
  assert.equal((await box(nav)).width,44)
  await press('Control+b')
  await history.waitFor()
  await actions.locator('[data-app-rail-item="new"]').focus()
  await press('ArrowDown')
  assert.equal(await page.evaluate(()=>document.activeElement.dataset.appRailItem),'search')
  await press('Enter')
  await dialog.filter({hasText:'会话历史'}).waitFor()
  await report('history')
  const find=dialog.getByRole('textbox',{name:'搜索标题或对话内容'})
  assert.ok(await find.evaluate(e=>e===document.activeElement))
  await find.fill('马鞍山交界')
  assert.equal(await dialog.locator('.conversation-item').count(),1)
  await press('ArrowDown')
  assert.ok(await dialog.locator('.conversation-item').evaluate(e=>e===document.activeElement))
  await press('ArrowUp')
  assert.ok(await find.evaluate(e=>e===document.activeElement))
  await esc()
  assert.equal(await find.inputValue(),'')
  await act(dialog,'已归档')
  assert.equal(await dialog.locator('.conversation-item').count(),0)
  await act(dialog,'全部会话')
  await dialog.locator('.conversation-more').first().focus()
  await press('Enter')
  await page.getByRole('menuitem',{name:'重命名'}).click()
  await q('.conversation-edit-dialog').waitFor()
  await report('rename')
  await q('.conversation-edit-dialog').getByRole('button',{name:'取消'}).click()
  await q('.conversation-edit-dialog').waitFor({state:'hidden'})
  const more=dialog.locator('.conversation-more').first()
  await more.click()
  await page.getByRole('menuitem',{name:'导出',exact:true}).hover()
  await page.getByRole('menuitem',{name:'导出 JSON'}).waitFor()
  await report('history-export')
  await esc()
  assert.equal(await page.getByRole('menuitem',{name:'导出 JSON'}).count(),0)
  assert.equal(await q('.geo-row-menu:visible').count(),1)
  await esc()
  assert.equal(await q('.geo-row-menu:visible').count(),0)
  await more.click()
  await page.getByRole('menuitem',{name:'删除会话',exact:true}).click()
  await q('.conversation-edit-dialog').waitFor()
  await report('history-delete')
  await q('.conversation-edit-dialog').getByRole('button',{name:'取消'}).click()
  await q('.conversation-edit-dialog').waitFor({state:'hidden'})
  assert.equal(await dialog.locator('.conversation-item').count(),3)
  await close()
  await show('extensions')
  await row('栅格转换').waitFor()
  await report('skills')
  const filter=q('.extension-catalog-toolbar input')
  await filter.fill('栅格')
  assert.equal(await q('.gis-skills .extension-tile:visible').count(),2)
  assert.equal(await q('.extension-empty-inline:visible').count(),0)
  await filter.fill('zzz-no-such-skill')
  await q('.extension-empty-inline:visible').filter({hasText:'没有匹配的技能'}).waitFor()
  await filter.fill('rtk')
  await btn('安装组件').waitFor()
  assert.equal(await q('.extension-empty-inline:visible').count(),0)
  assert.deepEqual(await calls('skill_catalog_search'),[])
  await esc()
  await row('矢量转换').waitFor()
  assert.equal(await q('.extension-tile-top strong').filter({hasText:'矢量转换'}).count(),1)
  const vector=row('矢量转换')
  await act(vector,'停用')
  await act(vector,'启用')
  await named(vector,'停用').waitFor()
  assert.deepEqual((await calls('skill_set_enabled')).map(p=>p.enabled),[false,true])
  assert.deepEqual(await calls('gis_skill_install'),[])
  await act(row('矢量分析'),'安装技能')
  await named(row('矢量分析'),'停用').waitFor()
  assert.equal((await calls('gis_skill_install')).length,1)
  await btn('查看指令').click()
  await report('instructions');await close()
  await btn('添加技能').click()
  await page.getByRole('menuitem',{name:'通过链接添加'}).click()
  await report('skill-link')
  await q('.workbench-form input').fill('https://demo.invalid/skills')
  await act(dialog,'检查链接')
  await btn('获取并检查').click();await report('skill-review')
  await act(dialog,'暂不启用')
  await btn('返回全部').click()
  await page.evaluate(()=>{window.__surfaces.failPreview=true})
  await btn('检查并启用').click()
  await page.getByRole('alert').filter({hasText:'读取指令失败'}).waitFor()
  assert.equal(await btn('确认启用').count(),0)
  await page.evaluate(()=>{window.__surfaces.failPreview=false})
  await btn('检查并启用').click()
  await act(dialog,'确认启用')
  await named(row('空间统计'),'停用').waitFor()
  await q('.extension-runtime-disclosure').click()
  await btn('安装组件').click()
  await btn('仅本次直连').waitFor()
  await report('runtime-error')
  assert.ok(await btn('仅本次直连').evaluate(e=>e.getBoundingClientRect().bottom<=innerHeight))
  await btn('官方发布页').click()
  assert.equal(await page.evaluate(()=>window.__surfaces.opened),'https://github.com/rtk-ai/rtk/releases/tag/v0.40.0')
  await btn('网络与代理').click()
  await q('.network-dialog').waitFor()
  await close()
  await btn('仅本次直连').click()
  await act(q('.rtk-output-tile'),'停用')
  await act(q('.rtk-output-tile'),'启用')
  assert.deepEqual((await calls('rtk_install')).map(p=>p.directOnce),[false,true])
  await report('runtime-ready')

  await area('连接器')
  await report('connectors')
  assert.ok(!(await q('.extension-store-body').innerText()).includes('PRIVATE-TEST-QUERY'))
  // Inspect real in-process MCP contracts. Filtering may never run a tool, change a
  // connector, or leave the first matching item hidden below a sticky header.
  for(const [name,query,expected] of [['OpenLayers','经纬度','flyTo'],['Cesium','地形','sampleTerrain']]){
    await act(row(name),'查看工具')
    const field=dialog.getByLabel('搜索工具名称或说明')
    await field.waitFor()
    const tools=dialog.locator('.inspected-tools li')
    const count=await tools.count()
    assert.ok(count>5)
    assert.equal(await field.evaluate(e=>getComputedStyle(e).boxShadow),'none')
    await dialog.locator('.workbench-dialog-scroll').evaluate(el=>{el.scrollTop=el.scrollHeight})
    assert.ok(await field.isVisible())
    await field.fill(query)
    await tools.filter({hasText:expected}).first().waitFor()
    assert.ok(await tools.count()<count)
    assert.equal(await dialog.locator('.workbench-dialog-scroll').evaluate(el=>el.scrollTop),0)
    await report('tools-'+name)
    await field.fill('not-a-real-tool-name')
    await dialog.getByText('没有匹配的工具。',{exact:true}).waitFor()
    await esc()
    assert.equal(await field.inputValue(),'')
    assert.equal(await tools.count(),count)
    await field.fill(expected.toUpperCase())
    assert.ok((await tools.allTextContents()).some(item=>item.includes(expected)))
    await act(dialog,'清空搜索')
    assert.equal(await tools.count(),count)
    await close()
  }
  assert.deepEqual(await calls('mcp_set_enabled'),[])
  assert.equal(await page.evaluate(()=>window.__testInvokes.includes('mcp_call')),false)
  await btn('查看用法').click()
  await report('database');await close()
  await btn('自定义连接器').click()
  await q('.extension-editor input').first().fill('本机数据检查')
  await act(dialog,'本机命令 · stdio')
  await dialog.getByPlaceholder('node 或本机程序的完整路径').fill('node')
  await dialog.getByLabel('MCP 启动参数').fill('{}')
  await act(dialog,'保存连接器')
  await dialog.getByRole('alert').waitFor()
  assert.deepEqual(await calls('mcp_add'),[])
  await report('connector-stdio-error');await close()
  await btn('自定义连接器').click()
  assert.equal(await q('.extension-editor input').first().inputValue(),'')
  await report('connector-http')
  await q('.extension-editor input').first().fill('高德')
  await dialog.getByPlaceholder('https://example.com/mcp').fill('https://mcp.amap.com/mcp')
  await act(dialog,'保存连接器')
  await q('#mcp-provider-key').waitFor()
  assert.equal(await q('.workbench-dialog:visible').count(),1)
  await report('connector-key');await close()
  const remote=row('区域查询服务')
  // A reply arriving after a round trip to chat may not open a permission modal.
  await page.evaluate(()=>{window.__surfaces.holdTools=true})
  await act(remote,'启用')
  await page.waitForFunction(()=>typeof window.__surfaces.releaseTools==='function')
  await show('conversation')
  await show('extensions')
  await page.evaluate(()=>window.__surfaces.releaseTools())
  await named(remote,'启用').waitFor()
  await page.waitForFunction(()=>!document.querySelector('.extension-tile[aria-busy=true]'))
  assert.equal(await q('.workbench-dialog:visible').count(),0)
  await act(remote,'启用')
  await btn('确认启用').waitFor()
  assert.deepEqual(await calls('mcp_set_enabled'),[])
  await report('connector-review');await close()
  await page.waitForFunction(()=>document.activeElement.textContent.trim()==='启用',null,{timeout:1800})
  await page.evaluate(()=>{window.__surfaces.noTools=true})
  await act(remote,'启用')
  await dialog.getByText('当前会话未读到可用工具').waitFor()
  assert.equal(await btn('确认启用').count(),0)
  await close()
  await page.evaluate(()=>{window.__surfaces.noTools=false})
  await act(remote,'启用')
  await act(dialog,'确认启用')
  await named(remote,'停用').waitFor()
  await act(remote,'区域查询服务的更多操作')
  await btn('移除连接器').click()
  await report('connector-remove');await close()
  assert.deepEqual(await calls('mcp_remove'),[])

  await area('记忆')
  await q('.memory-empty').waitFor()
  await report('memory')
  await btn('添加记忆').click()
  const title=dialog.locator('.memory-editor input')
  await title.waitFor()
  assert.ok(await title.evaluate(el=>el===document.activeElement))
  assert.ok(await named(dialog,'保存').isDisabled())
  await title.fill('默认导出')
  await q('.memory-editor textarea').fill('优先使用 GeoTIFF 并按范围裁剪。')
  await act(dialog,'当前账号')
  await dialog.getByRole('switch').click()
  await report('memory-editor')
  await page.evaluate(()=>{window.__surfaces.saveFailure=true})
  await act(dialog,'保存')
  await dialog.getByRole('alert').waitFor()
  assert.equal(await title.inputValue(),'默认导出')
  await page.evaluate(()=>{window.__surfaces.saveFailure=false})
  await act(dialog,'保存')
  await q('.memory-row').filter({hasText:'默认导出'}).waitFor()
  assert.equal((await calls('agent_memory_save')).at(-1).draft.scope,'account')
  await q('.memory-row [role=switch]').click()
  await q('.memory-row [role=switch][aria-checked=true]').waitFor()
  await btn('编辑记忆 默认导出').click()
  await title.fill('影像交付方式')
  await act(dialog,'保存')
  await btn('删除记忆 影像交付方式').waitFor()
  await q('.memory-search input').fill('不存在')
  await q('.memory-empty').waitFor()
  await btn('清空搜索').click()
  await btn('删除记忆 影像交付方式').click()
  await report('memory-delete')
  await close()
  assert.deepEqual(await calls('agent_memory_remove'),[])
  assert.equal(await page.evaluate(()=>document.activeElement.getAttribute('aria-label')),'删除记忆 影像交付方式')
  await btn('删除记忆 影像交付方式').click()
  await act(dialog,'删除')
  await q('.memory-empty').waitFor()
  assert.equal((await calls('agent_memory_remove'))[0].expectedRevision,3)

  await area('插件')
  await q('.plugin-panel .memory-row').waitFor()
  await report('plugins')
  await btn('移除插件 矢量数据质检').click()
  await dialog.waitFor();await close()
  assert.deepEqual(await calls('plugin_remove'),[])
  await q('.plugin-panel .memory-row-actions button').first().click()
  await report('hooks')
  assert.ok(await named(dialog,'启用自动化').isDisabled())
  await dialog.getByRole('checkbox').click()
  assert.ok(await named(dialog,'启用自动化').isEnabled())
  await close()
  await btn('导入插件').click()
  await q('.plugin-components summary').click()
  await report('plugin-preview');await close()
  await btn('发现插件').click()
  await q('.plugin-catalog-row').first().waitFor()
  await report('plugin-catalog')
  await btn('添加目录').click();await report('catalog-add');await close()
  await btn('检查').click();await dialog.waitFor();await close()
  await btn('移除插件目录 示例目录').click();await dialog.waitFor();await close()
  assert.deepEqual(await calls('plugin_marketplace_remove'),[])
  assert.deepEqual(await calls('plugin_import'),[])
  assert.deepEqual(await calls('plugin_marketplace_install'),[])
  assert.deepEqual(await calls('plugin_hooks_set_enabled'),[])

  await page.setViewportSize({width:960,height:660})
  await history.waitFor({state:'hidden'})
  await toggle.click()
  await history.waitFor()
  await report('narrow-sidebar')
  await esc()
  await history.waitFor({state:'hidden'})
  await page.setViewportSize({width:544,height:492})
  await report('narrow-catalog')
  await area('技能')
  await report('narrow-skills')
  await area('连接器')
  await btn('自定义连接器').click()
  await act(dialog,'本机命令 · stdio')
  await report('short-connector');await close()
  await area('记忆')
  await btn('添加记忆').click()
  await report('short-memory');await close()
  await page.setViewportSize({width:1440,height:900})
  await history.waitFor()
  await go('?surfaces&style=dark')
  await q('.orca-workspace:not([inert])').waitFor()
  await show('extensions')
  await report('dark-skills')
  await area('记忆')
  await btn('添加记忆').click()
  await report('dark-memory');await close()
  await show('conversation')
  await report('dark-chat')
  await go('?surfaces&style=light&english-tools')
  await q('.orca-workspace:not([inert])').waitFor()
  await show('extensions')
  await area('Connectors')
  await q('.extension-store-body .workbench-search input').fill('current conversation')
  await page.setViewportSize({width:544,height:492})
  for(const name of ['OpenLayers','Cesium']){
    await act(row(name),'View tools')
    await dialog.getByLabel('Search tool names or descriptions').waitFor()
    assert.doesNotMatch(await dialog.locator('.inspected-tools').innerText(),/[\u3400-\u9fff]/u)
    await report('english-'+name)
    await close()
  }
  await page.setViewportSize({width:1440,height:900})
  console.log('Passed: built-in tool search, Escape, English and Chinese lists without execution')
  assert.deepEqual(errors,[])
  console.log('Passed: unified sidebar, attachment, skills, runtime, connectors, memories, plugins and compact dialogs')
}
