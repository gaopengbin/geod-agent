import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import ts from 'typescript';

async function load(source){
  const js=ts.transpileModule(source,{compilerOptions:{module:ts.ModuleKind.ESNext}}).outputText;
  return import(`data:text/javascript;base64,${Buffer.from(js).toString('base64')}`);
}

const planner=readFileSync(new URL('../src/data-download-tools.ts',import.meta.url),'utf8');
const bridge=await load(planner.replace(/^import .*;\r?\n/gm,'')+`
const declared=[];
export const calls=[];
export const approval={value:false};
export const taskState={id:'persisted-task',planHash:'approved-hash',status:'failed',updatedAt:'before',cleaned:false};
const api={workspaceGet:async()=>({permission:'confirmEach'})};
const invoke=async(command,args)=>{
  calls.push({command,args});
  if(command==='data_download_approval_status')return approval.value;
  if(args.arguments?.keyword==='not supported')throw Error('VECTOR_FILTER_UNSUPPORTED');
  return {taskId:'persisted-task',permission:'confirmEach',requiresPlanConfirmation:true};
};
const dataDownloads={get:async()=>({...taskState}),start:async(...args)=>{calls.push({started:args});return{...taskState,status:'queued'}}};
const compactDataTask=(task)=>task;
const dataDownloadChanged=(...args)=>calls.push({changed:args});
const focusDataTask=(...args)=>calls.push({focused:args});
const previewDataTask=()=>{throw Error('Unexpected preview')};
`);

test('foreground native planning preserves raw conditions and approval state for every source kind',async()=>{
  for(const kind of ['osm','mvt','online','boundary','raster','tiles3d','poi','local']){
    const args={kind,name:'Existing request',boundaryId:'saved-boundary',targetCrs:'EPSG:3857',outputFormats:['gpkg'],keyword:'forwarded',timeRange:['2020-01-01','2020-12-31'],requiredTags:[{key:'brand',value:'Brand A'}],nameContains:'A.*店'};
    const before=bridge.calls.length;
    const result=await bridge.executeDataDownloadTool('conversation','data_download_plan',args,'execution');
    assert.deepEqual(bridge.calls[before],{command:'vector_source_plan',args:{conversationId:'conversation',arguments:args,executionId:'execution'}});
    assert.equal(result.requiresPlanConfirmation,true);
    assert.equal(result.permission,'confirmEach');
    assert.deepEqual(result.outputFormats,['gpkg']);
    assert.deepEqual(args.timeRange,['2020-01-01','2020-12-31']);
  }
  const before=bridge.calls.length;
  await assert.rejects(bridge.executeDataDownloadTool('conversation','data_download_plan',{kind:'osm',keyword:'not supported'},'invalid'),/VECTOR_FILTER_UNSUPPORTED/);
  assert.equal(bridge.calls.length,before+1,'Rejected condition must not create or focus a task');
  for(const [kind,formats] of [['raster',['geotiff']],['tiles3d',['3dtiles']],['osm',['geojson','gpkg']]]){
    const result=await bridge.executeDataDownloadTool('conversation','data_download_plan',{kind,name:'Default formats'},'default');
    assert.deepEqual(result.outputFormats,formats);
  }
});

test('same approved plan retries without another question and new plans still wait for confirmation',async()=>{
  bridge.approval.value=true;const before=bridge.calls.length;
  const result=await bridge.executeDataDownloadTool('conversation','data_download_start',{taskId:'persisted-task',planHash:'approved-hash'},'retry',async()=>{throw Error('Repeated confirmation')});
  assert.equal(result.status,'queued');assert(bridge.calls.slice(before).some(c=>c.started));
  bridge.approval.value=false;let waits=0;bridge.taskState.status='failed';
  await bridge.executeDataDownloadTool('conversation','data_download_start',{taskId:'persisted-task',planHash:'approved-hash'},'new',async check=>{waits++;bridge.taskState.status='queued';assert(await check())});
  assert.equal(waits,1);
  await assert.rejects(bridge.executeDataDownloadTool('conversation','data_download_start',{taskId:'persisted-task',planHash:'different-hash'},'conflict',async()=>{}),/计划参数已变化/);
  await bridge.executeDataDownloadTool('trusted-conversation','data_local_inspect',{relativePath:'file.csv',conversationId:'untrusted-other'},'inspect');
  assert.equal(bridge.calls.at(-1).args.conversationId,'trusted-conversation');
});

const catalog=JSON.parse(readFileSync(new URL('../../../contracts/vector-sources.v1.json',import.meta.url),'utf8'));
const prompts=await load(readFileSync(new URL('../src/vector-source-catalog.ts',import.meta.url),'utf8')
  .replace(/^import catalog .*;\r?\n/,`const catalog=${JSON.stringify(catalog)};\n`)
  .replace(/^import \{getLocale\}from .*;\r?\n/m,`let locale='zh-CN';export const setLocale=(value)=>locale=value;const getLocale=()=>locale;\n`));

test('catalog selection drafts reuse confirmed formats and CRS and distinguish resource discovery',()=>{
  for(const locale of ['zh-CN','en']){
    prompts.setLocale(locale);
    const direct=prompts.vectorSourcePrompt('amap-poi');
    assert.match(direct,locale==='en'?/Reuse the confirmed area, category, output format and CRS/:/沿用当前对话已确认的范围、分类、输出格式和坐标系/);
    assert.doesNotMatch(direct,/Prefer GeoPackage|优先导出/);
    const discovery=prompts.vectorSourcePrompt('overture');
    assert.match(discovery,locale==='en'?/Verify the actual download\/service URL/:/先核对具体数据集地址/);
  }
});

test('catalog access, aliases and pinned administrative snapshots stay explicit',()=>{
  const {vectorSourceMatches:matches,vectorSourceEntries:entries}=prompts;
  assert.equal(entries.filter(e=>matches(e,{access:'requires-key'})).length,2);
  assert(entries.filter(e=>matches(e,{access:'no-key'})).every(e=>e.mode==='download'&&!e.requiresKey));
  assert(entries.filter(e=>matches(e,{access:'channels'})).every(e=>e.plan===null));
  assert(entries.filter(e=>matches(e,{query:'卫生间'})).some(e=>e.id==='osm-toilets'));
  const provinces=entries.find(e=>e.id==='geoboundaries-china-adm1');assert.equal(provinces.snapshot.representedYear,'2019');assert.equal(provinces.snapshot.geometryDetail,'simplified');assert(provinces.plan.sourceUrl.includes('/9469f09/'));
  const districts=entries.find(e=>e.id==='geoboundaries-china-adm2');assert.equal(districts.snapshot.representedYear,'2017');
  assert.equal(new Set(entries.map(e=>e.id)).size,entries.length);
});

test('private business layer selection stays a local import with confirmed CRS and format',()=>{
  for(const locale of ['zh-CN','en']){
    prompts.setLocale(locale);const draft=prompts.vectorSourcePrompt('local-business-layer');
    assert.match(draft,locale==='en'?/Preserve all source attributes/:/保留原始属性/);
    assert.match(draft,locale==='en'?/confirmed source\/target CRS and format/:/已确认的源\/目标坐标系与格式/);
    assert.doesNotMatch(draft,/data_local_inspect|kind=local/);
  }
});
