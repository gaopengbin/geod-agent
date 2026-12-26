"""Regional delivery contracts, using the exact installed/pinned GIS runtime."""
from pathlib import Path
import hashlib,json,runpy,sys,tempfile,zipfile
import geopandas as gpd
import pyogrio
from shapely.geometry import LineString,Point,box
ROOT=Path(__file__).resolve().parents[1];SRC=ROOT/'apps/geod-agent-desktop/src-tauri/src'
sys.path.insert(0,str(SRC))
ns=runpy.run_path(str(SRC/'vector_gpkg_writer.py'))
ns.update(runpy.run_path(str(SRC/'shapefile_bundle.py')))
worker=runpy.run_path(str(SRC/'geofabrik_worker.py'),init_globals={k:ns[k]for k in ['write_gpkg','write_shapefile_bundle']})
with tempfile.TemporaryDirectory(prefix='geod-regional-contract-')as temporary:
    base=Path(temporary);source=base/'fixture.gpkg'
    pyogrio.write_dataframe(gpd.GeoDataFrame({'osm_id':['1','2'],'name':['道路甲','范围外'],'geometry':[LineString([(0,1),(3,1)]),LineString([(7,7),(8,8)])]},crs=4326),source,layer='gis_osm_roads_free_1',driver='GPKG')
    pyogrio.write_dataframe(gpd.GeoDataFrame({'osm_id':['3','4'],'name':['设施乙','范围外'],'geometry':[Point(1,1),Point(8,8)]},crs=4326),source,layer='gis_osm_pois_free',driver='GPKG')
    archive=base/'package.zip'
    with zipfile.ZipFile(archive,'w',zipfile.ZIP_DEFLATED)as z:z.write(source,source.name)
    cache=base/'cache';cache.mkdir();work=base/'work';work.mkdir()
    spec={'regionId':'synthetic','packageFormat':'gpkg','datasets':['pois','roads'],'bounds':[.5,.5,2,2],'targetCrs':'EPSG:4490','outputs':['gpkg','shapefile'],'snapshot':{'id':'fixture','regionId':'synthetic','packageFormat':'gpkg','coveragePoly':'fixture\n1\n 0 0\n 9 0\n 9 9\n 0 9\n 0 0\nEND\nEND\n'}}
    request={'spec':spec,'sourcePath':str(archive),'cacheDirectory':str(cache),'workDirectory':str(work),'sourceSha256':worker['sha'](archive),'sourceCacheReused':True}
    (work/'roads').write_text('owned blocker')
    try:worker['execute'](request);raise AssertionError('expected blocked stage')
    except worker['RegionalError']as e:assert str(e).startswith('REGIONAL_CHECKPOINT_BLOCKED')
    complete=json.loads((work/'pois-complete.json').read_text());assert complete['dataset']['featureCount']==1
    (work/'roads').unlink();result=worker['execute'](request)
    assert result['featureCount']==2 and result['recovery']['unpackCacheReused'] and result['recovery']['reusedDatasetSteps']==['pois']
    assert all(worker['sha'](work/'pois'/f['path'])==f['sha256']for f in complete['files'])
    road=pyogrio.read_dataframe(work/'roads/features.gpkg');assert road.crs.to_epsg()==4490 and road['name'][0]=='道路甲' and road.geometry[0].bounds[0]<.5
    with zipfile.ZipFile(work/'roads/shapefile.zip')as z:assert 'attributes.jsonl'in z.namelist()and 'field-map.json'in z.namelist()
    # Reuse selection even when export files/format receipts are unavailable.
    d=work/'roads';selection=json.loads((d/'selection.json').read_text());key=selection['inputKey']
    features,geometry,layers,reused=worker['select_or_reuse']([], 'roads',spec,box(*spec['bounds']),d,key);assert reused and len(features)==1
    # Integrity changes invalidate every affected receipt instead of trusting presence.
    (work/'pois/features.gpkg').write_bytes(b'corrupt');assert not worker['checked_files'](work/'pois',complete)
    assert not worker['checked_files'](work,{'files':[]})
    outside={**spec,'bounds':[10,10,11,11]}
    try:worker['check_coverage'](outside);raise AssertionError('expected coverage rejection')
    except worker['RegionalError']as e:assert str(e).startswith('REGIONAL_COVERAGE_CONFLICT')
    unsafe=base/'unsafe.zip'
    with zipfile.ZipFile(unsafe,'w')as z:z.writestr('../escape.gpkg','invalid')
    badcache=base/'bad-cache';badcache.mkdir()
    try:worker['unpack'](unsafe,badcache,'bad','gpkg');raise AssertionError('expected archive rejection')
    except worker['RegionalError']as e:assert str(e).startswith('REGIONAL_ARCHIVE_INVALID')
    assert not(base/'escape.gpkg').exists()
print(json.dumps({'passed':True,'contracts':['regional-gpkg-selection','full-intersecting-geometry','projected-gpkg-and-shapefile-readback','source-unpack-cache','dataset-recovery-and-hash-preservation','selection-checkpoint-reuse','tamper-rejection','coverage-conflict','unsafe-zip-rejection']}))
