//! Geometry-based source selection. All package versions are frozen before the
//! ordinary task approval; neither model guesses nor city aliases bind files.
use super::*;

#[derive(Clone,Debug,Serialize,Deserialize)]
#[serde(rename_all="camelCase",deny_unknown_fields)]
pub(super) struct SourceSet{
    id:String,scope_key:String,package_format:String,index_sha256:String,
    pub sources:Vec<Snapshot>,matching:String,
    #[serde(default, skip_serializing_if = "is_false")]
    pub cache_only: bool,
}
fn scope_key(bounds:[f64;4],boundary:&Option<geod_core::boundary::BoundaryGeometry>,format:&str)->Result<String,AppError>{hash(&json!({"bounds":bounds,"boundary":boundary,"packageFormat":format}))}
async fn geometry_index(app:&AppHandle)->Result<Value,AppError>{
    let path=catalog_root(app)?.join("index-geometry.json");
    if fs::metadata(&path).and_then(|m|m.modified()).ok().and_then(|m|m.elapsed().ok()).is_some_and(|age|age<Duration::from_secs(300)){
        if let Some(value)=fs::read(&path).ok().and_then(|b|serde_json::from_slice::<Value>(&b).ok()){return Ok(value);}
    }
    let value:Value=serde_json::from_slice(&body("https://download.geofabrik.de/index-v1.json",64*1024*1024).await?).map_err(|_|fail("REGIONAL_METADATA_INVALID","官方覆盖索引不是有效 JSON"))?;
    if value["type"]!="FeatureCollection"||!value["features"].is_array(){return Err(fail("REGIONAL_METADATA_INVALID","官方覆盖索引结构无效"));}atomic(&path,&value)?;Ok(value)
}
async fn geometry_worker(request:Value)->Result<Value,AppError>{
    let script=concat!(include_str!("geofabrik_geometry.py"),"\n",include_str!("geofabrik_match_worker.py"));
    let mut command=crate::python_runtime::gis_command(script,&["gis-common","gis-vector"])?;
    command.stdin(Stdio::piped()).stdout(Stdio::piped()).stderr(Stdio::null()).kill_on_drop(true);
    let mut child=command.spawn().map_err(|_|fail("REGIONAL_MATCH_FAILED","无法启动本机范围匹配"))?;
    child.stdin.take().ok_or_else(||fail("REGIONAL_MATCH_FAILED","范围匹配输入不可用"))?.write_all(request.to_string().as_bytes()).await.map_err(|_|fail("REGIONAL_MATCH_FAILED","范围匹配进程已退出"))?;
    let output=tokio::time::timeout(Duration::from_secs(90),child.wait_with_output()).await.map_err(|_|fail("REGIONAL_MATCH_FAILED","范围匹配超时，未创建下载任务"))?.map_err(|_|fail("REGIONAL_MATCH_FAILED","范围匹配进程中断"))?;
    if !output.status.success()||output.stdout.len()>1024*1024{return Err(fail("REGIONAL_MATCH_FAILED","范围匹配没有返回有效结果"));}
    let value:Value=serde_json::from_slice(&output.stdout).map_err(|_|fail("REGIONAL_MATCH_FAILED","范围匹配记录无效"))?;
    if let Some(error) = value["error"].as_str() {
        let (code, message) = error.split_once(':').unwrap_or(("REGIONAL_MATCH_FAILED", error));
        let code = match code {
            "REGIONAL_MATCH_UNCOVERED" => "REGIONAL_MATCH_UNCOVERED",
            "REGIONAL_COVERAGE_CONFLICT" => "REGIONAL_COVERAGE_CONFLICT",
            "REGIONAL_CACHE_COVERAGE_UNAVAILABLE" => "REGIONAL_CACHE_COVERAGE_UNAVAILABLE",
            _ => "REGIONAL_MATCH_FAILED",
        };
        return Err(fail(code, message.trim()));
    }
    Ok(value)
}
pub(super) fn load(app:&AppHandle,id:&str,bounds:[f64;4],boundary:&Option<geod_core::boundary::BoundaryGeometry>,format:&str)->Result<SourceSet,AppError>{
    if id.len()!=64||!id.bytes().all(|b|b.is_ascii_hexdigit()){return Err(fail("REGIONAL_SNAPSHOT_INVALID","区域源包集合标识无效"));}
    let value:SourceSet=serde_json::from_slice(&fs::read(catalog_root(app)?.join(format!("set-{id}.json"))).map_err(|_|fail("REGIONAL_SNAPSHOT_EXPIRED","源包集合不可用，请重新匹配范围；任务与缓存保留"))?).map_err(|_|fail("REGIONAL_SNAPSHOT_INVALID","源包集合记录无效"))?;
    let mut unsigned=value.clone();unsigned.id.clear();unsigned.index_sha256.clear();
    if value.id!=id||hash(&unsigned)?!=id||value.scope_key!=scope_key(bounds,boundary,format)?||value.package_format!=format||value.sources.is_empty(){return Err(fail("REGIONAL_SNAPSHOT_INVALID","源包集合与已确认范围或格式不一致"));}
    for source in &value.sources{let mut raw=source.clone();raw.id.clear();if hash(&raw)?!=source.id||source.package_format!=format{return Err(fail("REGIONAL_SNAPSHOT_INVALID","集合中的源包快照无效"));}target(&source.url)?;}
    Ok(value)
}
pub(super) async fn resolve_scope(app:&AppHandle,bounds:[f64;4],boundary:Option<geod_core::boundary::BoundaryGeometry>,format:&str,refresh:bool)->Result<SourceSet,AppError>{
    if !["gpkg","shp","pbf"].contains(&format){return Err(fail("REGIONAL_FORMAT_UNSUPPORTED","请选择 gpkg、shp 或 pbf 源包"));}
    let key=scope_key(bounds,&boundary,format)?;let root=catalog_root(app)?;let pointer=root.join(format!("match-{key}.json"));
    if !refresh&&fs::metadata(&pointer).and_then(|m|m.modified()).ok().and_then(|m|m.elapsed().ok()).is_some_and(|age|age<Duration::from_secs(300)){
        if let Some(id)=fs::read(&pointer).ok().and_then(|b|serde_json::from_slice::<Value>(&b).ok()).and_then(|v|v["sourceSetId"].as_str().map(str::to_owned)){if let Ok(value)=load(app,&id,bounds,&boundary,format){return Ok(value);}}
    }
    let index=geometry_index(app).await?;let index_sha256=hash(&index)?;let mut excluded=Vec::<String>::new();
    let mut resolved=std::collections::BTreeMap::<String,Snapshot>::new();
    loop{
        let matched=geometry_worker(json!({"index":index,"bounds":bounds,"boundary":boundary,"excludeRegionIds":excluded})).await?;
        let ids:Vec<String>=serde_json::from_value(matched["regionIds"].clone()).map_err(|_|fail("REGIONAL_MATCH_FAILED","匹配未返回实际区域 ID"))?;
        let mut unavailable=false;
        for id in &ids{if !resolved.contains_key(id){match super::resolve(app,id,format).await{
            Ok(source)=>{resolved.insert(id.clone(),source);},
            Err(error)if error.code=="REGIONAL_FORMAT_UNSUPPORTED"||error.code=="REGIONAL_SIZE_UNKNOWN"=>{excluded.push(id.clone());unavailable=true;},
            Err(mut error)=>{error.message=format!("{}（区域源包：{}）",error.message,id);return Err(error);},
        }}}
        // Excluding unavailable formats is metadata discovery, not silently
        // changing a confirmed source or repeatedly retrying failed downloads.
        if unavailable{continue;}
        let sources:Vec<_>=ids.iter().map(|id|resolved[id].clone()).collect();
        geometry_worker(json!({"bounds":bounds,"boundary":boundary,"coverages":sources})).await?;
        let mut value=SourceSet{id:String::new(),scope_key:key,package_format:format.into(),index_sha256,sources,matching:"official polygon coverage; whole intersecting features; identical stable IDs deduplicated; conflicting versions stop explicitly".into(),cache_only:false};let mut unsigned=value.clone();unsigned.index_sha256.clear();value.id=hash(&unsigned)?;
        atomic(&root.join(format!("set-{}.json",value.id)),&value)?;atomic(&pointer,&json!({"sourceSetId":value.id}))?;return Ok(value);
    }
}
pub(super) async fn resolve_cached_scope(
    app: &AppHandle,
    workspace: &Path,
    bounds: [f64; 4],
    boundary: Option<geod_core::boundary::BoundaryGeometry>,
    format: &str,
) -> Result<SourceSet, AppError> {
    if !["gpkg", "shp", "pbf"].contains(&format) {
        return Err(fail("REGIONAL_FORMAT_UNSUPPORTED", "请选择 gpkg、shp 或 pbf 源包"));
    }
    let catalog = catalog_root(app)?;
    let workspace = workspace.canonicalize().map_err(|_| fail("REGIONAL_STORAGE", "工作区不可用"))?;
    let cache = workspace.join(".geod-source-cache").join("geofabrik");
    if cache.canonicalize().ok().as_ref() != Some(&cache) {
        return Err(fail("REGIONAL_CACHE_COVERAGE_UNAVAILABLE", "当前工作区没有可匹配的区域源包缓存"));
    }
    let entries = fs::read_dir(&cache).map_err(|_| fail("REGIONAL_STORAGE", "无法读取工作区区域源包缓存"))?;
    let mut snapshots = std::collections::BTreeMap::new();
    for entry in entries.flatten() {
        let Some(id) = entry.file_name().into_string().ok() else { continue; };
        if id.len() != 64 || !id.bytes().all(|b| b.is_ascii_hexdigit()) {
            continue;
        }
        let directory = entry.path();
        if directory.canonicalize().ok().as_ref() != Some(&directory) {
            continue;
        }
        let Some(snapshot) = fs::read(catalog.join(format!("{id}.json"))).ok()
            .and_then(|bytes| serde_json::from_slice::<Snapshot>(&bytes).ok()) else { continue; };
        if snapshot.id != id || snapshot.package_format != format || target(&snapshot.url).is_err() {
            continue;
        }
        let mut unsigned = snapshot.clone();
        unsigned.id.clear();
        if hash(&unsigned)? == id && complete_package_receipt(&snapshot, &directory).is_some() {
            snapshots.insert(id, snapshot);
        }
    }
    let matched = geometry_worker(json!({"bounds":bounds,"boundary":boundary,"cachedCandidates":snapshots.values().collect::<Vec<_>>()})).await?;
    let ids: Vec<String> = serde_json::from_value(matched["regionIds"].clone())
        .map_err(|_| fail("REGIONAL_MATCH_FAILED", "匹配未返回实际缓存源包标识"))?;
    let mut sources = Vec::with_capacity(ids.len());
    for id in ids {
        let snapshot = snapshots.remove(&id).ok_or_else(|| fail("REGIONAL_MATCH_FAILED", "匹配返回了未登记的缓存源包"))?;
        sources.push(snapshot);
    }
    if sources.is_empty() {
        return Err(fail("REGIONAL_CACHE_COVERAGE_UNAVAILABLE", "当前缓存不能覆盖已确认范围"));
    }
    sources.sort_by(|a, b| a.region_id.cmp(&b.region_id).then(a.id.cmp(&b.id)));
    let mut set = SourceSet {
        id: String::new(),
        scope_key: scope_key(bounds, &boundary, format)?,
        package_format: format.into(),
        index_sha256: String::new(),
        sources,
        matching: "frozen official coverage of complete packages in the current workspace cache".into(),
        cache_only: true,
    };
    set.id = hash(&set)?;
    atomic(&catalog.join(format!("set-{}.json", set.id)), &set)?;
    Ok(set)
}
impl SourceSet{
    pub(super) fn id(&self)->&str{&self.id}
    pub(super) fn summary(&self) -> Value {
        let packages: Vec<_> = self.sources.iter().take(20).map(|source| json!({
            "regionId": source.region_id,
            "regionName": source.region_name,
            "sourceSnapshotId": source.id,
            "sourceBytes": source.bytes,
            "packageModifiedAt": source.last_modified,
            "sourceDataAt": null,
        })).collect();
        json!({
            "sourceSetId": self.id,
            "packageFormat": self.package_format,
            "sourceBytes": self.sources.iter().map(|s| s.bytes).sum::<u64>(),
            "packageCount": self.sources.len(),
            "packagesTruncated": self.sources.len() > 20,
            "packages": packages,
            "coverageVerified": true,
            "cacheOnly": self.cache_only,
            "matching": self.matching,
            "next": "Use one kind=regional task with sourceSetId and the same confirmed boundary/bounds, datasets, CRS and outputs. Sources are fixed before its single approval. Resume the same task on interruption; unchanged blockers need action, not repeated planning. Cache-only tasks verify the files and stop if a cache is missing or corrupt, without transferring a package.",
        })
    }
}
