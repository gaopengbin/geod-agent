// GeoD desktop hosts one authenticated Responses endpoint per Core instance.
// Keep only the last committed prefix on its authenticated thread and socket.
import { randomUUID } from 'node:crypto';
import { WebSocket, WebSocketServer } from 'ws';

const limit = 48_000_000;
const invalid = () => Object.assign(new Error('本机对话上下文无法核对，已停止本次请求。'), {code:'CODEX_BRIDGE_CONTEXT'});

// One host is bound to one authenticated account. Core can use the same
// websocket across turns and send only the suffix of an earlier response.
// Retain the committed prefix, never the completed turn or its callbacks.
function threadScope(owner){
  const p=owner?.params;
  if(!owner?.threadId || !p?.conversationId || !p.workspace)return null;
  return JSON.stringify([owner.threadId,p.conversationId,p.threadKey??p.conversationId,p.workspace,p.accountId??null]);
}
export function committedPrefix(last,owner,completed) {
  if(!completed || owner?.interrupt || last?.owner!==owner || !last?.id || last.warmup)return null;
  const scope=threadScope(owner);
  if(!scope)return null;
  return {scope,id:last.id,input:last.input,model:last.model};
}

export function expandRequest(message, previous, owner) {
  const { type, previous_response_id: previousId, generate, client_metadata, ...request } = message;
  if (type !== 'response.create' || !Array.isArray(request.input)) throw invalid();
  if (previousId != null) {
    const bound = owner && (previous?.owner === owner
      || !previous?.owner && previous?.scope && previous.scope === threadScope(owner));
    if (!bound || !previousId || previous.id !== previousId || previous.model !== request.model) throw invalid();
    request.input = [...previous.input, ...request.input];
    if (Buffer.byteLength(JSON.stringify(request.input)) > limit) throw invalid();
  }
  // Only Core's local connection is stateful. The provider always receives
  // the complete request through the same policy and projection as HTTP.
  return {...request, stream:true};
}

export function serveResponsesSocket(server, {authorize, getOwner, respond, modelError, observe}) {
  const sockets = new WebSocketServer({noServer:true, maxPayload:limit, perMessageDeflate:false});
  const histories = new Map();
  server.on('upgrade', (req, socket, head) => {
    if (req.url !== '/responses' || req.headers.origin || !authorize(req)) {
      socket.destroy();
      return;
    }
    sockets.handleUpgrade(req, socket, head, ws => {
      let busy = false;
      const connection = randomUUID();
      const alive = () => ws.readyState === WebSocket.OPEN;
      const send = value => { if (alive()) ws.send(JSON.stringify(value)); };
      const pulse = setInterval(() => { if (alive() && !ws.bufferedAmount) ws.ping(); }, 10000);
      pulse.unref();
      ws.on('error', () => ws.terminate());
      ws.once('close', () => {clearInterval(pulse); histories.delete(ws);});
      ws.on('message', async (data, binary) => {
        let message;
        try { message = !binary && JSON.parse(data.toString()); } catch { ws.close(1007); return; }
        if (message?.type === 'response.processed') return;
        if (busy || message?.type !== 'response.create') { ws.close(1008); return; }
        busy = true;
        const owner = getOwner();
        const current = () => alive() && getOwner() === owner;
        try {
          const body = expandRequest(message, histories.get(ws), owner);
          histories.delete(ws);
          const input = body.input.slice();
          const model = body.model;
          observe?.({connection, warmup:message.generate === false, continuation:!!message.previous_response_id});
          // Core can prewarm its connection before a user submits a turn.
          // Never pass such a packet to the model gateway or to a tool.
          if (message.generate === false) {
            const id = 'warmup_' + randomUUID();
            histories.set(ws, {owner, id, input, model, warmup:true});
            send({type:'response.completed', response:{id, object:'response', status:'completed', output:[], usage:null}});
            return;
          }
          if (!owner) throw invalid();
          const added = [];
          await respond(body, {
            connectionKey:connection,
            get destroyed() { return !current(); },
            destroy: () => ws.terminate(),
            begin() {},
            end() {},
            sendEvent(event) {
              if (!current()) return;
              if (event.type === 'response.output_item.done' && event.item) added.push(event.item);
              if (event.type === 'response.completed' && event.response?.id) {
                histories.set(ws, {owner, id:event.response.id, input:[...input, ...added], model});
              }
              send(event);
            }
          }, owner);
        } catch (error) {
          histories.delete(ws);
          if (current()) send({type:'response.failed',response:{id:'geod_failed',status:'failed',error:modelError(error)}});
        } finally { busy = false; }
      });
    });
  });
  return {
    finish(owner, completed) {
      for (const [ws, last] of histories) {
        if(last.owner!==owner)continue;
        const prefix=committedPrefix(last,owner,completed);
        if(prefix)histories.set(ws,prefix);
        else histories.delete(ws);
      }
    },
    close() { for (const socket of sockets.clients) socket.terminate(); sockets.close(); }
  };
}
