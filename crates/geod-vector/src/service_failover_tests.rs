use super::*;
use std::io::{Read,Write};

fn server(responses:Vec<(u16,&'static str)>)->(String,std::thread::JoinHandle<usize>){
    let listener=std::net::TcpListener::bind("127.0.0.1:0").unwrap();let address=listener.local_addr().unwrap();listener.set_nonblocking(true).unwrap();
    let worker=std::thread::spawn(move||{
        let mut count=0;
        for(status,body)in responses{
            let deadline=std::time::Instant::now()+Duration::from_secs(3);
            let mut socket=loop{match listener.accept(){Ok((s,_))=>break s,Err(e)if e.kind()==std::io::ErrorKind::WouldBlock&&std::time::Instant::now()<deadline=>std::thread::sleep(Duration::from_millis(5)),Err(_)=>return count}};
            socket.set_nonblocking(false).unwrap();socket.set_read_timeout(Some(Duration::from_secs(2))).unwrap();
            let mut header=Vec::new();let mut byte=[0u8;1];while socket.read_exact(&mut byte).is_ok(){header.push(byte[0]);if header.ends_with(b"\r\n\r\n"){break}if header.len()>10000{return count}}
            write!(socket,"HTTP/1.1 {status} Test\r\nContent-Length: {}\r\nContent-Type: application/json\r\nConnection: close\r\n\r\n{body}",body.len()).unwrap();socket.flush().unwrap();count+=1;
        }
        count
    });(format!("http://{address}"),worker)
}
const VALID:&str=r#"{"elements":[{"type":"node","id":1,"lon":1,"lat":1,"tags":{"name":"fixture"}}]}"#;
fn downloader()->Downloader{
    let options=RunOptions{retries:0,network:NetworkOptions{allow_local_http:true,..Default::default()},..RunOptions::new(PathBuf::new(),PathBuf::new())};Downloader::new(&options).unwrap()
}
#[tokio::test]
async fn temporary_failure_switches_service_and_delivers_valid_data_without_replanning(){
    let(base,worker)=server(vec![(503,"{}"),(200,VALID)]);let mut d=downloader();d.retries=3;let mut switches=0;
    let bytes=d.fetch_osm(&[format!("{base}/first"),format!("{base}/second")],"[out:json];node(1);out;",|_|switches+=1).await.unwrap();
    assert_eq!(osm::decode(&bytes).unwrap().features.len(),1);assert_eq!(switches,1);assert_eq!(worker.join().unwrap(),2);
}
#[tokio::test]
async fn rejection_and_partial_data_are_terminal_and_cancellation_never_switches(){
    for(status,body)in [(400,"{}"),(200,r#"{"remark":"runtime error: timed out","elements":[]}"#)]{
        let(base,worker)=server(vec![(status,body)]);let d=downloader();let mut switches=0;
        assert!(d.fetch_osm(&[format!("{base}/first"),format!("{base}/second")],"query",|_|switches+=1).await.is_err());assert_eq!(switches,0);assert_eq!(worker.join().unwrap(),1);
    }
    let d=downloader();d.cancel.store(true,Ordering::Release);assert!(matches!(d.fetch_osm(&["http://127.0.0.1:1".into()],"query",|_|panic!("cancelled query switched service")).await,Err(Error::Cancelled)));
}
#[test]
fn public_failover_never_forwards_custom_credentials_or_changes_custom_endpoint(){
    let mut network=NetworkOptions::default();assert_eq!(osm_endpoints(PUBLIC_OVERPASS[0],&network).len(),3);
    assert_eq!(osm_endpoints("https://custom.example/api/interpreter",&network).len(),1);
    network.query.insert("token".into(),"private".into());assert_eq!(osm_endpoints(PUBLIC_OVERPASS[0],&network).len(),1);
    network.query.clear();network.headers.insert("Authorization".into(),"Bearer private".into());assert_eq!(osm_endpoints(PUBLIC_OVERPASS[0],&network).len(),1);
}
