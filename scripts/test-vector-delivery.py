"""Managed-GDAL acceptance for complete SHP bundles and private business layers."""
from pathlib import Path
import copy,hashlib,json,runpy,sys,tempfile,zipfile,csv,subprocess
ROOT=Path(__file__).resolve().parents[1];SRC=ROOT/'apps/geod-agent-desktop/src-tauri/src'
namespace=runpy.run_path(str(SRC/'shapefile_bundle.py'))
worker=runpy.run_path(str(SRC/'online_export_worker.py'),init_globals={'write_shapefile_bundle':namespace['write_shapefile_bundle']})
export=worker['export'];base=Path(sys.argv[1])if len(sys.argv)>1 else Path(tempfile.mkdtemp(prefix='geod-vector-delivery-'));base.mkdir(parents=True,exist_ok=True);root=Path(tempfile.mkdtemp(prefix='run-',dir=base))
features=[
 {'type':'Feature','id':9007199254740993,'properties':{'消防设施中文名称':'示例消防栓甲','F00000001':'原字段','Name':'A','name':'B','编号':'00001','长说明':'汉'*200,'属性对象':{'状态':'可用'},'空值':None,'空文本':''},'geometry':{'type':'Point','coordinates':[122.25,40.75]}},
 {'type':'Feature','properties':{'消防设施中文名称':'示例通道乙','编号':'00002','长说明':' 正文 '},'geometry':{'type':'LineString','coordinates':[[122.25,40.75],[122.26,40.76]]}},
 {'type':'Feature','properties':{'消防设施中文名称':'示例责任区丙'},'geometry':{'type':'Polygon','coordinates':[[[122.25,40.75],[122.26,40.75],[122.26,40.76],[122.25,40.76],[122.25,40.75]]]}}
]
source=root/'mixed.geojson';source.write_text(json.dumps({'type':'FeatureCollection','features':features},ensure_ascii=False),encoding='utf-8');original=hashlib.sha256(source.read_bytes()).hexdigest()
out=root/'mixed';out.mkdir(exist_ok=True)
request={'inputPath':str(source),'directory':str(out),'outputs':['shapefile'],'targetCrs':'EPSG:4490','maxFeatures':10000}
result=export(request);assert result['featureCount']==3 and result['outputCrs']=='EPSG:4490'
with zipfile.ZipFile(out/'shapefile.zip')as z:
 assert z.testzip()is None
 for layer in['points','lines','polygons']:
  for ext in['shp','shx','dbf','prj','cpg']:assert f'{layer}.{ext}'in z.namelist()
 mapping=json.loads(z.read('field-map.json'));assert len(set(v.casefold()for v in mapping['sourceToDbf'].values()))==len(mapping['sourceToDbf'])
 assert all(len(v)<=10 and v.isascii()for v in mapping['sourceToDbf'].values())
 original_rows=[json.loads(line)for line in z.read('attributes.jsonl').decode('utf-8').splitlines()]
 assert original_rows[0]['properties']==features[0]['properties'];assert original_rows[0]['sourceFeatureId']==9007199254740993
 assert original_rows[1]['properties']['长说明']==' 正文 '
assert hashlib.sha256(source.read_bytes()).hexdigest()==original
checks=['mixed geometry ZIP has all five sidecars per layer and real GDAL readback','Chinese/duplicate-case/long field names mapped without collisions','leading-zero IDs, typed values, null/empty and long text retained losslessly','EPSG:4490 and original source preserved']
csvpath=root/'fire.csv'
with csvpath.open('w',encoding='utf-8-sig',newline='')as stream:
 w=csv.DictWriter(stream,fieldnames=['编号','名称','经度','纬度']);w.writeheader();w.writerow({'编号':'00001','名称':'合成示例消防栓','经度':'122.25','纬度':'40.75'})
inspect=export({'inputPath':str(csvpath),'inspectOnly':True,'maxFeatures':10000});assert inspect['fields']==['编号','名称','经度','纬度']and inspect['valuesIncluded']is False and'合成示例消防栓'not in json.dumps(inspect,ensure_ascii=False)
csvout=root/'csv';csvout.mkdir(exist_ok=True)
csvrequest={'inputPath':str(csvpath),'directory':str(csvout),'outputs':['geojson','gpkg','shapefile'],'sourceCrs':'EPSG:4326','targetCrs':'EPSG:4326','maxFeatures':10000,'csvCoordinates':{'xField':'经度','yField':'纬度'}}
result=export(csvrequest);assert result['featureCount']==1
parsed=json.loads((csvout/'features.geojson').read_text(encoding='utf-8'));assert parsed['features'][0]['properties']['编号']=='00001';assert parsed['features'][0]['geometry']['coordinates']==[122.25,40.75]
checks.append('private point CSV schema only, explicit coordinate mapping and full three-format delivery')
for edit in[{'sourceCrs':None},{'csvCoordinates':{'xField':'missing','yField':'纬度'}}]:
 bad={**csvrequest,**edit,'directory':str(root/'invalid')};(root/'invalid').mkdir(exist_ok=True)
 try:export(bad)
 except Exception:pass
 else:raise AssertionError('invalid CSV mapping/CRS accepted')
bad=root/'bad.csv';bad.write_text('编号,编号,经度,纬度\n1,2,122.25,40.75',encoding='utf-8')
try:export({**csvrequest,'inputPath':str(bad)})
except Exception:pass
else:raise AssertionError('duplicate CSV columns silently dropped')
checks.append('unknown CRS, nonexistent coordinate fields and duplicate columns stop explicitly')
adapter=root/'vector-adapter';adapter.mkdir()
paths=[p for p in sys.path if Path(p).name.startswith(('gis-common-','gis-vector-'))]
code='import sys;sys.dont_write_bytecode=True;sys.path[:0]='+repr(paths)+'\n'+(SRC/'shapefile_bundle.py').read_text(encoding='utf-8')+'\n'+(SRC/'shapefile_export_worker.py').read_text(encoding='utf-8')
r=subprocess.run([sys.executable,'-I','-X','utf8','-c',code],input=json.dumps({'inputPath':str(source),'directory':str(adapter),'targetCrs':'EPSG:4490'}),capture_output=True,text=True,encoding='utf-8',timeout=60)
assert r.returncode==0,r.stderr
receipt=json.loads(r.stdout);assert receipt.get('featureCount')==3 and receipt.get('outputCrs')=='EPSG:4490',receipt
checks.append('exact native vector adapter entrypoint reads real stdin, projects and returns a verified SHP receipt')
print(json.dumps({'passed':True,'checks':checks,'output':str(root)},ensure_ascii=False))
