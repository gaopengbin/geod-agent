//! Public regional extracts. Metadata is frozen before approval; source files
//! and local processing checkpoints survive interruption without model calls.
use crate::{network,workspace_error,AppError};
use chrono::Utc;
use serde::{Deserialize,Serialize};
use serde_json::{json,Value};
use sha2::{Digest,Sha256};
use std::{fs,io::{Read,Write},path::{Path,PathBuf},process::Stdio,sync::{Arc,atomic::{AtomicBool,Ordering}},time::Duration};
use tauri::{AppHandle,Manager};
use tokio::io::{AsyncWriteExt,AsyncBufReadExt,BufReader};
use fs2::FileExt;
#[path="geofabrik_matching.rs"]mod matching;

const INDEX:&str="https://download.geofabrik.de/index-v1-nogeom.json";
const MAX_PACKAGE:u64=12*1024*1024*1024;
fn is_false(value: &bool) -> bool { !*value }
#[derive(Clone,Debug,Serialize,Deserialize,PartialEq)]
#[serde(rename_all="camelCase",deny_unknown_fields)]
pub(crate) struct Snapshot{
    pub id:String,pub region_id:String,pub region_name:String,pub package_format:String,
    pub url:String,pub bytes:u64,pub etag:Option<String>,pub last_modified:Option<String>,
    pub md5:Option<String>,pub coverage_poly:Option<String>,pub licence:String,pub attribution:String,
}
#[derive(Clone,Debug,Serialize,Deserialize,PartialEq)]
#[serde(rename_all="camelCase",deny_unknown_fields)]
pub(crate) struct Spec{
    pub region_id:String,pub package_format:String,pub datasets:Vec<String>,
    pub bounds:[f64;4],#[serde(default,skip_serializing_if="Option::is_none")]pub boundary:Option<geod_core::boundary::BoundaryGeometry>,
    pub target_crs:String,pub outputs:Vec<String>,
    #[serde(default,skip_serializing_if="Option::is_none")]pub snapshot_id:Option<String>,
    #[serde(default,skip_serializing_if="Option::is_none")]pub snapshot:Option<Snapshot>,
    #[serde(default,skip_serializing_if="Option::is_none")]pub source_set_id:Option<String>,
    #[serde(default,skip_serializing_if="Option::is_none")]pub matched_source_set_id:Option<String>,
    #[serde(default,skip_serializing_if="Vec::is_empty")]pub sources:Vec<Snapshot>,
    #[serde(default, skip_serializing_if = "is_false")]
    pub cache_only: bool,
}
fn fail(code:&'static str,message:impl Into<String>)->AppError{workspace_error(code,message)}
fn hash(value:&impl Serialize)->Result<String,AppError>{Ok(format!("{:x}",Sha256::digest(serde_json::to_vec(value).map_err(|_|fail("REGIONAL_INPUT_INVALID","区域数据参数无效"))?)))}
fn target(raw:&str)->Result<reqwest::Url,AppError>{
    let url=reqwest::Url::parse(raw).map_err(|_|fail("REGIONAL_SOURCE_INVALID","区域数据地址无效"))?;
    if url.scheme()!="https"||url.host_str()!=Some("download.geofabrik.de")||url.port().is_some_and(|p|p!=443)||!url.username().is_empty()||url.password().is_some()||url.query().is_some()||url.fragment().is_some(){return Err(fail("REGIONAL_SOURCE_INVALID","区域数据只接受 Geofabrik 官方公开 HTTPS 文件地址"));}Ok(url)
}
fn catalog_root(app:&AppHandle)->Result<PathBuf,AppError>{
    let owner=crate::services::current_user_id(&app.state::<crate::services::ServiceState>()).map_err(|_|fail("AUTH_REQUIRED","请先登录 GeoD"))?;
    let root=app.path().app_data_dir().map_err(|_|fail("REGIONAL_STORAGE","区域目录不可用"))?.join("geofabrik-catalog").join(format!("{:x}",Sha256::digest(owner.as_bytes())));
    fs::create_dir_all(&root).map_err(|_|fail("REGIONAL_STORAGE","无法准备区域目录"))?;Ok(root)
}
fn client(url:&str)->Result<reqwest::Client,AppError>{
    let proxy=network::proxy_for(url).map_err(|_|fail("REGIONAL_NETWORK","区域数据代理配置无效"))?;
    network::apply(reqwest::Client::builder(),proxy.as_deref()).map_err(|_|fail("REGIONAL_NETWORK","区域数据网络配置无效"))?
        .user_agent("GeoD-Agent/0.2 regional-extracts (+https://geod.laogao.xyz)").redirect(reqwest::redirect::Policy::custom(|attempt|{
            if attempt.previous().len()>=5||target(attempt.url().as_str()).is_err(){attempt.error("regional official redirect rejected")}else{attempt.follow()}
        }))
        .connect_timeout(Duration::from_secs(15)).timeout(Duration::from_secs(60)).build().map_err(|_|fail("REGIONAL_NETWORK","无法准备区域数据连接"))
}
fn atomic(path:&Path,value:&impl Serialize)->Result<(),AppError>{
    let temp=path.with_extension(format!("{}.tmp",uuid::Uuid::new_v4()));
    fs::write(&temp,serde_json::to_vec_pretty(value).map_err(|_|fail("REGIONAL_STORAGE","区域记录无效"))?).map_err(|_|fail("REGIONAL_STORAGE","区域记录无法保存"))?;
    if path.exists(){fs::remove_file(path).map_err(|_|fail("REGIONAL_STORAGE","区域记录无法更新"))?;}
    fs::rename(temp,path).map_err(|_|fail("REGIONAL_STORAGE","区域记录无法提交"))
}
async fn body(url:&str,limit:usize)->Result<Vec<u8>,AppError>{
    let mut response=client(url)?.get(target(url)?).send().await.map_err(|_|fail("REGIONAL_NETWORK","无法连接 Geofabrik 目录"))?;
    if !response.status().is_success(){return Err(fail("REGIONAL_HTTP",format!("Geofabrik 目录返回 HTTP {}",response.status().as_u16())));}
    let mut bytes=Vec::new();while let Some(chunk)=response.chunk().await.map_err(|_|fail("REGIONAL_NETWORK","Geofabrik 目录读取中断"))?{if bytes.len()+chunk.len()>limit{return Err(fail("REGIONAL_METADATA_INVALID","Geofabrik 目录超过元数据预算"));}bytes.extend_from_slice(&chunk);}Ok(bytes)
}
async fn index(app:&AppHandle)->Result<Value,AppError>{
    let root=catalog_root(app)?;let path=root.join("index.json");
    if fs::metadata(&path).and_then(|m|m.modified()).ok().and_then(|m|m.elapsed().ok()).is_some_and(|age|age<Duration::from_secs(300)){
        if let Ok(value)=fs::read(&path).ok().and_then(|b|serde_json::from_slice::<Value>(&b).ok()).ok_or(()){return Ok(value);}
    }
    let value:Value=serde_json::from_slice(&body(INDEX,8*1024*1024).await?).map_err(|_|fail("REGIONAL_METADATA_INVALID","Geofabrik 索引不是有效 JSON"))?;
    if value["type"]!="FeatureCollection"||!value["features"].is_array(){return Err(fail("REGIONAL_METADATA_INVALID","Geofabrik 索引结构无效"));}
    atomic(&path,&value)?;Ok(value)
}
#[tauri::command]
pub(crate) async fn data_regions_list(app:AppHandle,query:Option<String>,offset:Option<usize>,limit:Option<usize>)->Result<Value,AppError>{
    let value=index(&app).await?;let q=query.unwrap_or_default().trim().to_lowercase();let offset=offset.unwrap_or(0);let limit=limit.unwrap_or(8).clamp(1,20);
    let aliases=&q;
    let rows:Vec<_>=value["features"].as_array().unwrap().iter().map(|f|&f["properties"]).filter(|p|aliases.is_empty()||["id","name","parent"].iter().any(|k|p[k].as_str().unwrap_or("").to_lowercase().contains(aliases)))
        .map(|p|json!({"id":p["id"],"name":p["name"],"parent":p["parent"],"pbfAdvertised":p["urls"]["pbf"].is_string(),"shapefileAdvertised":p["urls"]["shp"].is_string()})).collect();
    Ok(json!({"regions":rows.iter().skip(offset).take(limit).collect::<Vec<_>>(),"total":rows.len(),"nextOffset":if offset.saturating_add(limit)<rows.len(){Some(offset+limit)}else{None},"next":"Use data_region_resolve for actual package size, validators and a frozen sourceSnapshotId. A region listing is not download verification."}))
}
#[tauri::command]
pub(crate) async fn data_region_resolve(app:AppHandle,region_id:String,package_format:String)->Result<Value,AppError>{
    let snapshot=resolve(&app,&region_id,&package_format).await?;
    Ok(json!({"sourceSnapshotId":snapshot.id,"regionId":snapshot.region_id,"regionName":snapshot.region_name,"packageFormat":snapshot.package_format,"sourceBytes":snapshot.bytes,"packageModifiedAt":snapshot.last_modified,"sourceDataAt":null,"etagAvailable":snapshot.etag.is_some(),"officialChecksumAvailable":snapshot.md5.is_some(),"licence":snapshot.licence,"attribution":snapshot.attribution,"attributeScope":if snapshot.package_format=="pbf"{"raw OSM features/tags; public extracts omit contributor personal metadata"}else{"Geofabrik selected standard layers and fields, not every original OSM tag"},"datasets":["roads","pois"],"next":"Plan one persistent kind=regional task with this sourceSnapshotId, confirmed datasets, boundaryId/bounds, CRS and outputFormats. Downloads and extraction run locally. Cached source packages are reused across datasets."}))
}
#[tauri::command]
pub(crate) async fn data_region_match(app:AppHandle,state:tauri::State<'_,crate::AppState>,services:tauri::State<'_,crate::services::ServiceState>,conversation_id:String,bounds:Option<[f64;4]>,boundary_id:Option<String>,package_format:String,refresh:Option<bool>,cache_only:Option<bool>)->Result<Value,AppError>{
    let workspace = crate::read_workspace(&app,&state,&services,&conversation_id)?;
    let boundary=if let Some(id)=boundary_id{Some(crate::boundary_inputs::boundaries_get(state,conversation_id,id)?)}else{None};
    let mut geometry=boundary.as_ref().map(|b|b.geometry.clone());
    let actual_bounds=if let Some(value)=&mut geometry{let b=value.normalize().map_err(|e|fail("REGIONAL_INPUT_INVALID",e.0))?;if bounds.is_some_and(|supplied|supplied.iter().zip(b).any(|(a,b)|(a-b).abs()>1e-6)){return Err(fail("REGIONAL_INPUT_INVALID","已保存边界和输入范围不一致"));}b}else{bounds.ok_or_else(||fail("REGIONAL_INPUT_INVALID","请先确认城市边界或地图范围，再自动匹配源包"))?};
    geod_core::tile::grid(actual_bounds,0,256).map_err(|e|fail("REGIONAL_INPUT_INVALID",e))?;
    if cache_only.unwrap_or(false) {
        if refresh.unwrap_or(false) {
            return Err(fail("REGIONAL_INPUT_INVALID", "只用缓存和刷新官方源包版本不能同时启用"));
        }
        let selected = matching::resolve_cached_scope(&app, Path::new(&workspace.directory), actual_bounds, geometry, &package_format).await?;
        return Ok(selected.summary());
    }
    let selected=matching::resolve_scope(&app,actual_bounds,geometry,&package_format,refresh.unwrap_or(false)).await?;Ok(selected.summary())
}
async fn resolve(app:&AppHandle,region:&str,format:&str)->Result<Snapshot,AppError>{
    if !["gpkg","shp","pbf"].contains(&format){return Err(fail("REGIONAL_FORMAT_UNSUPPORTED","区域源包支持 gpkg、shp 或 pbf"));}
    let value=index(app).await?;let p=value["features"].as_array().unwrap().iter().map(|f|&f["properties"]).find(|p|p["id"]==region).ok_or_else(||fail("REGIONAL_REGION_NOT_FOUND","未找到该区域，请先查询实际区域 ID"))?;
    let pbf=p["urls"]["pbf"].as_str().ok_or_else(||fail("REGIONAL_FORMAT_UNSUPPORTED","该区域没有公开 PBF 下载"))?;target(pbf)?;
    let url=if format=="gpkg"{
        let prefix=pbf.strip_suffix("-latest.osm.pbf").ok_or_else(||fail("REGIONAL_METADATA_INVALID","区域文件地址不符合官方目录"))?;
        let html=String::from_utf8(body(&format!("{prefix}.html"),2*1024*1024).await?).map_err(|_|fail("REGIONAL_METADATA_INVALID","区域页面编码无效"))?;
        let filename=format!("{}-latest-free.gpkg.zip",prefix.rsplit('/').next().unwrap_or(""));
        if !html.contains(&format!("href=\"{filename}\""))&&!html.contains(&format!("href='{filename}'")){return Err(fail("REGIONAL_FORMAT_UNSUPPORTED","官方区域页面未提供 GeoPackage 源包，请明确选择 PBF 或 SHP"));}
        format!("{prefix}-latest-free.gpkg.zip")
    }else{p["urls"][format].as_str().ok_or_else(||fail("REGIONAL_FORMAT_UNSUPPORTED","该区域未提供此源包"))?.to_owned()};target(&url)?;
    let response=client(&url)?.head(&url).send().await.map_err(|_|fail("REGIONAL_NETWORK","区域源包元数据暂不可达，未创建空下载任务"))?;
    if !response.status().is_success(){return Err(fail("REGIONAL_HTTP",format!("区域源包返回 HTTP {}",response.status().as_u16())));}
    let url=response.url().as_str().to_owned();target(&url)?;
    let header=|name:&str|response.headers().get(name).and_then(|v|v.to_str().ok()).map(str::to_owned);
    let bytes=header("content-length").and_then(|v|v.parse::<u64>().ok()).filter(|n|*n>0&&*n<=MAX_PACKAGE).ok_or_else(||fail("REGIONAL_SIZE_UNKNOWN","源包未提供有效大小或超过当前 12 GiB 单包预算，请选择较小区域"))?;
    let etag=header("etag").filter(|s|!s.starts_with("W/"));let last_modified=header("last-modified");
    if etag.is_none()&&last_modified.is_none(){return Err(fail("REGIONAL_VERSION_UNKNOWN","源包缺少版本校验信息，暂不能冻结确认和可靠续传"));}
    let md5=if format!="gpkg"{body(&format!("{url}.md5"),1024).await.ok().and_then(|b|String::from_utf8(b).ok()).and_then(|s|s.split_whitespace().next().map(str::to_owned)).filter(|s|s.len()==32&&s.bytes().all(|b|b.is_ascii_hexdigit()))}else{None};
    let coverage_poly=if let Some(prefix)=pbf.strip_suffix("-latest.osm.pbf"){body(&format!("{prefix}.poly"),1024*1024).await.ok().and_then(|b|String::from_utf8(b).ok())}else{None};
    if coverage_poly.is_none(){return Err(fail("REGIONAL_COVERAGE_UNKNOWN","官方区域覆盖文件暂不可达，未创建大包下载。请稍后重新解析；现有任务和参数保留"));}
    let mut snapshot=Snapshot{id:String::new(),region_id:region.into(),region_name:p["name"].as_str().unwrap_or(region).into(),package_format:format.into(),url,bytes,etag,last_modified,md5,coverage_poly,licence:"ODbL 1.0".into(),attribution:"© OpenStreetMap contributors; extract © Geofabrik".into()};snapshot.id=hash(&snapshot)?;
    atomic(&catalog_root(app)?.join(format!("{}.json",snapshot.id)),&snapshot)?;Ok(snapshot)
}
impl Spec{
    pub(crate) fn unprepared(&self)->Self{let mut result=self.clone();result.snapshot=None;result.sources.clear();result.matched_source_set_id=None;result.cache_only=false;result}
    pub(crate) fn source_snapshots(&self)->Vec<&Snapshot>{if self.sources.is_empty(){self.snapshot.iter().collect()}else{self.sources.iter().collect()}}
    pub(crate) fn prepared(&self)->bool{!self.source_snapshots().is_empty()}
    pub(crate) fn summary(&self)->Value{let sources=self.source_snapshots();json!({"sourceSetId":self.matched_source_set_id,"cacheOnly":self.cache_only,"packageCount":sources.len(),"sourceBytes":sources.iter().map(|s|s.bytes).sum::<u64>(),"packagesTruncated":sources.len()>20,"packages":sources.iter().take(20).map(|s|json!({"regionId":s.region_id,"regionName":s.region_name,"sourceSnapshotId":s.id,"sourceBytes":s.bytes,"packageModifiedAt":s.last_modified})).collect::<Vec<_>>(),"packageFormat":self.package_format,"datasets":self.datasets,"outputs":self.outputs,"targetCrs":self.target_crs,"sourceDataAt":null,"recovery":"Continue the original approved task; verify source, per-package selections and completed outputs. Report unchanged blockers instead of replanning or looping."})}
    pub(crate) fn validate(&self)->Result<Self,AppError>{
        let mut result=self.clone();if self.region_id.is_empty()||self.region_id.len()>100||!self.region_id.bytes().all(|b|b.is_ascii_alphanumeric()||b"-_/".contains(&b))||!["gpkg","shp","pbf"].contains(&self.package_format.as_str()){return Err(fail("REGIONAL_INPUT_INVALID","请使用实际区域 ID 与 gpkg/shp/pbf 源包类型"));}
        result.datasets.sort();result.datasets.dedup();result.outputs.sort();result.outputs.dedup();
        if result.datasets.is_empty()||result.datasets.iter().any(|s|!matches!(s.as_str(),"roads"|"pois"))||result.outputs.is_empty()||result.outputs.iter().any(|s|!matches!(s.as_str(),"gpkg"|"geojson"|"shapefile")){return Err(fail("REGIONAL_INPUT_INVALID","请选择 roads/pois 数据集和 GeoJSON/GPKG/Shapefile 成果"));}
        result.target_crs=crate::export_crs::normalize(&result.target_crs)?;
        if self.source_set_id.is_some()&&(self.region_id!="auto"||self.snapshot_id.is_some()){return Err(fail("REGIONAL_INPUT_INVALID","自动源包集合不能混用手工区域或单包快照"));}
        if self.region_id=="auto"&&self.snapshot_id.is_some(){return Err(fail("REGIONAL_INPUT_INVALID","单包快照需要实际 regionId；自动匹配请使用 sourceSetId 或省略快照标识"));}
        if result.target_crs!="EPSG:4326"&&result.outputs.iter().any(|s|s=="geojson"){return Err(fail("OUTPUT_CRS_FORMAT_CONFLICT","GeoJSON 固定为 EPSG:4326；其他坐标系请使用 GPKG 或 Shapefile"));}
        if let Some(boundary)=&mut result.boundary{let bounds=boundary.normalize().map_err(|e|fail("REGIONAL_INPUT_INVALID",e.0))?;if result.bounds.iter().zip(bounds).any(|(a,b)|(a-b).abs()>1e-6){return Err(fail("REGIONAL_INPUT_INVALID","区域范围和保存边界不一致"));}}
        geod_core::tile::grid(result.bounds,0,256).map_err(|e|fail("REGIONAL_INPUT_INVALID",e))?;
        Ok(result)
    }
    pub(crate) async fn prepare(&self,app:&AppHandle)->Result<Self,AppError>{
        let mut result=self.validate()?;
        result.sources.clear();result.snapshot=None;result.matched_source_set_id=None;result.cache_only=false;
        if self.region_id=="auto"{
            let selected=if let Some(id)=&self.source_set_id{matching::load(app,id,result.bounds,&result.boundary,&result.package_format)?}else{matching::resolve_scope(app,result.bounds,result.boundary.clone(),&result.package_format,false).await?};
            result.matched_source_set_id=Some(selected.id().into());result.cache_only=selected.cache_only;result.sources=selected.sources;return Ok(result);
        }
        let snapshot=if let Some(id)=&self.snapshot_id{
            if id.len()!=64||!id.bytes().all(|b|b.is_ascii_hexdigit()){return Err(fail("REGIONAL_SNAPSHOT_INVALID","区域源快照 ID 无效"));}
            let value:Snapshot=serde_json::from_slice(&fs::read(catalog_root(app)?.join(format!("{id}.json"))).map_err(|_|fail("REGIONAL_SNAPSHOT_EXPIRED","区域源快照不可用，请重新解析区域源；已有任务和缓存保留"))?).map_err(|_|fail("REGIONAL_SNAPSHOT_INVALID","区域源快照记录无效"))?;
            let mut unsigned=value.clone();unsigned.id.clear();
            if value.id!=*id||hash(&unsigned)?!=*id||value.region_id!=self.region_id||value.package_format!=self.package_format{return Err(fail("REGIONAL_SNAPSHOT_INVALID","区域源快照与所选区域/格式不一致"));}target(&value.url)?;value
        }else{resolve(app,&self.region_id,&self.package_format).await?};
        result.snapshot=Some(snapshot);Ok(result)
    }
}

fn stopped(cancel:&AtomicBool)->Result<(),String>{if cancel.load(Ordering::Relaxed){Err("任务已取消；区域源包和处理检查点保留".into())}else{Ok(())}}
fn sha_file(path:&Path,cancel:&AtomicBool)->Result<String,String>{
    let mut file=fs::File::open(path).map_err(|_|"REGIONAL_CACHE_INVALID: 无法读取区域源包")?;let mut hash=Sha256::new();let mut bytes=[0u8;1024*1024];
    loop{stopped(cancel)?;let n=file.read(&mut bytes).map_err(|_|"REGIONAL_CACHE_INVALID: 区域源包读取失败")?;if n==0{break;}hash.update(&bytes[..n]);}Ok(format!("{:x}",hash.finalize()))
}
#[derive(Serialize,Deserialize)]
#[serde(rename_all="camelCase")]
struct PackageReceipt{snapshot_id:String,sha256:String,bytes:u64,range_resumed:bool}
fn complete_package_receipt(snapshot: &Snapshot, root: &Path) -> Option<(PathBuf, PackageReceipt)> {
    let extension = if snapshot.package_format == "pbf" { "pbf" } else { "zip" };
    let package = root.join(format!("package.{extension}"));
    let receipt_path = root.join("complete.json");
    if package.canonicalize().ok().as_ref() != Some(&package)
        || receipt_path.canonicalize().ok().as_ref() != Some(&receipt_path)
        || !fs::metadata(&package).is_ok_and(|m| m.is_file() && m.len() == snapshot.bytes)
    {
        return None;
    }
    let receipt: PackageReceipt = serde_json::from_slice(&fs::read(receipt_path).ok()?).ok()?;
    if receipt.snapshot_id == snapshot.id && receipt.bytes == snapshot.bytes
        && receipt.sha256.len() == 64 && receipt.sha256.bytes().all(|b| b.is_ascii_hexdigit())
    {
        Some((package, receipt))
    } else {
        None
    }
}

async fn source_package(snapshot:&Snapshot,root:&Path,cache_only:bool,cancel:&Arc<AtomicBool>,report:&impl Fn(&str,u64,u64,u64))->Result<(PathBuf,String,bool),String>{
    fs::create_dir_all(root).map_err(|_|"REGIONAL_CACHE_WRITE: 源包缓存目录不可用")?;
    let extension=if snapshot.package_format=="pbf"{"pbf"}else{"zip"};let complete=root.join(format!("package.{extension}"));let receipt_path=root.join("complete.json");
    if let Some((path, receipt)) = complete_package_receipt(snapshot, root) {
        report("verifying",0,1,snapshot.bytes);
        let flag=cancel.clone();
        let actual=tokio::task::spawn_blocking(move||sha_file(&path,&flag)).await.map_err(|_|"REGIONAL_CACHE_INVALID: 缓存核验中断")??;
        if actual==receipt.sha256{return Ok((complete,actual,true));}
    }
    if cache_only {
        return Err("REGIONAL_CACHE_ONLY_UNAVAILABLE: 已确认的源包缓存缺失或校验失败。请恢复原缓存后继续同一任务".into());
    }
    if receipt_path.is_file() && complete.exists() {
        fs::rename(&complete,root.join(format!("invalid-{}.{}",uuid::Uuid::new_v4(),extension))).map_err(|_|"REGIONAL_CACHE_INVALID: 无法隔离损坏源包")?;
    }
    let part=root.join("download.part");let partial_record=root.join("partial.json");
    let previous=fs::read(&partial_record).ok().and_then(|b|serde_json::from_slice::<Value>(&b).ok());
    let mut offset=fs::metadata(&part).map(|m|m.len()).unwrap_or(0);
    if previous.as_ref().is_none_or(|v|v["snapshotId"]!=snapshot.id)||offset>snapshot.bytes{
        if part.exists(){fs::rename(&part,root.join(format!("unbound-{}.part",uuid::Uuid::new_v4()))).map_err(|_|"REGIONAL_CACHE_WRITE: 无法保留旧源包分片")?;}offset=0;
    }
    let remaining=snapshot.bytes.saturating_sub(offset);
    geod_core::storage_preflight::inspect(root,None,remaining,0).map_err(|e|e.message)?;
    atomic(&partial_record,&json!({"snapshotId":snapshot.id,"expectedBytes":snapshot.bytes,"etag":snapshot.etag,"lastModified":snapshot.last_modified})).map_err(|e|e.message)?;
    let mut resumed=false;
    if offset<snapshot.bytes{
        let http=client(&snapshot.url).map_err(|e|e.message)?;
        let mut request=http.get(&snapshot.url).timeout(Duration::from_secs(7200)).header("Accept-Encoding","identity");
        if let Some(etag)=&snapshot.etag{request=request.header("If-Match",etag);}else if let Some(modified)=&snapshot.last_modified{request=request.header("If-Unmodified-Since",modified);}
        if offset>0{request=request.header("Range",format!("bytes={offset}-"));}
        let mut response=tokio::select!{_=cancelled(cancel.clone())=>return Err("任务已取消；下载分片保留".into()),r=request.send()=>r.map_err(|_|"REGIONAL_NETWORK: 源包连接失败；已有分片保留，可继续原任务")?};
        if response.status().as_u16()==412{return Err("REGIONAL_SOURCE_CHANGED: 官方源包已更新，未拼接不同版本。请解析新快照后确认；旧分片保留".into());}
        if !response.status().is_success(){return Err(format!("REGIONAL_HTTP: 源包返回 HTTP {}；原计划和分片保留",response.status().as_u16()));}
        if let Some(expected)=&snapshot.etag{if response.headers().get("etag").and_then(|v|v.to_str().ok())!=Some(expected){return Err("REGIONAL_SOURCE_CHANGED: 源包 ETag 与已确认版本不一致，未继续写入".into());}}
        else if let Some(expected)=&snapshot.last_modified{if response.headers().get("last-modified").and_then(|v|v.to_str().ok())!=Some(expected){return Err("REGIONAL_SOURCE_CHANGED: 源包修改时间与已确认版本不一致，未继续写入".into());}}
        if response.status().as_u16()==206{
            let value=response.headers().get("content-range").and_then(|v|v.to_str().ok()).ok_or("REGIONAL_RANGE_INVALID: 服务未提供可核验的续传范围")?;
            let range=value.strip_prefix("bytes ").and_then(|s|s.split_once('/')).and_then(|(r,t)|{let(a,b)=r.split_once('-')?;Some((a.parse::<u64>().ok()?,b.parse::<u64>().ok()?,t.parse::<u64>().ok()?))}).ok_or("REGIONAL_RANGE_INVALID: 服务续传范围无效")?;
            if range.0!=offset||range.2!=snapshot.bytes||range.1+1!=snapshot.bytes{return Err("REGIONAL_RANGE_INVALID: 服务续传范围与当前分片不一致".into());}resumed=offset>0;
        }else if offset>0{offset=0;}
        let mut file=fs::OpenOptions::new().create(true).write(true).append(offset>0).truncate(offset==0).open(&part).map_err(|_|"REGIONAL_CACHE_WRITE: 无法写入源包分片")?;
        let mut size=offset;
        report("downloading",size,snapshot.bytes,size);
        while let Some(chunk)=tokio::select!{_=cancelled(cancel.clone())=>{file.sync_all().ok();return Err("任务已取消；下载分片已保留".into())},r=tokio::time::timeout(Duration::from_secs(90),response.chunk())=>r.map_err(|_|"REGIONAL_NETWORK: 源包连续 90 秒没有数据，分片已保留，可继续原任务")?.map_err(|_|"REGIONAL_NETWORK: 源包读取中断；已有分片保留，可继续原任务")?}{
            if size.saturating_add(chunk.len()as u64)>snapshot.bytes{return Err("REGIONAL_SIZE_MISMATCH: 服务返回超过已确认大小的源包，未交付".into());}
            file.write_all(&chunk).map_err(|_|"REGIONAL_CACHE_WRITE: 源包缓存写入失败，请检查缓存所在磁盘")?;size+=chunk.len()as u64;report("downloading",size,snapshot.bytes,size);
        }
        file.sync_all().map_err(|_|"REGIONAL_CACHE_WRITE: 源包分片保存失败")?;if size!=snapshot.bytes{return Err("REGIONAL_SIZE_MISMATCH: 源包尚未完整，分片保留供续传".into());}
    }
    report("verifying",0,1,snapshot.bytes);let path=part.clone();let flag=cancel.clone();let sha=tokio::task::spawn_blocking(move||sha_file(&path,&flag)).await.map_err(|_|"REGIONAL_CACHE_INVALID: 源包核验中断")??;
    if complete.exists(){fs::rename(&complete,root.join(format!("previous-{}.{}",uuid::Uuid::new_v4(),extension))).map_err(|_|"REGIONAL_CACHE_WRITE: 旧缓存无法保留")?;}
    fs::rename(&part,&complete).map_err(|_|"REGIONAL_CACHE_WRITE: 无法提交已下载源包")?;
    atomic(&receipt_path,&PackageReceipt{snapshot_id:snapshot.id.clone(),sha256:sha.clone(),bytes:snapshot.bytes,range_resumed:resumed}).map_err(|e|e.message)?;
    Ok((complete,sha,false))
}
async fn cancelled(cancel:Arc<AtomicBool>){while !cancel.load(Ordering::Relaxed){tokio::time::sleep(Duration::from_millis(100)).await;}}
pub(crate) fn work_directory(output:&Path,hash:&str)->Result<PathBuf,String>{
    let parent=output.parent().ok_or("区域成果目录无效")?.canonicalize().map_err(|_|"工作区不可用")?;
    let key=format!("{:x}",Sha256::digest(format!("{hash}|{}",output.display()).as_bytes()));Ok(parent.join(format!(".geod-regional-{}",&key[..24])))
}
pub(crate) async fn run(spec:&Spec,output:&Path,plan_hash:&str,cancel:Arc<AtomicBool>,report:impl Fn(&str,u64,u64,u64))->Result<Value,String>{
    let spec=spec.validate().map_err(|e|e.message)?;let mut snapshots=spec.source_snapshots();if snapshots.is_empty(){return Err("REGIONAL_SNAPSHOT_INVALID: 源包尚未冻结".into());}snapshots.sort_by_key(|s|&s.id);
    let total_bytes=snapshots.iter().map(|s|s.bytes).sum::<u64>();
    let parent=output.parent().ok_or("区域成果目录无效")?.canonicalize().map_err(|_|"工作区不可用")?;
    if output.exists(){return Err("成果目录已存在，未覆盖原文件".into());}
    let mut leases=Vec::new();let mut roots=std::collections::BTreeMap::new();
    // Acquire all shared cache leases in a stable order, including concurrent
    // overlapping tasks. No same-package transfer or unpack can run twice.
    for snapshot in &snapshots{
        let mut cache=parent.clone();for segment in [".geod-source-cache","geofabrik",&snapshot.id]{cache.push(segment);if cache.exists(){if cache.symlink_metadata().map_err(|_|"源包目录不可读")?.file_type().is_symlink()||cache.canonicalize().map_err(|_|"源包目录不可读")?!=cache{return Err("REGIONAL_CACHE_INVALID: 源包缓存路径不能指向工作区外部".into());}}else{fs::create_dir(&cache).map_err(|_|"REGIONAL_CACHE_WRITE: 无法准备区域源包缓存")?;}}
        let lease=fs::OpenOptions::new().create(true).read(true).write(true).open(cache.join("source.lock")).map_err(|_|"REGIONAL_CACHE_WRITE: 无法锁定区域源包缓存")?;
        loop{stopped(&cancel)?;if lease.try_lock_exclusive().is_ok(){break;}report("queued",0,1,0);tokio::time::sleep(Duration::from_millis(150)).await;}
        roots.insert(snapshot.id.clone(),cache);leases.push(lease);
    }
    let mut packages=Vec::new();let mut completed_bytes=0;
    for snapshot in &snapshots{
        let cache=&roots[&snapshot.id];
        let(package,sha,reused)=source_package(snapshot,cache,spec.cache_only,&cancel,&|phase,c,t,b|{if phase=="downloading"{report(phase,completed_bytes+c,total_bytes,completed_bytes+b);}else{report(phase,c,t,completed_bytes+b);}}).await.map_err(|error|format!("{error}（区域源包：{}）",snapshot.region_id))?;
        packages.push(json!({"snapshot":snapshot,"sourcePath":package,"sourceSha256":sha,"cacheDirectory":cache,"sourceCacheReused":reused}));completed_bytes+=snapshot.bytes;
    }
    let work=work_directory(output,plan_hash)?;fs::create_dir_all(&work).map_err(|_|"REGIONAL_PROCESSING_FAILED: 无法准备处理检查点")?;
    if work.canonicalize().map_err(|_|"处理目录不可读")?!=work||work.symlink_metadata().map_err(|_|"处理目录不可读")?.file_type().is_symlink(){return Err("REGIONAL_CHECKPOINT_INVALID: 处理检查点不能指向工作区外部".into());}
    let request=json!({"spec":spec,"packages":packages,"workDirectory":work});
    let script=concat!(include_str!("geofabrik_geometry.py"),"\n",include_str!("vector_gpkg_writer.py"),"\n",include_str!("shapefile_bundle.py"),"\n",include_str!("geofabrik_worker.py"));
    let mut command=crate::python_runtime::gis_command(script,&["gis-common","gis-vector"]).map_err(|e|e.message)?;
    command.stdin(Stdio::piped()).stdout(Stdio::piped()).stderr(Stdio::null()).kill_on_drop(true);
    command.env("PROJ_NETWORK","OFF").env("CPL_TMPDIR",&work);
    let mut child=command.spawn().map_err(|e|format!("REGIONAL_PROCESSING_FAILED: 无法启动区域数据处理（系统码 {}）；源包和检查点保留",e.raw_os_error().unwrap_or(0)))?;
    child.stdin.take().ok_or("区域处理输入不可用")?.write_all(request.to_string().as_bytes()).await.map_err(|_|"区域处理进程已退出")?;
    let stdout=child.stdout.take().ok_or("区域处理记录不可用")?;let mut lines=BufReader::new(stdout).lines();let mut result=None;
    loop{
        let line=tokio::select!{_=cancelled(cancel.clone())=>return Err("任务已取消；区域源包和处理检查点保留".into()),line=tokio::time::timeout(Duration::from_secs(7200),lines.next_line())=>line.map_err(|_|"REGIONAL_PROCESSING_TIMEOUT: 区域处理超时，检查点保留")?.map_err(|_|"REGIONAL_PROCESSING_FAILED: 区域处理记录中断")?};
        let Some(line)=line else{break;};if line.len()>1024*1024{return Err("区域处理记录过大".into());}
        let value:Value=serde_json::from_str(&line).map_err(|_|"REGIONAL_PROCESSING_FAILED: 区域处理返回非 JSON 记录")?;
        if value["event"]=="progress"{report(value["phase"].as_str().unwrap_or("processing"),value["completed"].as_u64().unwrap_or(0),value["total"].as_u64().unwrap_or(1),total_bytes);}else{result=Some(value);}
    }
    let status=child.wait().await.map_err(|_|"区域处理进程中断")?;let mut manifest=result.ok_or("区域处理未返回结果")?;
    if let Some(error)=manifest["error"].as_str(){return Err(error.into());}if !status.success(){return Err("REGIONAL_PROCESSING_FAILED: 区域处理失败，检查点保留".into());}
    manifest["planHash"]=json!(plan_hash);manifest["kind"]=json!("regional");manifest["sourceSnapshots"]=json!(spec.source_snapshots());manifest["sourceSnapshot"]=json!(spec.snapshot);manifest["sourceSha256"]=packages.first().map(|p|p["sourceSha256"].clone()).unwrap_or(Value::Null);manifest["createdAt"]=json!(Utc::now().to_rfc3339());
    atomic(&work.join("manifest.json"),&manifest).map_err(|e|e.message)?;
    inspect(&work,&spec,plan_hash)?;stopped(&cancel)?;
    if output.parent().and_then(|p|p.canonicalize().ok())!=Some(parent){return Err("工作区路径已变化，未提交区域成果".into());}
    fs::rename(&work,output).map_err(|_|"区域成果目录提交失败；检查点保留")?;report("completed",spec.datasets.len()as u64,spec.datasets.len()as u64,total_bytes);Ok(manifest)
}
pub(crate) fn inspect(root:&Path,spec:&Spec,plan_hash:&str)->Result<Value,String>{
    let raw=fs::read(root.join("manifest.json")).map_err(|_|"区域成果清单不存在")?;if raw.len()>8*1024*1024{return Err("区域成果清单过大".into());}let value:Value=serde_json::from_slice(&raw).map_err(|_|"区域成果清单无效")?;
    let sources_match=if spec.sources.is_empty(){value["sourceSnapshot"]==json!(spec.snapshot)}else{value["sourceSnapshots"]==json!(spec.source_snapshots())};
    if value["kind"]!="regional"||value["planHash"]!=plan_hash||value["outputCrs"]!=spec.target_crs||!sources_match||value["featureCount"].as_u64().is_none(){return Err("区域成果与确认计划不一致".into());}
    let assets=value["assets"].as_array().ok_or("区域成果文件记录缺失")?;let canonical=root.canonicalize().map_err(|_|"区域成果目录不存在")?;let mut seen=std::collections::BTreeSet::new();
    for asset in assets{
        let relative=asset["path"].as_str().ok_or("区域成果路径无效")?;if !Path::new(relative).components().all(|p|matches!(p,std::path::Component::Normal(_)))||!seen.insert(relative){return Err("区域成果路径不安全或重复".into());}
        let path=canonical.join(relative).canonicalize().map_err(|_|"区域成果文件不存在")?;if !path.starts_with(&canonical){return Err("区域成果文件超出目录".into());}
        if asset["size"]!=fs::metadata(&path).map_err(|_|"区域成果不可读")?.len()||asset["sha256"]!=sha_file(&path,&AtomicBool::new(false))?{return Err("区域成果摘要或大小不一致".into());}
        match asset["kind"].as_str(){Some("gpkg")=>{let db=rusqlite::Connection::open_with_flags(&path,rusqlite::OpenFlags::SQLITE_OPEN_READ_ONLY).map_err(|_|"区域 GeoPackage 无法重新读取")?;let state:String=db.query_row("PRAGMA integrity_check",[],|r|r.get(0)).map_err(|_|"区域 GeoPackage 核验失败")?;if state!="ok"{return Err("区域 GeoPackage 完整性错误".into());}},Some("shapefile")=>{let count=asset["featureCount"].as_u64().ok_or("SHP 要素数量缺失")?;geod_vector::inspect_shapefile_archive(&path,count,&spec.target_crs).map_err(|e|e.to_string())?;},_=>{}}
    }
    for dataset in &spec.datasets{for format in &spec.outputs{if !assets.iter().any(|a|a["dataset"]==*dataset&&a["kind"]==*format){return Err("确认的数据集或输出格式未完整交付".into());}}}
    if assets.iter().filter(|a|a["kind"]=="preview").count()!=1{return Err("区域成果预览缺失".into());}Ok(value)
}

#[cfg(test)]mod tests{
    use super::*;
    #[tokio::test]
    async fn cache_only_rejects_corrupt_packages_without_transfer_or_rename() {
        let directory = tempfile::tempdir().unwrap();
        let root = directory.path().canonicalize().unwrap();
        let snapshot = Snapshot {
            id: "test".into(), region_id: "test".into(), region_name: "Test".into(),
            package_format: "gpkg".into(), url: "invalid-test-url".into(), bytes: 3,
            etag: None, last_modified: None, md5: None, coverage_poly: None,
            licence: String::new(), attribution: String::new(),
        };
        let package = root.join("package.zip");
        fs::write(&package, b"bad").unwrap();
        atomic(&root.join("complete.json"), &PackageReceipt {
            snapshot_id: snapshot.id.clone(), sha256: "0".repeat(64), bytes: 3, range_resumed: false,
        }).unwrap();
        let error = source_package(&snapshot, &root, true, &Arc::new(AtomicBool::new(false)), &|_, _, _, _| {})
            .await.unwrap_err();
        assert!(error.starts_with("REGIONAL_CACHE_ONLY_UNAVAILABLE"));
        assert_eq!(fs::read(package).unwrap(), b"bad");
        assert!(!root.join("download.part").exists());
        assert!(!root.join("partial.json").exists());
    }
    #[test]fn official_urls_cannot_redirect_to_another_service_or_carry_secrets(){
        assert!(target("https://download.geofabrik.de/asia/china/yunnan-261105-free.gpkg.zip").is_ok());
        for url in ["http://download.geofabrik.de/a","https://other.example/a","https://download.geofabrik.de.other.example/a","https://user@download.geofabrik.de/a","https://download.geofabrik.de/a?key=x","https://download.geofabrik.de:444/a"]{assert!(target(url).is_err(),"{url}");}
    }
    #[test]fn confirmed_conditions_are_normalized_without_losing_datasets_or_crs(){
        let input=json!({"regionId":"yunnan","packageFormat":"gpkg","datasets":["roads","pois","roads"],"bounds":[102.,24.,103.,25.],"targetCrs":"EPSG:4490","outputs":["shapefile","gpkg"]});
        let spec:Spec=serde_json::from_value(input).unwrap();let valid=spec.validate().unwrap();assert_eq!(valid.datasets,vec!["pois","roads"]);assert_eq!(valid.outputs,vec!["gpkg","shapefile"]);assert_eq!(valid.target_crs,"EPSG:4490");
        let mut conflict=valid.clone();conflict.outputs=vec!["geojson".into()];assert_eq!(conflict.validate().unwrap_err().code,"OUTPUT_CRS_FORMAT_CONFLICT");
        let mut unknown=valid;unknown.datasets=vec!["secret-category".into()];assert!(unknown.validate().is_err());
    }
}
