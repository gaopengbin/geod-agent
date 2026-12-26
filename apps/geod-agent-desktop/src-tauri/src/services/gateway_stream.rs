//! One authenticated generation POST. A dropped transport can only inspect
//! that generation; it must never resubmit the model input or replay tools.
use super::{error, gateway_response_error, Client, ServiceError, Value};
use std::io::{BufRead, BufReader, Read};
use std::sync::Mutex;
use std::time::{Duration, Instant};

const EVENT_LIMIT: usize = 4_000_000;
const SNAPSHOT_LIMIT: u64 = 8_000_000;
const STATUS_PREFIX: &str = "/api/agent/generations/";

struct Pool {
    origin: String,
    proxy: Option<String>,
    http: Client,
}

// Re-resolve auto/system settings at every dispatch. Never keep a bearer,
// cookie, or per-user header in the shared connection pool.
static POOL: Mutex<Option<Pool>> = Mutex::new(None);
fn pooled(origin: &str, proxy: Option<String>) -> Result<Client, ServiceError> {
    let mut slot = POOL.lock().unwrap_or_else(|e| e.into_inner());
    if let Some(current) = slot.as_ref() {
        if current.origin == origin && current.proxy == proxy {
            return Ok(current.http.clone());
        }
    }
    let builder = Client::builder()
        .redirect(reqwest::redirect::Policy::none())
        .retry(reqwest::retry::never())
        .pool_idle_timeout(Duration::from_secs(45))
        .http2_adaptive_window(true)
        .pool_max_idle_per_host(4)
        .tcp_keepalive(Duration::from_secs(12))
        .connect_timeout(Duration::from_secs(15))
        .timeout(Duration::from_secs(55));
    let http = crate::network::apply_blocking(builder, proxy.as_deref())
        .map_err(|_| error("NETWORK_SETTINGS_ERROR", "网络代理设置无效，请在设置中检查"))?
        .build()
        .map_err(|_| error("NETWORK_ERROR", "网络客户端初始化失败"))?;
    *slot = Some(Pool {
        origin: origin.to_owned(),
        proxy,
        http: http.clone(),
    });
    Ok(http)
}

// The two panes, the context meter and the diagnostics reporter can all ask
// for the same discovery document at the same instant. Coalesce just this
// read. Never share a generation, a status lookup or an authorization failure.
type DiscoveryValue = Result<Value, ServiceError>;
type Flight = std::sync::Arc<std::sync::OnceLock<DiscoveryValue>>;
struct Discovery {
    auth: [u8; 32],
    started: Instant,
    value: Flight,
}
#[derive(Default)]
struct Discoveries(Mutex<Option<Discovery>>);
impl Discoveries {
    fn read(&self, auth: [u8; 32], load: impl FnOnce() -> DiscoveryValue) -> DiscoveryValue {
        let cell = {
            let mut slot = self.0.lock().unwrap_or_else(|e| e.into_inner());
            let needs_new = slot.as_ref().is_none_or(|entry| {
                entry.auth != auth
                    || entry.value.get().is_some_and(|done| {
                        done.is_err() || entry.started.elapsed() >= Duration::from_secs(3)
                    })
            });
            if needs_new {
                *slot = Some(Discovery {
                    auth,
                    started: Instant::now(),
                    value: Flight::default(),
                });
            }
            slot.as_ref().unwrap().value.clone()
        };
        cell.get_or_init(load).clone()
    }
}

pub(super) fn capabilities(origin: &str, token: &str) -> DiscoveryValue {
    use sha2::{Digest, Sha256};
    static DISCOVERY: std::sync::LazyLock<Discoveries> =
        std::sync::LazyLock::new(Discoveries::default);
    const PATH: &str = "/api/agent/capabilities";
    let proxy = crate::network::proxy_for(origin)
        .map_err(|_| error("NETWORK_SETTINGS_ERROR", "网络代理设置无效，请在设置中检查"))?;
    let key = Sha256::new()
        .chain_update(origin)
        .chain_update([0])
        .chain_update(proxy.as_deref().unwrap_or_default())
        .chain_update([0])
        .chain_update(token)
        .finalize()
        .into();
    DISCOVERY.read(key, || {
        let start = Instant::now();
        let route = if proxy.is_some() { "proxy" } else { "direct" };
        let response = pooled(origin, proxy)?
            .get(format!("{origin}{PATH}"))
            .timeout(Duration::from_secs(15))
            .bearer_auth(token)
            .send()
            .map_err(request_error)?;
        if cfg!(debug_assertions) {
            eprintln!(
                "GeoD model discovery: route={route} protocol={:?} headers_ms={}",
                response.version(),
                start.elapsed().as_millis()
            );
        }
        super::gateway_json_response(response, PATH)
    })
}

// Only the native turn preflight may assert that no generation was sent.
// Access-token, account and entitlement errors keep their original meaning.
pub(super) fn preflight_error(source: ServiceError) -> ServiceError {
    match source.code {
        "GATEWAY_CONNECT_TIMEOUT"
        | "GATEWAY_CONNECT_FAILED"
        | "GATEWAY_HEADER_TIMEOUT"
        | "GATEWAY_SEND_INTERRUPTED"
        | "GATEWAY_RESPONSE"
        | "GATEWAY_UNAVAILABLE" => {
            eprintln!(
                "GeoD model discovery: stage={} submitted=false",
                source.code
            );
            error(
                "GATEWAY_PREFLIGHT_FAILED",
                "读取模型配置失败，本轮尚未提交给模型。请检查网络或代理设置后继续。",
            )
        }
        _ => source,
    }
}

fn valid_id(id: &str) -> bool {
    (8..=80).contains(&id.len())
        && id
            .bytes()
            .all(|c| c.is_ascii_alphanumeric() || matches!(c, b'_' | b'-'))
}
fn conflict() -> ServiceError {
    error(
        "GATEWAY_STREAM_CONFLICT",
        "模型回执与当前会话或请求不符，已停止执行。请检查原请求状态。",
    )
}
fn checked(body: &Value, value: Value) -> Result<Value, ServiceError> {
    if value["generationId"] != body["generationId"]
        || value["conversationId"] != body["conversationId"]
        || !body["conversationId"].is_string()
        || !body["generationId"].is_string()
    {
        return Err(conflict());
    }
    match value["state"].as_str() {
        Some("settled") if !value["result"].is_object() => Err(error(
            "GATEWAY_RESPONSE",
            "模型回执缺少完整结果，请检查原请求状态。",
        )),
        Some(
            "settled" | "failed" | "incomplete" | "reserved" | "streaming" | "pending_reconcile",
        ) => Ok(value),
        _ => Err(error(
            "GATEWAY_RESPONSE",
            "模型回执状态无效，请检查原请求状态。",
        )),
    }
}

fn read_events(
    response: impl Read,
    body: &Value,
    on_event: &mut impl FnMut(&str, &Value),
) -> Result<Value, ServiceError> {
    let mut reader = BufReader::new(response);
    let mut line = String::new();
    let mut event = String::new();
    let mut data = String::new();
    let oversized = || error("GATEWAY_RESPONSE", "模型流式事件过大");
    loop {
        line.clear();
        let count = reader
            .by_ref()
            .take((EVENT_LIMIT + 1) as u64)
            .read_line(&mut line)
            .map_err(|cause| {
                if cause.kind() == std::io::ErrorKind::TimedOut {
                    error("GATEWAY_STREAM_TIMEOUT", "模型结果回传超时")
                } else {
                    error("GATEWAY_STREAM_INTERRUPTED", "模型结果回传中断")
                }
            })?;
        if count == 0 {
            return Err(error("GATEWAY_STREAM_EOF", "模型连接在最终回执之前关闭"));
        }
        if count > EVENT_LIMIT {
            return Err(oversized());
        }
        let raw = line.trim_end_matches(['\n', '\r']);
        if raw.is_empty() {
            if !event.is_empty() && !data.is_empty() {
                let value: Value = serde_json::from_str(&data)
                    .map_err(|_| error("GATEWAY_RESPONSE", "模型流式事件无效"))?;
                match event.as_str() {
                    "started" if value["generationId"] != body["generationId"] => {
                        return Err(conflict())
                    }
                    "generation" => {
                        // The entire event, including its terminating blank line,
                        // is committed. Never wait for a transport EOF after it.
                        let result = checked(body, value)?;
                        on_event(&event, &result);
                        return Ok(result);
                    }
                    "error" => {
                        return Err(gateway_response_error(
                            reqwest::StatusCode::BAD_GATEWAY,
                            "",
                            &serde_json::json!({"error":value}),
                        ))
                    }
                    _ => on_event(&event, &value),
                }
            }
            event.clear();
            data.clear();
        } else if let Some(field) = raw.strip_prefix("event:") {
            event = field.trim().to_string();
        } else if let Some(field) = raw.strip_prefix("data:") {
            if !data.is_empty() {
                data.push('\n');
            }
            if data.len() + field.len() > EVENT_LIMIT {
                return Err(oversized());
            }
            data.push_str(field.strip_prefix(' ').unwrap_or(field));
        }
    }
}

pub(super) fn request_error(cause: reqwest::Error) -> ServiceError {
    // The source chain can contain URLs or proxy credentials. Never format it.
    if cause.is_connect() {
        if cause.is_timeout() {
            error("GATEWAY_CONNECT_TIMEOUT", "连接模型网关超时")
        } else {
            error("GATEWAY_CONNECT_FAILED", "无法建立模型网关连接")
        }
    } else if cause.is_timeout() {
        error("GATEWAY_HEADER_TIMEOUT", "等待模型网关响应超时")
    } else {
        error("GATEWAY_SEND_INTERRUPTED", "提交模型请求时连接中断")
    }
}

fn lookup(http: &Client, origin: &str, token: &str, body: &Value) -> Result<Value, ServiceError> {
    let id = body["generationId"]
        .as_str()
        .filter(|s| valid_id(s))
        .ok_or_else(conflict)?;
    let path = format!("{STATUS_PREFIX}{id}");
    let response = http
        .get(format!("{origin}{path}"))
        .timeout(Duration::from_secs(8))
        .bearer_auth(token)
        .send()
        .map_err(request_error)?;
    let status = response.status();
    let value: Value = serde_json::from_reader(response.take(SNAPSHOT_LIMIT))
        .map_err(|_| error("GATEWAY_RESPONSE", "无法核对原模型请求"))?;
    if !status.is_success() {
        return Err(gateway_response_error(status, &path, &value));
    }
    let generation = checked(body, value)?;
    if !matches!(
        generation["state"].as_str(),
        Some("settled" | "incomplete" | "failed")
    ) {
        return Err(error("GATEWAY_PENDING", "原模型请求仍待核对"));
    }
    Ok(generation)
}

pub(super) fn client_for(origin: &str) -> Result<(Client, &'static str), ServiceError> {
    let proxy = crate::network::proxy_for(origin)
        .map_err(|_| error("NETWORK_SETTINGS_ERROR", "网络代理设置无效，请在设置中检查"))?;
    let route = if proxy.is_some() { "proxy" } else { "direct" };
    let http = pooled(origin, proxy)?;
    Ok((http, route))
}

pub(super) fn generate(
    origin: &str,
    path: &str,
    token: &str,
    body: &Value,
    mut on_event: impl FnMut(&str, &Value),
) -> Result<Value, ServiceError> {
    let (http, route) = client_for(origin)?;
    let started = Instant::now();
    // Leave time under the host's 180s deadline for one same-id status read.
    let attempt = (|| {
        let response = http
            .post(format!("{origin}{path}"))
            .timeout(Duration::from_secs(155))
            .bearer_auth(token)
            .json(body)
            .send()
            .map_err(request_error)?;
        let status = response.status();
        if cfg!(debug_assertions) {
            eprintln!(
                "GeoD model headers: request={} route={route} protocol={:?} headers_ms={}",
                body["generationId"]
                    .as_str()
                    .filter(|s| valid_id(s))
                    .map(|s| &s[..8])
                    .unwrap_or("invalid"),
                response.version(),
                started.elapsed().as_millis()
            );
        }
        if matches!(status.as_u16(), 502..=504) {
            return Err(error(
                "GATEWAY_HTTP_INTERRUPTED",
                &format!("模型网关返回 HTTP {}", status.as_u16()),
            ));
        }
        if !status.is_success()
            || !response
                .headers()
                .get(reqwest::header::CONTENT_TYPE)
                .and_then(|v| v.to_str().ok())
                .is_some_and(|v| v.starts_with("text/event-stream"))
        {
            if status == reqwest::StatusCode::NOT_FOUND && path == "/api/agent/generations/stream" {
                return Err(error("GATEWAY_LEGACY_ONLY", "旧版服务未提供流式接口"));
            }
            let value = super::gateway_json_response(response, path)?;
            return checked(body, value);
        }
        read_events(response, body, &mut on_event)
    })();
    let mut cause = match attempt {
        Ok(value) => return Ok(value),
        Err(cause) => cause,
    };
    let id = body["generationId"]
        .as_str()
        .filter(|s| valid_id(s))
        .map(|s| &s[..8])
        .unwrap_or("invalid");
    let log = |outcome: &str| {
        eprintln!("GeoD model transport: request={id} route={route} stage={} check={outcome} elapsed_ms={}",cause.code,started.elapsed().as_millis())
    };
    match cause.code {
        "GATEWAY_CONNECT_TIMEOUT" | "GATEWAY_CONNECT_FAILED" => {
            log("not_connected");
            cause.message.push_str(if route == "proxy" {
                "，请检查本机代理连接。"
            } else {
                "，请检查网络连接。"
            });
            return Err(cause);
        }
        "GATEWAY_HEADER_TIMEOUT"
        | "GATEWAY_SEND_INTERRUPTED"
        | "GATEWAY_HTTP_INTERRUPTED"
        | "GATEWAY_STREAM_TIMEOUT"
        | "GATEWAY_STREAM_INTERRUPTED"
        | "GATEWAY_STREAM_EOF" => {}
        _ => return Err(cause),
    }
    match lookup(&http, origin, token, body) {
        Ok(generation) => {
            log(generation["state"].as_str().unwrap_or("unknown"));
            on_event("generation", &generation);
            Ok(generation)
        }
        Err(check) => {
            log(check.code);
            if check.code == "GATEWAY_STREAM_CONFLICT" {
                return Err(check);
            }
            let hint = match check.code {
                "GENERATION_NOT_FOUND" => "网关暂未查到原请求，请检查连接后继续。",
                "GATEWAY_PENDING" => "网关已收到原请求，请先检查状态。",
                _ => "暂时无法核对原请求，请检查连接和请求状态。",
            };
            cause.message.push_str("。");
            cause.message.push_str(hint);
            Err(cause)
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;
    use std::io::{self, Read};

    #[test]
    fn parallel_discovery_is_shared_for_the_same_session_and_errors_are_not_cached() {
        use std::sync::atomic::{AtomicUsize, Ordering};
        let slots = Discoveries::default();
        let n = AtomicUsize::new(0);
        let barrier = std::sync::Barrier::new(6);
        std::thread::scope(|scope| {
            for _ in 0..6 {
                scope.spawn(|| {
                    barrier.wait();
                    let value = slots
                        .read([1; 32], || {
                            n.fetch_add(1, Ordering::AcqRel);
                            std::thread::sleep(Duration::from_millis(12));
                            Ok(json!({"route":"A"}))
                        })
                        .unwrap();
                    assert_eq!(value["route"], "A");
                });
            }
        });
        assert_eq!(n.load(Ordering::Acquire), 1);
        assert_eq!(slots.read([2; 32], || Ok(json!("B"))).unwrap(), "B");
        slots.0.lock().unwrap().as_mut().unwrap().started -= Duration::from_secs(5);
        let problem = slots
            .read([2; 32], || Err(error("GATEWAY_SEND_INTERRUPTED", "test")))
            .unwrap_err();
        assert_eq!(preflight_error(problem).code, "GATEWAY_PREFLIGHT_FAILED");
        assert_eq!(slots.read([2; 32], || Ok(json!("C"))).unwrap(), "C");
        for other in [
            "QUOTA_EXCEEDED",
            "AUTH_REQUIRED",
            "ACCOUNT_CHANGED",
            "BILLING_CREDIT_IN_USE",
        ] {
            assert_eq!(preflight_error(error(other, "")).code, other);
        }
    }

    struct Broken;
    impl Read for Broken {
        fn read(&mut self, _: &mut [u8]) -> io::Result<usize> {
            Err(io::ErrorKind::ConnectionReset.into())
        }
    }
    fn body() -> Value {
        json!({"generationId":"sample123", "conversationId":"conversation_1"})
    }
    fn result() -> Value {
        json!({"generationId":"sample123","conversationId":"conversation_1","state":"settled",
            "result":{"content":"完成"},"inputTokens":21,"outputTokens":2})
    }
    #[test]
    fn terminal_event_is_the_commit_boundary_even_if_connection_resets() {
        let s = format!("event: generation\ndata: {}\n\n", result());
        let mut n = 0;
        let end = read_events(s.as_bytes().chain(Broken), &body(), &mut |_, _| n += 1);
        assert_eq!(end.unwrap(), result());
        assert_eq!(n, 1);
    }
    #[test]
    fn wrong_conversation_never_delivers_a_terminal() {
        let mut wrong = result();
        wrong["conversationId"] = json!("foreign");
        let s = format!("event: generation\ndata: {wrong}\n\n");
        let mut n = 0;
        assert!(read_events(s.as_bytes(), &body(), &mut |_, _| n += 1).is_err());
        assert_eq!(n, 0);
    }

    #[test]
    fn fragmented_and_multiline_sse_accepts_heartbeats_and_requires_a_complete_frame() {
        let raw=format!(": keepalive\r\n\r\nevent:started\r\ndata:{{\"generationId\":\"sample123\"}}\r\n\r\nevent:generation\r\ndata:{}\r\n\r\n",serde_json::to_string_pretty(&result()).unwrap().replace('\n',"\r\ndata: "));
        let mut kinds = vec![];
        let end = read_events(
            BufReader::with_capacity(1, raw.as_bytes()),
            &body(),
            &mut |kind, _| kinds.push(kind.to_string()),
        );
        assert_eq!(end.unwrap(), result());
        assert_eq!(kinds, ["started", "generation"]);
        let cut = raw.trim_end().as_bytes();
        assert_eq!(
            read_events(cut, &body(), &mut |_, _| {}).unwrap_err().code,
            "GATEWAY_STREAM_EOF"
        );
    }

    // An actual HTTP exchange. Refuse any second POST, even on the same TCP
    // connection. The mock receives only dummy credentials and synthetic text.
    fn exchange(
        first: &str,
        lookup_response: Option<(u16, Value)>,
    ) -> (Result<Value, ServiceError>, Vec<String>) {
        use std::io::Write;
        use std::net::TcpListener;
        let listener = TcpListener::bind("127.0.0.1:0").unwrap();
        let origin = format!("http://{}", listener.local_addr().unwrap());
        let first = first.to_owned();
        let server = std::thread::spawn(move || {
            let mut seen = vec![];
            for turn in 0..=usize::from(lookup_response.is_some()) {
                listener.set_nonblocking(true).unwrap();
                let start = Instant::now();
                let (mut socket, _) = loop {
                    match listener.accept() {
                        Ok(connection) => break connection,
                        Err(e)
                            if e.kind() == io::ErrorKind::WouldBlock
                                && start.elapsed() < Duration::from_secs(4) =>
                        {
                            std::thread::sleep(Duration::from_millis(5))
                        }
                        Err(e) => panic!("No expected request: {e}"),
                    }
                };
                socket.set_nonblocking(false).unwrap();
                socket
                    .set_read_timeout(Some(Duration::from_secs(3)))
                    .unwrap();
                let mut r = BufReader::new(&socket);
                let mut method = String::new();
                r.read_line(&mut method).unwrap();
                seen.push(method.trim().to_owned());
                let mut len = 0;
                let mut verified = false;
                loop {
                    let mut line = String::new();
                    assert!(r.read_line(&mut line).unwrap() > 0);
                    if line == "\r\n" {
                        break;
                    }
                    if let Some(v) = line.to_ascii_lowercase().strip_prefix("content-length: ") {
                        len = v.trim().parse().unwrap();
                    }
                    if line.to_ascii_lowercase() == "authorization: bearer dummy\r\n" {
                        verified = true;
                    }
                }
                assert!(verified);
                r.read_exact(&mut vec![0; len]).unwrap();
                if turn == 0 {
                    socket.write_all(first.as_bytes()).unwrap();
                } else {
                    let (code, value) = lookup_response.as_ref().unwrap();
                    write!(socket,"HTTP/1.1 {code} Status\r\nContent-Type: application/json\r\nConnection: close\r\n\r\n{value}").unwrap();
                }
            }
            seen
        });
        let mut committed = 0;
        let value = generate(
            &origin,
            "/api/agent/codex/generations/stream",
            "dummy",
            &body(),
            |kind, _| {
                if kind == "generation" {
                    committed += 1;
                }
            },
        );
        assert!(committed <= 1);
        let seen = server.join().unwrap();
        assert_eq!(seen[0], "POST /api/agent/codex/generations/stream HTTP/1.1");
        if seen.len() == 2 {
            assert_eq!(seen[1], "GET /api/agent/generations/sample123 HTTP/1.1");
        }
        (value, seen)
    }
    const CUT: &str="HTTP/1.1 200 OK\r\nContent-Type: text/event-stream\r\nConnection: close\r\n\r\nevent: content_delta\ndata: {\"text\":\"完\"}\n\nevent: generation\ndata: {";
    #[test]
    fn one_post_one_read_recovers_only_that_completed_generation() {
        let (value, seen) = exchange(CUT, Some((200, result())));
        assert_eq!(value.unwrap(), result());
        assert_eq!(seen.len(), 2);
        let (value, _) = exchange("", Some((200, result())));
        assert_eq!(value.unwrap(), result());
        let mut foreign = result();
        foreign["generationId"] = json!("not_tied");
        assert_eq!(
            exchange(CUT, Some((200, foreign))).0.unwrap_err().code,
            "GATEWAY_STREAM_CONFLICT"
        );
        let mut pending = body();
        pending["state"] = json!("pending_reconcile");
        assert!(exchange(CUT, Some((200, pending)))
            .0
            .unwrap_err()
            .message
            .contains("已收到"));
        assert!(exchange(CUT, Some((404, json!({"error":"NOT_FOUND"}))))
            .0
            .unwrap_err()
            .message
            .contains("暂未查到"));
        let mut failed = body();
        failed["state"] = json!("failed");
        failed["errorCode"] = json!("UPSTREAM_REJECTED");
        assert_eq!(
            exchange(CUT, Some((200, failed.clone()))).0.unwrap(),
            failed
        );
    }
    #[test]
    fn no_snapshot_or_repost_for_explicit_rejections() {
        let rejected="HTTP/1.1 403 Forbidden\r\nContent-Type: application/json\r\nConnection: close\r\n\r\n{\"error\":\"BILLING_INSUFFICIENT_CREDIT\"}";
        assert_eq!(
            exchange(rejected, None).0.unwrap_err().code,
            "BILLING_INSUFFICIENT_CREDIT"
        );
        let s="HTTP/1.1 200 OK\r\nContent-Type: text/event-stream\r\nConnection: close\r\n\r\nevent: error\ndata: {\"code\":\"UPSTREAM_REJECTED\"}\n\n";
        assert_eq!(exchange(s, None).0.unwrap_err().code, "GATEWAY_ERROR");
    }
}
