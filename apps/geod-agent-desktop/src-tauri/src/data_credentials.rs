//! Three-dimensional service profiles. SQLite contains public metadata and
//! credential references only; all token/header values stay in Windows Vault.
use crate::{network, services, workspace_error, AppError, AppState};
use crate::credential_store::Entry;
use rusqlite::{params, Connection as Db, OptionalExtension};
use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};
use std::{collections::BTreeMap, path::Path, sync::Mutex, time::Duration};
use tauri::{AppHandle, Manager, State};
use uuid::Uuid;

static GATE: Mutex<()> = Mutex::new(());
#[derive(Clone, Debug, Deserialize, Serialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub(crate) struct ConnectionDraft {
    pub name: String,
    pub kind: String,
    pub tileset_url: Option<String>,
    pub asset_id: Option<u64>,
    #[serde(default)]
    pub required_headers: Vec<String>,
    #[serde(default)] pub required_query: Vec<String>,
}
#[derive(Clone, Debug, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct Connection {
    pub id: String,
    pub revision: String,
    pub name: String,
    pub kind: String,
    pub tileset_url: Option<String>,
    pub asset_id: Option<u64>,
    pub required_headers: Vec<String>,
    #[serde(default)] pub required_query: Vec<String>,
    pub credential_ready: bool,
}
impl Connection {
    pub(crate) fn source_url(&self) -> String {
        self.tileset_url.clone().unwrap_or_else(|| {
            format!(
                "https://api.cesium.com/v1/assets/{}/endpoint",
                self.asset_id.unwrap_or(0)
            )
        })
    }
}
#[derive(Default, Deserialize, Serialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct Secrets {
    token: Option<String>,
    #[serde(default)]
    headers: BTreeMap<String, String>,
    #[serde(default)] query: BTreeMap<String,String>,
}
pub(crate) struct ResolvedCredential {
    pub connection: Connection,
    secrets: Secrets,
}
impl ResolvedCredential {
    pub(crate) fn apply_vector(self,options:&mut geod_vector::NetworkOptions)->Result<(),AppError>{
        if !matches!(self.connection.kind.as_str(),"mvt"|"poi") {return Err(error("不是矢量服务凭证"));}
        options.headers=self.secrets.headers;options.query=self.secrets.query;Ok(())
    }
    pub(crate) async fn resolve_terrain(self, asset_id: Option<u64>, proxy: Option<&str>) -> Result<geod_tiles3d::ion::TerrainEndpoint, String> {
        if self.connection.kind != "cesiumIon" { return Err("请使用已保存的 Cesium Ion 连接加载 Ion 地形".into()); }
        let mut endpoint = geod_tiles3d::ion::resolve_terrain(asset_id.or(self.connection.asset_id).unwrap_or(0), self.secrets.token.as_deref().unwrap_or(""), proxy).await?;
        for (key, value) in self.secrets.headers { if !key.eq_ignore_ascii_case("authorization") { endpoint.headers.insert(key, value); } }
        Ok(endpoint)
    }
    pub(crate) async fn resolve(
        self,
        proxy: Option<&str>,
    ) -> Result<geod_tiles3d::ion::ResolvedEndpoint, String> {
        if !matches!(self.connection.kind.as_str(),"direct"|"cesiumIon"){return Err("此连接不是三维数据连接".into());}
        if self.connection.kind == "cesiumIon" {
            let mut endpoint = geod_tiles3d::ion::resolve(
                self.connection.asset_id.unwrap_or(0),
                self.secrets.token.as_deref().unwrap_or(""),
                proxy,
            )
            .await?;
            // The Ion-issued endpoint token is authoritative, not an account token
            // or a caller-supplied Authorization header.
            for (key, value) in self.secrets.headers {
                if !key.eq_ignore_ascii_case("authorization") {
                    endpoint.headers.insert(key, value);
                }
            }
            Ok(endpoint)
        } else {
            Ok(geod_tiles3d::ion::ResolvedEndpoint {
                tileset_url: self.connection.source_url(),
                headers: self.secrets.headers,
                inherit_query: false,
            })
        }
    }
}
fn error(message: impl Into<String>) -> AppError {
    workspace_error("DATA_CONNECTION_INVALID", message)
}
fn storage(_: impl std::fmt::Display) -> AppError {
    workspace_error("DATA_CONNECTION_STORAGE", "三维连接配置暂不可用")
}
fn db(path: &Path) -> Result<Db, AppError> {
    let db = Db::open(path).map_err(storage)?;
    db.busy_timeout(Duration::from_secs(10)).map_err(storage)?;
    db.execute_batch("CREATE TABLE IF NOT EXISTS tiles3d_connections(id TEXT PRIMARY KEY,owner_id TEXT NOT NULL,profile_json TEXT NOT NULL,secret_ref TEXT);
        CREATE INDEX IF NOT EXISTS tiles3d_connections_owner ON tiles3d_connections(owner_id);").map_err(storage)?;
    Ok(db)
}
fn entry(path: &Path, owner: &str, reference: &str) -> Result<Entry, AppError> {
    Uuid::parse_str(reference).map_err(|_| error("凭证引用无效"))?;
    let account = format!(
        "{:x}:{reference}",
        Sha256::digest(format!("{}:{owner}", path.to_string_lossy()))
    );
    Entry::new("GeoD-data-tiles3d", &account)
        .map_err(|_| workspace_error("DATA_CREDENTIAL_STORE", "无法打开本机凭据库"))
}
fn user(services: &services::ServiceState) -> Result<String, AppError> {
    services::current_user_id(services)
        .map_err(|_| workspace_error("AUTH_REQUIRED", "请先登录 GeoD"))
}
fn header_name(value: &str) -> Result<String, AppError> {
    if value.chars().any(char::is_control) {
        return Err(error("请求头名称无效"));
    }
    let name = reqwest::header::HeaderName::from_bytes(value.trim().as_bytes())
        .map_err(|_| error("请求头名称无效"))?;
    if matches!(
        name.as_str(),
        "host"
            | "content-length"
            | "connection"
            | "transfer-encoding"
            | "proxy-authorization"
            | "proxy-connection"
    ) {
        return Err(error("此请求头由应用管理，请使用服务需要的认证头"));
    }
    Ok(name.to_string())
}
fn public_url(value: &str) -> Result<String, AppError> {
    let url = reqwest::Url::parse(value).map_err(|_| error("请输入有效的三维服务地址"))?;
    if url.scheme() != "https"
        || url.host_str().is_none()
        || !url.username().is_empty()
        || url.password().is_some()
        || url.fragment().is_some()
        || url
            .query_pairs()
            .any(|(key, _)| geod_core::imagery::is_secret_parameter(&key))
    {
        return Err(error(
            "请输入 HTTPS 地址；Key、Token 和认证信息请填入凭证字段",
        ));
    }
    Ok(url.to_string())
}
fn normalize(mut draft: ConnectionDraft) -> Result<ConnectionDraft, AppError> {
    draft.name = draft.name.trim().into();
    if draft.name.is_empty() || draft.name.len() > 160 || draft.name.chars().any(char::is_control) {
        return Err(error("请输入连接名称"));
    }
    match draft.kind.as_str() {
        "poi"=>{
            let raw=draft.tileset_url.as_deref().unwrap_or("");
            let provider=[geod_vector::poi::Provider::Amap,geod_vector::poi::Provider::Baidu].into_iter().find(|p|p.endpoint()==raw)
                .ok_or_else(||error("POI 连接请选择内置高德或百度接口，不能将 Key 发送到其他地址"))?;
            draft.required_query=vec![provider.key_parameter().into()];draft.asset_id=None;
        },
        "direct" | "mvt" => {
            let url=public_url(draft.tileset_url.as_deref().unwrap_or(""))?;
            draft.tileset_url=Some(if draft.kind=="mvt"{url.replace("%7B","{").replace("%7D","}")}else{url});
            draft.asset_id = None;
        }
        "cesiumIon" => {
            if draft.asset_id.unwrap_or(0) == 0 {
                return Err(error("请输入 Cesium Ion Asset ID"));
            }
            draft.tileset_url = None;
        }
        _ => return Err(error("请选择三维连接类型")),
    }
    if draft.required_query.len()>32||draft.required_query.iter().any(|n|n.is_empty()||n.len()>100||!n.bytes().all(|b|b.is_ascii_alphanumeric()||b==b'_'||b==b'-')){return Err(error("查询参数名称无效"));}
    if !matches!(draft.kind.as_str(),"mvt"|"poi")&&!draft.required_query.is_empty(){return Err(error("此服务不支持查询凭证"));}
    draft.required_query.sort();draft.required_query.dedup();
    if draft.required_headers.len() > 32 {
        return Err(error("最多可配置 32 个请求头"));
    }
    draft.required_headers = draft
        .required_headers
        .iter()
        .map(|name| header_name(name))
        .collect::<Result<_, _>>()?;
    draft.required_headers.sort();
    draft.required_headers.dedup();
    if draft.kind == "cesiumIon" && draft.required_headers.iter().any(|h| h == "authorization") {
        return Err(error("Cesium Ion 的认证头由 Access Token 自动生成"));
    }
    Ok(draft)
}
fn get(db: &Db, owner: &str, id: &str) -> Result<(Connection, Option<String>), AppError> {
    let row: Option<(String, Option<String>)> = db
        .query_row(
            "SELECT profile_json,secret_ref FROM tiles3d_connections WHERE owner_id=?1 AND id=?2",
            params![owner, id],
            |r| Ok((r.get(0)?, r.get(1)?)),
        )
        .optional()
        .map_err(storage)?;
    let (profile, secret) = row.ok_or_else(|| {
        workspace_error(
            "DATA_CONNECTION_NOT_FOUND",
            "三维连接不存在或不属于当前账号",
        )
    })?;
    Ok((serde_json::from_str(&profile).map_err(storage)?, secret))
}
pub(crate) fn bind(state: &AppState, owner: &str, id: &str) -> Result<Connection, AppError> {
    Ok(get(&db(&state.db_path)?, owner, id)?.0)
}
pub(crate) fn resolve(
    state: &AppState,
    owner: &str,
    id: &str,
    revision: &str,
) -> Result<ResolvedCredential, AppError> {
    resolve_at(&state.db_path, owner, id, revision)
}
fn resolve_at(
    path: &Path,
    owner: &str,
    id: &str,
    revision: &str,
) -> Result<ResolvedCredential, AppError> {
    let _guard = GATE.lock().map_err(storage)?;
    let (connection, reference) = get(&db(path)?, owner, id)?;
    if connection.revision != revision {
        return Err(workspace_error(
            "DATA_CONNECTION_CHANGED",
            "连接配置已更新，请重新生成下载计划",
        ));
    }
    if !connection.credential_ready {
        return Err(workspace_error(
            "DATA_CREDENTIAL_REQUIRED",
            "请在三维数据连接中填写此连接的凭证",
        ));
    }
    let secrets:Secrets = match reference {
        None => Secrets::default(),
        Some(reference) => {
            let value = entry(path, owner, &reference)?
                .get_password()
                .map_err(|_| {
                    workspace_error(
                        "DATA_CREDENTIAL_REQUIRED",
                        "本机凭证不可用，请在三维数据连接中重新填写",
                    )
                })?;
            serde_json::from_str(&value).map_err(|_| {
                workspace_error("DATA_CREDENTIAL_REQUIRED", "本机凭证格式无效，请重新填写")
            })?
        }
    };
    if !connection.required_query.iter().all(|name|secrets.query.contains_key(name))||!connection.required_headers.iter().all(|name|secrets.headers.contains_key(name))||(connection.kind=="cesiumIon"&&secrets.token.as_ref().is_none_or(String::is_empty)){
        return Err(workspace_error("DATA_CREDENTIAL_REQUIRED","本机凭证不完整，请在数据连接中重新填写"));
    }
    Ok(ResolvedCredential {
        connection,
        secrets,
    })
}
#[tauri::command]
pub(crate) fn tiles3d_connections_list(
    state: State<'_, AppState>,
    services: State<'_, services::ServiceState>,
) -> Result<Vec<Connection>, AppError> {
    let owner = user(&services)?;
    let db = db(&state.db_path)?;
    let mut statement = db
        .prepare(
            "SELECT profile_json FROM tiles3d_connections WHERE owner_id=?1 ORDER BY rowid DESC",
        )
        .map_err(storage)?;
    let rows = statement
        .query_map([owner], |r| r.get::<_, String>(0))
        .map_err(storage)?;
    rows.map(|row| serde_json::from_str(&row.map_err(storage)?).map_err(storage))
        .collect()
}
#[tauri::command]
pub(crate) fn tiles3d_connection_prepare(
    state: State<'_, AppState>,
    services: State<'_, services::ServiceState>,
    draft: ConnectionDraft,
) -> Result<Connection, AppError> {
    let owner = user(&services)?;
    let draft = normalize(draft)?;
    let _guard = GATE.lock().map_err(storage)?;
    let connection = Connection {
        id: Uuid::new_v4().to_string(),
        revision: Uuid::new_v4().to_string(),
        name: draft.name,
        credential_ready: draft.kind != "cesiumIon" && draft.required_headers.is_empty() && draft.required_query.is_empty(),
        kind: draft.kind,
        tileset_url: draft.tileset_url,
        asset_id: draft.asset_id,
        required_headers: draft.required_headers,
        required_query: draft.required_query,
    };
    db(&state.db_path)?
        .execute(
            "INSERT INTO tiles3d_connections(id,owner_id,profile_json) VALUES(?1,?2,?3)",
            params![
                connection.id,
                owner,
                serde_json::to_string(&connection).map_err(storage)?
            ],
        )
        .map_err(storage)?;
    Ok(connection)
}
#[tauri::command]
pub(crate) fn tiles3d_connection_save(
    state: State<'_, AppState>,
    services: State<'_, services::ServiceState>,
    connection_id: String,
    token: Option<String>,
    headers: Option<BTreeMap<String, String>>,
    remove_headers: Option<Vec<String>>,
    query: Option<BTreeMap<String,String>>,
) -> Result<Connection, AppError> {
    let owner = user(&services)?;
    let _guard = GATE.lock().map_err(storage)?;
    let db = db(&state.db_path)?;
    let (mut connection, old_reference) = get(&db, &owner, &connection_id)?;
    let mut secrets: Secrets = match &old_reference {
        Some(reference) => entry(&state.db_path, &owner, reference)?
            .get_password()
            .ok()
            .and_then(|v| serde_json::from_str(&v).ok())
            .unwrap_or_default(),
        None => Secrets::default(),
    };
    let old_profile = connection.clone();
    let old_secret_json = serde_json::to_string(&secrets).map_err(storage)?;
    if let Some(names) = remove_headers {
        for name in names {
            let name = header_name(&name)?;
            secrets.headers.remove(&name);
            connection.required_headers.retain(|h| h != &name);
        }
    }
    if let Some(token) = token.filter(|value| !value.trim().is_empty()) {
        if connection.kind != "cesiumIon"
            || token.len() > 8192
            || token.chars().any(char::is_control)
        {
            return Err(error("Access Token 格式无效"));
        }
        secrets.token = Some(token.trim().into());
    }
    if let Some(headers) = headers {
        if headers.len() > 32 {
            return Err(error("最多可配置 32 个请求头"));
        }
        for (name, value) in headers {
            let name = header_name(&name)?;
            if connection.kind == "cesiumIon" && name == "authorization" {
                return Err(error("Cesium Ion 的认证头由 Access Token 自动生成"));
            }
            connection.required_headers.push(name.clone());
            if value.trim().is_empty() {
                continue;
            } // Empty UI values preserve saved credentials.
            if value.len() > 8192 {
                return Err(error("请求头内容过长"));
            }
            reqwest::header::HeaderValue::from_str(&value)
                .map_err(|_| error("请求头内容不能包含换行"))?;
            secrets.headers.insert(name, value);
        }
    }
    if let Some(query)=query {
        if !matches!(connection.kind.as_str(),"mvt"|"poi")||query.len()>32{return Err(error("查询凭证仅适用于 MVT 或 POI 服务"));}
        for (name,value) in query {
            if name.is_empty()||name.len()>100||!name.bytes().all(|b|b.is_ascii_alphanumeric()||b==b'_'||b==b'-')||value.len()>8192||value.chars().any(char::is_control){return Err(error("查询凭证格式无效"));}
            connection.required_query.push(name.clone());if !value.is_empty(){secrets.query.insert(name,value);}
        }
        connection.required_query.sort();connection.required_query.dedup();
    }
    if serde_json::to_vec(&secrets).map_err(storage)?.len() > 48 * 1024 {
        return Err(error("凭证总长度过大"));
    }
    connection
        .required_headers
        .extend(secrets.headers.keys().cloned());
    connection.required_headers.sort();
    connection.required_headers.dedup();
    connection.credential_ready = connection.required_query.iter().all(|n|secrets.query.contains_key(n)) && (connection.kind != "cesiumIon"
        || secrets.token.as_ref().is_some_and(|t| !t.is_empty()))
        && connection
            .required_headers
            .iter()
            .all(|name| secrets.headers.contains_key(name));
    if !connection.credential_ready {
        return Err(workspace_error(
            "DATA_CREDENTIAL_REQUIRED",
            "请填写 Access Token 和连接要求的请求头",
        ));
    }
    if old_secret_json == serde_json::to_string(&secrets).map_err(storage)?
        && old_profile.required_query == connection.required_query
        && old_profile.required_headers == connection.required_headers
        && old_profile.credential_ready == connection.credential_ready
    {
        return Ok(connection);
    }
    let reference = Uuid::new_v4().to_string();
    connection.revision = Uuid::new_v4().to_string();
    entry(&state.db_path, &owner, &reference)?
        .set_password(&serde_json::to_string(&secrets).map_err(storage)?)
        .map_err(|_| workspace_error("DATA_CREDENTIAL_STORE", "凭证未能保存到 Windows 凭据库"))?;
    if let Err(error) = db.execute(
        "UPDATE tiles3d_connections SET profile_json=?3,secret_ref=?4 WHERE owner_id=?1 AND id=?2",
        params![
            owner,
            connection_id,
            serde_json::to_string(&connection).map_err(storage)?,
            reference
        ],
    ) {
        let _ = entry(&state.db_path, &owner, &reference)?.delete_credential();
        return Err(storage(error));
    }
    if let Some(old) = old_reference {
        if let Ok(entry) = entry(&state.db_path, &owner, &old) {
            let _ = entry.delete_credential();
        }
    }
    Ok(connection)
}
#[tauri::command]
pub(crate) fn tiles3d_connection_remove(
    state: State<'_, AppState>,
    services: State<'_, services::ServiceState>,
    connection_id: String,
) -> Result<(), AppError> {
    let owner = user(&services)?;
    let _guard = GATE.lock().map_err(storage)?;
    let db = db(&state.db_path)?;
    let (_, reference) = get(&db, &owner, &connection_id)?;
    db.execute(
        "DELETE FROM tiles3d_connections WHERE owner_id=?1 AND id=?2",
        params![owner, connection_id],
    )
    .map_err(storage)?;
    if let Some(reference) = reference {
        let _ = entry(&state.db_path, &owner, &reference)?.delete_credential();
    }
    Ok(())
}
#[tauri::command]
pub(crate) async fn tiles3d_connection_test(
    app: AppHandle,
    connection_id: String,
) -> Result<serde_json::Value, AppError> {
    // Account refresh/keyring access must not run on Tokio worker threads.
    let (credential, proxy) = tauri::async_runtime::spawn_blocking(move || {
        let state = app.state::<AppState>();
        let owner = user(&app.state::<services::ServiceState>())?;
        let connection = bind(&state, &owner, &connection_id)?;
        let proxy =
            network::proxy_for(&connection.source_url()).map_err(|_| error("网络设置不可用"))?;
        Ok::<_, AppError>((
            resolve(&state, &owner, &connection_id, &connection.revision)?,
            proxy,
        ))
    })
    .await
    .map_err(|_| error("连接检查线程中断"))??;
    if credential.connection.kind=="poi"{
        let provider=[geod_vector::poi::Provider::Amap,geod_vector::poi::Provider::Baidu].into_iter().find(|p|p.endpoint()==credential.connection.source_url())
            .ok_or_else(||error("POI 连接地址无效"))?;
        let mut url=reqwest::Url::parse(provider.endpoint()).map_err(|_|error("POI 连接地址无效"))?;
        let mut query=std::collections::BTreeMap::new();
        match provider{
            geod_vector::poi::Provider::Amap=>{query.insert("polygon","116.397000,39.918000|116.398000,39.917000");query.insert("keywords","银行");query.insert("offset","1");query.insert("page","1");},
            geod_vector::poi::Provider::Baidu=>{query.insert("bounds","39.917000,116.397000,39.918000,116.398000");query.insert("query","银行");query.insert("page_size","10");query.insert("page_num","0");query.insert("coord_type","2");query.insert("ret_coordtype","gcj02ll");}
        }
        url.query_pairs_mut().extend_pairs(query);url.query_pairs_mut().extend_pairs(&credential.secrets.query);
        let builder=network::apply(reqwest::Client::builder().redirect(reqwest::redirect::Policy::none()).connect_timeout(Duration::from_secs(15)).timeout(Duration::from_secs(30)),proxy.as_deref()).map_err(|_|error("POI 代理配置无效"))?;
        let mut request=builder.build().map_err(|_|error("无法准备 POI 连接"))?.get(url);
        for(name,value)in &credential.secrets.headers{request=request.header(name,value);}
        let mut response=request.send().await.map_err(|_|error("无法连接 POI 服务，请检查网络和代理"))?;
        if !response.status().is_success(){return Err(error(format!("POI 服务返回 HTTP {}",response.status().as_u16())));}
        let mut bytes=Vec::new();while let Some(chunk)=response.chunk().await.map_err(|_|error("POI 响应中断"))?{if bytes.len()+chunk.len()>2*1024*1024{return Err(error("POI 响应过大"));}bytes.extend_from_slice(&chunk);}
        let value:serde_json::Value=serde_json::from_slice(&bytes).map_err(|_|error("POI 服务未返回 JSON"))?;
        geod_vector::poi::check_response(provider,&value).map_err(|e|error(e.to_string()))?;
        return Ok(serde_json::json!({"connected":true,"version":provider.name(),"sampleQuery":true,"completeDatasetVerified":false}));
    }
    if credential.connection.kind=="mvt" {
        let raw=credential.connection.source_url().replace("{z}","0").replace("{x}","0").replace("{y}","0");
        let builder = network::apply(
            reqwest::Client::builder().gzip(true).timeout(Duration::from_secs(30))
                .redirect(reqwest::redirect::Policy::none()).retry(reqwest::retry::never()),
            proxy.as_deref(),
        ).map_err(|_| error("代理无效"))?;
        let mut request=builder.build().map_err(|_|error("网络初始化失败"))?.get(raw).query(&credential.secrets.query);
        for (key,value) in credential.secrets.headers{request=request.header(key,value);}
        let response=request.send().await.map_err(|e| probe_request_error("矢量服务", &e))?;
        if !response.status().is_success(){return Err(error(format!("矢量服务返回 HTTP {}",response.status().as_u16())));}
        return Ok(serde_json::json!({"connected":true,"version":"MVT","sourceUrl":credential.connection.source_url()}));
    }
    let endpoint = credential
        .resolve(proxy.as_deref())
        .await
        .map_err(|e| workspace_error("DATA_CONNECTION_FAILED", e))?;
    test_endpoint(endpoint, proxy, 16 * 1024 * 1024).await
}

// A reqwest error can contain a query credential. Keep the stage, never
// propagate the URL or the underlying request to the UI or logs.
fn probe_request_error(service: &str, cause: &reqwest::Error) -> AppError {
    let reason = match (cause.is_connect(), cause.is_timeout()) {
        (true, true) => "建立连接超时，请检查地址、网络和代理设置",
        (true, false) => "无法建立连接，请检查服务地址、网络和代理设置",
        (false, true) => "等待响应超时，请检查网络和服务状态",
        (false, false) => "请求中断，请检查服务状态与网络",
    };
    workspace_error("DATA_CONNECTION_FAILED", format!("{service}{reason}"))
}

async fn test_endpoint(
    endpoint: geod_tiles3d::ion::ResolvedEndpoint,
    proxy: Option<String>,
    max_decoded_bytes: usize,
) -> Result<serde_json::Value, AppError> {
    let builder = network::apply(
        reqwest::Client::builder()
            .gzip(true)
            .timeout(Duration::from_secs(30))
            .redirect(reqwest::redirect::Policy::none())
            .retry(reqwest::retry::never()),
        proxy.as_deref(),
    ).map_err(|_| error("代理设置无效"))?;
    let client = builder.build().map_err(|_| error("无法初始化连接检查"))?;
    let mut request = client.get(&endpoint.tileset_url);
    for (name, value) in endpoint.headers {
        request = request.header(name, value);
    }
    let mut response = request.send().await
        .map_err(|e| probe_request_error("三维服务", &e))?;
    if !response.status().is_success() {
        return Err(workspace_error(
            "DATA_CONNECTION_FAILED",
            format!("三维服务返回 HTTP {}", response.status().as_u16()),
        ));
    }
    let mut body = Vec::new();
    while let Some(chunk) = response
        .chunk()
        .await
        .map_err(|e| workspace_error("DATA_CONNECTION_FAILED", if e.is_timeout() {
            "读取三维服务响应超时"
        } else {
            "三维服务响应中断或解压失败"
        }))?
    {
        // Chunks are already decompressed. Bound the actual JSON allocation,
        // not its much smaller gzip transfer length.
        if body.len() + chunk.len() > max_decoded_bytes {
            return Err(error("根 tileset 解压后超过允许的大小，请通过下载任务检查"));
        }
        body.extend_from_slice(&chunk);
    }
    let value: serde_json::Value =
        serde_json::from_slice(&body).map_err(|_| error("服务未返回有效的 tileset JSON"))?;
    if value["asset"]["version"].as_str().is_none() || !value["root"].is_object() {
        return Err(error("该地址不是 3D Tiles 根节点"));
    }
    Ok(serde_json::json!({"connected":true,"version":value["asset"]["version"]}))
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn poi_profiles_pin_the_credential_origin_and_use_provider_specific_key_names(){
        for provider in [geod_vector::poi::Provider::Amap,geod_vector::poi::Provider::Baidu]{
            let draft=normalize(ConnectionDraft{name:provider.name().into(),kind:"poi".into(),tileset_url:Some(provider.endpoint().into()),asset_id:None,required_headers:vec![],required_query:vec!["unexpected_query".into()]}).unwrap();
            assert_eq!(draft.required_query,vec![provider.key_parameter().to_string()]);
            let mut bad=draft.clone();bad.tileset_url=Some(format!("{}?{}=private",provider.endpoint(),provider.key_parameter()));assert!(normalize(bad).is_err());
            let mut bad=draft.clone();bad.tileset_url=Some("https://example.com/collect-key".into());assert!(normalize(bad).is_err());
        }
    }
    #[test]
    fn mvt_query_credentials_are_runtime_only_and_placeholders_survive(){
        let draft=normalize(ConnectionDraft{name:"Authenticated vector".into(),kind:"mvt".into(),tileset_url:Some("https://api.example.com/{z}/{x}/{y}.pbf".into()),asset_id:None,required_headers:vec![],required_query:vec!["access_token".into()]}).unwrap();
        assert!(draft.tileset_url.as_ref().unwrap().contains("{z}/{x}/{y}"));
        let connection=Connection{id:"profile".into(),revision:"revision".into(),name:draft.name,kind:draft.kind,tileset_url:draft.tileset_url,asset_id:None,required_headers:vec![],required_query:draft.required_query,credential_ready:true};
        let public=serde_json::to_string(&connection).unwrap();assert!(!public.contains("synthetic-secret"));
        let resolved=ResolvedCredential{connection,secrets:Secrets{token:None,headers:BTreeMap::new(),query:BTreeMap::from([("access_token".into(),"synthetic-secret".into())])}};
        let mut network=geod_vector::NetworkOptions::default();resolved.apply_vector(&mut network).unwrap();assert_eq!(network.query["access_token"],"synthetic-secret");
    }
    #[tokio::test]
    async fn connection_probe_error_does_not_expose_url_or_credentials() {
        let err = reqwest::Client::builder().no_proxy().build().unwrap()
            .get("invalid-transport://example.invalid/?token=private-fixture")
            .send().await.unwrap_err();
        let safe = probe_request_error("三维服务", &err);
        assert_eq!(safe.code, "DATA_CONNECTION_FAILED");
        assert!(!safe.message.contains("private-fixture"));
        assert!(!safe.message.contains("example.invalid"));
    }
    #[tokio::test]
    async fn connection_probe_decodes_real_http_gzip_and_bounds_decoded_json() {
        use flate2::{write::GzEncoder, Compression};
        use std::io::Write;
        use tiny_http::{Header, Response};
        for oversized in [false, true] {
            let server = network::http_fixture::Fixture::spawn(1, move |request| {
                assert_eq!(request.url(), "/tileset.json");
                // Inspect complete parsed headers, never assume a TCP read
                // contains the entire request.
                assert!(request.headers().iter().any(|header|
                    header.field.equiv("Accept-Encoding") &&
                    header.value.as_str().split(',').any(|v| v.trim().eq_ignore_ascii_case("gzip"))
                ));
                let body = format!(
                    r#"{{"asset":{{"version":"1.0"}},"root":{{}},"extras":{{"label":"{}"}}}}"#,
                    if oversized {
                        "x".repeat(4096)
                    } else {
                        "gzip probe".into()
                    }
                );
                let mut encoder = GzEncoder::new(Vec::new(), Compression::default());
                encoder.write_all(body.as_bytes()).unwrap();
                let bytes = encoder.finish().unwrap();
                assert!(bytes.len() < 256);
                request.respond(Response::from_data(bytes)
                    .with_header(Header::from_bytes("Content-Encoding", "gzip").unwrap())
                    .with_header(Header::from_bytes("Content-Type", "application/json").unwrap())
                ).expect("send gzipped response");
            });
            let endpoint = geod_tiles3d::ion::ResolvedEndpoint {
                tileset_url: server.url("/tileset.json"),
                headers: BTreeMap::new(),
                inherit_query: false,
            };
            let result = test_endpoint(endpoint, None, 256).await;
            if oversized {
                assert!(result.err().unwrap().message.contains("解压后"));
            } else {
                assert_eq!(result.unwrap()["version"], "1.0");
            }
            assert_eq!(server.finish().len(), 1);
        }
    }
    #[test]
    fn metadata_rejects_plaintext_credentials_and_owner_isolation_is_enforced() {
        let direct = |url: &str| ConnectionDraft {
            name: "test".into(),
            kind: "direct".into(),
            tileset_url: Some(url.into()),
            asset_id: None,
            required_headers: vec![], required_query:vec![],
        };
        for url in [
            "https://user:pass@example.org/t.json",
            "https://example.org/t.json?token=secret",
            "https://example.org/t.json?key=secret",
        ] {
            assert!(normalize(direct(url)).is_err());
        }
        assert!(normalize(direct("https://example.org/t.json?v=2")).is_ok());
        assert!(header_name("Host").is_err());
        assert!(header_name("X-Key\r\n").is_err());
        let temp = tempfile::tempdir().unwrap();
        let database = db(&temp.path().join("state.db")).unwrap();
        let connection = Connection {
            id: "connection".into(),
            revision: "revision".into(),
            name: "test".into(),
            kind: "cesiumIon".into(),
            tileset_url: None,
            asset_id: Some(7),
            required_headers: vec![], required_query:vec![],
            credential_ready: false,
        };
        database
            .execute(
                "INSERT INTO tiles3d_connections VALUES('connection','alice',?1,NULL)",
                [serde_json::to_string(&connection).unwrap()],
            )
            .unwrap();
        assert!(get(&database, "bob", "connection").is_err());
        assert_eq!(
            get(&database, "alice", "connection").unwrap().0.asset_id,
            Some(7)
        );
        let serialized = serde_json::to_string(&connection).unwrap();
        assert!(!serialized.contains("accessToken"));
    }
    #[cfg(windows)]
    #[test]
    fn windows_vault_roundtrip_is_reference_revision_and_owner_bound() {
        let temp = tempfile::tempdir().unwrap();
        let path = temp.path().join("state.db");
        let reference = Uuid::new_v4().to_string();
        let vault = entry(&path, "fixture-owner", &reference).unwrap();
        struct Cleanup(Entry);
        impl Drop for Cleanup {
            fn drop(&mut self) {
                let _ = self.0.delete_credential();
            }
        }
        let cleanup = Cleanup(vault);
        let secrets = Secrets {
            token: Some("synthetic-ion-token".into()),
            query: BTreeMap::new(),
            headers: BTreeMap::from([
                ("referer".into(), "https://fixture.invalid/".into()),
                ("x-api-key".into(), "synthetic-header-value".into()),
            ]),
        };
        cleanup
            .0
            .set_password(&serde_json::to_string(&secrets).unwrap())
            .unwrap();
        let connection = Connection {
            id: "fixture-connection".into(),
            revision: "fixture-revision".into(),
            name: "credential fixture".into(),
            kind: "cesiumIon".into(),
            tileset_url: None,
            asset_id: Some(7),
            required_headers: vec!["referer".into(), "x-api-key".into()],
            required_query: vec![],
            credential_ready: true,
        };
        db(&path)
            .unwrap()
            .execute(
                "INSERT INTO tiles3d_connections VALUES(?1,'fixture-owner',?2,?3)",
                params![
                    connection.id,
                    serde_json::to_string(&connection).unwrap(),
                    reference
                ],
            )
            .unwrap();
        let runtime =
            resolve_at(&path, "fixture-owner", &connection.id, &connection.revision).unwrap();
        assert_eq!(
            runtime.secrets.token.as_deref(),
            Some("synthetic-ion-token")
        );
        assert!(resolve_at(&path, "other-owner", &connection.id, &connection.revision).is_err());
        assert!(resolve_at(&path, "fixture-owner", &connection.id, "wrong-revision").is_err());
        let persisted = String::from_utf8_lossy(&std::fs::read(path).unwrap()).to_string();
        assert!(!persisted.contains("synthetic-ion-token"));
        assert!(!persisted.contains("synthetic-header-value"));
    }
}
