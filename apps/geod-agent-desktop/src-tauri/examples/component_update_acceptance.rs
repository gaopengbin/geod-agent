//! Exercise the shipping component-update code and official verifier without
//! opening a window, installing an executable, or touching the real user profile.
#[path = "../src/runtime_components.rs"]
mod runtime_components;
#[path = "../src/desktop_settings/downloaded.rs"]
mod downloaded;
use serde_json::{json, Value};
use std::{fs, path::PathBuf, time::Duration};
use tauri::ipc::Channel;
use tauri_plugin_updater::UpdaterExt;

#[tokio::main(flavor = "current_thread")]
async fn main() -> Result<(), Box<dyn std::error::Error>> {
    let path=PathBuf::from(std::env::args().nth(1).ok_or("public fixture config")?);
    let config:Value=serde_json::from_slice(&fs::read(path)?)?;
    let base=PathBuf::from(config["cache"].as_str().ok_or("cache")?);
    let resources=PathBuf::from(config["resources"].as_str().ok_or("resources")?);
    let mut context=tauri::test::mock_context(tauri::test::noop_assets());
    context.config_mut().identifier="dev.geod-agent.component-update-qa".into();
    context.package_info_mut().version="0.2.4".parse()?;
    context.config_mut().plugins.0.insert("updater".into(),json!({"pubkey":"","requireSignedVersion":true,"dangerousInsecureTransportProtocol":true}));
    let app=tauri::test::mock_builder().plugin(tauri_plugin_updater::Builder::new().build()).build(context)?;
    let mut cases=vec![];
    for name in ["full-cheaper","legacy-size-head","unchanged","retry-cached","cached-cheaper","duplicate-pointer","changed-one","missing-one","tampered-index","wrong-version-index","tampered-archive","truncated-archive","legacy-full","future-schema-full"] {
        let endpoint=format!("{}/manifest/{name}",config["origin"].as_str().ok_or("origin")?);
        if name=="missing-one" {
            let folder=resources.join("python-runtime");fs::rename(&folder,resources.join("python-hidden"))?;
            let manifests:std::collections::BTreeMap<String,String>=serde_json::from_str(include_str!(concat!(env!("OUT_DIR"),"/runtime-components.json")))?;
            let target=runtime_components::component_path(&base,"python-runtime",&manifests["python-runtime"]);
            fs::rename(&target,target.with_extension("held"))?;
        }
        let update=app.handle().updater_builder().pubkey(config["pubkey"].as_str().ok_or("key")?).endpoints(vec![endpoint.parse()?])?.no_proxy().timeout(Duration::from_secs(30)).build()?.check().await?.ok_or("update missing")?;
        let events=Channel::new(|_|Ok(()));
        let original = update.clone();
        let result=runtime_components::prepare(update,&events,base.clone(),resources.clone(),|_|Ok(None)).await;
        if ["duplicate-pointer","tampered-index","wrong-version-index","tampered-archive","truncated-archive"].contains(&name) {
            assert!(result.is_err(),"{name} must be rejected");cases.push(json!({"case":name,"passed":true,"rejected":true}));continue;
        }
        let (application,index,transferred,reused)=result.map_err(|v|format!("{name}: {v}"))?;
        let (bytes,mode)=if let Some(index)=&index {
            let bytes=runtime_components::download_artifact(&application,&index.application,&events,transferred,|_|Ok(None)).await.map_err(|v|v.to_string())?;
            assert_eq!(reused,if matches!(name,"changed-one"|"missing-one"){5}else{6});
            if name != "cached-cheaper" { for component in &index.runtimes {runtime_components::verify(&runtime_components::component_path(&base,&component.id,&component.manifest_sha256),&component.manifest_sha256).map_err(|v|v.to_string())?;} }
            (bytes,"components")
        } else {assert!(matches!(name,"legacy-full"|"future-schema-full"|"full-cheaper"|"legacy-size-head"));
            if matches!(name,"full-cheaper"|"legacy-size-head") {
                assert!(!base.exists(), "do not copy or download runtimes on a full update");
            }
            assert_eq!(application.timeout, Some(Duration::from_secs(600)));
            (application.download(|_,_|{},||{}).await?,"full")};
        let checked_receipt = matches!(name, "full-cheaper" | "cached-cheaper");
        if checked_receipt {
            let path = base.with_file_name(format!("qa-{name}.exe"));
            assert!(!path.exists());
            fs::write(&path, &bytes)?;
            let offer = downloaded::Offer::from(&original);
            let receipt = downloaded::Downloaded {
                offer: offer.clone(),
                update: application.clone(),
                path: path.clone(),
                sha256: runtime_components::hash(&path).map_err(|v|v.to_string())?,
                components: index.clone(),
                total: transferred + bytes.len() as u64,
                reused,
            };
            assert_eq!(receipt.update.version, original.version);
            let mut adjusted = original.clone();
            adjusted.raw_json["notes"] = json!("revised release notes");
            assert!(receipt.matches(&downloaded::Offer::from(&adjusted), &base));
            let ready = receipt.view(json!({}));
            assert_eq!(ready["state"], "ready");
            assert_eq!(ready["mode"], mode);
            assert_eq!(ready["bytes"], receipt.total);
            assert_eq!(ready["reusedRuntimes"], reused);
            adjusted.signature.push('x');
            assert!(!receipt.matches(&downloaded::Offer::from(&adjusted), &base));
            adjusted = original.clone();
            adjusted.raw_json["componentUpdateBySize"] = json!({"schema":2});
            assert!(!receipt.matches(&downloaded::Offer::from(&adjusted), &base));
            adjusted = original.clone();
            adjusted.download_url.set_path("/changed.exe");
            assert!(!receipt.matches(&downloaded::Offer::from(&adjusted), &base));
            adjusted = original.clone();
            adjusted.version.push_str("-other");
            assert!(!receipt.matches(&downloaded::Offer::from(&adjusted), &base));
            if index.is_some() {
                assert!(!receipt.matches(&offer, &base.with_file_name("missing-cache")));
            }
            let mut changed = bytes.clone();
            changed[0] ^= 1;
            fs::write(&path, &changed)?;
            assert!(!receipt.matches(&offer, &base));
            fs::remove_file(path)?;
            assert!(!receipt.matches(&offer, &base));
        }
        cases.push(json!({"case":name,"passed":true,"mode":mode,"receiptChecked":checked_receipt,"reusedRuntimes":reused,"downloadedBytes":transferred+bytes.len() as u64}));
    }
    // A thin distribution can resolve every required real runtime after all
    // application-directory runtime folders have been removed.
    runtime_components::initialize_directory(base.clone());
    let empty=resources.join("empty-application");fs::create_dir_all(&empty)?;
    for id in runtime_components::IDS {
        let catalog:std::collections::BTreeMap<String,String>=serde_json::from_str(include_str!(concat!(env!("OUT_DIR"),"/runtime-components.json")))?;
        runtime_components::verify(&runtime_components::component_path(&base,id,&catalog[*id]),&catalog[*id]).map_err(|v|v.to_string())?;
        assert!(runtime_components::resolve(&empty,id).is_some(),"thin app must find {id}");
    }
    let mut engines=vec![];
    for (id,file,args,expected) in [("codex-runtime","node.exe",vec!["--version"],"v24.21.0"),
        ("codex-runtime","codex.exe",vec!["--version"],"0.159.2"),
        ("python-runtime","python.exe",vec!["--version"],"Python 3.13")] {
        let root=runtime_components::resolve(&empty,id).ok_or("cached runtime")?;
        let mut command=std::process::Command::new(root.join(file));command.args(args);
        #[cfg(windows)] {use std::os::windows::process::CommandExt;command.creation_flags(0x0800_0000);}
        let output=command.output()?;assert!(output.status.success());
        let version=String::from_utf8_lossy(&output.stdout).trim().to_owned();assert!(version.contains(expected),"{file}: {version}");
        engines.push(json!({"executable":file,"version":version,"loadedFromCachedRuntime":true}));
    }
    let report=json!({"passed":true,"cases":cases,"engines":engines,"shippingCode":true,"officialUpdaterSignatureVerification":true,"installed":false,"realUserProfileModified":false});
    fs::write(config["result"].as_str().ok_or("result")?,serde_json::to_vec_pretty(&report)?)?;
    println!("{report}");Ok(())
}
