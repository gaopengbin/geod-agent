// A PowerShell wrapper may exit successfully after a failed child. Always
// give Core an explicit PreToolUse decision if the native check is missing.
import {readFileSync} from 'node:fs';

import {request} from 'node:http';
import {createHash} from 'node:crypto';

async function check(endpoint,event){
  const token=process.env.GEOD_CODEX_BRIDGE_TOKEN;
  if(!token)throw Error('Missing policy session');
  const headers={authorization:'Bearer '+token,'content-type':'application/json'};
  const body=JSON.stringify(event),signal=AbortSignal.timeout(6500);
  if(process.platform==='win32'&&endpoint.pipe){
    const socketPath='\\\\.\\pipe\\geod-policy-'+createHash('sha256').update(token).digest('hex');
    if(endpoint.pipe!==socketPath)throw Error('Incorrect policy session');
    const response=await new Promise((resolve,reject)=>{
      const req=request({socketPath,agent:false,path:'/runtime-policy',method:'POST',headers,signal},resolve);
      req.once('error',reject);req.end(body);
    });
    if(response.statusCode!==200){response.destroy();throw Error('Policy unavailable');}
    response.setEncoding('utf8');let text='';
    for await(const part of response){
      text+=part;
      if(text.length>64*1024)throw Error('Invalid policy response');
    }
    return JSON.parse(text);
  }
  const url=new URL(endpoint.url);
  if(url.protocol!=='http:'||!['127.0.0.1','[::1]'].includes(url.hostname)||url.pathname!=='/runtime-policy')throw Error('Invalid policy endpoint');
  const response=await fetch(url,{method:'POST',redirect:'error',headers,body,signal});
  if(!response.ok)throw Error('Execution policy unavailable');
  return response.json();
}

let event;
try {
  process.stdin.setEncoding('utf8');
  let text='';
  for await (const chunk of process.stdin) text+=chunk;
  event=JSON.parse(text);
  const endpoint=JSON.parse(readFileSync(process.argv[2],'utf8'));
  const result=await check(endpoint,event);
  if (!result || typeof result!=='object' || Array.isArray(result))throw new Error('Invalid policy response');
  process.stdout.write(JSON.stringify(result));
} catch {
  if (event?.hook_event_name === 'PostToolUse') {
    process.stderr.write('GeoD could not confirm the tool result');
    process.exitCode=2;
  } else {
    process.stdout.write(JSON.stringify({hookSpecificOutput:{
      hookEventName:'PreToolUse',permissionDecision:'deny',
      permissionDecisionReason:'GEOD_PREFLIGHT_UNAVAILABLE: 未能核实当前账号和执行权限，已阻止本次操作。请检查账号和任务状态。'
    }}));
  }
}
