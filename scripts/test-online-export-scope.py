"""Run with the managed vector runtime; validate scope before topology checks."""
from pathlib import Path
import json,runpy,sys,tempfile

ROOT=Path(__file__).resolve().parents[1]
worker=runpy.run_path(str(ROOT/'apps/geod-agent-desktop/src-tauri/src/online_export_worker.py'))
export,ExportError=worker['export'],worker['ExportError']
root=Path(sys.argv[1])/"scope-regression" if len(sys.argv)>1 else Path(tempfile.mkdtemp(prefix='geod-scope-regression-'))
root.mkdir(parents=True,exist_ok=True)
point={'type':'Feature','id':'retained','properties':{'name':'keep original'},'geometry':{'type':'Point','coordinates':[.5,.5]}}
def invalid(x,y):return {'type':'Feature','id':'bad','properties':{},'geometry':{'type':'Polygon','coordinates':[[[x,y],[x+1,y+1],[x,y+1],[x+1,y],[x,y]]]}}
def run(name,features,bounds,crs='EPSG:4326'):
    directory=root/name;directory.mkdir(exist_ok=True);source=directory/'input.geojson';source.write_text(json.dumps({'type':'FeatureCollection','features':features}),encoding='utf-8')
    request={'inputPath':str(source),'directory':str(directory),'outputs':['geojson','gpkg'],'sourceCrs':crs,'targetCrs':'EPSG:4326','maxFeatures':10,'expectedFeatures':len(features)}
    if bounds is not None:request['bounds']=bounds
    return export(request)
checks=[]
result=run('disjoint-invalid',[point,invalid(10,10)],[0,0,1,1]);assert result['featureCount']==1 and result['sourceFeatureCount']==2
assert json.loads((root/'disjoint-invalid/features.geojson').read_text())['features'][0]['id']=='retained'
checks.append('disjoint invalid topology does not block a valid requested area; source count and ID retained')
for name,features,bounds in [('selected-invalid',[point,invalid(0,0)],[0,0,1,1]),('global-invalid',[point,invalid(10,10)],None),('mislabelled-crs',[{'type':'Feature','properties':{},'geometry':{'type':'Point','coordinates':[500000,5800000]}}],[0,0,1,1])]:
    try:run(name,features,bounds)
    except ExportError:checks.append(name+' rejected, no silent empty selection or geometry repair')
    else:raise AssertionError('invalid selected data was accepted')
projected={'type':'Feature','id':'projected','properties':{},'geometry':{'type':'Point','coordinates':[55659.74539663678,55660.45186542152]}}
result=run('projected-source',[projected],[0,0,1,1],'EPSG:3857');assert result['featureCount']==1 and result['outputCrs']=='EPSG:4326'
checks.append('known projected source is transformed before WGS84 scope filtering')
print(json.dumps({'passed':True,'checks':checks,'output':str(root)}))
