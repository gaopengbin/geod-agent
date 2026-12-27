use reqwest::{ClientBuilder, Proxy, Url};
use serde::{Deserialize, Serialize};
use std::{fs, path::{Path, PathBuf}, sync::OnceLock};

static SETTINGS_FILE: OnceLock<PathBuf> = OnceLock::new();

#[derive(Clone, Copy, Debug, Default, Deserialize, Serialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub enum ProxyMode {
    #[default]
    Auto,
    Manual,
    Direct,
}

#[derive(Clone, Debug, Default, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct NetworkSettings {
    pub mode: ProxyMode,
    pub manual_url: Option<String>,
}

#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct NetworkStatus {
    pub settings: NetworkSettings,
    pub effective_proxy: Option<String>,
    pub source: &'static str,
}

pub fn initialize(path: PathBuf) {
    let _ = SETTINGS_FILE.set(path);
}

pub fn read() -> Result<NetworkSettings, String> {
    read_settings(SETTINGS_FILE.get().map(PathBuf::as_path))
}

fn read_settings(path: Option<&Path>) -> Result<NetworkSettings, String> {
    let Some(path) = path else {
        return Ok(NetworkSettings::default());
    };
    match fs::read(path) {
        Ok(bytes) => serde_json::from_slice(&bytes).map_err(|_| "网络设置文件损坏".into()),
        Err(error) if error.kind() == std::io::ErrorKind::NotFound => {
            Ok(NetworkSettings::default())
        }
        Err(error) => Err(format!("读取网络设置失败：{error}")),
    }
}

pub fn save(mut settings: NetworkSettings) -> Result<NetworkStatus, String> {
    settings.manual_url = settings
        .manual_url
        .as_deref()
        .filter(|value| !value.trim().is_empty())
        .map(validate_proxy_url)
        .transpose()?;
    if settings.mode == ProxyMode::Manual && settings.manual_url.is_none() {
        return Err("请填写 HTTP 代理地址，例如 http://127.0.0.1:10808".into());
    }
    let status = status_for(settings.clone())?;
    let path = SETTINGS_FILE.get().ok_or("网络设置尚未初始化")?;
    fs::write(
        path,
        serde_json::to_vec(&settings).map_err(|error| error.to_string())?,
    )
    .map_err(|error| format!("保存网络设置失败：{error}"))?;
    Ok(status)
}

pub fn status() -> Result<NetworkStatus, String> {
    status_for(read()?)
}

pub fn status_for(settings: NetworkSettings) -> Result<NetworkStatus, String> {
    let (effective_proxy, source) = resolve(&settings, "https://tigerweb.geo.census.gov/")?;
    Ok(NetworkStatus {
        settings,
        effective_proxy,
        source,
    })
}

pub fn proxy_for(origin: &str) -> Result<Option<String>, String> {
    resolve(&read()?, origin).map(|(proxy, _)| proxy)
}

/// Record the decision at worker creation, rather than a later settings probe.
/// Keep URLs, query tokens and proxy credentials out of the background log.
pub fn download_proxy_for(origin: &str, phase: &str) -> Result<Option<String>, String> {
    let settings = read()?;
    let (proxy, source) = resolve(&settings, origin)?;
    let host = Url::parse(geod_core::earth_history::network_target(origin)).ok().and_then(|url| url.host_str().map(str::to_owned));
    eprintln!("GeoD download network: phase={phase}, mode={:?}, source={source}, proxied={}, host={}",
        settings.mode, proxy.is_some(), host.as_deref().unwrap_or("unknown"));
    Ok(proxy)
}

pub fn resolve(
    settings: &NetworkSettings,
    origin: &str,
) -> Result<(Option<String>, &'static str), String> {
    let target = Url::parse(geod_core::earth_history::network_target(origin)).map_err(|_| "网络请求地址无效")?;
    // Match parsed addresses. host_str() keeps brackets around IPv6 literals.
    let local = match target.host() {
        Some(url::Host::Ipv4(ip)) => ip.is_loopback(),
        Some(url::Host::Ipv6(ip)) => ip.is_loopback()
            || ip.to_ipv4_mapped().is_some_and(|v4| v4.is_loopback()),
        Some(url::Host::Domain(host)) => host == "localhost" || host == "localhost.",
        None => false,
    };
    if local {
        return Ok((None, "本机直连"));
    }
    match settings.mode {
        ProxyMode::Direct => Ok((None, "直连")),
        ProxyMode::Manual => Ok((
            Some(validate_proxy_url(
                settings.manual_url.as_deref().ok_or("请填写代理地址")?,
            )?),
            "手动代理",
        )),
        ProxyMode::Auto => {
            if let Some(proxy) = windows_system_proxy() {
                return Ok((Some(proxy), "Windows 系统代理"));
            }
            for key in [
                "HTTPS_PROXY",
                "https_proxy",
                "ALL_PROXY",
                "all_proxy",
                "HTTP_PROXY",
                "http_proxy",
            ] {
                if let Ok(value) = std::env::var(key) {
                    if let Ok(proxy) = validate_proxy_url(&value) {
                        return Ok((Some(proxy), "环境变量代理"));
                    }
                }
            }
            Ok((None, "未检测到代理，直连"))
        }
    }
}

pub fn apply(builder: ClientBuilder, proxy_url: Option<&str>) -> Result<ClientBuilder, String> {
    let builder = builder.no_proxy();
    match proxy_url {
        Some(url) => Ok(builder.proxy(Proxy::all(url).map_err(|_| "代理地址不可用")?)),
        None => Ok(builder),
    }
}

pub fn apply_blocking(
    builder: reqwest::blocking::ClientBuilder,
    proxy_url: Option<&str>,
) -> Result<reqwest::blocking::ClientBuilder, String> {
    let builder = builder.no_proxy();
    match proxy_url {
        Some(url) => Ok(builder.proxy(Proxy::all(url).map_err(|_| "代理地址不可用")?)),
        None => Ok(builder),
    }
}

fn validate_proxy_url(input: &str) -> Result<String, String> {
    let trimmed = input.trim();
    let value = if trimmed.contains("://") {
        trimmed.to_string()
    } else {
        format!("http://{trimmed}")
    };
    let url = Url::parse(&value).map_err(|_| "代理地址无效")?;
    if !matches!(url.scheme(), "http" | "https")
        || url.host_str().is_none()
        || url.port().is_none()
        || !url.username().is_empty()
        || url.password().is_some()
        || url.path() != "/"
        || url.query().is_some()
        || url.fragment().is_some()
    {
        return Err("请填写不含账号、密码和路径的 HTTP 代理地址（含端口）".into());
    }
    Ok(format!(
        "{}://{}:{}",
        url.scheme(),
        url.host_str().unwrap(),
        url.port().unwrap()
    ))
}

#[cfg(windows)]
fn windows_system_proxy() -> Option<String> {
    use winreg::{enums::HKEY_CURRENT_USER, RegKey};
    let settings = RegKey::predef(HKEY_CURRENT_USER)
        .open_subkey("Software\\Microsoft\\Windows\\CurrentVersion\\Internet Settings")
        .ok()?;
    if settings.get_value::<u32, _>("ProxyEnable").ok()? == 0 {
        return None;
    }
    let configured: String = settings.get_value("ProxyServer").ok()?;
    configured
        .split(';')
        .find_map(|entry| entry.strip_prefix("https="))
        .or_else(|| configured.split(';').find(|entry| !entry.contains('=')))
        .and_then(|server| validate_proxy_url(server).ok())
}

#[cfg(not(windows))]
fn windows_system_proxy() -> Option<String> {
    None
}

#[cfg(test)]
pub(crate) mod http_fixture;

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn first_launch_and_saved_auto_use_the_same_route_without_activation() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("network-settings.json");
        let origin = "https://services.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}";
        let first = read_settings(Some(&path)).unwrap();
        assert_eq!(first.mode, ProxyMode::Auto);
        assert!(!path.exists());
        let before = resolve(&first, origin).unwrap();
        fs::write(&path, serde_json::to_vec(&first).unwrap()).unwrap();
        let after = resolve(&read_settings(Some(&path)).unwrap(), origin).unwrap();
        assert_eq!(before, after);
    }

    #[test]
    #[ignore = "requires an enabled Windows system proxy and live Esri tiles"]
    fn live_esri_first_launch_before_and_after_saving_auto() {
        use geod_core::imagery::{fetch_preview_tile, HttpSource, ProxyRoute};
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("network-settings.json");
        let source: HttpSource = serde_json::from_value(serde_json::json!({
            "id": "qa-unsaved-esri", "name": "Esri World Imagery",
            "attribution": "Esri and contributors", "license": "source terms",
            "urlTemplate": "https://services.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}",
            "scheme": "XYZ", "tileSize": 256, "networkPolicy": "PublicHttps", "minIntervalMs": 0
        })).unwrap();
        let first = read_settings(Some(&path)).unwrap();
        let before = resolve(&first, &source.url_template).unwrap();
        assert_eq!(before.1, "Windows 系统代理");
        assert!(!path.exists());
        let bytes = tauri::async_runtime::block_on(fetch_preview_tile(
            &source, 15, 26983, 12375, ProxyRoute::Http(before.0.as_deref().unwrap())
        )).unwrap();
        image::load_from_memory(&bytes).unwrap();
        eprintln!("before save: {} bytes, {}", bytes.len(), before.1);
        fs::write(&path, serde_json::to_vec(&first).unwrap()).unwrap();
        let after = resolve(&read_settings(Some(&path)).unwrap(), &source.url_template).unwrap();
        assert_eq!(before, after);
        let bytes = tauri::async_runtime::block_on(fetch_preview_tile(
            &source, 15, 26983, 12375, ProxyRoute::Http(after.0.as_deref().unwrap())
        )).unwrap();
        image::load_from_memory(&bytes).unwrap();
        eprintln!("after save: {} bytes, {}", bytes.len(), after.1);
    }

    #[test]
    fn manual_proxy_is_a_plain_origin_and_loopback_stays_local() {
        let manual = NetworkSettings {
            mode: ProxyMode::Manual,
            manual_url: Some("127.0.0.1:10808".into()),
        };
        assert_eq!(
            resolve(&manual, "https://example.com")
                .unwrap()
                .0
                .as_deref(),
            Some("http://127.0.0.1:10808")
        );
        assert_eq!(
            resolve(&manual, "https://tiles.example.com/{z}/{x}/{y}.png")
                .unwrap()
                .0
                .as_deref(),
            Some("http://127.0.0.1:10808")
        );
        for local in ["127.0.0.1", "127.0.1.2", "[::1]", "[::ffff:127.0.0.1]", "localhost", "localhost."] {
            assert_eq!(resolve(&manual, &format!("http://{local}:9115")).unwrap(), (None, "本机直连"));
        }
        for remote in ["localhost.example.org", "127.0.0.1.example.org", "[::ffff:192.0.2.7]"] {
            assert!(resolve(&manual, &format!("https://{remote}/")).unwrap().0.is_some());
        }
        assert!(validate_proxy_url("http://user:password@127.0.0.1:10808").is_err());
        assert!(validate_proxy_url("http://127.0.0.1:10808/path").is_err());
    }

    #[test]
    fn direct_mode_ignores_system_and_environment_proxy() {
        let direct = NetworkSettings {
            mode: ProxyMode::Direct,
            manual_url: None,
        };
        assert_eq!(resolve(&direct, "https://example.com").unwrap().0, None);
    }
}
