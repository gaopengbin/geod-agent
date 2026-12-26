//! Native POI APIs. API credentials are accepted only through runtime options;
//! ranked search results are never described as a complete real-world inventory.
use crate::{check_cancel,Downloader,Error,Result};
use geod_core::imagery::source_coordinates::{gcj02_to_wgs84,wgs84_to_gcj02};
use serde::{Deserialize,Serialize};
use serde_json::{json,Value};
use std::collections::{BTreeMap,BTreeSet};

#[derive(Clone,Copy,Debug,Serialize,Deserialize,schemars::JsonSchema,PartialEq,Eq)]
#[serde(rename_all="lowercase")]
pub enum Provider{Amap,Baidu}
impl Provider{
    pub fn endpoint(self)->&'static str{match self{Self::Amap=>"https://restapi.amap.com/v3/place/polygon",Self::Baidu=>"https://api.map.baidu.com/place/v3/polygon"}}
    pub fn key_parameter(self)->&'static str{match self{Self::Amap=>"key",Self::Baidu=>"ak"}}
    pub fn name(self)->&'static str{match self{Self::Amap=>"高德 POI",Self::Baidu=>"百度 POI"}}
    fn id(self)->&'static str{match self{Self::Amap=>"amap",Self::Baidu=>"baidu"}}
    fn page_size(self)->usize{match self{Self::Amap=>25,Self::Baidu=>20}}
    fn result_cap(self)->usize{match self{Self::Amap=>1000,Self::Baidu=>150}}
}
pub fn validate(keyword:&str,category:Option<&str>)->Result<()>{
    if keyword.trim().is_empty()&&category.is_none_or(|v|v.trim().is_empty()){return Err(Error::InvalidPlan("POI_QUERY_REQUIRED: 请提供 POI 关键词或分类".into()));}
    if keyword.len()>500||keyword.chars().any(char::is_control)||category.is_some_and(|v|v.len()>200||v.chars().any(char::is_control)){return Err(Error::InvalidPlan("POI_QUERY_INVALID: POI 查询内容无效".into()));}Ok(())
}
fn count(value:&Value)->Option<usize>{value.as_u64().and_then(|n|usize::try_from(n).ok()).or_else(||value.as_str()?.parse().ok())}
fn api_error(provider:Provider,value:&Value)->Error{
    let code=match provider{Provider::Amap=>value["infocode"].as_str().and_then(|s|s.parse::<u32>().ok()),Provider::Baidu=>value["status"].as_u64().and_then(|n|u32::try_from(n).ok())};
    let auth=match provider{Provider::Amap=>matches!(code,Some(10001|10002|10005|10006|10007|10009|10012|10013)),Provider::Baidu=>matches!(code,Some(3|5|101|102|200|201|202|203|210|211|220|230))};
    let quota=match provider{Provider::Amap=>matches!(code,Some(10003|10010)),Provider::Baidu=>matches!(code,Some(4|301|302))};
    let rate=match provider{Provider::Amap=>matches!(code,Some(10004|10014)),Provider::Baidu=>code==Some(401)};
    let(label,next)=if quota{("POI_QUOTA_REJECTED","提供方配额校验失败，请在提供方控制台核对当前接口的配额")}else if rate{("POI_RATE_LIMITED","提供方拒绝了当前请求速率，请等待后继续原任务，不要反复重建计划")}else if auth{("POI_AUTH_REJECTED","请检查 Web 服务 Key、应用类型、接口权限及出口限制")}else{("POI_SERVICE_REJECTED","请核对请求条件及提供方服务状态")};
    Error::Network(format!("{label}: {} API 返回业务码 {}，{next}；未保存部分结果",provider.name(),code.map(|n|n.to_string()).unwrap_or_else(||"unknown".into())))
}
pub fn check_response(provider:Provider,value:&Value)->Result<()>{
    let success=match provider{Provider::Amap=>value["status"]=="1",Provider::Baidu=>value["status"]==0};
    if success{Ok(())}else{Err(api_error(provider,value))}
}
pub(crate) fn page(provider:Provider,value:&Value)->Result<(usize,Vec<Value>)>{
    check_response(provider,value)?;
    let total=count(&value[match provider{Provider::Amap=>"count",Provider::Baidu=>"total"}]).ok_or_else(||Error::InvalidData("POI_COUNT_UNKNOWN: 服务未提供可核验的分页总数".into()))?;
    if total>=provider.result_cap(){return Err(Error::InvalidData(format!("POI_RESULT_CAPPED: {} 检索返回值达到服务上限（{total}），无法确认已获取全部匹配结果。请缩小范围或分类，或选择开放离线数据集；未交付截断结果",provider.name())));}
    let rows=value[match provider{Provider::Amap=>"pois",Provider::Baidu=>"results"}].as_array().ok_or_else(||Error::InvalidData("POI_RESPONSE_INVALID: 服务未返回 POI 列表".into()))?;
    let mut features=Vec::new();
    for row in rows{
        let id=row[match provider{Provider::Amap=>"id",Provider::Baidu=>"uid"}].as_str().filter(|s|!s.is_empty()&&s.len()<=200).ok_or_else(||Error::InvalidData("POI_ID_MISSING: POI 缺少稳定标识，无法核验分页或去重".into()))?;
        let position=match provider{
            Provider::Amap=>{let p:Vec<f64>=row["location"].as_str().unwrap_or("").split(',').map(str::parse).collect::<std::result::Result<_,_>>().map_err(|_|Error::InvalidData("POI_COORDINATE_INVALID: 高德 POI 坐标无效".into()))?;if p.len()!=2{return Err(Error::InvalidData("POI_COORDINATE_INVALID: 高德 POI 坐标无效".into()));}[p[0],p[1]]},
            Provider::Baidu=>[row["location"]["lng"].as_f64().unwrap_or(f64::NAN),row["location"]["lat"].as_f64().unwrap_or(f64::NAN)],
        };
        if !position.iter().all(|n|n.is_finite())||!(-180.0..=180.0).contains(&position[0])||!(-90.0..=90.0).contains(&position[1]){return Err(Error::InvalidData("POI_COORDINATE_INVALID: POI 坐标缺失或超出范围".into()));}
        let mut properties=serde_json::Map::new();
        for key in ["name","type","typecode","address","pname","cityname","adname","adcode","province","city","area","town","telephone","tel"]{
            if let Some(v)=row.get(key){if v.is_string()||v.is_number()||v.is_null(){properties.insert(key.into(),v.clone());}}
        }
        properties.insert("_sourceProvider".into(),json!(provider.id()));properties.insert("_sourceId".into(),json!(id));
        properties.insert("_sourceCrs".into(),json!("GCJ02"));properties.insert("_sourceCoordinates".into(),json!(position));
        properties.insert("_coordinateConversion".into(),json!("GCJ02 to WGS84 approximate inverse; not survey-grade"));
        features.push(json!({"type":"Feature","id":format!("{}:{id}",provider.id()),"geometry":{"type":"Point","coordinates":gcj02_to_wgs84(position[0],position[1])},"properties":properties}));
    }
    Ok((total,features))
}
fn parameters(provider:Provider,bounds:[f64;4],keyword:&str,category:Option<&str>,index:usize)->BTreeMap<String,String>{
    let a=wgs84_to_gcj02(bounds[0],bounds[1]);let b=wgs84_to_gcj02(bounds[2],bounds[3]);
    let mut p=BTreeMap::new();p.insert("output".into(),"json".into());
    match provider{
        Provider::Amap=>{
            p.insert("polygon".into(),format!("{:.6},{:.6}|{:.6},{:.6}",a[0],b[1],b[0],a[1]));
            p.insert("keywords".into(),keyword.into());p.insert("offset".into(),provider.page_size().to_string());p.insert("page".into(),(index+1).to_string());p.insert("extensions".into(),"base".into());if let Some(c)=category{p.insert("types".into(),c.into());}
        },
        Provider::Baidu=>{
            p.insert("bounds".into(),format!("{:.6},{:.6},{:.6},{:.6}",a[1],a[0],b[1],b[0]));
            p.insert("query".into(),if keyword.is_empty(){category.unwrap_or("").into()}else{keyword.into()});if let Some(c)=category{p.insert("type".into(),c.into());}
            p.insert("coord_type".into(),"2".into());p.insert("ret_coordtype".into(),"gcj02ll".into());p.insert("page_num".into(),index.to_string());p.insert("page_size".into(),provider.page_size().to_string());p.insert("scope".into(),"1".into());
        }
    }p
}
pub(crate) async fn download(downloader:&Downloader,provider:Provider,bounds:[f64;4],keyword:&str,category:Option<&str>,mut progress:impl FnMut(usize,usize,u64))->Result<Vec<Value>>{
    download_from(downloader,provider,bounds,keyword,category,provider.endpoint(),&mut progress).await
}
async fn download_from(downloader:&Downloader,provider:Provider,bounds:[f64;4],keyword:&str,category:Option<&str>,endpoint:&str,mut progress:impl FnMut(usize,usize,u64))->Result<Vec<Value>>{
    validate(keyword,category)?;
    let key=downloader.network.query.get(provider.key_parameter()).filter(|v|!v.trim().is_empty()).ok_or_else(||Error::InvalidPlan("POI_CREDENTIAL_REQUIRED: 请先在 POI 数据连接中配置自有 Web 服务 Key；不要把密钥放进聊天或图源地址".into()))?;
    if downloader.network.query.keys().any(|k|k!=provider.key_parameter()){return Err(Error::InvalidPlan("POI_CREDENTIAL_INVALID: POI 连接仅接受提供方的 Key 字段，不能覆盖查询范围和分页参数".into()));}
    let mut result=Vec::new();let mut ids=BTreeSet::new();let mut expected=None;let mut bytes=0;
    for index in 0..provider.result_cap().div_ceil(provider.page_size()){
        check_cancel(&downloader.cancel)?;
        let mut url=reqwest::Url::parse(endpoint).unwrap();url.query_pairs_mut().extend_pairs(parameters(provider,bounds,keyword,category,index));
        let body=downloader.fetch("poi",url.as_str(),8*1024*1024).await?;bytes+=body.len() as u64;
        let value:Value=serde_json::from_slice(&body).map_err(|_|Error::InvalidData("POI_RESPONSE_INVALID: 提供方未返回有效 JSON".into()))?;
        let(total,mut features)=page(provider,&value)?;
        if expected.is_some_and(|n|n!=total){return Err(Error::InvalidData("POI_PAGINATION_CHANGED: 分页总数在查询期间变化，请重试原任务；未交付不完整结果".into()));}expected=Some(total);
        if features.is_empty()&&ids.len()!=total{return Err(Error::InvalidData("POI_PAGINATION_INCOMPLETE: 后续分页为空，未取得服务声明的全部结果".into()));}
        for feature in &mut features{
            let id=feature["id"].as_str().unwrap();if !ids.insert(id.to_owned()){return Err(Error::InvalidData("POI_PAGINATION_REPEATED: 服务重复返回已读取 POI，未将重复页记为完整结果".into()));}
            // Do not persist an API key even if a provider echoes it in a field.
            for v in feature["properties"].as_object_mut().unwrap().values_mut(){if let Some(s)=v.as_str(){if s.contains(key){*v=json!(s.replace(key,"[redacted]"));}}}
        }
        result.extend(features);progress(result.len(),total,bytes);
        if result.len()==total{return Ok(result);}
        if result.len()>total{return Err(Error::InvalidData("POI_PAGINATION_INCONSISTENT: POI 数量超过服务声明的总数".into()));}
        tokio::select!{_=crate::cancelled(&downloader.cancel)=>return Err(Error::Cancelled),_=tokio::time::sleep(std::time::Duration::from_millis(250))=>{}}
    }
    Err(Error::InvalidData("POI_PAGINATION_INCOMPLETE: 未取得全部可核验分页".into()))
}

#[cfg(test)]mod tests{
    use super::*;
    use std::io::{Read,Write};
    fn mock(responses:Vec<Value>)->(String,std::thread::JoinHandle<Vec<String>>){
        let listener=std::net::TcpListener::bind("127.0.0.1:0").unwrap();let address=listener.local_addr().unwrap();listener.set_nonblocking(true).unwrap();
        let worker=std::thread::spawn(move||{
            let mut queries=Vec::new();
            for response in responses{
                let end=std::time::Instant::now()+std::time::Duration::from_secs(4);
                let mut socket=loop{match listener.accept(){Ok((s,_))=>break s,Err(e)if e.kind()==std::io::ErrorKind::WouldBlock&&std::time::Instant::now()<end=>std::thread::sleep(std::time::Duration::from_millis(5)),Err(_)=>return queries}};
                socket.set_nonblocking(false).unwrap();socket.set_read_timeout(Some(std::time::Duration::from_secs(2))).unwrap();let mut request=Vec::new();let mut byte=[0u8;1];while socket.read_exact(&mut byte).is_ok(){request.push(byte[0]);if request.ends_with(b"\r\n\r\n"){break;}if request.len()>16000{return queries;}}
                queries.push(String::from_utf8(request).unwrap().lines().next().unwrap().to_owned());
                let body=serde_json::to_vec(&response).unwrap();write!(socket,"HTTP/1.1 200 OK\r\nContent-Type: application/json\r\nContent-Length: {}\r\nConnection: close\r\n\r\n",body.len()).unwrap();socket.write_all(&body).unwrap();socket.flush().unwrap();
            }queries
        });(format!("http://{address}/poi"),worker)
    }
    fn downloader(provider:Provider)->Downloader{
        let mut options=crate::RunOptions::new(std::path::PathBuf::new(),std::path::PathBuf::new());options.network.allow_local_http=true;options.retries=0;options.network.query.insert(provider.key_parameter().into(),"qa-local-key".into());Downloader::new(&options).unwrap()
    }
    fn amap_rows(ids:std::ops::Range<usize>,total:usize)->Value{json!({"status":"1","count":total.to_string(),"pois":ids.map(|id|json!({"id":id.to_string(),"location":"116.4,39.9","name":"qa-local-key test shop"})).collect::<Vec<_>>()})}
    #[tokio::test]async fn actual_http_pagination_retains_ids_uses_native_key_and_rejects_repeated_or_changed_pages(){
        let (url,server)=mock(vec![amap_rows(0..25,26),amap_rows(25..26,26)]);let d=downloader(Provider::Amap);
        let features=download_from(&d,Provider::Amap,[116.3,39.8,116.5,40.0],"商店",None,&url,|_,_,_|{}).await.unwrap();assert_eq!(features.len(),26);assert!(!serde_json::to_string(&features).unwrap().contains("qa-local-key"));
        let queries=server.join().unwrap();assert_eq!(queries.len(),2);assert!(queries[0].contains("page=1")&&queries[1].contains("page=2"));assert!(queries.iter().all(|q|q.contains("key=qa-local-key")));
        for second in [amap_rows(0..1,26),amap_rows(25..26,27),amap_rows(0..0,26)]{
            let(url,server)=mock(vec![amap_rows(0..25,26),second]);assert!(download_from(&d,Provider::Amap,[116.3,39.8,116.5,40.0],"商店",None,&url,|_,_,_|{}).await.is_err());assert_eq!(server.join().unwrap().len(),2);
        }
    }
    #[tokio::test]async fn baidu_auth_quota_and_empty_results_have_distinct_actual_http_outcomes(){
        for(value,expected)in[(json!({"status":0,"total":0,"results":[]}),None),(json!({"status":200,"message":"private-url?ak=qa-local-key"}),Some("POI_AUTH_REJECTED")),(json!({"status":302}),Some("POI_QUOTA_REJECTED"))]{
            let(url,server)=mock(vec![value]);let d=downloader(Provider::Baidu);let result=download_from(&d,Provider::Baidu,[116.3,39.8,116.5,40.0],"学校",None,&url,|_,_,_|{}).await;
            if let Some(code)=expected{let error=result.unwrap_err().to_string();assert!(error.contains(code));assert!(!error.contains("qa-local-key"));}else{assert!(result.unwrap().is_empty());}
            let queries=server.join().unwrap();assert_eq!(queries.len(),1);assert!(queries[0].contains("page_num=0")&&queries[0].contains("ak=qa-local-key"));
        }
    }
    #[test]fn provider_coordinates_and_business_errors_are_never_confused_with_success(){
        let p=wgs84_to_gcj02(116.4,39.9);let v=json!({"status":"1","count":"1","pois":[{"id":"a","name":"医院","location":format!("{},{}",p[0],p[1]),"token":"never-copy"}]});
        let(n,f)=page(Provider::Amap,&v).unwrap();assert_eq!(n,1);assert!((f[0]["geometry"]["coordinates"][0].as_f64().unwrap()-116.4).abs()<1e-8);assert!(f[0]["properties"].get("token").is_none());
        assert!(page(Provider::Amap,&json!({"status":"0","infocode":"10001","info":"contains-private-key"})).unwrap_err().to_string().contains("POI_AUTH_REJECTED"));
        assert!(!page(Provider::Amap,&json!({"status":"0","info":"private-token"})).unwrap_err().to_string().contains("private-token"));
        assert!(page(Provider::Baidu,&json!({"status":0,"total":150,"results":[]})).unwrap_err().to_string().contains("POI_RESULT_CAPPED"));
        assert!(page(Provider::Baidu,&json!({"status":0,"results":[]})).is_err());
        assert!(check_response(Provider::Baidu,&json!({"status":4})).unwrap_err().to_string().contains("POI_QUOTA_REJECTED"));
        assert!(check_response(Provider::Amap,&json!({"status":"0","infocode":"10004"})).unwrap_err().to_string().contains("POI_RATE_LIMITED"));
    }
    #[test]fn providers_keep_their_real_pagination_and_coordinate_contracts(){
        let a=parameters(Provider::Amap,[116.3,39.8,116.5,40.0],"医院",None,0);assert_eq!(a["page"],"1");assert!(!a.contains_key("key"));
        let b=parameters(Provider::Baidu,[116.3,39.8,116.5,40.0],"医院",None,0);assert_eq!(b["page_num"],"0");assert_eq!(b["coord_type"],"2");assert_eq!(b["ret_coordtype"],"gcj02ll");assert!(!b.contains_key("ak"));
    }
}
