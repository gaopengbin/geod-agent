import type MapView from 'ol/Map';
import type TileLayer from 'ol/layer/Tile';
import type XYZ from 'ol/source/XYZ';
import type Tile from 'ol/Tile';

export type BasemapHealth = 'ready'|'loading'|'partial'|'offline'|'slow';

export function classifyTiles(ready:number, failed:number, pending:number, elapsed:number):BasemapHealth {
  if(pending>0){
    if(elapsed>=12_000)return 'slow';
    if(elapsed>=1000 && !ready)return 'loading';
    return 'ready';
  }
  if(!failed)return 'ready';
  return ready?'partial':'offline';
}

// Only count base tiles for the current zoom and viewport. A stale failure
// from a previous pan, a discarded retry or a user overlay is not evidence
// that the current map failed. This observer never starts a download.
export function watchBasemap(map:MapView, layer:TileLayer<XYZ>, report:(value:BasemapHealth)=>void){
  const source=layer.getSource()!;
  let serial=0;
  const ids=new WeakMap<Tile,number>();
  const tiles=new Map<string,{coords:number[],id:number,state:'loading'|'ready'|'error'}>();
  let timer=0, started:number|undefined, disposed=false;
  const show=(health:BasemapHealth)=>{
    const status=health==='offline'?'error':health==='slow'?'loading':health;
    if(layer.get('geodStatus')!==status)layer.set('geodStatus',status);
    report(health);
  };
  function update(){
    clearTimeout(timer);
    if(disposed)return;
    const size=map.getSize(),view=map.getView(),resolution=view.getResolution();
    if(!size?.[0]||!size[1]||!resolution||!layer.getVisible()||layer.getOpacity()===0||!map.getLayers().getArray().includes(layer)){
      started=undefined;show('ready');return;
    }
    const grid=source.getTileGridForProjection(view.getProjection());
    const z=grid.getZForResolution(resolution,source.zDirection);
    const range=grid.getTileRangeForExtentAndZ(view.calculateExtent(size),z);
    let pending=0, ready=0, failed=0;
    for(const {state,coords} of tiles.values()){
      const [level,x,y]=coords;
      if(level!==z||!range.containsXY(x,y))continue;
      if(state==='loading')pending++;
      else if(state==='ready')ready++;
      else failed++;
    }
    const now=performance.now();
    started=pending?started??now:undefined;
    const elapsed=started==null?0:now-started;
    if(pending && elapsed<12000)timer=window.setTimeout(update,(elapsed<1000?1000:12000)-elapsed+5);
    show(classifyTiles(ready,failed,pending,elapsed));
  }
  function schedule(){
    if(disposed)return;
    clearTimeout(timer);
    timer=window.setTimeout(update,160);
  }
  function remember(tile:Tile,state:'loading'|'ready'|'error'){
    const key=tile.getTileCoord().join('/');
    if(state==='loading')ids.set(tile,++serial);
    const id=ids.get(tile);
    if(!id || (state!=='loading' && tiles.get(key)?.id!==id))return;
    if(state==='loading' && !tiles.size)started=performance.now();
    tiles.delete(key);tiles.set(key,{id,coords:tile.getTileCoord(),state});
    // Bound retained coordinates, even when a large region is explored.
    if(tiles.size>384)tiles.delete(tiles.keys().next().value!);
    schedule();
  }
  const start=({tile}:{tile:Tile})=>remember(tile,'loading');
  const finish=({tile}:{tile:Tile})=>remember(tile,'ready');
  const fail=({tile}:{tile:Tile})=>remember(tile,'error');
  const newView=()=>{started=undefined;schedule();};
  source.on('tileloadstart',start);source.on('tileloadend',finish);source.on('tileloaderror',fail);
  map.on('moveend',newView); map.on('change:size',newView);
  map.getLayers().on('remove',schedule);
  layer.on('change:visible',schedule);layer.on('change:opacity',schedule);
  return {
    retry(){
      if(disposed)return;
      tiles.clear();started=undefined;show('ready');source.refresh();
    },
    dispose(){
      disposed=true;clearTimeout(timer);tiles.clear();
      source.un('tileloadstart',start);source.un('tileloadend',finish);source.un('tileloaderror',fail);
      map.un('moveend',newView);map.un('change:size',newView);
      map.getLayers().un('remove',schedule);
      layer.un('change:visible',schedule);layer.un('change:opacity',schedule);
    }
  };
}
