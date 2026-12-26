import test from 'node:test';
import assert from 'node:assert/strict';
import {jobExecutionState,jobStatusFacts,selectedTileProgress} from '../src/job-runtime.ts';

test('a split pane uses the freshest same-job count, even if its queue poll overtakes its detail poll',()=>{
 const job={jobId:'east',planId:'p',planHash:'h',state:'downloading',version:12};
 const event=(completedTiles,seq,jobId='east')=>({jobId,seq,completedTiles,totalTiles:64});
 const snap=(completedTiles,seq)=>({job,seq,completedTiles,totalTiles:64});
 for (const [events,bg] of [[[event(48,12)],snap(16,8)],[[event(16,8)],snap(48,12)]]) {
  const progress=selectedTileProgress(job,events,64,bg);
  assert.equal(progress.completedTiles,48);assert.equal(progress.checkingCache,false);
 }
 const cache=selectedTileProgress(job,[event(10,16)],64,snap(48,12));
 assert.equal(cache.completedTiles,48);assert.equal(cache.checkingCache,true);assert.equal(cache.checkedTiles,10);
 for(const bg of [{...snap(64,21),job:{...job,jobId:'west'}},{...snap(64,21),job:{...job,planHash:'old'}},{...snap(64,21),job:{...job,planId:'other'}},{...snap(64,21),totalTiles:110}]){
  assert.equal(selectedTileProgress(job,[event(62,13,'west'),event(17,5)],64,bg).completedTiles,17);
 }
 assert.equal(selectedTileProgress({...job,state:'partial'},[event(64,16)],64,snap(64,14),3).completedTiles,61);
 assert.equal(selectedTileProgress({...job,state:'completed'},[],64,snap(16,8),0).completedTiles,64);
 assert.equal(selectedTileProgress(null,[event(64,16)],64,snap(64,14)).completedTiles,undefined);
});

test('a persisted downloading state with no worker is interrupted, not downloading',()=>{
 const job={jobId:'a',planId:'plan',state:'downloading',version:40};
 const facts=jobStatusFacts(job,false,[{completedTiles:448,totalTiles:600,occurredAt:'2026-10-01T00:00:00Z'}],600);
 assert.equal(facts.state,'interrupted');assert.equal(facts.workerActive,false);
 assert.equal(facts.completedTiles,448);assert.equal(facts.totalTiles,600);assert.equal(facts.percent,75);
 assert.equal(jobExecutionState(job,true),'downloading');
});
test('unknown progress is not invented and a completed artifact stays completed',()=>{
 assert.equal(jobStatusFacts({jobId:'a',planId:'p',state:'downloading',version:1},true,[],600).completedTiles,null);
 assert.equal(jobExecutionState({state:'completed'},false),'completed');
});
test('resume cache validation is separate from already recorded download progress',()=>{
 const job={jobId:'a',planId:'p',state:'downloading',version:41};
 const facts=jobStatusFacts(job,true,[{completedTiles:448,totalTiles:600},{completedTiles:16,totalTiles:600}],600);
 assert.equal(facts.completedTiles,448);assert.equal(facts.percent,75);
 assert.equal(facts.checkingCache,true);assert.equal(facts.checkedTiles,16);
 const next=jobStatusFacts(job,true,[{completedTiles:448,totalTiles:600},{completedTiles:464,totalTiles:600}],600);
 assert.equal(next.checkingCache,false);assert.equal(next.completedTiles,464);
});
