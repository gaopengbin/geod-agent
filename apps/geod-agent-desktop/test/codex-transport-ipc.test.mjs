import test from 'node:test';
import assert from 'node:assert/strict';
import {once} from 'node:events';
import {mkdtempSync, readFileSync} from 'node:fs';
import {request, Server} from 'node:http';
import {connect} from 'node:net';
import {tmpdir} from 'node:os';
import {join, resolve} from 'node:path';
import {WebSocket} from 'ws';
import {createHost, openResponsesPipe, pipeOrigin, usesResponsesPipe} from '../src-tauri/codex-host.mjs';

const windows = process.platform === 'win32';
const codex = process.env.GEOD_CODEX_EXE;
const pathFor = id => '\\\\.\\pipe\\geod-responses-' + id;
const route = '/geod-ipc-v1/responses';
const open = async (id, token, endpoint = route, origin) => {
  const client = new WebSocket('ws://127.0.0.1:0' + endpoint, {
    createConnection: () => connect(pathFor(id)),
    handshakeTimeout: 3000,
    headers: {authorization:'Bearer ' + token},
    origin,
  });
  await once(client, 'open');
  return client;
};
const ask = async (socket, text, warmup = false) => {
  const pending = once(socket, 'message');
  socket.send(JSON.stringify({type:'response.create', model:'local', input:[text], generate:!warmup}));
  return JSON.parse((await pending)[0].toString());
};

test('Windows Responses endpoints authenticate before upgrade and isolate simultaneous pipe clients',
  {skip:!windows, timeout:12000}, async t => {
    const received = [], observed = [];
    const pipe = async name => {
      const owner = {name};
      const endpoint = await openResponsesPipe({
        authorize:req => req.headers.authorization === 'Bearer ' + name,
        getOwner:() => owner,
        modelError:err => ({message:err.message}),
        observe:event => observed.push(event),
        respond:(body, channel, active) => {
          received.push([active.name, ...body.input]);
          channel.sendEvent({type:'response.completed',response:{id:active.name, output:body.input}});
        }
      });
      t.after(() => endpoint.close());
      return endpoint.id;
    };
    const [a,b] = await Promise.all([pipe('north'), pipe('south')]);
    assert.notEqual(a,b);
    assert.match(a,/^[a-f0-9]{64}$/);
    await assert.rejects(open(a, 'south'));
    await assert.rejects(open(a, 'north', '/responses'));
    await assert.rejects(open(a, 'north', route, 'https://untrusted.invalid'));
    const post = request({socketPath:pathFor(a), path:route, agent:false, method:'POST',
      headers:{authorization:'Bearer north'}});
    const response = once(post, 'response');
    post.end('{}');
    const [res] = await response;
    res.resume();
    assert.equal(res.statusCode,404);
    const [north,south] = await Promise.all([open(a, 'north'),open(b, 'south')]);
    await Promise.all([ask(north,'warmup',true),ask(south,'warmup',true)]);
    assert.equal(received.length,0);
    const answers = await Promise.all([ask(north,'A'),ask(south,'B')]);
    assert.deepEqual(answers.map(item => item.response.id),['north','south']);
    assert.deepEqual(received.sort(),[['north','A'],['south','B']]);
    assert.deepEqual(observed.map(packet => packet.transport),Array(4).fill('pipe'));
    assert.equal(new Set(observed.map(packet => packet.connection)).size,2);
    north.close();
    south.close();
  });

test('Windows does not open a TCP listener when the model pipe cannot bind',
  {skip:!windows, timeout:6000}, async t => {
    const listens = [];
    t.mock.method(Server.prototype,'listen',function(options){
      listens.push(options);
      queueMicrotask(() => this.emit('error', Object.assign(new Error('denied'), {code:'EACCES'})));
      return this;
    });
    await assert.rejects(openResponsesPipe({}), {code:'CODEX_BRIDGE_UNAVAILABLE'});
    assert.equal(listens.length,1);
    assert.ok(listens[0].path.startsWith(pathFor('')));
    assert.equal(listens[0].port,undefined);
  });

const real = windows && codex && usesResponsesPipe(codex);
if (windows && process.env.GEOD_REQUIRE_CODEX_IPC === '1') {
  test('the configured Core is the paired Windows build', () => assert.equal(real,true));
}

// Fault injection intercepts only this test process' GeoD server. There is
// no replacement model after a broken upgrade or an unconfirmed submission.
for (const phase of ['upgrade','submitted','after-tool']) {
  test('paired Core fails closed on a broken Responses pipe at ' + phase,
    {skip:!real,timeout:45000}, async t => {
      const home = mkdtempSync(join(tmpdir(),'geod-pipe-'+phase+'-'));
      let socket,receive,upgrades=0,tools=0;
      const models=[], listeners=[];
      const emit = Server.prototype.emit;
      const listen = Server.prototype.listen;
      t.mock.method(Server.prototype,'listen',function(options,...rest){
        listeners.push(options);
        return listen.call(this,options,...rest);
      });
      t.mock.method(Server.prototype,'emit',function(event,...args){
        if(event==='upgrade' && args[0].url===route){
          socket=args[1];
          upgrades++;
          if(phase==='after-tool' && tools){
            // Simulate a stalled handshake on the next step. Do not send a
            // provider error, since the second request never reached GeoD.
            socket.pause();
            t.signal.addEventListener('abort',()=>socket.destroy(),{once:true});
            return true;
          }
          if(phase==='upgrade'){
            socket.end('HTTP/1.1 426 Upgrade Required\r\nContent-Length: 0\r\nConnection: close\r\n\r\n');
            return true;
          }
        }
        return emit.call(this,event,...args);
      });
      const host = await createHost({
        codex,home,toolsFile:resolve('src-tauri/codex-tools.json'),
        receive:fn => { receive=fn;return()=>{}; },
        emit:event=>{
          if(event.type==='tool'){
            tools++;
            socket.destroy();
            receive({type:'response',requestId:event.requestId,value:{result:{status:'confirmed'}}});
          }
          if(event.type==='model'){
            models.push(event.generationId);
            if(phase==='after-tool'){
              receive({type:'response',requestId:event.requestId,value:{
                state:'settled',generationId:event.generationId,inputTokens:19,outputTokens:7,
                result:{content:null,toolCalls:[{id:'call-one',function:{name:'workspace_status',arguments:'{}'}}]}
              }});
            }else socket.destroy();
          }
        }
      });
      try {
        const turn=await host.turn({conversationId:'fault-'+phase,workspace:home,permission:'confirmEach',
          input:'只回复已收到',history:[]});
        assert.equal(turn.status,'failed');
        assert.equal(models.length,phase==='upgrade'?0:1);
        const expected={upgrade:'CODEX_BRIDGE_UNAVAILABLE',submitted:'CODEX_BRIDGE_PENDING','after-tool':'CODEX_BRIDGE_INTERRUPTED'};
        assert.equal(turn.error?.code,expected[phase],JSON.stringify(turn.error));
        assert.equal(tools,phase==='after-tool'?1:0);
        if(phase==='after-tool'){
          assert.equal(turn.error.phase,'delivered');
          assert.equal(upgrades,2);
        }
        assert.ok(upgrades>0);
        assert.ok(listeners.every(options=>options.path && options.port===undefined));
        const config=readFileSync(join(home,'config.toml'),'utf8');
        assert.ok(config.includes('base_url = "' + pipeOrigin + '"'));
        const endpoints = listeners.filter(options => options.path.startsWith(pathFor('')));
        assert.equal(endpoints.length, 1);
        const id = endpoints[0].path.slice(pathFor('').length);
        assert.match(id, /^[a-f0-9]{64}$/);
        // Codex writes SHA-256 trust pins for its hooks. Match the actual
        // ephemeral endpoint even if it were embedded in one of those pins.
        assert.equal(config.includes(id), false);
        assert.doesNotMatch(config, /geod-responses-|GEOD_CODEX_PIPE_ID/);
        assert.doesNotMatch(config.replace(/^trusted_hash = "sha256:[a-f0-9]{64}"\r?$/gm, ''), /[a-f0-9]{64}/);
      } finally { socket?.destroy(); await host.close(); }
    });
}

test('paired Windows Core keeps two simultaneous turns and their continuations on separate pipes',
  {skip:!real,timeout:45000},async t=>{
    // Hold both requests until they overlap. A TCP path, shared callback table
    // or leaked committed prefix is a genuine test failure.
    const pending=new Map(), clients=[], allIds=new Set();
    for(const name of ['north','south']){
      const home=mkdtempSync(join(tmpdir(),'geod-pipe-dual-'));
      const packets=[], calls=[];
      let receive;
      const host=await createHost({
        codex,home,toolsFile:resolve('src-tauri/codex-tools.json'),
        receive:fn=>{receive=fn;return()=>{};},observeTransport:p=>packets.push(p),
        emit:event=>{
          if(event.type!=='model')return;
          calls.push(event);
          allIds.add(event.generationId);
          pending.set(name,()=>receive({type:'response',requestId:event.requestId,
            value:{state:'settled',generationId:event.generationId,inputTokens:12,outputTokens:4,
              result:{content:'answer-'+name+'-'+calls.length,toolCalls:[],finishReason:'stop'}}}));
          if(pending.size===2){
            const replies=[...pending.values()].reverse();
            pending.clear();
            for(const send of replies)send();
          }
        }
      });
      let closing;
      const close=()=>closing??=host.close();
      t.after(close);
      t.signal.addEventListener('abort',close,{once:true});
      clients.push({name,home,host,packets,calls});
    }
    for(const turn of [1,2]){
      const results=await Promise.all(clients.map(({name,home,host})=>host.turn({
        conversationId:'thread-'+name,workspace:home,permission:'confirmEach',
        input:'question-'+name+'-'+turn,history:[]
      },name+'-'+turn)));
      assert.notEqual(results[0].threadId,results[1].threadId);
      for(const [i,result]of results.entries()){
        const {name,calls,packets}=clients[i];
        assert.equal(result.status,'completed',result.error?.message);
        assert.equal(result.text,'answer-'+name+'-'+turn);
        assert.equal(calls.length,turn);
        const transcript=JSON.stringify(calls.at(-1).request.input);
        assert.ok(transcript.includes('question-'+name+'-1'));
        assert.ok(!transcript.includes('question-'+clients[1-i].name+'-'));
        assert.ok(!transcript.includes('answer-'+clients[1-i].name+'-'));
        assert.equal(packets.filter(p=>!p.warmup).length,turn);
        assert.ok(packets.every(p=>p.transport==='pipe'));
        assert.equal(new Set(packets.map(p=>p.connection)).size,1);
      }
      assert.notEqual(clients[0].packets[0].connection,clients[1].packets[0].connection);
      assert.equal(allIds.size,2*turn);
    }
  });
