import test from 'node:test';
import assert from 'node:assert/strict';
import { conversationMinWidth, workspaceArrangement, fitPanelWidths, resizePanelWidths } from '../src/workspace-layout.ts';
for (const width of [390,800,960,999,1000,1119,1120,1280,1440,1920]) {
  test(`workspace at ${width}px preserves usable panels and fits exactly`,()=>{
    const a=workspaceArrangement('tasks',width);
    const fitted=fitPanelWidths(a.defaults,width,a.minimums);
    assert.ok(Math.abs(fitted.reduce((sum,n)=>sum+n,0)-width)<.1);
    assert.ok(fitted.every((n,i)=>n>=a.minimums[i]));
    assert.equal(fitted.length,width<1000?2:3);
    assert.equal(a.mapSplit,width>=1000);
    assert.deepEqual(a,workspaceArrangement('map',width),'opening task details never changes the grid');
    if(width<1120)assert.equal(fitted[0],64);
  });
}
test('the map divider preserves a usable map even when dragged far to the left', () => {
  const initial = [224, 736, 480], { minimums } = workspaceArrangement('map',1440);
  const next = resizePanelWidths(initial, minimums, 1, -800);
  assert.deepEqual(next, [180, 240, 1020]);
  assert.equal(next.reduce((a,b)=>a+b,0), 1440);
  assert.deepEqual(initial, [224,736,480]);
});
test('every divider keeps total width and all minimums, even at extreme deltas', () => {
  for (const width of [1000,1084,1120,1244,1280,1440,1920]) {
    const a=workspaceArrangement('tasks',width);
    const initial=fitPanelWidths(a.defaults,width,a.minimums);
    for(let index=0;index<initial.length-1;index++)for(const delta of [-10000,-80,0,80,10000]) {
      const next=resizePanelWidths(initial,a.minimums,index,delta);
      assert.ok(Math.abs(next.reduce((x,y)=>x+y,0)-width)<.001);
      assert.ok(next.every((n,i)=>n>=a.minimums[i]-.001));
      assert.ok(next[2]>=conversationMinWidth);
      // Pointer painting and the committed/saved layout use the same bounds.
      assert.deepEqual(fitPanelWidths(next,width,a.minimums),next);
    }
  }
});
test('saved widths survive resizing without changing the selected arrangement',()=>{
  const a=workspaceArrangement('tasks',1440);
  const fitted=fitPanelWidths([200,720,520],1600,a.minimums);
  assert.ok(Math.abs(fitted.reduce((sum,n)=>sum+n,0)-1600)<.001);
  assert.ok(fitted[2]>520);
  assert.ok(fitted[1]>=240);
});
test('an old saved preference cannot bypass new readable panel minimums',()=>{
  const a=workspaceArrangement('tasks',1440);
  const fitted=fitPanelWidths([100,100,280],1440,a.minimums);
  assert.ok(fitted.every((n,i)=>n>=a.minimums[i]));
  assert.ok(Math.abs(fitted.reduce((sum,n)=>sum+n,0)-1440)<.1);
});
for (const width of [390,960,1280,1440,1920]) {
  test(`collapsing navigation at ${width}px reclaims space without shrinking content below its minimum`,()=>{
    const expanded=workspaceArrangement('tasks',width);
    const collapsed=workspaceArrangement('tasks',width,true);
    const fitted=fitPanelWidths(collapsed.defaults,width,collapsed.minimums);
    assert.equal(fitted[0],64);
    assert.ok(fitted.every((n,i)=>n>=collapsed.minimums[i]));
    assert.ok(Math.abs(fitted.reduce((sum,n)=>sum+n,0)-width)<.1);
    if(width>=1120){assert.notEqual(collapsed.key,expanded.key);assert.ok(fitted[1]>expanded.defaults[1]);}
  });
}
test('the chat minimum applies to the chat column in both reading and map modes',()=>{
  for(const mode of ['focus','map','tasks'])for(const width of [960,1120,1440]) {
    assert.equal(workspaceArrangement(mode,width).minimums.at(-1),conversationMinWidth);
  }
});
