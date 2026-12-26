//! Public vector adapters and resource channels; no credentials in this catalog.
use crate::{workspace_error,AppError};
use serde_json::{json,Value};
use tauri::AppHandle;
use tauri_plugin_opener::OpenerExt;
fn catalog()->Value{serde_json::from_str(include_str!("../../../../contracts/vector-sources.v1.json")).expect("pinned vector catalog")}
fn entry(id:&str)->Result<Value,AppError>{catalog()["entries"].as_array().unwrap().iter().find(|e|e["id"]==id).cloned().ok_or_else(||workspace_error("VECTOR_SOURCE_NOT_FOUND","未找到此矢量数据源，请重新查询目录"))}
pub(crate) fn list(query:&str,topic:Option<&str>,region:Option<&str>,access:Option<&str>,offset:usize,limit:usize)->Value{
    let q=query.trim().to_lowercase();let values=catalog();let rows:Vec<_>=values["entries"].as_array().unwrap().iter().filter(|e|{
        let matches_query=q.is_empty()||["id","name","nameEn","provider","notes","notesEn"].iter().any(|k|e[k].as_str().unwrap_or("").to_lowercase().contains(&q))||e["aliases"].as_array().is_some_and(|a|a.iter().any(|v|v.as_str().unwrap_or("").to_lowercase().contains(&q)));
        let matches_access=match access.unwrap_or("all"){"all"=>true,"no-key"=>e["mode"]=="download"&&e["requiresKey"]==false,"requires-key"=>e["mode"]=="download"&&e["requiresKey"]==true,"channels"=>e["mode"]=="channel",_=>false};
        matches_query&&matches_access&&topic.is_none_or(|t|t=="all"||e["topic"]==t||e["topic"]=="all")&&region.is_none_or(|r|r=="all"||e["region"]==r||r=="china"&&e["region"]=="global")
    }).cloned().collect();
    let limit=limit.clamp(1,20);let compact:Vec<_>=rows.iter().skip(offset).take(limit).map(|e|json!({"id":e["id"],"name":e["name"],"nameEn":e["nameEn"],"provider":e["provider"],"topic":e["topic"],"region":e["region"],"mode":e["mode"],"requiresKey":e["requiresKey"],"formats":e["formats"],"sourceCrs":e["sourceCrs"],"snapshot":e["snapshot"],"sourceBytes":e["sourceBytes"]})).collect();
    json!({"entries":compact,"total":rows.len(),"nextOffset":if offset.saturating_add(limit)<rows.len(){Some(offset+limit)}else{None},"next":"Use data_source_resolve(id) for the selected source's actual parameters and public resource URL. A resource channel is not a directly downloadable dataset; a catalog entry does not prove live availability or complete coverage."})
}
pub(crate) fn resolve(id:&str)->Result<Value,AppError>{
    let e=entry(id)?;
    let next=if id=="geofabrik"{"Use data_region_match for the confirmed boundary/bounds, then one kind=regional task with sourceSetId and confirmed datasets, CRS and formats. Native selects one or multiple actual covering packages. Do not pass OSM PBF to MVT tools. Resume the original task on interruption; report an unchanged blocker and its next action instead of looping."}else if e["mode"]=="channel"{"Inspect a concrete data file or service. Do not run downloaded repository scripts or submit a channel homepage as a data URL."}else if e["requiresKey"]==true{"First call tiles3d_connections_list and reuse a saved kind=poi connection matching this provider. Only if none is ready, use tiles3d_connection_prepare and the native credential panel. Do not ask for a key in chat. Then use data_download_plan with sourcePresetId, connectionId and confirmed area/CRS."}else{"Use data_download_plan with sourcePresetId and confirmed area/CRS."};
    Ok(json!({"source":e,"planArguments":e["plan"],"requiredParameters":if e["mode"]=="channel"{json!(["select_actual_dataset","inspect_coverage_crs_licence_and_update"])}else if e["requiresKey"]==true{json!(["name","bounds_or_boundaryId","targetCrs","connectionId","keyword_or_category"])}else{json!(["name","bounds_or_boundaryId","targetCrs"])},"next":next}))
}
pub(crate) fn apply_plan_args(mut args:Value)->Result<Value,AppError>{
    if let Some(id)=args.get("sourcePresetId").and_then(Value::as_str){
        let e=entry(id)?;
        let plan=e["plan"].as_object().ok_or_else(||workspace_error("VECTOR_DATASET_REQUIRED","此条目是公开资源渠道，请先选择并核验具体数据集，不能将站点首页当作下载文件"))?;
        for(k,v)in plan{
            if args.get(k).is_some_and(|existing|!existing.is_null()&&existing!=v){return Err(workspace_error("VECTOR_PRESET_CONFLICT",format!("已选数据源与参数 {k} 冲突，请使用原数据源参数或明确改选，未覆盖已确认条件")));}
            args[k]=v.clone();
        }
    }
    // Validate before translating model arguments into per-engine structs. A
    // typed engine must not silently erase a condition the user confirmed.
    let supplied=|key:&str|args.get(key).is_some_and(|v|match v{
        Value::Null=>false,Value::String(s)=>!s.trim().is_empty(),Value::Array(a)=>!a.is_empty(),_=>true,
    });
    let kind=args["kind"].as_str().unwrap_or("");
    if kind=="regional"&&["sourceUrl","onlineConnectionId","connectionId","layer","layers","tags","requiredTags","nameContains","keyword","category","provider","dissolve","maxFeatures","pageSize","sourceCrs","zoomLevels","allowPartial"].iter().any(|key|supplied(key))||kind!="regional"&&["regionId","packageFormat","datasets","sourceSnapshotId","sourceSetId"].iter().any(|key|supplied(key)){
        return Err(workspace_error("REGIONAL_FILTER_UNSUPPORTED","区域离线包仅支持已声明的数据集与范围选择，未忽略额外条件；请改选支持条件的数据源或明确调整要求"));
    }
    if kind!="local"&&["relativePath","csvCoordinates","csvEncoding"].iter().any(|key|supplied(key))||kind=="local"&&!supplied("relativePath"){
        return Err(workspace_error("VECTOR_FILTER_UNSUPPORTED","本机业务图层需要 kind=local 和实际工作区相对文件名；CSV 条件不会用于远程下载或被忽略"));
    }
    if kind!="osm"&&["requiredTags","nameContains"].iter().any(|key|supplied(key)){
        return Err(workspace_error("VECTOR_FILTER_UNSUPPORTED","名称包含与必需标签仅适用于 OSM 数据，未将条件套用到其他接口或忽略筛选"));
    }
    if kind!="raster"&&supplied("timeRange"){
        return Err(workspace_error("VECTOR_HISTORY_UNSUPPORTED","此矢量/POI 接口不支持按历史日期查询，未替换为当前数据。请选择具有所需日期的历史快照数据集，或明确改用当前数据"));
    }
    if kind!="poi"&&["keyword","category","provider"].iter().any(|key|supplied(key)){
        return Err(workspace_error("VECTOR_FILTER_UNSUPPORTED","所选数据接口不支持 POI 关键词/分类条件，未忽略筛选。OSM 请使用明确的标签条件，或改用高德/百度 POI 接口"));
    }
    if kind=="poi"{
        if ["tags","layers"].iter().any(|key|supplied(key)){
            return Err(workspace_error("VECTOR_FILTER_UNSUPPORTED","POI 接口使用关键词与提供方分类，不支持 OSM 标签或 MVT 图层筛选，未忽略条件"));
        }
        if supplied("sourceUrl"){
            let expected=match args["provider"].as_str(){Some("amap")=>"https://restapi.amap.com/v3/place/polygon",Some("baidu")=>"https://api.map.baidu.com/place/v3/polygon",_=>""};
            if expected.is_empty()||args["sourceUrl"].as_str()!=Some(expected){
                return Err(workspace_error("VECTOR_PRESET_CONFLICT","POI 服务地址与提供方不一致，请使用对应官方接口及本机连接，未替换请求地址"));
            }
        }
    }
    Ok(args)
}
#[tauri::command]
pub(crate) fn vector_sources_list(query:Option<String>,topic:Option<String>,region:Option<String>,access:Option<String>,offset:Option<usize>,limit:Option<usize>)->Value{
    list(query.as_deref().unwrap_or(""),topic.as_deref(),region.as_deref(),access.as_deref(),offset.unwrap_or(0),limit.unwrap_or(8))
}
#[tauri::command]
pub(crate) fn vector_source_resolve(id:String)->Result<Value,AppError>{resolve(&id)}
#[tauri::command]
pub(crate) fn vector_source_open(app:AppHandle,id:String)->Result<Value,AppError>{
    let e=entry(&id)?;let url=e["resourceUrl"].as_str().ok_or_else(||workspace_error("VECTOR_SOURCE_INVALID","该来源没有公开资源入口"))?;
    app.opener().open_url(url,None::<&str>).map_err(|_|workspace_error("BROWSER_OPEN_FAILED","无法打开浏览器，请稍后再试"))?;Ok(json!({"opened":true}))
}
#[tauri::command]
pub(crate) async fn vector_source_plan(app:AppHandle,conversation_id:String,arguments:Value,execution_id:String)->Result<Value,AppError>{
    // The common planner performs scoped filesystem/credential work. Keep it
    // off both the UI thread and Tokio workers, including OAuth refresh paths.
    tauri::async_runtime::spawn_blocking(move||tauri::async_runtime::block_on(crate::headless_tools::execute(&app,&conversation_id,"data_download_plan",arguments,&execution_id)))
        .await.map_err(|_|workspace_error("DATA_PLAN_UNCERTAIN","本机计划操作结果尚未确认，请先检查当前会话任务，未自动重复创建"))?
}
#[cfg(test)]mod tests{
    use super::*;
    #[test]fn catalog_separates_sources_and_channels_and_preserves_confirmed_conditions(){
        let all=list("",None,None,None,0,20);assert!(all["total"].as_u64().unwrap()>=30);assert_eq!(all["nextOffset"],20);
        assert_eq!(resolve("amap-poi").unwrap()["source"]["requiresKey"],true);
        assert!(apply_plan_args(json!({"sourcePresetId":"overture","kind":"online"})).is_err());
        assert!(apply_plan_args(json!({"sourcePresetId":"osm-schools","tags":[{"key":"shop"}]})).is_err());
        let original=json!({"sourcePresetId":"osm-schools","bounds":[116.3,39.8,116.4,39.9],"targetCrs":"EPSG:4326","outputFormats":["gpkg"]});let result=apply_plan_args(original.clone()).unwrap();for k in ["bounds","targetCrs","outputFormats"]{assert_eq!(result[k],original[k]);}assert_eq!(result["kind"],"osm");
        assert!(apply_plan_args(json!({"sourcePresetId":"osm-schools","keyword":"private filter"})).is_err());
        assert!(list("卫生间",None,None,Some("no-key"),0,20)["entries"].as_array().unwrap().iter().any(|e|e["id"]=="osm-toilets"));
        assert_eq!(list("",None,None,Some("requires-key"),0,20)["total"],2);
        assert!(list("",None,None,Some("channels"),0,20)["entries"].as_array().unwrap().iter().all(|e|e["mode"]=="channel"));
        let combined=apply_plan_args(json!({"sourcePresetId":"osm-cafes","requiredTags":[{"key":"brand","value":"Brand A"}],"nameContains":"East"})).unwrap();assert_eq!(combined["tags"][0]["value"],"cafe");assert_eq!(combined["requiredTags"][0]["value"],"Brand A");assert_eq!(combined["nameContains"],"East");
        for e in catalog()["entries"].as_array().unwrap(){let u=reqwest::Url::parse(e["resourceUrl"].as_str().unwrap()).unwrap();assert_eq!(u.scheme(),"https");assert!(u.username().is_empty()&&u.password().is_none());if e["mode"]=="channel"{assert!(e["plan"].is_null());}}
    }
    #[test]fn raw_and_preset_plans_reject_conditions_the_engine_cannot_apply(){
        for args in [
            json!({"kind":"osm","keyword":"医院"}),
            json!({"kind":"online","category":"医院"}),
            json!({"sourcePresetId":"amap-poi","timeRange":["2020-01-01","2020-12-31"]}),
            json!({"kind":"poi","provider":"baidu","tags":[{"key":"amenity"}]}),
            json!({"kind":"poi","provider":"amap","sourceUrl":"https://unrelated.example/poi"}),
        ]{assert!(apply_plan_args(args).is_err());}
        let current=json!({"kind":"poi","provider":"amap","keyword":"医院","category":"090100","sourceUrl":"https://restapi.amap.com/v3/place/polygon","outputFormats":["gpkg"],"targetCrs":"EPSG:3857"});
        assert_eq!(apply_plan_args(current.clone()).unwrap(),current);
        let dated_raster=json!({"kind":"raster","timeRange":["2020-01-01","2020-12-31"]});
        assert_eq!(apply_plan_args(dated_raster.clone()).unwrap(),dated_raster);
    }
}
