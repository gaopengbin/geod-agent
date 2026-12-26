import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import vm from 'node:vm';

const source=readFileSync(new URL('../public/startup-boot.js',import.meta.url),'utf8');
function bootContext({nativeIntro=false,nativeError=false,reduced=false,dark=false,storedTheme,brokenPreferences=false,blocked=false}={}){
 const frames=[],timers=[],calls=[]
 let removed=0,observer,failed=false
 const root={dataset:{},style:{}}
 const boot={setAttribute(){},classList:{add(){}},querySelectorAll:()=>[],querySelector:()=>null,remove:()=>removed++}
 const window={__GEOD_DESKTOP_INTRO__:nativeIntro,__TAURI_INTERNALS__:{invoke:async command=>{
  calls.push(command)
  if(nativeError)throw Error('old native')
  return true
 }}}
 const context={
  window,document:{documentElement:root,getElementById:id=>id==='geod-startup-boot'?boot:{},querySelector:()=>failed?{}:null},
  MutationObserver:class{constructor(fn){observer=fn}observe(){}disconnect(){}},
  localStorage:{getItem:key=>{
    if(blocked)throw Error('preferences unavailable')
    if(key==='geod-agent-theme')return storedTheme
    return brokenPreferences?'?':null
  }},
  navigator:{language:'zh-CN'},
  matchMedia:query=>({matches:query.includes('color-scheme')?dark:reduced}),
  performance:{now:()=>1200},
  requestAnimationFrame:fn=>frames.push(fn),
  setTimeout:(fn,ms)=>{timers.push({fn,ms});return timers.length}
 }
 vm.runInNewContext(source,context)
 return {
  state:window.__GEOD_STARTUP__,calls,timers,frames,root,boot,
  get removed(){return removed},
  async frame(){for(const fn of frames.splice(0))await fn()},
  async tick(ms){for(const task of timers.splice(0).filter(t=>t.ms===ms))await task.fn()},
  failRecords(){failed=true;observer()}
 }
}

test('before any frames, the splash follows the saved theme and falls back to the OS',()=>{
 for(const [options,expected] of [
   [{dark:true,storedTheme:'light'},'light'],
   [{dark:false,storedTheme:'dark',brokenPreferences:true},'dark'],
   [{dark:true,storedTheme:'other'},'dark'],
   [{dark:false},'light'],
   [{dark:true,blocked:true},'dark'],
 ]){
  const {root}=bootContext(options)
  assert.equal(root.dataset.theme,expected)
  assert.equal(root.style.colorScheme,expected)
 }
})
test('first screen signals native visibility once even when hidden WebView animation frames do not run',async()=>{
 const ctx=bootContext();assert.deepEqual(ctx.calls,[]);await ctx.tick(80);await ctx.state.ready;assert.deepEqual(ctx.calls,['desktop_boot_ready']);assert.equal(ctx.state.startedAt,1200);
 await ctx.frame();await ctx.frame();assert.equal(ctx.calls.length,1,'late frames cannot repeat window reveal');
});
test('normal first-paint frames signal readiness without waiting for App or stored conversations',async()=>{
 const ctx=bootContext();await ctx.frame();assert.equal(ctx.calls.length,0);await ctx.frame();await ctx.state.ready;assert.equal(ctx.calls.length,1);assert.equal(ctx.removed,0,'readiness does not dismiss the startup surface');
});
test('startup dismissal is idempotent and reduced motion requires no decorative delay',async()=>{
 for(const reduced of [false,true]){const ctx=bootContext({reduced});const one=ctx.state.finish(),two=ctx.state.finish();assert.equal(one,two);assert.equal(ctx.boot.inert,true);assert.equal(ctx.removed,0);await ctx.tick(reduced?0:140);await one;assert.equal(ctx.removed,1);}
});
test('older native binaries and record-storage recovery keep a usable first screen',async()=>{
 const ctx=bootContext({nativeError:true});await ctx.tick(80);await ctx.state.ready;assert.equal(ctx.removed,0);ctx.failRecords();await ctx.tick(140);assert.equal(ctx.removed,1,'record error UI must not be hidden behind a permanent splash');
});

test('native intro stays on the desktop until actual content has committed', async () => {
  for(const path of ['frame','hidden','recovery']) {
    const ctx=bootContext({nativeIntro:true})
    await ctx.state.ready
    assert.equal(ctx.state.nativeIntro,true)
    await ctx.frame(); await ctx.frame()
    assert.deepEqual(ctx.calls,[],'the boot document alone cannot reveal a window')
    if(path==='recovery')ctx.failRecords()
    const finished=ctx.state.finish()
    assert.equal(finished,ctx.state.finish())
    assert.equal(ctx.removed,1,'no second HTML intro or fade behind the desktop G')
    assert.deepEqual(ctx.calls,[])
    if(path==='hidden')await ctx.tick(80)
    else { await ctx.frame();await ctx.frame() }
    await finished
    await ctx.frame();await ctx.frame();await ctx.tick(80)
    assert.deepEqual(ctx.calls,['desktop_boot_ready'])
  }
})
