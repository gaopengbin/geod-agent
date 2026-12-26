//! Local desktop-to-companion RPC. Avoid a new TCP handshake for a burst
//! of independent pane reads. HTTP remains the older companion's protocol.
use super::{authorized, dispatch, failure, Endpoint, Request, ServerLease, MAX_BODY};
use serde_json::{json, Value};
use std::{
    io,
    os::windows::io::AsRawHandle,
    sync::{mpsc, Arc},
    time::Duration,
};
use tauri::AppHandle;
use tokio::{
    io::{AsyncReadExt, AsyncWriteExt},
    net::windows::named_pipe::{ClientOptions, NamedPipeServer, ServerOptions},
    time::timeout,
};
use windows_sys::Win32::System::Pipes::GetNamedPipeServerProcessId;

const PARALLEL: usize = 8;
const IO_TIMEOUT: Duration = Duration::from_secs(8);
fn address(endpoint: &Endpoint) -> String {
    format!(
        r"\\.\pipe\geod-agent-rpc-{}-{}",
        endpoint.pid, endpoint.port
    )
}

fn uncertain() -> Value {
    failure(
        "BACKGROUND_UNCERTAIN",
        "本机后台回执未完整收到，请先核对任务状态",
    )
}

async fn receive(channel: &mut (impl AsyncReadExt + Unpin), limit: u64) -> io::Result<Vec<u8>> {
    let n = channel.read_u32().await?;
    if u64::from(n) > limit {
        return Err(io::ErrorKind::InvalidData.into());
    }
    let mut bytes = vec![0; n as usize];
    channel.read_exact(&mut bytes).await?;
    Ok(bytes)
}
async fn send(channel: &mut (impl AsyncWriteExt + Unpin), bytes: &[u8]) -> io::Result<()> {
    channel
        .write_u32(
            bytes
                .len()
                .try_into()
                .map_err(|_| io::ErrorKind::InvalidData)?,
        )
        .await?;
    channel.write_all(bytes).await
}

async fn exchange(endpoint: &Endpoint, token: &str, body: &[u8]) -> Option<Result<Value, Value>> {
    // None is only possible before connecting. Once connected, even a
    // missing reply must not cause a second submission over HTTP.
    let mut pipe = match ClientOptions::new().open(address(endpoint)) {
        Ok(pipe) => pipe,
        Err(err) if err.kind() == io::ErrorKind::NotFound || err.raw_os_error() == Some(231) => {
            return None
        }
        Err(_) => return Some(Err(failure("BACKGROUND_OFFLINE", "本机后台连接不可用"))),
    };
    let mut pid = 0;
    // SAFETY: the handle remains owned by pipe and pid is writable for the call.
    let verified = unsafe { GetNamedPipeServerProcessId(pipe.as_raw_handle(), &mut pid) } != 0
        && pid == endpoint.pid;
    if !verified {
        return Some(Err(failure("BACKGROUND_AUTH", "本机后台进程身份不符")));
    }
    Some(
        async {
            send(&mut pipe, token.as_bytes())
                .await
                .map_err(|_| uncertain())?;
            send(&mut pipe, body).await.map_err(|_| uncertain())?;
            let reply = receive(&mut pipe, MAX_BODY)
                .await
                .map_err(|_| uncertain())?;
            // The server can now release its instance without dropping unread bytes.
            let _ = pipe.write_u8(1).await;
            super::decode_response(true, &reply)
        }
        .await,
    )
}

pub(super) fn request(
    endpoint: Endpoint,
    token: String,
    body: Vec<u8>,
    budget: Duration,
) -> Option<Result<Value, Value>> {
    let (tx, rx) = mpsc::sync_channel(1);
    let deadline = tokio::time::Instant::now() + budget;
    tauri::async_runtime::spawn(async move {
        let result = if tokio::time::Instant::now() >= deadline {
            Some(Err(uncertain()))
        } else {
            tokio::time::timeout_at(deadline, exchange(&endpoint, &token, &body))
                .await
                .unwrap_or_else(|_| Some(Err(uncertain())))
        };
        let _ = tx.send(result);
    });
    rx.recv_timeout(budget)
        .unwrap_or_else(|_| Some(Err(uncertain())))
}

async fn read_command(pipe: &mut NamedPipeServer, token: &str) -> Result<Request, Value> {
    let auth = receive(pipe, 128).await.map_err(|_| uncertain())?;
    if !authorized(token, std::str::from_utf8(&auth).unwrap_or("")) {
        return Err(failure("BACKGROUND_AUTH", "后台请求未通过认证"));
    }
    let bytes = receive(pipe, MAX_BODY).await.map_err(|_| uncertain())?;
    serde_json::from_slice::<Request>(&bytes)
        .ok()
        .filter(|r| r.args.is_object())
        .ok_or_else(|| failure("BACKGROUND_INPUT", "后台参数无效"))
}
async fn reply(pipe: &mut NamedPipeServer, result: Result<Value, Value>) -> io::Result<()> {
    let mut bytes = match result {
        Ok(value) => json!({"ok":true,"result":value}),
        Err(value) => json!({"ok":false,"error":value}),
    }
    .to_string()
    .into_bytes();
    if bytes.len() as u64 > MAX_BODY {
        bytes = json!({"ok":false,"error":failure("BACKGROUND_RESPONSE","后台返回超过读取上限")})
            .to_string()
            .into_bytes();
    }
    send(pipe, &bytes).await?;
    pipe.read_u8().await?;
    Ok(())
}

fn instances(endpoint: &Endpoint, count: usize) -> io::Result<Vec<NamedPipeServer>> {
    (0..count)
        .map(|n| {
            ServerOptions::new()
                .first_pipe_instance(n == 0)
                .reject_remote_clients(true)
                .create(address(endpoint))
        })
        .collect()
}

// Each handle has its own overlapped read buffers. Do not reconnect a
// disconnected handle: buffered EOF belongs to the previous client.
async fn accept(
    listener: &mut NamedPipeServer,
    endpoint: &Endpoint,
) -> io::Result<NamedPipeServer> {
    listener.connect().await?;
    let next = ServerOptions::new()
        .reject_remote_clients(true)
        .create(address(endpoint))?;
    Ok(std::mem::replace(listener, next))
}

pub(super) fn serve(app: &AppHandle, lease: &Arc<ServerLease>, token: &str) -> io::Result<()> {
    let runtime = tauri::async_runtime::handle();
    let _guard = runtime.inner().enter();
    for mut listener in instances(&lease.endpoint, PARALLEL)? {
        let (app, lease, token) = (app.clone(), lease.clone(), token.to_owned());
        tauri::async_runtime::spawn(async move {
            while let Ok(mut pipe) = accept(&mut listener, &lease.endpoint).await {
                let result = match timeout(IO_TIMEOUT, read_command(&mut pipe, &token)).await {
                    Ok(Ok(command)) => {
                        let (handle, owner) = (app.clone(), lease.clone());
                        tauri::async_runtime::spawn_blocking(move || {
                            dispatch(&handle, &owner.endpoint, &command.command, &command.args)
                        })
                        .await
                        .unwrap_or_else(|_| Err(uncertain()))
                    }
                    Ok(Err(error)) => Err(error),
                    Err(_) => continue,
                };
                let stopped = result.as_ref().is_ok_and(|r| r["stopped"] == true);
                let _ = timeout(IO_TIMEOUT, reply(&mut pipe, result)).await;
                if stopped {
                    app.exit(0);
                    break;
                }
            }
        });
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    const SECRET: &str = "Bearer qa-only";
    fn endpoint(port: u16) -> Endpoint {
        Endpoint {
            port,
            pid: std::process::id(),
            fingerprint: "isolated".into(),
            protocol: 1,
        }
    }
    fn fixture(e: &Endpoint, count: usize) -> Vec<NamedPipeServer> {
        let rt = tauri::async_runtime::handle();
        let _guard = rt.inner().enter();
        instances(e, count).unwrap()
    }
    fn query(e: Endpoint, pass: &str, which: u64) -> Option<Result<Value, Value>> {
        let body = json!({"command":"runtime_status","args":{"pane":which}})
            .to_string()
            .into_bytes();
        request(e, pass.into(), body, Duration::from_secs(4))
    }
    #[test]
    fn successive_rpc_frames_are_independent_beyond_the_number_of_listeners() {
        let ep = endpoint(105);
        let mut listener = fixture(&ep, 1).pop().unwrap();
        let bound = ep.clone();
        let server = tauri::async_runtime::spawn(async move {
            for _ in 0..64 {
                let mut pipe = accept(&mut listener, &bound).await.unwrap();
                let command = read_command(&mut pipe, SECRET).await.unwrap();
                reply(&mut pipe, Ok(command.args)).await.unwrap();
            }
        });
        for i in 0..64 {
            assert_eq!(query(ep.clone(), SECRET, i).unwrap().unwrap()["pane"], i);
        }
        tauri::async_runtime::block_on(server).unwrap();
    }
    #[test]
    fn concurrent_readers_receive_their_own_pipe_reply() {
        let ep = endpoint(101);
        let pipes = fixture(&ep, 4);
        for mut pipe in pipes {
            tauri::async_runtime::spawn(async move {
                pipe.connect().await.unwrap();
                let cmd = read_command(&mut pipe, SECRET).await.unwrap();
                assert_eq!(cmd.command, "runtime_status");
                reply(&mut pipe, Ok(cmd.args)).await.unwrap();
            });
        }
        let threads = (0..4)
            .map(|i| {
                let target = ep.clone();
                std::thread::spawn(move || {
                    assert_eq!(query(target, SECRET, i).unwrap().unwrap()["pane"], i)
                })
            })
            .collect::<Vec<_>>();
        for t in threads {
            t.join().unwrap();
        }
    }
    #[test]
    fn invalid_credential_and_owner_never_fall_back_after_connecting() {
        let ep = endpoint(102);
        let mut pipe = fixture(&ep, 1).pop().unwrap();
        tauri::async_runtime::spawn(async move {
            pipe.connect().await.unwrap();
            let error = read_command(&mut pipe, SECRET).await.err().unwrap();
            reply(&mut pipe, Err(error)).await.unwrap();
        });
        assert_eq!(
            query(ep, "Bearer wrong", 0).unwrap().unwrap_err()["code"],
            "BACKGROUND_AUTH"
        );
        let mut wrong = endpoint(103);
        wrong.pid = 0;
        let _pipe = fixture(&wrong, 1);
        assert_eq!(
            query(wrong, SECRET, 1).unwrap().unwrap_err()["code"],
            "BACKGROUND_AUTH"
        );
    }
    #[test]
    fn loss_after_dispatch_never_reissues_the_command() {
        let ep = endpoint(104);
        assert!(query(ep.clone(), SECRET, 0).is_none());
        let mut pipe = fixture(&ep, 1).pop().unwrap();
        let result = tauri::async_runtime::spawn(async move {
            pipe.connect().await.unwrap();
            read_command(&mut pipe, SECRET).await.unwrap().args
        });
        assert_eq!(
            query(ep, SECRET, 19).unwrap().unwrap_err()["code"],
            "BACKGROUND_UNCERTAIN"
        );
        assert_eq!(tauri::async_runtime::block_on(result).unwrap()["pane"], 19);
    }
}
