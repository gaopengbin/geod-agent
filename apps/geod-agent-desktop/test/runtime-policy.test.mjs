import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync,readFileSync,writeFileSync,existsSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join,resolve} from 'node:path';
import {RuntimePolicy,RUNTIME_TOOLS,hash,unsupportedSchemaErrors} from '../src-tauri/runtime-policy.mjs';
import {GEOD_POLICY} from '../src-tauri/runtime-policy-geod.mjs';
import {createHost} from '../src-tauri/codex-host.mjs';
import {ResumedTools} from '../src-tauri/model-input-context.mjs';
import {codexRequest} from '../../../packages/codex-protocol/codex-contract.mjs';
const declared=JSON.parse(readFileSync(new URL('../src-tauri/codex-tools.json',import.meta.url)));
const params={conversationId:'policy-test',input:'下载所选范围，保留确认的参数',permission:'fullAccess',outputCrs:'EPSG:4326'};
function fixture(){const home=mkdtempSync(join(tmpdir(),'geod-policy-'));let now=100000,signals=[];const policy=new RuntimePolicy(home,declared,{now:()=>now,onSignal:s=>signals.push(s)});policy.begin(params,{inputModalities:['text']});return{home,policy,signals,tick:ms=>now+=ms};}

test('stopping an approval wait preserves an uncertain native submission without counting a failure or replaying it',async()=>{
 const {policy,home,signals}=fixture();const args={taskId:'stopped-task',planHash:'approved-plan'};
 policy.setFacts({permission:'fullAccess',outputCrs:params.outputCrs});
 await policy.execute('data_download_start',args,'wait',()=>({error:'USER_STOPPED'}));
 const op=Object.values(policy.state.operations).find(o=>o.tool==='data_download_start');
 assert.equal(op.state,'unknown');assert.equal(op.recovery,'reconcile');
 assert.deepEqual(policy.state.failures,{});assert.equal(policy.state.stagnation,0);assert.equal(signals.length,0);
 const restored=new RuntimePolicy(home,declared);restored.begin(params,{});
 assert.equal((await restored.execute('data_download_start',args,'again',()=>assert.fail('must reconcile first'))).error,'OPERATION_RECONCILIATION_REQUIRED');
 restored.setFacts({permission:'fullAccess',outputCrs:params.outputCrs,imagery:{data:{available:true,tasks:[{taskId:'stopped-task',planHash:'different-plan',state:'completed'}]}}});
 assert.equal(Object.values(restored.state.operations).find(o=>o.tool==='data_download_start').state,'unknown');
 await restored.execute('data_download_get',{taskId:'stopped-task'},'read-receipt',()=>({taskId:'stopped-task',planHash:'approved-plan',status:'completed'}));
 const reused=await restored.execute('data_download_start',args,'after-read',()=>assert.fail('completed task must not restart'));
 assert.equal(reused.taskId,'stopped-task');assert.equal(reused.reconciled,true);assert.deepEqual(restored.state.failures,{});
});

test('an interrupted native plan reopens its durable operation receipt while unknown downloads stay blocked',async()=>{
 const {policy,home}=fixture();const args={sourceId:'fixture',bounds:[1,2,3,4],zoom:15,outputFormats:['geotiff']};let identity;
 await policy.execute('plan_imagery',args,'model-call-a',(_args,id)=>{identity=id;return{error:'USER_STOPPED'};});policy.finish('interrupted');
 const restored=new RuntimePolicy(home,declared);restored.begin(params,{});
 const result=await restored.execute('plan_imagery',args,'model-call-b',(_args,id)=>{assert.equal(id,identity);return{planId:'same-native-plan'};});
 assert.equal(result.planId,'same-native-plan');assert.equal(restored.view().unresolvedOperations.length,0);
 const legacy=fixture();await legacy.policy.execute('plan_imagery',args,'old',()=>({error:'USER_STOPPED'}));for(const op of Object.values(legacy.policy.state.operations))delete op.nativeExecutionId;
 assert.equal((await legacy.policy.execute('plan_imagery',args,'unknown',()=>assert.fail())).error,'OPERATION_RECONCILIATION_REQUIRED');
 legacy.policy.setFacts({permission:'fullAccess',imagery:{available:true,planCount:0,omitted:0,tasks:[]}});
 assert.equal((await legacy.policy.execute('plan_imagery',args,'absent',()=>({planId:'first-native-plan'}))).planId,'first-native-plan');
});

test('a user stop racing the closing callback remains neutral, including when the next run already began',async()=>{
 for(const startNext of [false,true]){
  const {policy}=fixture();let reject;
  const pending=policy.execute('jobs_start',{planId:'native-approval-wait'},'inflight',()=>new Promise((_resolve,fail)=>{reject=fail;}));
  policy.cancel();policy.finish('interrupted');if(startNext)policy.begin(params,{});
  reject(new Error('Codex turn ended'));
  assert.equal((await pending).error,'USER_STOPPED');assert.deepEqual(policy.state.failures,{});
  assert.equal(Object.values(policy.state.operations)[0].state,'unknown');
 }
 const {policy}=fixture();let reject;
 const pending=policy.execute('jobs_start',{planId:'unavailable'},'failure',()=>new Promise((_resolve,fail)=>{reject=fail;}));
 policy.cancel('native-state-unavailable');reject(new Error('State source unavailable'));
 assert.equal((await pending).error,'OPERATION_RESULT_UNKNOWN');assert.equal(Object.values(policy.state.failures).length,1);
});

test('a source credential failure waits for that source, survives a new call and does not block other sources',async()=>{
 const {policy,home}=fixture();
 const facts={permission:'fullAccess',sourceReadiness:{available:true,sources:{a:{state:'missing',revision:'pending'},b:{state:'ready',revision:'b1'}},plans:{'plan-a':['a'],'plan-b':['b']}}};
 policy.setFacts(facts);let calls=0;
 await policy.execute('jobs_start',{planId:'plan-a'},'a1',async()=>{calls++;return {error:'SOURCE_CREDENTIAL_REQUIRED'}});
 assert.equal((await policy.execute('jobs_start',{planId:'plan-a'},'a2',async()=>{throw Error('unchanged credential must not dispatch')})).error,'RECOVERY_CONDITION_UNCHANGED');
 await policy.execute('jobs_start',{planId:'plan-b'},'b1',async()=>({jobId:'job-b',state:'queued'}));
 const restored=new RuntimePolicy(home,declared);restored.begin(params,{});restored.setFacts(facts);
 assert.equal((await restored.execute('jobs_start',{planId:'plan-a'},'a3',()=>{throw Error('restart must preserve blocker')})).error,'RECOVERY_CONDITION_UNCHANGED');
 const unrelated=structuredClone(facts);unrelated.sourceReadiness.sources.b.revision='b2';restored.setFacts(unrelated);
 assert.equal((await restored.execute('jobs_start',{planId:'plan-a'},'a4',()=>{throw Error('another key must not unblock')})).error,'RECOVERY_CONDITION_UNCHANGED');
 unrelated.sourceReadiness.sources.a={state:'ready',revision:'saved'};restored.setFacts(unrelated);
 assert.equal((await restored.execute('jobs_start',{planId:'plan-a'},'a5',async()=>{calls++;return {jobId:'job-a',state:'queued'}})).jobId,'job-a');assert.equal(calls,2);
});

test('backend launch failure waits for native readiness rather than model retries or changed download arguments',async()=>{
 const {policy}=fixture();policy.setFacts({backgroundRuntime:{running:false,error:'BACKGROUND_START'}});
 await policy.execute('jobs_start',{planId:'a'},'first',async()=>({error:'BACKGROUND_START'}));
 assert.equal((await policy.execute('jobs_start',{planId:'b'},'changed-plan',()=>{throw Error('same offline backend')})).error,'RECOVERY_CONDITION_UNCHANGED');
 policy.setFacts({backgroundRuntime:{running:true,pid:17}});
 assert.equal((await policy.execute('jobs_start',{planId:'a'},'restored',async()=>({jobId:'a',state:'queued'}))).jobId,'a');
});

test('vector approvals are per native task and a granted task resumes with unchanged workspace permission',async()=>{
 const{policy}=fixture();const facts={permission:'confirmEach',imagery:{counts:{},tasks:[],data:{counts:{pending:2},tasks:[{taskId:'task-a',state:'pending',planHash:'a'.repeat(64)},{taskId:'task-b',state:'pending',planHash:'b'.repeat(64)}]}}};policy.setFacts(facts);
 const a={taskId:'task-a',planHash:'a'.repeat(64)},b={taskId:'task-b',planHash:'b'.repeat(64)};
 await policy.execute('data_download_start',a,'a1',async()=>({error:'APPROVAL_REQUIRED'}));
 assert.equal((await policy.execute('data_download_start',a,'a2',()=>{throw Error('unchanged must stay blocked')})).error,'RECOVERY_CONDITION_UNCHANGED');
 let second=0;await policy.execute('data_download_start',b,'b1',async()=>{second++;return{error:'APPROVAL_REQUIRED'}});assert.equal(second,1);
 const updated=structuredClone(facts);updated.imagery.data.tasks[0].state='queued';policy.setFacts(updated);
 const resumed=await policy.execute('data_download_start',a,'a3',async()=>({taskId:'task-a',status:'queued'}));assert.equal(resumed.taskId,'task-a');
 assert.equal((await policy.execute('data_download_start',b,'b2',()=>{throw Error('other task still needs approval')})).error,'RECOVERY_CONDITION_UNCHANGED');
});
test('a refusal from one remote feature endpoint does not block independent sources',async()=>{
 const {policy}=fixture();let called=0;
 await policy.execute('data_input_read',{url:'https://denied.test/a'},'denied',async()=>({error:'PERMISSION_DENIED'}));
 const other=await policy.execute('data_input_read',{url:'https://available.test/a'},'other',async()=>{called++;return{featureCount:5};});
 assert.equal(called,1);assert.equal(other.featureCount,5);
 const same=await policy.execute('data_input_read',{url:'https://denied.test/a'},'same',async()=>{throw Error('must not dispatch');});assert.equal(same.error,'RECOVERY_CONDITION_UNCHANGED');
});

test('discovery reuses unchanged catalog pages but connection changes and TTL invalidate them',async()=>{
 const {policy,tick}=fixture();for(const {function:t}of RUNTIME_TOOLS)policy.schemas.set(t.name,t.parameters);let calls=0;const dispatch=async()=>({tools:[{name:'data_download_plan'}],total:1});
 const call=()=>policy.execute('extensions_list',{query:'vector'},crypto.randomUUID(),async()=>{calls++;return dispatch();});
 await call();await call();assert.equal(calls,1);
 policy.setFacts({connectionsRevision:'changed'});await call();assert.equal(calls,2);
 tick(90001);await call();assert.equal(calls,3);
});

test('verified native submissions register exact resources automatically without a bookkeeping tool call',async()=>{
 const {policy,home}=fixture();const artifact={quality:{status:'complete',missingTiles:0},assets:[{id:'raster',bytes:100,sha256:'a'.repeat(64)}]};
 await policy.execute('jobs_start',{planId:'native-plan'},'start',async()=>({jobId:'real-job',state:'queued',backgroundResult:{jobId:'real-job',state:'completed',verified:true,artifact}}));
 const registration=policy.compactView().completionRegistration;assert.equal(registration.complete,true);assert.deepEqual(registration.ids,['real-job']);assert.deepEqual(policy.state.goal.nativeDeliverables,['real-job']);
 policy.finish('completed');assert.equal(policy.state.run.completionRegistration.complete,true);
 const restored=new RuntimePolicy(home,declared);assert.equal(restored.state.nativeResources['real-job'].verified,true);
 assert(!readFileSync(join(home,'execution-decisions.jsonl'),'utf8').includes('goal-update'),'no model-driven registration is needed');
});

test('partial/failed native results and another job identifier cannot pass automatic completion',async()=>{
 const {policy}=fixture(),artifact={quality:{status:'complete',missingTiles:0},assets:[{bytes:100,sha256:'a'.repeat(64)}]};
 for(const [i,state]of ['partial','failed','cancelled','paused'].entries())await policy.execute('jobs_start',{planId:'p'+i},'c'+i,()=>({jobId:'j'+i,state:'queued',backgroundResult:{jobId:'j'+i,state,verified:false,artifact}}));
 await policy.execute('jobs_start',{planId:'wrong'},'wrong',()=>({jobId:'owned',backgroundResult:{jobId:'different',state:'completed',verified:true,artifact}}));
 await policy.execute('jobs_get',{jobId:'requested'},'wrong-read',()=>({jobId:'other',backgroundResult:{jobId:'other',state:'completed',verified:true,artifact}}));
 assert.equal(policy.compactView().completionRegistration.complete,false);assert(Object.values(policy.state.nativeResources).every(r=>!r.verified));
});

test('resuming a manually approved job registers its native receipt without re-submission or completion bookkeeping',async()=>{
 const {policy}=fixture(),artifact={quality:{status:'complete',missingTiles:0},assets:[{bytes:100,sha256:'a'.repeat(64)}]};
 await policy.execute('jobs_get',{jobId:'user-approved'},'read-approved',()=>({jobId:'user-approved',state:'completed',backgroundResult:{jobId:'user-approved',state:'completed',verified:true,artifact}}));
 assert.deepEqual(policy.compactView().completionRegistration.ids,['user-approved']);assert.equal(policy.compactView().completionRegistration.complete,true);
});

test('checkpoint projection omits verbose historical receipts while explicit state pages retain them',()=>{
 const {policy}=fixture();for(let i=0;i<12;i++)policy.state.evidence['old'+i]={id:'old'+i,goalId:'old-goal',verified:false,summary:{data:'x'.repeat(5000)}};
 const full=JSON.stringify(policy.view()),projected=JSON.stringify(policy.context({input:[]}).input);
 assert(projected.length<full.length*.1);assert(policy.view().evidence.some(e=>e.id==='old0'));assert(!projected.includes('xxxxx'));
});

test('all GeoD tools have an explicit adapter, and model state tools cannot bypass schema/native evidence',async()=>{
 for(const t of declared){assert(GEOD_POLICY.tools[t.function.name]||RUNTIME_TOOLS.some(r=>r.function.name===t.function.name),t.function.name);assert.deepEqual(unsupportedSchemaErrors(t.function.parameters),[],t.function.name);}
 const {policy}=fixture();let effects=0;
 const output=await policy.execute('jobs_start',{planId:17},'bad',()=>effects++);assert.equal(output.error,'TOOL_ARGUMENT_INVALID');assert.equal(effects,0);
 assert.equal(policy.update({action:'complete',expectedRevision:policy.state.revision,evidenceIds:['model-says-done']}).error,'COMPLETION_EVIDENCE_REQUIRED');
 assert.equal(policy.update({action:'amend',expectedRevision:1}).error,'TASK_REVISION_CONFLICT');
});
test('unchanged service outage is shared across different search arguments; retry runs below the model and honors cooldown',async()=>{
 const {policy,signals,tick}=fixture();let attempts=0;
 const fail=()=>{attempts++;return{error:'REGISTRY_UNAVAILABLE'};};
 await policy.execute('mcp_registry_search',{query:'provider-a'},'a',fail);assert.equal(attempts,3);
 const blocked=await policy.execute('mcp_registry_search',{query:'different-provider'},'b',fail);assert.equal(blocked.error,'RECOVERY_CONDITION_UNCHANGED');assert.equal(attempts,3);
 await policy.execute('mcp_registry_search',{query:'different-query-again'},'c',fail);assert.equal(signals.length,1);
 tick(30001);await policy.execute('mcp_registry_search',{query:'healthy'},'d',()=>{attempts++;return{candidates:['official']};});assert.equal(attempts,4);assert.equal(policy.state.stagnation,0);
});
test('permission recovery depends on native state; model proposals and another submission ID cannot grant it',async()=>{
 const {policy}=fixture();policy.setFacts({permission:'confirmEach',outputCrs:params.outputCrs});let executed=0;
 const start=()=>{executed++;return{error:'APPROVAL_REQUIRED'};};await policy.execute('jobs_start',{planId:'p1'},'a',start);
 policy.update({action:'amend',expectedRevision:policy.state.revision,objective:'用户已授权'});
 assert.equal((await policy.execute('jobs_start',{planId:'p1'},'b',start)).error,'RECOVERY_CONDITION_UNCHANGED');assert.equal(executed,1);
 policy.setFacts({permission:'fullAccess',outputCrs:params.outputCrs});await policy.execute('jobs_start',{planId:'p2'},'c',()=>{executed++;return{jobId:'j2',state:'queued'};});assert.equal(executed,2);
 policy.setFacts({permission:'confirmEach',outputCrs:params.outputCrs});assert.equal(policy.builtinPre({tool_name:'Bash',tool_use_id:'old-permission',tool_input:{command:'old-authorized-command'}}).error,'WORKSPACE_PERMISSION_CHANGED');
 policy.begin({...params,permission:'confirmEach'},{inputModalities:['text']});assert.equal(policy.builtinPre({tool_name:'Bash',tool_use_id:'new-permission',tool_input:{command:'new-turn-command'}}),null);
});
test('business refusal is scoped to its native object; independent jobs continue and an actual object change permits recovery',async()=>{
 const {policy}=fixture();let executed=0;
 const refused=()=>{executed++;return{error:'PLAN_EXPIRED'};};
 await policy.execute('jobs_start',{planId:'expired'},'expired-1',refused);
 assert.equal((await policy.execute('jobs_start',{planId:'expired'},'expired-2',refused)).error,'RECOVERY_CONDITION_UNCHANGED');assert.equal(executed,1);
 await policy.execute('jobs_start',{planId:'independent'},'independent',()=>{executed++;return{jobId:'other',state:'queued'};});assert.equal(executed,2);
 policy.setFacts({permission:'fullAccess',outputCrs:params.outputCrs,imagery:{tasks:[{planId:'expired',state:'not_started',planHash:'renewed'}]}});
 assert.equal((await policy.execute('jobs_start',{planId:'expired'},'renewed',()=>{executed++;return{jobId:'renewed-job',state:'queued'};})).jobId,'renewed-job');assert.equal(executed,3);
});

test('successful effects deduplicate across call IDs, simultaneous requests, process recreation and turn continuation',async()=>{
 const {policy,home}=fixture();let executed=0,release;const wait=new Promise(r=>release=r);
 const submit=async()=>{executed++;await wait;return{jobId:'job-once',state:'queued'};};
 const first=policy.execute('jobs_start',{planId:'p'},'id1',submit);
 const second=await policy.execute('jobs_start',{planId:'p'},'id2',submit);assert.equal(second.error,'OPERATION_RECONCILIATION_REQUIRED');release();await first;
 assert.equal((await policy.execute('jobs_start',{planId:'p'},'id3',submit)).jobId,'job-once');assert.equal(executed,1);
 policy.finish('completed');const reopened=new RuntimePolicy(home,declared);reopened.begin(params,{inputModalities:['text']});assert.equal((await reopened.execute('jobs_start',{planId:'p'},'id4',submit)).jobId,'job-once');assert.equal(executed,1);
 assert(readFileSync(join(home,'execution-decisions.jsonl'),'utf8').includes('operation-reused'));
});
test('lost side-effect outcome survives a crash; only actual native job state reconciles the submission',async()=>{
 const {policy,home}=fixture();let submitted=0;await policy.execute('jobs_start',{planId:'p'},'x',()=>{submitted++;throw new Error('lost response');});
 const reopened=new RuntimePolicy(home,declared);reopened.begin(params,{inputModalities:['text']});assert.equal((await reopened.execute('jobs_start',{planId:'p'},'y',()=>submitted++)).error,'OPERATION_RECONCILIATION_REQUIRED');assert.equal(submitted,1);
 reopened.setFacts({permission:'fullAccess',outputCrs:params.outputCrs,imagery:{available:true,tasks:[{planId:'p',jobId:'native-job',state:'completed'}]}});
 assert.equal((await reopened.execute('jobs_start',{planId:'p'},'z',()=>submitted++)).jobId,'native-job');assert.equal(submitted,1);
});
test('confirmed requirements inherit across revisions/restart; explicitly invalidated fields are asked again',async()=>{
 const {policy,home}=fixture();let asked=0;const questions=[{id:'resolution',header:'分辨率',question:'使用哪个层级？',options:[{label:'z14',description:'快速'},{label:'z18',description:'详细'}]}];
 const answer=()=>{asked++;return{answers:{resolution:{answers:['z14']}},answeredBy:'user'};};await policy.execute('ask_user',{questions},'a',answer);
 policy.update({action:'amend',expectedRevision:policy.state.revision,objective:'只修改保存位置'});
 const reopened=new RuntimePolicy(home,declared);reopened.begin(params,{inputModalities:['text']});assert((await reopened.execute('ask_user',{questions},'b',answer)).reusedPreviousAnswer);assert.equal(asked,1);
 reopened.update({action:'amend',expectedRevision:reopened.state.revision,invalidateRequirements:['question:resolution']});await reopened.execute('ask_user',{questions},'c',answer);assert.equal(asked,2);
 assert.equal(reopened.state.requirements['conversation.outputCrs'].source,'native-user-selection');
});
test('MCP schema preflight uses discovered current contracts; old capability declarations cannot be reused after change',async()=>{
 const {policy}=fixture();let executed=0;
 const args={connectorId:'map',toolName:'move',arguments:{longitude:'bad'}};
 assert.equal((await policy.execute('mcp_call',args,'1',()=>executed++)).error,'TOOL_DISCOVERY_REQUIRED');
 await policy.execute('extensions_list',{},'2',()=>({connectors:[{connectorId:'map',tools:[{name:'move',inputSchema:{type:'object',properties:{longitude:{type:'number',minimum:-180,maximum:180}},required:['longitude'],additionalProperties:false}}]}]}));
 assert.equal((await policy.execute('mcp_call',args,'3',()=>executed++)).error,'TOOL_ARGUMENT_INVALID');assert.equal(executed,0);
 await policy.execute('mcp_call',{...args,arguments:{longitude:116}},'4',()=>{executed++;return{state:'moved'};});assert.equal(executed,1);
 policy.begin(params,{inputModalities:['text'],model:'changed'});assert.equal((await policy.execute('mcp_call',args,'5',()=>executed++)).error,'TOOL_DISCOVERY_REQUIRED');
});
test('native waits do not trip stagnation, progressing tasks exceed twelve steps, and cancelling blocks new effects',async()=>{
 const {policy,signals}=fixture();for(let i=0;i<40;i++)await policy.execute('jobs_get',{jobId:'j'},String(i),()=>({state:'downloading',completed:i<30?i:29}));assert.equal(signals.length,0);
 for(let i=0;i<16;i++)await policy.execute('workspace_status',{},'progress'+i,()=>({milestone:i}));assert.equal(signals.length,0);
 policy.cancel();let executed=0;assert.equal((await policy.execute('jobs_start',{planId:'p'},'stop',()=>executed++)).error,'EXECUTION_CANCELLED');assert.equal(executed,0);
 assert.equal(policy.builtinPre({tool_name:'exec_command'}).error,'EXECUTION_CANCELLED');
});

test('unsupported MCP constraints block dispatch; repeated invalid nested arguments lead to a strategy review',async()=>{
 const {policy,signals}=fixture();let executed=0;
 policy.learn('extensions_list',{}, {connectors:[{connectorId:'strict',tools:[{name:'strict-tool',inputSchema:{type:'object',properties:{name:{type:'string'}},dependentRequired:{name:['scope']}}},{name:'known-tool',inputSchema:{type:'object',properties:{value:{type:'integer'}},required:['value']}}]}]});
 const unsupported=await policy.execute('mcp_call',{connectorId:'strict',toolName:'strict-tool',arguments:{name:'bad'}},'unsupported',()=>executed++);
 assert.equal(unsupported.error,'TOOL_SCHEMA_UNSUPPORTED');assert.equal(executed,0);
 for(let i=0;i<3;i++)assert.equal((await policy.execute('mcp_call',{connectorId:'strict',toolName:'known-tool',arguments:{value:'wrong-'+i}},'invalid-'+i,()=>executed++)).error,'TOOL_ARGUMENT_INVALID');
 assert.equal(executed,0);assert.equal(signals.length,1);
});

test('Core hook and terminal notifications count one failed operation once and repeated failures trigger review',()=>{
 const {policy,signals}=fixture();
 for(let i=0;i<3;i++){
  const event={tool_name:'Bash',tool_use_id:'failed-'+i,tool_input:{command:'different-failing-command-'+i}};
  assert.equal(policy.builtinPre(event),null);policy.builtinPost({...event,tool_response:{exit_code:1}});
  policy.coreItemCompleted({type:'commandExecution',id:event.tool_use_id,status:'failed',exitCode:1});
  assert.equal(policy.state.stagnation,i+1);
 }
 assert.equal(signals.length,1);
});
test('bulk effect results remain in protected files, checkpoints contain bounded evidence, and final replies do not complete goals',async()=>{
 const {policy,home}=fixture();const result={jobId:'large',coordinates:Array.from({length:10000},(_,i)=>[i,i])};await policy.execute('data_download_start',{taskId:'t',planHash:'approved-hash'},'x',()=>result);
 const checkpoint=readFileSync(join(home,'execution-checkpoint.json'),'utf8');assert(checkpoint.length<10000);assert.equal(Object.values(policy.state.operations)[0].resultRef.length,69);
 assert.deepEqual(await policy.execute('data_download_start',{taskId:'t',planHash:'approved-hash'},'again',()=>assert.fail('duplicate')),result);
 policy.finish('completed');assert.equal(policy.state.goal.state,'active');assert.equal(policy.state.run.state,'completed');
 assert.equal(policy.builtinPre({tool_name:'view_image'}).error,'EXECUTION_CANCELLED');policy.begin(params,{inputModalities:['text']});assert.equal(policy.builtinPre({tool_name:'view_image'}).error,'MODEL_IMAGE_UNSUPPORTED');
 assert.equal(hash({state:'completed',readAt:1}),hash({state:'completed',readAt:2}));
});

test('real bundled Codex: schema rejection and duplicate effects stay outside the executor, checkpoint reaches the next model round',{skip:!process.env.GEOD_CODEX_EXE,timeout:60000},async()=>{
 const home=mkdtempSync(join(tmpdir(),'geod-policy-core-'));let listener,round=0,effects=0;const requests=[];
 const host=await createHost({codex:process.env.GEOD_CODEX_EXE,home,toolsFile:resolve('src-tauri/codex-tools.json'),receive:fn=>{listener=fn;return()=>{};},emit:event=>{
  if(event.type==='model'){
   requests.push(event.request);const r=++round;
   const call=r<4?{id:'policy-call-'+r,type:'function',function:{name:'jobs_start',arguments:JSON.stringify({planId:r===1?123:'native-plan'})}}:null;
   listener({type:'response',requestId:event.requestId,value:{generationId:event.generationId,state:'settled',inputTokens:1,outputTokens:1,result:{content:call?null:'已提交一次',toolCalls:call?[call]:[]}}});
  }else if(event.type==='tool'){effects++;listener({type:'response',requestId:event.requestId,value:{result:{jobId:'native-job',state:'queued'}}});}
 }});
 try{const result=await host.turn({...params,workspace:home,history:[]});assert.equal(result.status,'completed');assert.equal(effects,1);assert.equal(round,4);assert(JSON.stringify(requests[1]).includes('TOOL_ARGUMENT_INVALID'));assert(readFileSync(join(home,'execution-decisions.jsonl'),'utf8').includes('operation-reused'));assert(JSON.stringify(requests[3]).includes('native-job'));assert(readFileSync(join(home,'execution-checkpoint.json'),'utf8').includes('native-job'));}
 finally{await host.close();}
});

test('upgrade relay requires a registered carrier, a selected contract and an unused call id from this run',()=>{
 const module=declared.find(t=>t.function.name==='mcp_result_export');
 const relay=new ResumedTools([module]);
 const unrelated={tools:[{type:'function',name:'workspace_status'}]};
 assert.strictEqual(relay.complete(unrelated),unrelated);
 const registered={tools:[{type:'function',name:'mcp_call'}]};
 const upgraded=relay.complete(registered);
 assert(upgraded.tools.some(t=>t.name===module.function.name));
 const item={type:'function_call',call_id:'one',name:module.function.name,id:'fc_one',arguments:'{"executionId":"fixture"}'};
 const done={type:'response.output_item.done',item};
 relay.select(registered);
 assert.deepEqual(relay.frame(done),done,'unselected tools never enter the relay');
 relay.select(relay.complete(registered));
 assert.equal(relay.frame({type:'response.output_item.added',item}).item.name,'mcp_call');
 assert.equal(relay.frame({type:'response.function_call_arguments.delta',item_id:item.id,delta:'x'}),null);
 const record=relay.frame(done).item;
 assert.deepEqual(relay.restore(record),item);
 const input={tool:record.name,callId:item.call_id,arguments:JSON.parse(record.arguments)};
 const unknown=e=>e.code==='TOOL_CONTRACT_MISMATCH';
 assert.throws(()=>new ResumedTools([module]).unwrap(input,true),unknown);
 assert.throws(()=>relay.unwrap({...input,callId:'foreign'},true),unknown);
 assert.throws(()=>relay.unwrap({...input,arguments:{...input.arguments,toolName:'jobs_start'}},true),unknown);
 assert.throws(()=>relay.unwrap({...input,arguments:{...input.arguments,arguments:{raw:'{}'}}},true),unknown);
 assert.deepEqual(relay.unwrap(input,true),{tool:item.name,callId:item.call_id,arguments:{executionId:'fixture'}});
 assert.throws(()=>relay.unwrap(input,true),unknown);
 assert.throws(()=>relay.frame(done),unknown);
});

test('real bundled Codex refreshes dynamic contracts on durable thread resume while preserving historical calls',{skip:!process.env.GEOD_CODEX_EXE,timeout:60000},async()=>{
 const home=mkdtempSync(join(tmpdir(),'geod-policy-contract-')),oldFile=join(home,'old-tools.json');
 writeFileSync(oldFile,JSON.stringify(declared.filter(t=>t.function.name!=='mcp_result_export')));
 // Ask for the relevant tool family in both phases. An imagery-only prompt
 // legitimately projects out the export schema, even in a fresh thread.
 const input={...params,input:'请通过 MCP 连接器导出结果，保留确认的参数',workspace:home,history:[]};
 let listener,phase=0,threadId;
 const requests=[[],[]],calls=[];
 const make=toolsFile=>createHost({codex:process.env.GEOD_CODEX_EXE,home,toolsFile,receive:fn=>{listener=fn;return()=>{};},emit:event=>{
  if(event.type==='model'){
   const first=requests[phase].push(event.request)===1;
   const call={id:phase?'upgraded-call':'history-call',type:'function',function:phase
     ?{name:'mcp_result_export',arguments:'{"executionId":"fixture"}'}:{name:'workspace_status',arguments:'{}'}};
   listener({type:'response',requestId:event.requestId,value:{generationId:event.generationId,state:'settled',inputTokens:1,outputTokens:1,result:{content:first?null:'完成',toolCalls:first?[call]:[]}}});
  }else if(event.type==='tool'){
   calls.push([event.tool,event.arguments,event.callId]);
   listener({type:'response',requestId:event.requestId,value:{result:{status:phase?'fixture-ok':'historical-native-marker'}}});
  }
 }});
 let host=await make(oldFile);
 try{const result=await host.turn(input);assert.equal(result.status,'completed');threadId=result.threadId;}finally{await host.close();}
 phase=1;host=await make(resolve('src-tauri/codex-tools.json'));
 try{const result=await host.turn(input);assert.equal(result.status,'completed');assert.equal(result.threadId,threadId);}finally{await host.close();}
 // Assertions belong outside the model callback. A thrown assertion must
 // never leave a Core request waiting for its reply.
 const old=codexRequest(requests[0][0]),current=codexRequest(requests[1][0]),last=codexRequest(requests[1].at(-1));
 const hasExport=contract=>contract.tools.some(t=>t.function.name==='mcp_result_export');
 assert(!hasExport(old));
 assert(hasExport(current),'Resume must install the new callable contract');
 assert(JSON.stringify(current.messages).includes('historical-native-marker'));
 assert.deepEqual(calls,[['workspace_status',{},'history-call'],['mcp_result_export',{executionId:'fixture'},'upgraded-call']]);
 assert(last.messages.some(m=>m.tool_calls?.some(c=>c.id==='upgraded-call'&&c.function.name==='mcp_result_export')));
 assert(JSON.stringify(last.messages).includes('fixture-ok'));
});

test('real bundled Codex command hooks enforce native preflight before a filesystem effect',{skip:!process.env.GEOD_CODEX_EXE,timeout:60000},async()=>{
 const home=mkdtempSync(join(tmpdir(),'geod-policy-hook-core-'));let listener,round=0,preflights=0,hookStarts=0;const marker=join(home,'must-not-exist.txt');
 const host=await createHost({codex:process.env.GEOD_CODEX_EXE,home,toolsFile:resolve('src-tauri/codex-tools.json'),capabilities:{runtimePolicyNative:true},receive:fn=>{listener=fn;return()=>{};},emit:event=>{
  if(event.type==='policyState'){preflights++;listener({type:'response',requestId:event.requestId,value:round===0?{permission:'fullAccess',outputCrs:params.outputCrs}:{error:'ACCOUNT_CHANGED',message:'Native identity no longer matches this run'}});}
  if(event.type==='event'&&event.method==='hook/started'&&event.params.run.eventName==='preToolUse')hookStarts++;
  if(event.type==='model'){
   const first=round++===0,call=first?{id:'builtin-policy',type:'function',namespace:'functions',function:{name:'exec_command',arguments:JSON.stringify({cmd:`Set-Content -LiteralPath '${marker.replaceAll("'","''")}' -Value 'unexpected'`,yield_time_ms:1000,max_output_tokens:1000})}}:null;
   listener({type:'response',requestId:event.requestId,value:{generationId:event.generationId,state:'settled',inputTokens:1,outputTokens:1,result:{content:call?null:'调用被运行层阻止',toolCalls:call?[call]:[]}}});
  }
 }});
 try{await host.turn({...params,workspace:home,history:[]});assert(preflights>=2&&hookStarts>0,'The actual Core command must traverse the native policy hook');assert(!existsSync(marker),'The command cannot execute after a failed preflight');}
 finally{await host.close();}
});

test('completion requires every declared deliverable and a complete, hashed native artifact manifest',async()=>{
 const {policy}=fixture();policy.update({action:'amend',expectedRevision:policy.state.revision,deliverables:['j1','j2']});
 const manifest=id=>({jobId:id,quality:{status:'complete',missingTiles:0},assets:[{bytes:100,sha256:'a'.repeat(64)}]});
 await policy.execute('artifacts_inspect',{jobId:'j1'},'inspect1',()=>manifest('j1'));
 let evidenceIds=Object.values(policy.state.evidence).map(e=>e.id);
 assert.equal(policy.update({action:'complete',expectedRevision:policy.state.revision,evidenceIds}).error,'COMPLETION_EVIDENCE_REQUIRED');
 await policy.execute('artifacts_inspect',{jobId:'j2'},'inspect-partial',()=>({...manifest('j2'),quality:{status:'partial',missingTiles:1}}));
 evidenceIds=Object.values(policy.state.evidence).filter(e=>e.verified).map(e=>e.id);assert.equal(policy.update({action:'complete',expectedRevision:policy.state.revision,evidenceIds}).error,'COMPLETION_EVIDENCE_REQUIRED');
 await policy.execute('artifacts_inspect',{jobId:'j2'},'inspect2',()=>manifest('j2'));evidenceIds=Object.values(policy.state.evidence).filter(e=>e.verified).map(e=>e.id);
 assert.equal(policy.update({action:'complete',expectedRevision:policy.state.revision,evidenceIds}).goal.state,'complete');
 assert.equal((await policy.execute('artifacts_inspect',{jobId:'j2'},'redundant',()=>assert.fail('unnecessary extra verification'))).error,'TASK_ALREADY_COMPLETE');
 assert.equal(policy.builtinPre({tool_name:'Bash',tool_use_id:'unnecessary-shell',tool_input:{command:'inspect-again'}}).error,'TASK_ALREADY_COMPLETE');
});
test('user steering invalidates generated sibling calls and unresolved opaque Core effects survive restart',async()=>{
 const {policy,home}=fixture();policy.bindCall('old-call',policy.state.revision);policy.steer('只修改分辨率，不修改其他要求');let dispatched=0;
 assert.equal((await policy.execute('jobs_start',{planId:'p'},'old-call',()=>dispatched++)).error,'TASK_REVISION_CHANGED');assert.equal(dispatched,0);
 const event={tool_name:'apply_patch',tool_use_id:'patch',tool_input:{patch:'fixture opaque operation'}};assert.equal(policy.builtinPre(event),null);
 const reopened=new RuntimePolicy(home,declared);reopened.begin(params,{inputModalities:['text']});assert.equal(reopened.builtinPre(event).error,'OPERATION_RECONCILIATION_REQUIRED');
});

test('native MCP aliases share failure conditions and operation identities with their direct tools',async()=>{
 const {policy}=fixture();const schema=declared.find(t=>t.function.name==='data_download_start').function.parameters;
 await policy.execute('extensions_list',{},'discovery',()=>({connectors:[{connectorId:'builtin-data-downloads',tools:[{name:'data_download_start',inputSchema:schema}]}]}));
 let submitted=0;const args={taskId:'t',planHash:'p'};await policy.execute('data_download_start',args,'a',()=>{submitted++;return{taskId:'t',status:'queued'};});
 const same=await policy.execute('mcp_call',{connectorId:'builtin-data-downloads',toolName:'data_download_start',arguments:args},'b',()=>submitted++);
 assert.equal(submitted,1);assert.equal(same.result.taskId,'t');
});
test('independent batch items keep progressing after an uncertain submission and capability failures permit a valid alternative',async()=>{
 const {policy}=fixture();await policy.execute('jobs_start',{planId:'uncertain'},'one',()=>{throw new Error('lost acknowledgement');});let count=0;
 assert.equal((await policy.execute('jobs_start',{planId:'independent'},'two',()=>{count++;return{jobId:'independent-job',state:'queued'};})).jobId,'independent-job');assert.equal(count,1);
 const tools=['missing','valid'].map(name=>({name,inputSchema:{type:'object',properties:{},additionalProperties:false},annotations:{readOnlyHint:true}}));
 await policy.execute('extensions_list',{},'discover',()=>({connectors:[{connectorId:'other-service',tools}]}));
 await policy.execute('mcp_call',{connectorId:'other-service',toolName:'missing',arguments:{}},'bad-capability',()=>({connectorId:'other-service',toolName:'missing',result:{error:'TOOL_NOT_FOUND'}}));
 const valid=await policy.execute('mcp_call',{connectorId:'other-service',toolName:'valid',arguments:{}},'alternative',()=>({connectorId:'other-service',toolName:'valid',result:{found:true}}));assert.equal(valid.result.found,true);
});
test('fresh native completion evidence avoids redundant inspection and partial ledger states do not pass acceptance',()=>{
 const {policy}=fixture();policy.update({action:'amend',expectedRevision:policy.state.revision,deliverables:['j']});
 policy.setFacts({permission:'fullAccess',outputCrs:params.outputCrs,imagery:{available:true,tasks:[{planId:'p',jobId:'j',state:'partial'}]}});
 assert.equal(policy.update({action:'complete',expectedRevision:policy.state.revision,evidenceIds:[]}).error,'COMPLETION_EVIDENCE_REQUIRED');
 policy.setFacts({permission:'fullAccess',outputCrs:params.outputCrs,imagery:{available:true,tasks:[{planId:'p',jobId:'j',state:'completed'}]}});
 assert.equal(policy.update({action:'complete',expectedRevision:policy.state.revision,evidenceIds:Object.values(policy.state.evidence).filter(e=>e.verified).map(e=>e.id)}).goal.state,'complete');
});

test('real bundled Core settles file operation checkpoints from hook or terminal item evidence',{skip:!process.env.GEOD_CODEX_EXE,timeout:60000},async()=>{
 const home=mkdtempSync(join(tmpdir(),'geod-policy-patch-core-'));let listener,round=0;const workspace=join(home,'workspace');await import('node:fs').then(fs=>fs.mkdirSync(workspace));const marker=join(workspace,'fixture.txt');
 const host=await createHost({codex:process.env.GEOD_CODEX_EXE,home,toolsFile:resolve('src-tauri/codex-tools.json'),receive:fn=>{listener=fn;return()=>{};},emit:event=>{
  if(event.type==='model'){
   const call=round++===0?{id:'policy-patch',type:'function',custom:true,namespace:'functions',function:{name:'apply_patch',arguments:'{}'},input:'*** Begin Patch\n*** Add File: fixture.txt\n+actual local fixture\n*** End Patch'}:null;
   listener({type:'response',requestId:event.requestId,value:{generationId:event.generationId,state:'settled',inputTokens:1,outputTokens:1,result:{content:call?null:'完成本地文件写入',toolCalls:call?[call]:[]}}});
  }else if(event.type==='request')listener({type:'response',requestId:event.requestId,value:{decision:'accept'}});
 }});
 try{await host.turn({...params,workspace,history:[]});const journal=readFileSync(join(home,'execution-decisions.jsonl'),'utf8');assert(journal.includes('core-tool-preflight'));assert(journal.includes('core-tool-result')||journal.includes('core-item-result'));assert(Object.values(JSON.parse(readFileSync(join(home,'execution-checkpoint.json'))).operations).some(o=>o.tool==='core:apply_patch'&&o.state==='reported'));}
 finally{await host.close();}
});
