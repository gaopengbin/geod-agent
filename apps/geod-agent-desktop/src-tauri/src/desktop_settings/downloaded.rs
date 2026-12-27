//! A verified download is reusable only in the process that verified the
//! signature. An executable found on disk alone is never an install ticket.
use crate::runtime_components::{self, UpdateIndex};
use serde_json::{json, Value};
use std::path::{Path, PathBuf};
use tauri_plugin_updater::Update;

// A component download replaces the updater URL/signature with those of the
// smaller executable. Retain the actual offer, including the signed index.
#[derive(Clone, PartialEq)]
pub(super) struct Offer {
    version: String,
    url: reqwest::Url,
    signature: String,
    components: Option<Value>,
    by_size: Option<Value>,
}

impl From<&Update> for Offer {
    fn from(update: &Update) -> Self {
        Self {
            version: update.version.clone(),
            url: update.download_url.clone(),
            signature: update.signature.clone(),
            components: update.raw_json.get("componentUpdate").cloned(),
            by_size: update.raw_json.get("componentUpdateBySize").cloned(),
        }
    }
}

#[derive(Clone)]
pub(super) struct Downloaded {
    pub offer: Offer,
    pub update: Update,
    pub path: PathBuf,
    pub sha256: String,
    pub components: Option<UpdateIndex>,
    pub total: u64,
    pub reused: usize,
}

impl Downloaded {
    pub fn view(&self, mut details: Value) -> Value {
        details["state"] = json!("ready");
        details["bytes"] = json!(self.total);
        details["mode"] = json!(if self.components.is_some() {
            "components"
        } else {
            "full"
        });
        details["verified"] = json!(true);
        details["reusedRuntimes"] = json!(self.reused);
        details
    }

    pub fn matches(&self, offer: &Offer, cache: &Path) -> bool {
        &self.offer == offer
            && self.path.symlink_metadata().is_ok_and(|m| m.is_file())
            && runtime_components::hash(&self.path).is_ok_and(|sha| sha == self.sha256)
            && self.components.as_ref().is_none_or(|index| {
                index.runtimes.iter().all(|runtime| {
                    let dir = runtime_components::component_path(
                        cache,
                        &runtime.id,
                        &runtime.manifest_sha256,
                    );
                    runtime_components::verify(&dir, &runtime.manifest_sha256).is_ok()
                })
            })
    }
}
