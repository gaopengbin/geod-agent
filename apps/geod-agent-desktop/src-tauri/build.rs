fn main() {
    // Pin the same component identities in full installers and small app updates.
    // The signed executable, not an editable runtime marker, defines compatibility.
    use sha2::{Digest, Sha256};
    let mut components = serde_json::Map::new();
    for (source, name) in [("codex", "codex-runtime"), ("pgedge", "pgedge-runtime"),
        ("documents", "document-runtime"), ("dbhub", "dbhub-runtime"),
        ("audio", "audio-runtime"), ("python", "python-runtime")] {
        let path = format!("resources/{source}/manifest.json");
        println!("cargo:rerun-if-changed={path}");
        let manifest = std::fs::read(path).expect("Prepare release runtimes before building");
        if source == "codex" && std::env::var("CARGO_CFG_TARGET_OS").as_deref() == Ok("windows")
            && std::env::var("PROFILE").as_deref() == Ok("release")
        {
            let runtime: serde_json::Value = serde_json::from_slice(&manifest).expect("Invalid Codex manifest");
            assert_eq!(runtime["files"]["codex.exe"]["transport"], "geod-ipc-v1",
                       "Prepare the paired Windows Codex runtime with scripts/prepare-codex-runtime.py");
        }
        components.insert(name.into(), serde_json::json!(format!("{:x}", Sha256::digest(manifest))));
    }
    std::fs::write(std::path::PathBuf::from(std::env::var_os("OUT_DIR").unwrap()).join("runtime-components.json"),
        serde_json::to_vec(&components).unwrap()).unwrap();
    // Rebuild Windows resources when branding changes, including development builds.
    println!("cargo:rerun-if-changed=icons");
    // Core runs in a per-conversation home. Embed the local socket adapter
    // and its pinned JS dependency so the runtime never resolves user modules.
    for source in ["codex-socket.mjs", "../scripts/bundle-codex-socket.mjs", "../package-lock.json"] {
        println!("cargo:rerun-if-changed={source}");
    }
    let socket = std::path::PathBuf::from(std::env::var_os("OUT_DIR").unwrap()).join("codex-socket.mjs");
    let bundled = std::process::Command::new("node")
        .arg("../scripts/bundle-codex-socket.mjs")
        .arg(socket)
        .status()
        .expect("Node.js is required to bundle the GeoD Core transport");
    assert!(bundled.success(), "Install the pinned desktop dependencies with npm ci before building Core");
    tauri_build::build();
    if std::env::var("CARGO_CFG_TARGET_OS").as_deref() == Ok("windows") {
        // Tauri embeds this for the app, but Rust's unit-test executable also links rfd.
        // TaskDialogIndirect requires Common Controls 6 rather than the default 5.82.
        println!("cargo:rustc-link-arg=/MANIFEST:EMBED");
        println!("cargo:rustc-link-arg=/MANIFESTDEPENDENCY:type='win32' name='Microsoft.Windows.Common-Controls' version='6.0.0.0' processorArchitecture='*' publicKeyToken='6595b64144ccf1df' language='*'");
        // The app already has Tauri's manifest in resource.lib. Keep that
        // embedded resource rather than generate a second manifest with ID 1.
        println!("cargo:rustc-link-arg-bin=geod-agent-desktop=/MANIFEST:NO");
    }
}
