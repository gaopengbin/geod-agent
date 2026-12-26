"""Generic polygon matching, cross-package identity and restart contracts.

Synthetic fixtures, executed with the pinned GIS runtime. Real city/network
acceptance is recorded separately and is never inferred from these tests.
"""
from pathlib import Path
import json,runpy,sys,tempfile,zipfile,copy
import geopandas as gpd
import pyogrio
from shapely.geometry import box,mapping,LineString,Point,Polygon
ROOT=Path(__file__).resolve().parents[1];SRC=ROOT/'apps/geod-agent-desktop/src-tauri/src';sys.path.insert(0,str(SRC))
match=runpy.run_path(str(SRC/'geofabrik_match_worker.py'))['match_regions']
ns=runpy.run_path(str(SRC/'vector_gpkg_writer.py'));ns.update(runpy.run_path(str(SRC/'shapefile_bundle.py')))
w=runpy.run_path(str(SRC/'geofabrik_worker.py'),init_globals={k:ns[k]for k in ['write_gpkg','write_shapefile_bundle']})
def entry(name,bounds):return{'type':'Feature','properties':{'id':name,'urls':{'pbf':'https://download.geofabrik.de/'+name+'.osm.pbf'}},'geometry':mapping(box(*bounds))}
index={'features':[entry('country',[0,0,10,10]),entry('part-a',[0,0,2,2]),entry('part-b',[1.5,0,4,2])]}
assert match({'index':index,'bounds':[.5,.5,1.5,1.5]})['regionIds']==['part-a']
assert match({'index':index,'bounds':[.5,.5,3.5,1.5]})['regionIds']==['part-a','part-b']
try:match({'index':index,'bounds':[20,20,21,21]});raise AssertionError('coverage gap was hidden')
except w['RegionalError']:pass
mask={'polygons':[[list(box(.5,.5,1.5,1.5).exterior.coords)],[list(box(2.5,.5,3.5,1.5).exterior.coords)]]}
assert match({'index':index,'bounds':[.5,.5,3.5,1.5],'boundary':mask})['regionIds']==['part-a','part-b']
overlap={'polygons':[[list(box(0,0,2,2).exterior.coords)],[list(box(1,0,3,2).exterior.coords)]]}
assert w['mask_for']({'boundary':overlap}).area==6
def poly(bounds):
    a,b,c,d=bounds
    return f'fixture\n1\n {a} {b}\n {c} {b}\n {c} {d}\n {a} {d}\n {a} {b}\nEND\nEND\n'
cached = [
    {'id': 'frozen-a', 'bytes': 100, 'coveragePoly': poly([0, 0, 2, 2])},
    {'id': 'frozen-b', 'bytes': 120, 'coveragePoly': poly([1.5, 0, 4, 2])},
]
assert match({'bounds': [.5, .5, 3.5, 1.5], 'cachedCandidates': cached})['regionIds'] == ['frozen-a', 'frozen-b']
try:
    match({'bounds': [.5, .5, 3.5, 1.5], 'cachedCandidates': cached[:1]})
    raise AssertionError('incomplete cache was silently supplemented with a live package')
except w['RegionalError'] as error:
    assert str(error).startswith('REGIONAL_CACHE_COVERAGE_UNAVAILABLE')
with tempfile.TemporaryDirectory(prefix='geod-multi-contract-')as temporary:
    root=Path(temporary);work=root/'work';work.mkdir();packages=[];snapshots=[]
    for region,bounds,extra_x in [('part-a',[0,0,2,2],.75),('part-b',[1.5,0,4,2],3.0)]:
        path=root/(region+'.gpkg')
        # Two legitimate rows of one OSM object appear in both complete
        # extracts, plus one region-specific road. Neither segment is lost.
        road=gpd.GeoDataFrame({'osm_id':['10','10',region],'name':['跨界道路','跨界道路','独有道路'],'geometry':[LineString([(.5,.8),(3.5,.8)]),LineString([(.5,1.0),(3.5,1.0)]),LineString([(extra_x,1.2),(extra_x+.1,1.3)])]},crs=4326)
        pyogrio.write_dataframe(road,path,driver='GPKG',layer='gis_osm_roads_free')
        poi=gpd.GeoDataFrame({'osm_id':['7',region],'name':['共同设施','独有设施'],'geometry':[Point(1.75,1.2),Point(extra_x,1.5)]},crs=4326)
        pyogrio.write_dataframe(poi,path,driver='GPKG',layer='gis_osm_pois_free')
        archive=root/(region+'.zip')
        with zipfile.ZipFile(archive,'w',zipfile.ZIP_DEFLATED)as z:z.write(path,path.name)
        cache=root/(region+'-cache');cache.mkdir()
        snapshot={'id':region,'regionId':region,'packageFormat':'gpkg','coveragePoly':poly(bounds)};snapshots.append(snapshot)
        packages.append({'snapshot':snapshot,'sourcePath':str(archive),'sourceSha256':w['sha'](archive),'cacheDirectory':str(cache),'sourceCacheReused':True})
    spec={'regionId':'auto','packageFormat':'gpkg','sources':snapshots,'datasets':['pois','roads'],'bounds':[.25,.25,3.75,1.75],'targetCrs':'EPSG:4490','outputs':['gpkg','shapefile']}
    request={'spec':spec,'packages':packages,'workDirectory':str(work)}
    second=Path(packages[1]['cacheDirectory'])/'selections';second.write_text('owned source-part blocker')
    (work/'roads').write_text('owned output blocker')
    try:w['execute'](request);raise AssertionError('expected partial-package stop')
    except w['RegionalError']as error:assert str(error).startswith('REGIONAL_CHECKPOINT_BLOCKED')
    first=list((Path(packages[0]['cacheDirectory'])/'selections').glob('*/selection.json'));assert len(first)==1
    first_hash=w['sha'](first[0]);second.unlink()
    try:w['execute'](request);raise AssertionError('expected completed-dataset stop')
    except w['RegionalError']as error:assert str(error).startswith('REGIONAL_CHECKPOINT_BLOCKED')
    assert w['sha'](first[0])==first_hash
    poi_receipt=json.loads((work/'pois-complete.json').read_text());assert poi_receipt['dataset']['featureCount']==3
    assert poi_receipt['dataset']['merge']['duplicatesRemoved']==1
    (work/'roads').unlink();result=w['execute'](request)
    assert result['featureCount']==7 and result['recovery']['reusedDatasetSteps']==['pois']
    assert all(w['sha'](work/'pois'/f['path'])==f['sha256']for f in poi_receipt['files'])
    roads=next(d for d in result['datasets']if d['name']=='roads');assert roads['featureCount']==4 and roads['merge']['duplicatesRemoved']==2
    frame=pyogrio.read_dataframe(work/'roads/features.gpkg');assert len(frame)==4 and frame.crs.to_epsg()==4490
    values=[json.loads(v)for v in frame['_sourceRegions']];assert sum(v==['part-a','part-b']for v in values)==2
    # Identical ID with different attributes must never be silently picked.
    a={'type':'Feature','id':'source/1','properties':{'osm_id':'1','name':'甲','_sourceLayer':'gis_osm_roads_free'},'geometry':mapping(LineString([(0,0),(1,1)]))}
    b=copy.deepcopy(a);b['properties']['name']='乙';g=LineString([(0,0),(1,1)])
    try:w['merge_package_features']([('a',[a],[g]),('b',[b],[g])]);raise AssertionError('conflicting version was hidden')
    except w['RegionalError']as error:assert str(error).startswith('REGIONAL_MERGE_CONFLICT')
    # Raw OSM way/relation ID spaces are independent even in the same layer.
    way={'type':'Feature','properties':{'osm_id':None,'osm_way_id':'3','_sourceLayer':'multipolygons'},'geometry':mapping(box(0,0,1,1))}
    relation={'type':'Feature','properties':{'osm_id':'3','osm_way_id':None,'_sourceLayer':'multipolygons'},'geometry':mapping(box(2,0,3,1))}
    features,_,_=w['merge_package_features']([('a',[way],[box(0,0,1,1)]),('b',[relation],[box(2,0,3,1)])]);assert len(features)==2 and len({f['id']for f in features})==2
print(json.dumps({'passed':True,'fixtureOnly':True,'contracts':['automatic-polygon-selection','smallest-covering-set','disjoint-and-overlapping-admin-components','coverage-gap-rejection','cross-package-stable-id-deduplication','multipart-row-preservation','attribute-conflict-rejection','per-package-selection-recovery','completed-output-hash-reuse','projected-gpkg-and-shp-readback']}))
