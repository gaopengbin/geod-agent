//! Compare the remaining bytes before staging a runtime or starting a payload GET.
//! The index is common to both paths and has already passed signature verification.
use super::{component_path, hash, regular, trusted_url, verify, RuntimePackage};
use serde_json::Value;
use std::{collections::BTreeSet, path::Path, time::Duration};
use tauri_plugin_updater::Update;

pub(super) type ProxyFor = fn(&str) -> Result<Option<String>, Value>;

pub(super) fn pointer(raw: &Value) -> Result<Option<&Value>, Value> {
    // Older updaters know only componentUpdate. A publisher can direct them to
    // the full installer and leave the signed index available to cost-aware clients.
    match (raw.get("componentUpdate"), raw.get("componentUpdateBySize")) {
        (Some(_), Some(_)) => Err(super::failure()),
        (a, b) => Ok(a.or(b)),
    }
}

fn declared_size(raw: &Value, url: &reqwest::Url, signature: &str) -> Option<u64> {
    let item = &raw["platforms"]["windows-x86_64"];
    let target = reqwest::Url::parse(item["url"].as_str()?).ok()?;
    if &target != url || item["signature"].as_str()? != signature {
        return None;
    }
    item["bytes"].as_u64().filter(|n| *n > 0)
}

// This is a cost hint, never a substitute for verifying the selected artifact.
// Legacy manifests have no size. Only request headers, without redirects, a
// range GET, or a retry. Missing/ambiguous lengths remain unknown.
async fn legacy_size(url: &reqwest::Url, proxy_for: ProxyFor) -> Option<u64> {
    if !trusted_url(url) {
        return None;
    }
    let mut builder = reqwest::Client::builder()
        .no_proxy()
        .redirect(reqwest::redirect::Policy::none())
        .retry(reqwest::retry::never())
        .timeout(Duration::from_secs(3));
    if let Some(proxy) = proxy_for(url.as_str()).ok()? {
        builder = builder.proxy(reqwest::Proxy::all(proxy).ok()?);
    }
    let res = builder
        .build()
        .ok()?
        .head(url.clone())
        .header(reqwest::header::ACCEPT_ENCODING, "identity")
        .send()
        .await
        .ok()?;
    if res.status() != reqwest::StatusCode::OK
        || res
            .headers()
            .contains_key(reqwest::header::TRANSFER_ENCODING)
        || res
            .headers()
            .contains_key(reqwest::header::CONTENT_ENCODING)
    {
        return None;
    }
    res.headers()
        .get(reqwest::header::CONTENT_LENGTH)?
        .to_str()
        .ok()?
        .parse::<u64>()
        .ok()
        .filter(|n| *n > 0)
}

pub(super) async fn full_size(update: &Update, proxy_for: ProxyFor) -> Option<u64> {
    match declared_size(&update.raw_json, &update.download_url, &update.signature) {
        Some(bytes) => Some(bytes),
        None => legacy_size(&update.download_url, proxy_for).await,
    }
}

#[derive(Debug, PartialEq)]
pub(super) enum Plan {
    Full,
    Components {
        missing: BTreeSet<String>,
        migrate: BTreeSet<String>,
    },
}

fn matches_pin(folder: &Path, pin: &str) -> bool {
    let path = folder.join("manifest.json");
    regular(&path) && hash(&path).is_ok_and(|digest| digest == pin)
}

pub(super) fn choose(
    base: &Path,
    resources: &Path,
    application: u64,
    packages: &[RuntimePackage],
    full_bytes: Option<u64>,
) -> Plan {
    let mut minimum = application;
    let mut missing = BTreeSet::new();
    let mut migrate = BTreeSet::new();
    let use_full = |bytes: u64| full_bytes.is_some_and(|full| bytes >= full);
    if use_full(minimum) {
        return Plan::Full;
    }
    // A mismatched pin proves a component is missing without scanning thousands
    // of unrelated files. A matching pin alone never qualifies it for reuse.
    let mut possible = Vec::new();
    for p in packages {
        let cache = component_path(base, &p.id, &p.manifest_sha256);
        let bundled = resources.join(&p.id);
        if matches_pin(&cache, &p.manifest_sha256) || matches_pin(&bundled, &p.manifest_sha256) {
            possible.push((p, cache, bundled));
        } else {
            minimum = minimum.saturating_add(p.artifact.bytes);
            if use_full(minimum) {
                return Plan::Full;
            }
            missing.insert(p.id.clone());
        }
    }
    possible.sort_by_key(|(p, _, _)| std::cmp::Reverse(p.artifact.bytes));
    for (p, cache, bundled) in possible {
        if verify(&cache, &p.manifest_sha256).is_ok() {
            continue;
        }
        if verify(&bundled, &p.manifest_sha256).is_ok() {
            migrate.insert(p.id.clone());
            continue;
        }
        // Damage behind an unchanged manifest changes the price. No payload
        // has been fetched or copied yet, so the full path is still available.
        minimum = minimum.saturating_add(p.artifact.bytes);
        if use_full(minimum) {
            return Plan::Full;
        }
        missing.insert(p.id.clone());
    }
    Plan::Components { missing, migrate }
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    #[test]
    fn full_size_only_describes_the_actual_installer() {
        let url = reqwest::Url::parse("https://download.example.test/a.exe").unwrap();
        let mut raw = json!({"platforms":{"windows-x86_64":{
            "url":url.as_str(),"signature":"sig","bytes":1234
        }}});
        assert_eq!(declared_size(&raw, &url, "sig"), Some(1234));
        assert_eq!(declared_size(&raw, &url, "other"), None);
        assert_eq!(
            declared_size(&raw, &url.join("other.exe").unwrap(), "sig"),
            None
        );
        for invalid in [json!(0), json!(-1), json!("120"), json!(null)] {
            raw["platforms"]["windows-x86_64"]["bytes"] = invalid;
            assert_eq!(declared_size(&raw, &url, "sig"), None);
        }
    }

    #[test]
    fn one_signed_index_at_most_even_for_legacy_targeting() {
        assert!(pointer(&json!({})).unwrap().is_none());
        for name in ["componentUpdate", "componentUpdateBySize"] {
            let raw = json!({(name):{"url":"fixture"}});
            assert_eq!(pointer(&raw).unwrap().unwrap()["url"], "fixture");
        }
        assert!(pointer(&json!({"componentUpdate":{},"componentUpdateBySize":{}})).is_err());
    }
}
