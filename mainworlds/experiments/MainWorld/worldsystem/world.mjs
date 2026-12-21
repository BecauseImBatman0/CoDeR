import {buildWorld} from '../../world-production/world.mjs';
import {deepFreeze,hash32} from '../../creator-world/lib/world.mjs';
import {EGO_STATIONS} from './ego-stations.mjs';
import {CONSTRUCTION_SITE} from './construction-site.mjs';
import {HOME_SITE,HOME_CAR} from './home-site.mjs';
import {WHITE_PROFILE} from './white-profile.mjs';
import {WORKSHOP_POOL} from './workshop-pool-config.mjs';
import {CUP_FILL} from './cup-fill-config.mjs';
import {CABIN_DRIVER_EYE} from './cabin-driver.mjs';
import {buildBlocks, BLOCKS, BLOCK_VERSION} from './blocks.mjs';

export const SEED = 20260906;
export const BEACH_CAR=Object.freeze({key:'car/beach',position:[339,.08,12],yaw:0});
export const DISTRICTS = [
  {key: 'city', name: 'Central District', subtitle: 'Avenues · Street Trees · Traffic', radius: 90},
  {key: 'grassland', name: 'Western Meadow', subtitle: 'Rolling Hills · Woodland Walk', radius: 130},
  {key: 'beach', name: 'East Coast Beach', subtitle: 'Shoreline · Boardwalk · Coastal Parking', radius: 100},
  {key: 'interior', name: 'Corner Home', subtitle: 'Push Door to Enter · Explore Interior', radius: 15},
  {key: 'vehicle', name: 'Street Parking', subtitle: 'Approach Car Door · Drive', radius: 8},
  {key: 'construction', name: 'Growing Site', subtitle: 'Across the Street · 1 Floor/min · 7 Floors', radius: 25},
  {key: 'pool', name: 'Water Courtyard', subtitle: 'Running Faucet · Rising Water', radius: 20},
  {key: 'ego', name: 'Interaction Workshop', subtitle: 'Piano · Pick Up · Push Door · Two-Handed', radius: 24},
  {key: 'workshop-pool', name: 'Workshop Pool', subtitle: 'Pool Ladder · Continuous Fill · Rising Level', radius: 12},
  {key:'cup-fill',name:'Clear Cup Fill',subtitle:'Transparent Glass · Water Level · Auto-Stop',radius:3},
  ...BLOCKS.map(({key,code,name,subtitle,radius})=>({key,name:`${code} ${name}`,subtitle,radius})),
];

// A separately identified main-world instance of the accepted asset factory.
// Local geometry and surface addresses remain stable; street placement is owned here.
export function createMainWorld() {
  const original = buildWorld(SEED), urban = buildBlocks(original);
  const base = {...original,entities:urban.entities,parts:urban.parts,terrains:[...original.terrains,urban.moon],environments:[...original.environments,{id:'moon',label:'Lunar Surface',gravity:1.62,bounds:{min:[4650,-100,-350],max:[5350,1000,350]}}],metadata:{...original.metadata,triangles:urban.triangles},rules:{...original.rules,budgets:{...original.rules.budgets,maxParts:14000,maxTrianglesPerBeautyPass:300000}}};
  // Keep the original room in the northern yard, leaving the opposite plot for construction.
  const oldRoom=base.entities.find(e=>e.key==='room/main'),oldDoor=base.entities.find(e=>e.key==='door/room-entry');
  const facingX=-HOME_SITE.entry[0],facingZ=CONSTRUCTION_SITE.oldRoomZ;
  const entities=base.entities.map(e=>e===oldRoom?{...e,position:[facingX-e.params.depth/2,e.position[1],facingZ],yaw:Math.PI/2}:e===oldDoor?{...e,position:[facingX,e.position[1],facingZ+e.params.width/2],yaw:Math.PI/2,params:{...e.params,closedYaw:Math.PI/2,openYaw:0}}:e.asset==='sedan'?{...e,params:{...e.params,eye:[...CABIN_DRIVER_EYE]},cabin:{...e.cabin,eye:[...CABIN_DRIVER_EYE]}}:e);
  const donor=entities.find(e=>e.key==='car/C1'),usedIds=new Set(entities.map(e=>e.entityId));
  const usedSurfaces=new Set(base.parts.map(p=>(p.surfaceBase-1)/6)),carParts=[];
  for(const site of [HOME_CAR,BEACH_CAR]){
    let entityId=hash32('entity:'+site.key)%0xffffff+1;
    while(usedIds.has(entityId))entityId=entityId%0xffffff+1;
    usedIds.add(entityId);
    entities.push({...donor,key:site.key,entityId,position:[...site.position],yaw:site.yaw,semantic:site===BEACH_CAR?'parked sedan at east coast beach':'parked sedan outside street home',behavior:{kind:'static'},cabin:{...donor.cabin,spaceId:'cabin:'+site.key,linkedEntity:site.key}});
    for(const p of base.parts.filter(p=>p.entityKey===donor.key)){
      const key=site.key+p.key.slice(donor.key.length);
      let slot=hash32('surface:'+key)%Math.floor(0xffffff/6);
      while(usedSurfaces.has(slot))slot=(slot+1)%Math.floor(0xffffff/6);
      usedSurfaces.add(slot);
      carParts.push({...p,key,entityKey:site.key,entityId,surfaceBase:slot*6+1,geometryToken:'g-'+hash32(JSON.stringify([p.geometryToken,key])).toString(16)});
    }
  }
  const parts=[...base.parts,...carParts],triangles=base.metadata.triangles+carParts.length*12;
  if(entities.length>base.rules.budgets.maxEntities||parts.length>base.rules.budgets.maxParts||triangles>base.rules.budgets.maxTrianglesPerBeautyPass)throw new Error('MainWorld geometry budget exceeded');
  const relocatedEntities=entities.filter(e=>e.key==='room/main'||e.key==='door/room-entry'||e.key===CONSTRUCTION_SITE.key).map(({key,position,yaw})=>({key,position,yaw}));
  const rules = {...base.rules,clock:{...base.rules.clock,constructionSecondsPerFloor:CONSTRUCTION_SITE.secondsPerFloor},style:{...base.rules.style,whiteAlbedo:WHITE_PROFILE.albedo,whiteProfile:WHITE_PROFILE}, version: BLOCK_VERSION+'-cup-fill-v1', worldId: 'mainworld-20260918-v29-cup-fill',
    worldFamily: 'mainworld-20260918-v29-cup-fill', intent: 'Explorable first-person white-clay city: connected street grid, twelve distinct blocks, and detached villas.',
    extensions: {workshopPool:WORKSHOP_POOL,cupFill:CUP_FILL,construction:CONSTRUCTION_SITE,cabinSteering:{source:'smplh-ego-world',eye:CABIN_DRIVER_EYE,grip:'saved MANO wheel-left and wheel-right',input:'live A/D with return to center',replacement:'steering wheel only; original column retained'},home: {spaceId:'interior:street-home',source:'../home-interior/',linkedEntity:HOME_SITE.entityKey,site:HOME_SITE,parkedCar:HOME_CAR,approval:'user-request',physics:'independent room-local collisions',boundary:'shared bidirectional entry door; windows opaque outside, live world inside'},ego: {source: 'smplh-ego-world', approval: 'CREATOR-NATURAL.md', handModel: 'MANO', armModel: 'SMPL+H', stations: EGO_STATIONS,
      registration: 'Stable mesh path and triangle indices; separate extension manifest', collision: 'Shared world-space prop bounds, updated for hinged door'}},
    capture: {...base.rules.capture, fov: 68}};
  const zones = base.zones.map(zone => ({...zone,...(zone.key==='interior'?{spawn:[...HOME_SITE.spawn],yaw:HOME_SITE.spawnYaw,overview:[30,20,145],target:[19,6,120]}:{}), ...(zone.key==='construction'?{spawn:[...CONSTRUCTION_SITE.spawn],yaw:CONSTRUCTION_SITE.spawnYaw,overview:[10,25,150],target:[CONSTRUCTION_SITE.position[0],6,CONSTRUCTION_SITE.position[2]]}:{}), label: DISTRICTS.find(d => d.key === zone.key).name}));
  zones.push({key: 'ego', label: 'Interaction Workshop', spawn: [57, 0, 50], yaw: 0, overview: [85, 23, 68], target: [57, 1, 35], categories: ['ego_interaction']});
  zones.push({key:'workshop-pool',label:'Workshop Pool',spawn:[...WORKSHOP_POOL.spawn],yaw:WORKSHOP_POOL.yaw,
    overview:[72,14,78],target:[57,1,62],categories:['ego_interaction','water']});
  zones.push({key:'cup-fill',label:'Clear Cup Fill',spawn:[...CUP_FILL.spawn],yaw:CUP_FILL.yaw,
    overview:[70.2,2.2,55.2],target:[69,1.34,54.16],categories:['ego_interaction','water']});
  zones.push(...BLOCKS.map(b=>({key:b.key,label:`${b.code} ${b.name}`,spawn:b.spawn,yaw:b.yaw,overview:[b.center[0]+30,45,b.center[1]+45],target:[b.center[0],0,b.center[1]],categories:['building','road','landscape']})));
  return deepFreeze({...base, entities, parts, rules, zones, blocks:urban.blocks,streets:urban.streets,scene: {...base.scene, rulesVersion: rules.version,
    title: 'Genesis', zones, entities}, metadata: {...base.metadata,entityCount:entities.length,partCount:parts.length,triangles,parkedHomeCar:HOME_CAR,parkedBeachCar:BEACH_CAR, relocatedEntities, sourceGeometryDigest:base.metadata.geometryDigest,geometryDigest:hash32(JSON.stringify([base.metadata.geometryDigest,relocatedEntities,HOME_CAR,BEACH_CAR,BLOCK_VERSION,WORKSHOP_POOL,CUP_FILL,urban.blocks,entities.map(e=>[e.key,e.position,e.yaw]),parts.map(p=>p.geometryToken)])).toString(16),sourceWorld: base.rules.worldId,
    sourceRulesVersion: base.rules.version, creatorApproval: 'CREATOR-NATURAL.md'}});
}
