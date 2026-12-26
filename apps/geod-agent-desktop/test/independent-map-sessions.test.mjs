import test from 'node:test'
import assert from 'node:assert/strict'
import {attachOpenLayers,openLayersCall,openLayersTools} from '../src/openlayers-mcp.ts'
import {attachCesium,attachCesiumView,cesiumCall} from '../src/cesium-mcp.ts'

Object.defineProperty(globalThis,'localStorage',{value:{getItem:()=>null},configurable:true})

test('local OpenLayers MCP routes concurrent requests and ignores teardown from another view',async()=>{
  const stale=attachOpenLayers('north',async()=>({center:[0,0]}))
  const removeSouth=attachOpenLayers('south',async()=>({center:[111,24]}))
  const removeNorth=attachOpenLayers('north',async()=>({center:[117,40]}))
  try {
    stale()
    const camera=id=>openLayersCall(id,'getView',{})
    const [north,south]=await Promise.all([camera('north'),camera('south')])
    assert.deepEqual(north.center,[117,40])
    assert.deepEqual(south.center,[111,24])
    assert.ok((await openLayersTools('north')).tools.some(t=>t.name==='getView'))
    removeNorth()
    await assert.rejects(camera('north'),/MAP_NOT_READY/)
    assert.deepEqual((await camera('south')).center,[111,24])
  } finally {removeNorth();removeSouth()}
})

test('Cesium MCP keeps view mode and scene state local to each split',async()=>{
  const scene=(name)=>async()=>({success:true,data:{opened:true,name}})
  const view=(mode)=>async()=>({success:true,data:{mode}})
  const a=attachCesium('north',scene('N')),b=attachCesium('south',scene('S'))
  const av=attachCesiumView('north',view('2d')),bv=attachCesiumView('south',view('3d'))
  try {
    const state=id=>cesiumCall(id,'getSceneState',{})
    const [north,south]=await Promise.all([state('north'),state('south')])
    assert.deepEqual(north.data,{opened:true,name:'N',viewMode:'2d',visible:false})
    assert.deepEqual(south.data,{opened:true,name:'S',viewMode:'3d',visible:true})
    av();a()
    assert.equal((await state('north')).data.opened,false)
    assert.equal((await state('south')).data.name,'S')
  } finally {av();bv();a();b()}
})
