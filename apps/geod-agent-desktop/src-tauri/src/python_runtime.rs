//! Small application-local interpreter. GIS dependencies are optional skill components.
use crate::{workspace_error, AppError};
use std::{path::PathBuf, sync::OnceLock};
use tauri::{AppHandle, Manager};
use base64::{Engine,engine::general_purpose::STANDARD};
use std::io::Write;

static RESOURCES: OnceLock<PathBuf> = OnceLock::new();
pub(crate) fn initialize(app: &AppHandle) {
    if let Ok(root) = app.path().resource_dir() { let _ = RESOURCES.set(root); }
    crate::gis_components::initialize(app);
}
pub(crate) fn root() -> Result<PathBuf, AppError> {
    let mut roots = Vec::new();
    if let Some(root) = RESOURCES.get() { if let Some(runtime) = crate::runtime_components::resolve(root,"python-runtime") { roots.push(runtime); } }
    if cfg!(debug_assertions) { roots.push(PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("resources/python")); }
    if let Some(root) = std::env::current_exe().ok().and_then(|path|path.parent().map(|p|p.to_owned())) { roots.push(root.join("python-runtime")); }
    roots.into_iter().find(|root|["python.exe","python313.dll","python313._pth","manifest.json"].iter().all(|name|root.join(name).is_file()))
        .ok_or_else(||workspace_error("INPUT_RUNTIME_MISSING","内置数据运行环境缺失，请准备开发运行环境或修复应用"))
}
pub(crate) fn gis_command(script:&str, components:&[&str])->Result<tokio::process::Command,AppError>{
    let paths=crate::gis_components::paths(components)?;
    let setup=format!("import sys; sys.dont_write_bytecode=True; sys.path[:0]={}\n",serde_json::to_string(&paths).map_err(|_|workspace_error("GIS_STORAGE","无法准备 GIS 搜索路径"))?);
    command(&(setup+script))
}
pub(crate) fn command(script: &str) -> Result<tokio::process::Command, AppError> {
    let root = root()?;
    let mut command = tokio::process::Command::new(root.join("python.exe"));
    let payload=script_payload(script)?;
    command.args(["-X","utf8","-I","-c",&payload]).env_clear();
    for key in ["SYSTEMROOT","WINDIR","TEMP","TMP","APPDATA","LOCALAPPDATA","USERPROFILE"] {
        if let Some(value) = std::env::var_os(key) { command.env(key,value); }
    }
    if let Some(windows)=std::env::var_os("SYSTEMROOT") { command.env("PATH",PathBuf::from(windows).join("System32")); }
    #[cfg(windows)] command.creation_flags(0x0800_0000);
    Ok(command)
}

// Windows CreateProcess has a UTF-16 command-line limit. Large embedded GIS
// workers must not fail at spawn, or depend on writable executable temp files.
fn script_payload(script:&str)->Result<String,AppError>{
    if script.encode_utf16().count()<16000{return Ok(script.to_owned());}
    let mut encoder=flate2::write::ZlibEncoder::new(Vec::new(),flate2::Compression::default());
    encoder.write_all(script.as_bytes()).map_err(|_|workspace_error("INPUT_WORKER_INVALID","无法准备内置数据处理脚本"))?;
    let bytes=encoder.finish().map_err(|_|workspace_error("INPUT_WORKER_INVALID","无法准备内置数据处理脚本"))?;
    let payload=format!("import base64,zlib;exec(compile(zlib.decompress(base64.b64decode('{}')),'<geod-embedded-worker>','exec'))",STANDARD.encode(bytes));
    if payload.len()>28000{return Err(workspace_error("INPUT_WORKER_TOO_LARGE","内置处理脚本超过进程启动预算，请联系维护者；源包与检查点保留"));}Ok(payload)
}
#[cfg(test)]mod tests{
    use super::*;
    #[test]fn real_regional_worker_fits_windows_process_limit_without_changing_source(){
        let source=concat!(include_str!("vector_gpkg_writer.py"),"\n",include_str!("shapefile_bundle.py"),"\n",include_str!("geofabrik_worker.py"));
        assert!(source.encode_utf16().count()>16000);let payload=script_payload(source).unwrap();assert!(payload.len()<28000);
        let encoded=payload.split("b64decode('").nth(1).unwrap().split('\'').next().unwrap();let bytes=STANDARD.decode(encoded).unwrap();let mut decoder=flate2::read::ZlibDecoder::new(bytes.as_slice());let mut actual=String::new();std::io::Read::read_to_string(&mut decoder,&mut actual).unwrap();assert_eq!(actual,source);
    }
}
