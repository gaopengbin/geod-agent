import assert from 'node:assert/strict'

// Run in the headless workspace harness. Record the actual Tauri IPC calls
// without starting a native move loop or sending OS input.
export async function verifyTitlebar({page,go,wait,snap,q,btn,select,tab,thread,order,box,show}){
  const grip=q('[data-window-grip]')
  const strip=q('.geo-tab-strip').first()
  const takeCalls=()=>page.evaluate(()=>window.__testInvokes.splice(0)
    .filter(key=>key==='plugin:window|start_dragging'||key==='plugin:window|toggle_maximize'))
  const move='plugin:window|start_dragging'
  const maximize='plugin:window|toggle_maximize'
  const resize=async(width,height=660)=>{
    await page.setViewportSize({width,height})
    await wait(230)
  }
  await resize(1440,900)
  await go('?titlebar&style=light')
  assert.equal(await grip.locator('svg').count(),0)
  for(const i of [1,2,3,4])await select(i)
  // Keep the last tab visible even across two widths that both overflow.
  for(const width of [1240,1080,960]){
    await resize(width)
    const active=await box(tab(thread(4)))
    const visible=await box(strip.locator('.geo-tabs'))
    assert.ok(active.x>=visible.x-1 && active.x+active.width<=visible.x+visible.width+1,
      'active tab outside the scroller at '+width)
  }
  await tab(thread(4)).press('Home')
  await wait(180)
  await grip.locator('svg').waitFor()
  const area=await box(grip)
  const row=await box(strip)
  assert.ok(area.width>=80 && area.height>=row.height-1 && area.y===0)
  assert.ok(await grip.evaluate(el=>{
    const {left,right,top,bottom}=el.getBoundingClientRect()
    for(let y=Math.ceil(top);y<bottom;y+=2){
      for(let x=Math.ceil(left);x<right-1;x+=2)if(document.elementFromPoint(x,y)!==el)return false
    }
    return true
  }),'The whole grip must be hit-testable, including its icon')
  await snap('titlebar-960',800)
  const initial=await order()
  assert.deepEqual(await takeCalls(),[])
  for(const position of [{x:2,y:6},{x:area.width-2,y:area.height-2}]){
    await grip.click({position})
    assert.deepEqual(await takeCalls(),[move])
  }
  await grip.dblclick()
  assert.deepEqual(await takeCalls(),[move,maximize])
  await grip.click({button:'right'})
  await grip.click({button:'middle'})
  assert.deepEqual(await takeCalls(),[])

  // The padding above the tab is part of the title bar. The tab, scrollbar
  // and even a disabled arrow are never a window drag target.
  await strip.locator('.geo-tabs').click({position:{x:30,y:2}})
  assert.deepEqual(await takeCalls(),[move])
  const left=btn('向左滚动标签')
  assert.ok(await left.isDisabled())
  await left.click({force:true})
  await btn('向右滚动标签').click()
  await wait(120)
  assert.ok(await left.isEnabled())
  assert.ok(await strip.locator('.geo-tabs').evaluate(el=>el.scrollLeft>0))
  await left.click()
  await strip.locator('.geo-tabs').hover()
  await strip.locator('[data-testid=tab-strip-scroll-thumb]').click()
  await tab(thread(1)).click()
  assert.equal(await tab(thread(1)).getAttribute('data-active'),'true')
  assert.deepEqual(await order(),initial)
  assert.deepEqual(await takeCalls(),[])
  await tab(thread(1)).locator('[data-tab-close-button]').click()
  assert.equal(await tab(thread(1)).count(),0)
  await btn('打开视图').click()
  await page.keyboard.press('Escape')
  await btn('面板操作').click()
  await page.keyboard.press('Escape')
  assert.deepEqual(await takeCalls(),[])

  await show('map')
  assert.equal(await q('.geo-tab-strip').count(),2)
  assert.equal(await grip.count(),1)
  assert.ok((await box(grip)).width>=64)
  const focused=()=>q('.geo-pane-group:not([data-unfocused-split-group]) .geo-tab-strip').getAttribute('data-tab-group-strip-id')
  const before=await focused()
  await grip.dblclick()
  assert.deepEqual(await takeCalls(),[move,maximize])
  assert.equal(await focused(),before)
  assert.equal(await q('.geo-tab-strip').count(),2)
  await snap('titlebar-split-960',800)
  console.log('Passed: crowded title bar, drag and double-click routing, buttons, tabs and split focus')
}
