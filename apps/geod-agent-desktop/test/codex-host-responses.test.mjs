import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {committedPrefix,expandRequest} from '../src-tauri/codex-socket.mjs';
import {join,resolve} from 'node:path';
import {createHost,beginBridgeRequest,bridgeTurnResult,keepBridgeAlive,sendGeneration,assertModelCompletion,assertGenerationSettlement} from '../src-tauri/codex-host.mjs';

test('one committed turn cannot switch sockets or protocols and an ambiguous call cannot be replayed',()=>{
  for(const [stage,channel] of [['delivered','http'],['delivered','socket-b'],['awaiting','socket-a']]){
    const owner={};
    const first=beginBridgeRequest(owner,'socket-a');
    owner.submittedWire='socket-a';
    first.stage=stage;first.busy=false;
    const code=stage==='awaiting'?'CODEX_BRIDGE_PENDING':'CODEX_BRIDGE_INTERRUPTED';
    assert.throws(()=>beginBridgeRequest(owner,channel),e=>e.noReplay&&e.code===code);
    assert.equal(owner.bridge,first);
    assert.equal(bridgeTurnResult({status:'failed'},first).error.code,code);
  }
  const owner={};
  const probe=beginBridgeRequest(owner,'socket-a');
  probe.busy=false; // No request left this process, switching is allowed.
  const sent=beginBridgeRequest(owner,'http');
  owner.submittedWire='http';sent.busy=false;sent.stage='delivered';
  assert.equal(beginBridgeRequest(owner,'http').stage,'reading');
});

test('a socket continuation carries its own previous context once and never accepts another owner',()=>{
  const owner={},previous={owner,model:'local',id:'response-a',input:[{type:'message',role:'user'},{type:'function_call',call_id:'a'}]};
  const input=[{type:'function_call_output',call_id:'a'}];
  const wire={type:'response.create',model:'local',previous_response_id:'response-a',client_metadata:{trace:'local'},input};
  assert.deepEqual(expandRequest(wire,previous,owner),{model:'local',input:[...previous.input,...input],stream:true});
  assert.deepEqual(expandRequest({...wire,previous_response_id:undefined},previous,owner).input,input);
  for(const [request,prior,client] of [[wire,null,owner],[wire,previous,{}],[{...wire,model:'different'},previous,owner],[{...wire,previous_response_id:'response-b'},previous,owner],[{...wire,input:null},previous,owner]]){
    assert.throws(()=>expandRequest(request,prior,client),{code:'CODEX_BRIDGE_CONTEXT'});
  }
  assert.equal(previous.input.length,2);assert.equal(wire.input.length,1);
});

test('the committed prefix is confined to a completed thread, conversation, workspace and model',()=>{
  const params={threadKey:'slot',conversationId:'A',accountId:'owner',workspace:'project'};
  const owner={threadId:'one',params},next={...owner,params:{...params}};
  const old={id:'reply',owner,input:[{role:'user'}],model:'model'};
  const wire={type:'response.create',previous_response_id:'reply',input:[],model:'model'};
  const saved=committedPrefix(old,owner,true);
  assert.equal('owner' in saved,false);
  assert.deepEqual(expandRequest(wire,saved,next).input,old.input);
  assert.throws(()=>expandRequest(wire,old,next));
  assert.throws(()=>expandRequest({...wire,model:'other'},saved,next));
  for(const other of [null,{},{...next,threadId:'two'},...Object.keys(params).map(key=>({...next,params:{...params,[key]:'other'}}))]){
    assert.throws(()=>expandRequest(wire,saved,other),{code:'CODEX_BRIDGE_CONTEXT'});
  }
  assert.equal(committedPrefix(old,owner,false),null);
  assert.equal(committedPrefix({...old,warmup:true},owner,true),null);
  owner.interrupt=true;
  assert.equal(committedPrefix(old,owner,true),null);
});

test('same-thread Core retains one socket over consecutive turns without replaying the provider',{skip:!process.env.GEOD_CODEX_EXE,timeout:45000},async()=>{
  const home=mkdtempSync(join(tmpdir(),'geod-bridge-resume-')),packets=[],requests=[];
  let listener;
  const host=await createHost({codex:process.env.GEOD_CODEX_EXE,home,toolsFile:resolve('src-tauri/codex-tools.json'),
    capabilities:{model:'deepseek-flash',contextWindow:128000,inputModalities:['text']},
    receive:fn=>{listener=fn;return()=>{};},observeTransport:p=>packets.push(p),
    emit:e=>{
      if(e.type!=='model')return;
      requests.push(e);
      listener({type:'response',requestId:e.requestId,value:{state:'settled',generationId:e.generationId,inputTokens:85,outputTokens:12,result:{content:'reply-'+requests.length,toolCalls:[],finishReason:'stop'}}});
    },
  });
  try{
    let thread;
    for(let i=1;i<=3;i++){
      const turn=await host.turn({conversationId:'wssame',workspace:home,permission:'confirmEach',input:'only-this-message-'+i,history:[]},'ws-next-'+i);
      assert.equal(turn.status,'completed',turn.error?.message);assert.equal(turn.text,'reply-'+i);
      thread??=turn.threadId;assert.equal(turn.threadId,thread);
      assert.equal(requests.length,i,'one call per turn');
    }
    const through=packets.filter(p=>!p.warmup);
    assert.equal(through.length,requests.length,'Core silently fell back to HTTP between turns');
    assert.equal(new Set(through.map(p=>p.connection)).size,1);
    assert.equal(new Set(requests.map(r=>r.generationId)).size,3);
    // The policy checkpoint can quote the task in a developer instruction.
    // The actual user/assistant transcript must contain each message once.
    const final=JSON.stringify(requests.at(-1).request.input.filter(item=>item.role==='user'||item.role==='assistant'));
    for(const text of ['only-this-message-1','only-this-message-2','only-this-message-3','reply-1','reply-2'])
      assert.equal(final.split(text).length,2,'the new context must contain exactly one '+text);
  }finally{await host.close();}
});

test('actual Core does not resubmit an uncertain generation if the native bridge loses its reply',{skip:!process.env.GEOD_CODEX_EXE,timeout:45000},async()=>{
 const home=mkdtempSync(join(tmpdir(),'geod-unconfirmed-'));let listener,tools=0;const ids=[];
 const host=await createHost({codex:process.env.GEOD_CODEX_EXE,home,toolsFile:resolve('src-tauri/codex-tools.json'),
  capabilities:{model:'deepseek-flash',contextWindow:128000,inputModalities:['text']},
  receive:fn=>{listener=fn;return()=>{};},emit:event=>{
   if(event.type==='model'){
    ids.push(event.generationId);
    listener({type:'response',requestId:event.requestId,errorCode:'GATEWAY_STREAM_INTERRUPTED',error:'模型结果回传中断'});
   }
   if(event.type==='tool')tools++;
  }});
 try{
   const result=await host.turn({conversationId:'lost-last-event',workspace:home,permission:'confirmEach',input:'只读查看工作区',history:[]});
   assert.equal(ids.length,1,'unknown transport must not start another model generation');
   assert.equal(result.status,'failed');assert.equal(tools,0);
 }finally{await host.close();}
});

test('provider rejection messages follow recorded causes and never guess format failures',()=>{
 for(const [reason,expected] of [['balance',/余额不足/],['rate_limit',/过于频繁/],['authentication',/认证失败/],['unknown',/具体原因暂不可用/]]){
  assert.throws(()=>assertGenerationSettlement({state:'failed',errorCode:'UPSTREAM_REJECTED',upstreamDiagnostic:{reason}}),e=>e.code==='UPSTREAM_REJECTED'&&expected.test(e.message)&&!e.message.includes('格式'));
 }
});

test('durable rejected and uncertain receipts preserve their reason before checking stream completion',()=>{
 for(const errorCode of ['UPSTREAM_OUTPUT_LIMIT','UPSTREAM_INCOMPLETE']){
  const receipt={state:'incomplete',errorCode,inputTokens:10,outputTokens:4096,result:{content:'partial',toolCalls:[]}};
  assert.throws(()=>assertGenerationSettlement(receipt),e=>e.code===errorCode&&/已保存/.test(e.message));
  const chunks=[];assert.throws(()=>sendGeneration({write:c=>chunks.push(c),end(){}},receipt,'partial'),e=>e.code===errorCode);assert.equal(chunks.length,0);
 }
 for(const [state,errorCode] of [['failed','UPSTREAM_REJECTED'],['pending_reconcile','UPSTREAM_MALFORMED'],['pending_reconcile','UPSTREAM_UNKNOWN'],['pending_reconcile','UPSTREAM_INVALID_TOOL']]){
  const generation={state,errorCode};assert.throws(()=>assertGenerationSettlement(generation),e=>e.code===errorCode&&/[\u3400-\u9fff]/u.test(e.message)&&!e.message.includes('PROVIDER_STREAM_INCOMPLETE'));
  const chunks=[];assert.throws(()=>sendGeneration({write:c=>chunks.push(c),end(){}},generation,'failed'),e=>e.code===errorCode);assert.equal(chunks.length,0);
 }
 assert.throws(()=>assertGenerationSettlement({state:'failed',errorCode:'PRIVATE_PROVIDER_DIAGNOSTIC'}),e=>e.code==='GATEWAY_GENERATION_INCOMPLETE'&&!e.message.includes('PRIVATE'));
});

test('actual Core does not repeat a native Responses request rejected before a stream starts',{skip:!process.env.GEOD_CODEX_EXE,timeout:60000},async()=>{
 const home=mkdtempSync(join(tmpdir(),'geod-wire-rejected-'));let listener,models=0,tools=0;
 const host=await createHost({codex:process.env.GEOD_CODEX_EXE,home,toolsFile:resolve('src-tauri/codex-tools.json'),capabilities:{protocol:'responses',model:'gpt-6-luna',contextWindow:128000,inputModalities:['text']},receive:fn=>{listener=fn;return()=>{};},emit:event=>{
  if(event.type==='model'){models++;listener({type:'response',requestId:event.requestId,value:{state:'failed',generationId:event.generationId,errorCode:'UPSTREAM_REJECTED'}});}
  if(event.type==='tool')tools++;
 }});
 try{const result=await host.turn({conversationId:'native-rejected-proof',workspace:home,permission:'fullAccess',input:'现在有哪些图源',history:[]});assert.equal(result.status,'failed');assert.equal(models,1);assert.equal(tools,0);assert.match(result.error.message,/渠道拒绝/);assert.doesNotMatch(result.error.message,/PROVIDER_STREAM_INCOMPLETE/);}finally{await host.close();}
});

test('reasoning-only and output-limited responses cannot complete or execute partial tool calls',()=>{
 for(const result of [{reasoning:'Leg 3 (',content:null,toolCalls:[]},{content:'partial',toolCalls:[],finishReason:'length'},{content:null,toolCalls:[{id:'partial',function:{name:'workspace_status',arguments:'{'}}],finishReason:'length'}]){
  const chunks=[];assert.throws(()=>sendGeneration({write:chunk=>chunks.push(chunk),end(){}},{state:'settled',inputTokens:10,outputTokens:8192,result},'incomplete'),error=>['MODEL_EMPTY_RESPONSE','MODEL_OUTPUT_LIMIT'].includes(error.code));assert.equal(chunks.length,0);
 }
 assert.doesNotThrow(()=>assertModelCompletion({content:'完成',toolCalls:[],finishReason:'stop'}));
 assert.doesNotThrow(()=>assertModelCompletion({content:null,toolCalls:[{}],finishReason:'tool_calls'}));
});

test('actual Core stops on reasoning-only output without retrying the same model request',{skip:!process.env.GEOD_CODEX_EXE,timeout:60000},async()=>{
 const home=mkdtempSync(join(tmpdir(),'geod-reasoning-only-'));let listener,models=0,tools=0;
 const host=await createHost({codex:process.env.GEOD_CODEX_EXE,home,toolsFile:resolve('src-tauri/codex-tools.json'),capabilities:{model:'deepseek-flash',contextWindow:128000,inputModalities:['text']},receive:fn=>{listener=fn;return()=>{};},emit:event=>{
  if(event.type==='model'){models++;listener({type:'delta',requestId:event.requestId,part:'reasoning',text:'Leg 3 ('});listener({type:'response',requestId:event.requestId,value:{state:'settled',generationId:event.generationId,inputTokens:20,outputTokens:8192,result:{content:null,reasoning:'Leg 3 (',toolCalls:[],finishReason:'length'}}});}
  if(event.type==='tool')tools++;
 }});
 try{const result=await host.turn({conversationId:'incomplete-proof',workspace:home,permission:'fullAccess',input:'Respond briefly.',history:[]},'incomplete-run');assert.equal(result.status,'failed');assert.equal(models,1);assert.equal(tools,0);assert.match(result.error.message,/模型输出达到/);}finally{await host.close();}
});

test('actual Core treats explicit sponsor budget and changed-route rejection as terminal',{skip:!process.env.GEOD_CODEX_EXE,timeout:60000},async()=>{
  for(const code of ['SPONSOR_QUOTA_EXCEEDED','SPONSOR_CHANGED']){
    const home=mkdtempSync(join(tmpdir(),'geod-sponsor-error-'));let listener,models=0;
    const host=await createHost({codex:process.env.GEOD_CODEX_EXE,home,toolsFile:resolve('src-tauri/codex-tools.json'),capabilities:{model:'deepseek-flash',contextWindow:128000,inputModalities:['text']},receive:fn=>{listener=fn;return()=>{};},emit:event=>{
      if(event.type==='model'){models++;listener({type:'response',requestId:event.requestId,error:'Explicit sponsor route rejection',errorCode:code});}
    }});
    try{const result=await host.turn({conversationId:'sponsor-error-'+code,workspace:home,permission:'fullAccess',input:'Respond briefly.',history:[]},'sponsor-error-run');assert.equal(result.status,'failed');assert.equal(models,1,'Explicit configuration or budget rejection must not retry');}finally{await host.close();}
  }
});

test('missing supplier usage is not replaced with zero usage',()=>{
  const chunks=[];sendGeneration({write:chunk=>chunks.push(chunk),end(){}},{state:'settled',inputTokens:null,outputTokens:null,result:{content:'回答',toolCalls:[]}},'unknown');
  const completed=chunks.join('').split('\n').filter(line=>line.startsWith('data: ')).map(line=>JSON.parse(line.slice(6))).find(v=>v.type==='response.completed');assert.equal(completed.response.usage,null);
});
test('native Responses completion waits for durable native settlement',{skip:!process.env.GEOD_CODEX_EXE,timeout:60000},async()=>{
  const home=mkdtempSync(join(tmpdir(),'geod-wire-settlement-'));let listener,models=0;const settled=new Set();const packets=[];
  const host=await createHost({codex:process.env.GEOD_CODEX_EXE,home,observeTransport:event=>packets.push(event),toolsFile:resolve('src-tauri/codex-tools.json'),capabilities:{protocol:'responses',model:'deepseek-flash',contextWindow:128000,inputModalities:['text']},receive:fn=>{listener=fn;return()=>{};},emit:async event=>{
    if(event.type==='model'){
      const round=++models,id=`native_${round}`,call='call_native_settlement';
      const output=round===1?[{type:'function_call',id:'fc_native',status:'completed',call_id:call,name:'workspace_status',arguments:'{}'}]:[{type:'message',id:'msg_native',role:'assistant',status:'completed',phase:'final_answer',content:[{type:'output_text',text:'完成',annotations:[]}]}];
      listener({type:'wire',requestId:event.requestId,event:'response.created',value:{type:'response.created',response:{id,object:'response',status:'in_progress',output:[]}}});
      for(const item of output){listener({type:'wire',requestId:event.requestId,event:'response.output_item.added',value:{type:'response.output_item.added',output_index:0,item:{...item,status:'in_progress'}}});if(item.type==='message')listener({type:'wire',requestId:event.requestId,event:'response.output_text.delta',value:{type:'response.output_text.delta',item_id:item.id,output_index:0,content_index:0,delta:'完成'}});listener({type:'wire',requestId:event.requestId,event:'response.output_item.done',value:{type:'response.output_item.done',output_index:0,item}});}
      listener({type:'wire',requestId:event.requestId,event:'response.completed',value:{type:'response.completed',response:{id,object:'response',status:'completed',output,usage:{input_tokens:20,output_tokens:4,total_tokens:24,input_tokens_details:{cached_tokens:0},output_tokens_details:{reasoning_tokens:0}}}}});
      await new Promise(r=>setTimeout(r,200));settled.add(round);
      listener({type:'response',requestId:event.requestId,value:{state:'settled',generationId:event.generationId,result:{content:round===1?null:'完成',toolCalls:[]}}});
    }
    if(event.type==='tool'){assert(settled.has(1),'Tool execution cannot precede durable generation settlement');listener({type:'response',requestId:event.requestId,value:{result:{permission:'fullAccess'}}});}
  }});
  try{const result=await host.turn({conversationId:'native-wire-proof',workspace:home,permission:'fullAccess',input:'检查工作区然后回答。',history:[]},'native-wire-run');assert.equal(result.status,'completed');assert.equal(result.text,'完成');assert.equal(models,2);assert(settled.has(2),'Turn completion cannot precede final generation settlement');
    const requests=packets.filter(packet=>!packet.warmup);
    assert.equal(requests.length,models,'Prewarming must never trigger a model request');
    assert.equal(new Set(requests.map(packet=>packet.connection)).size,1,'All model steps use the same Core socket');
    assert.ok(requests[1].continuation,'The tool result must continue the settled response');
  }finally{await host.close();}
});

test('actual Core resumes a durable tool checkpoint after an uncertain response without replaying unconfirmed calls',{skip:!process.env.GEOD_CODEX_EXE,timeout:60000},async()=>{
 const home=mkdtempSync(join(tmpdir(),'geod-checkpoint-resume-'));let listener,phase=0,models=0,tools=0;
 const options={codex:process.env.GEOD_CODEX_EXE,home,toolsFile:resolve('src-tauri/codex-tools.json'),capabilities:{protocol:'responses',model:'gpt-6-luna',contextWindow:128000,inputModalities:['text']},receive:fn=>{listener=fn;return()=>{};},emit:event=>{
  if(event.type==='model'){
   models++;
   if(phase===1)assert(JSON.stringify(event.request).includes('confirmed-project-delivery-checkpoint'),'Confirmed tool state must survive interruption and host restart');
   const id=`recovery-${models}`;
   const item=phase===1?{type:'message',id:'final',role:'assistant',status:'completed',phase:'final_answer',content:[{type:'output_text',text:'交付完成',annotations:[]}]}:{type:'function_call',id:`fc-${models}`,status:'completed',call_id:`call-${models}`,name:'workspace_status',arguments:'{}'};
   listener({type:'wire',requestId:event.requestId,event:'response.created',value:{type:'response.created',response:{id,object:'response',status:'in_progress',output:[]}}});
   listener({type:'wire',requestId:event.requestId,event:'response.output_item.added',value:{type:'response.output_item.added',output_index:0,item:{...item,status:'in_progress'}}});
   listener({type:'wire',requestId:event.requestId,event:'response.output_item.done',value:{type:'response.output_item.done',output_index:0,item}});
   if(models===2){listener({type:'response',requestId:event.requestId,value:{state:'pending_reconcile',generationId:event.generationId,errorCode:'UPSTREAM_UNKNOWN',result:null}});return;}
   const response={id,object:'response',status:'completed',output:[item],usage:{input_tokens:20,output_tokens:4,total_tokens:24}};
   listener({type:'wire',requestId:event.requestId,event:'response.completed',value:{type:'response.completed',response}});
   listener({type:'response',requestId:event.requestId,value:{state:'settled',generationId:event.generationId,result:{content:phase===1?'交付完成':null,toolCalls:[]}}});
  }
  if(event.type==='tool'){tools++;listener({type:'response',requestId:event.requestId,value:{result:{status:'confirmed-project-delivery-checkpoint'}}});}
 }};
 const params={conversationId:'checkpoint-interruption',workspace:home,permission:'fullAccess',input:'检查工作区并交付',history:[]};
 let host=await createHost(options),thread;
 try{const result=await host.turn(params,'interrupted-attempt');thread=result.threadId;assert.equal(result.status,'failed');assert.equal(models,2);assert.equal(tools,1,'Unsettled tool stream must never execute');}finally{await host.close();}
 phase=1;host=await createHost(options);
 try{const result=await host.turn({...params,input:'从已保存进度继续'},'resumed-attempt');assert.equal(result.status,'completed');assert.equal(result.text,'交付完成');assert.equal(result.threadId,thread);assert.equal(tools,1);assert.equal(models,3);}finally{await host.close();}
});

test('a settled stream restores only its missing suffix before emitting a tool once',()=>{
  const chunks=[];
  const result={reasoning:'查看任务',content:'准备下载',toolCalls:[{id:'test-01',function:{name:'check_plan',arguments:'{}'}}]};
  sendGeneration({write:c=>chunks.push(c),end(){}},{state:'settled',inputTokens:7,outputTokens:16,result},'partial',{streamedText:'准备',streamedReasoning:'查看'});
  const events=chunks.map(c=>JSON.parse(c.split('\ndata: ')[1]));
  assert.deepEqual(events.filter(v=>v.type.endsWith('.delta')).map(v=>v.delta),['任务','下载']);
  assert.equal(events.filter(v=>v.type==='response.output_item.done'&&v.item.type==='function_call').length,1);
  assert.equal(events.filter(v=>v.type==='response.completed').length,1);
});
test('a divergent settlement cannot splice text or dispatch a tool',()=>{
  const chunks=[];
  const result={reasoning:'杭州',content:'核对结果',toolCalls:[{id:'unsafe',function:{name:'run_plan',arguments:'{}'}}]};
  for(const prev of [{streamedText:'已下载'},{streamedReasoning:'南京'}]){
    assert.throws(()=>sendGeneration({write:c=>chunks.push(c),end(){}},{state:'settled',result},'other',prev),e=>e.code==='GATEWAY_STREAM_CONFLICT');
  }
  assert.deepEqual(chunks,[]);
});

test('bridge keepalive is a comment and stops on response close or finish',async()=>{
  const {EventEmitter,once}=await import('node:events');
  for (const end of ['finish','close']){
    const chunks=[],res=Object.assign(new EventEmitter(),{write(chunk){chunks.push(chunk);this.emit('write');}});
    keepBridgeAlive(res,5);
    const next=once(res,'write');
    const timer=setTimeout(()=>res.emit('error',new Error('missing heartbeat')),2000);
    try {await next;} finally {clearTimeout(timer);}
    res.emit(end);
    await new Promise(resolve=>setTimeout(resolve,25));
    assert.deepEqual(chunks,[': keepalive\n\n']);
    assert.equal(res.listenerCount('finish')+res.listenerCount('close'),0);
  }
});

test('the local connection phase never overrides an explicit provider cause or a normal stop',()=>{
  const failure={status:'failed',error:{message:'stream disconnected before completion: Transport error'}};
  assert.equal(bridgeTurnResult(failure).error.phase,'before_request');
  assert.equal(bridgeTurnResult(failure).error.code,'CODEX_BRIDGE_UNAVAILABLE');
  assert.match(bridgeTurnResult({status:'failed',error:{message:'GEOD_CODEX_PIPE_OPEN'}}).error.message,/尚未提交给模型/);
  assert.equal(bridgeTurnResult(failure,{stage:'awaiting'}).error.code,'CODEX_BRIDGE_PENDING');
  assert.equal(bridgeTurnResult(failure,{stage:'delivered'}).error.code,'CODEX_BRIDGE_INTERRUPTED');
  assert.equal(bridgeTurnResult(failure,{conflict:true}).error.code,'GATEWAY_STREAM_CONFLICT');
  const timed={status:'failed',error:{message:'request timed out',codexErrorInfo:'other'}};
  assert.equal(bridgeTurnResult(timed,{stage:'delivered'}),timed);
  assert.equal(bridgeTurnResult(timed,undefined,true).error.code,'CODEX_BRIDGE_UNAVAILABLE');
  assert.equal(bridgeTurnResult(timed,{stage:'delivered'},true).error.code,'CODEX_BRIDGE_INTERRUPTED');
  const upstream={code:'UPSTREAM_TIMEOUT',message:'request timed out'};
  assert.equal(bridgeTurnResult(timed,{failure:upstream},true).error,upstream);
  const typed={...failure,error:{...failure.error,code:'UPSTREAM_NETWORK'}};
  assert.equal(bridgeTurnResult(typed,{stage:'awaiting'},true),typed);
  for(const turn of [{status:'interrupted'},{status:'completed'},{status:'failed',error:{message:'UPSTREAM_REJECTED'}}])
    assert.equal(bridgeTurnResult(turn,{stage:'awaiting'}),turn);
});
