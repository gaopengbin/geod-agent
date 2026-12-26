use crate::{Error,Result};
use serde_json::Value;
use sha2::{Digest,Sha256};
use std::{collections::BTreeSet,fs::File,io::Read,path::Path};

/// Reopen the ZIP and every constituent. The GDAL worker has already verified
/// coordinates/attributes; these checks retain that evidence after publication.
pub fn inspect(path:&Path,count:u64,crs:&str)->Result<()> {
    let bad=||Error::InvalidData("SHP_ARCHIVE_INVALID: Shapefile ZIP 配套文件、数量或校验记录不一致".into());
    let mut zip=zip::ZipArchive::new(File::open(path)?).map_err(|_|bad())?;
    if zip.len()>128{return Err(bad());}
    let mut seen=BTreeSet::new();
    for index in 0..zip.len(){let file=zip.by_index(index).map_err(|_|bad())?;let name=file.name();if name.is_empty()||name.len()>80||!name.bytes().all(|b|b.is_ascii_alphanumeric()||b"_.-".contains(&b))||!seen.insert(name.to_owned()){return Err(bad());}}
    let mut bytes=Vec::new();zip.by_name("delivery-manifest.json").map_err(|_|bad())?.take(1024*1024+1).read_to_end(&mut bytes)?;
    if bytes.len()>1024*1024{return Err(bad());}
    let manifest:Value=serde_json::from_slice(&bytes).map_err(|_|bad())?;
    if manifest["schemaVersion"]!=1||manifest["featureCount"]!=count||manifest["outputCrs"]!=crs||manifest["fullAttributesIncluded"]!=true||manifest["fieldMappingIncluded"]!=true{return Err(bad());}
    let files=manifest["files"].as_array().ok_or_else(bad)?;
    if files.len()+1!=zip.len(){return Err(bad());}
    let mut total=0u64;let mut listed=BTreeSet::new();
    for item in files{
        let name=item["path"].as_str().ok_or_else(bad)?;if !listed.insert(name)||name=="delivery-manifest.json"{return Err(bad());}
        let mut file=zip.by_name(name).map_err(|_|bad())?;
        if item["size"]!=file.size()||file.size()>1024*1024*1024{return Err(bad());}
        let mut hash=Sha256::new();let mut buffer=[0u8;65536];let mut read=0u64;
        loop{let n=file.read(&mut buffer)?;if n==0{break;}read+=n as u64;total+=n as u64;if total>1024*1024*1024{return Err(bad());}hash.update(&buffer[..n]);}
        if read!=file.size()||item["sha256"]!=format!("{:x}",hash.finalize()){return Err(bad());}
    }
    for required in ["attributes.jsonl","field-map.json"]{if !listed.contains(required){return Err(bad());}}
    let layers=manifest["layers"].as_array().ok_or_else(bad)?;if layers.is_empty()||layers.len()>4{return Err(bad());}
    let mut records=0u64;
    for layer in layers{
        let name=layer["name"].as_str().ok_or_else(bad)?;if !["points","multipoints","lines","polygons"].contains(&name){return Err(bad());}
        let expected=layer["featureCount"].as_u64().ok_or_else(bad)?;records=records.checked_add(expected).ok_or_else(bad)?;
        for ext in ["shp","shx","dbf","prj","cpg"]{if !listed.contains(format!("{name}.{ext}").as_str()){return Err(bad());}}
        let mut header=[0u8;100];let size;
        {let mut index=zip.by_name(&format!("{name}.shx")).map_err(|_|bad())?;size=index.size();index.read_exact(&mut header)?;}
        if size<100||(size-100)%8!=0||(size-100)/8!=expected||u32::from_be_bytes(header[..4].try_into().unwrap())!=9994{return Err(bad());}
        let mut header=[0u8;32];zip.by_name(&format!("{name}.dbf")).map_err(|_|bad())?.read_exact(&mut header)?;
        if u32::from_le_bytes(header[4..8].try_into().unwrap())as u64!=expected{return Err(bad());}
    }
    if records!=count{return Err(bad());}Ok(())
}
