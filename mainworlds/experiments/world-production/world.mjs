// Seeded production worlds. Pure module usable by Node workers and the browser.
import {hash32,deepFreeze} from '../creator-world/lib/world.mjs';
import {sampleTerrain} from '../creator-world/lib/terrain.mjs';
import {ASSET_VERSION,CAR_SPEC,MATERIALS,createCarParts,createTreeParts,createBuildingParts,createRoomParts,createStreetProps,createRocketParts,createTravelerRig,ROCKET_SPEC,TRAVELER_SPEC} from './assets.mjs';
export {CAR_SPEC,ASSET_VERSION,ROCKET_SPEC,TRAVELER_SPEC};
export const WORLD_VERSION='production-world-v1';
const FACES=['+x','-x','+y','-y','+z','-z'];
const assert=(ok,msg)=>{if(!ok)throw Error(msg);};
export function seededRandom(seed){let a=hash32(String(seed));return ()=>{a+=0x6D2B79F5;let t=a;t=Math.imul(t^t>>>15,t|1);t^=t+Math.imul(t^t>>>7,t|61);return((t^t>>>14)>>>0)/4294967296;};}
const clamp=(x,a,b)=>Math.max(a,Math.min(b,x));
const smooth=x=>{x=clamp(x,0,1);return x*x*(3-2*x);};
function box(key,size,position,material='concrete',extra={}){return {key,size,position,rotation:[0,0,0],material,solid:false,walkable:false,bornAt:0,expiresAt:null,...extra,projectable:true};}
function makeRules(seed){return {
 schema:'codeworld.world-rules.v1',version:WORLD_VERSION,worldId:`production-${String(seed)}`,worldFamily:`production-${String(seed)}`,seed,assetVersion:ASSET_VERSION,
 intent:'Seeded compound white assets, ordinary linked-cabin sedans and observation-independent evolution.',
 coordinates:{unit:'meter',up:'+Y',forward:'-Z',handedness:'right',gridMeters:.01,extentMeters:2600},
 style:{default:'white',allowed:['white','semantic'],whiteAlbedo:'#e4e7e3',roughness:.92,metalness:0,transparent:false,castShadows:false,stateColorExceptions:['signal_red','signal_amber','signal_green'],artistDirection:'Re-render following the reference white-clay structure, preserving layout, object geometry, and temporal coherence while replacing white-clay surfaces with target materials and lighting.'},
 clock:{fps:24,constructionSecondsPerFloor:1.3,signalCycleSeconds:24,signalGreenSeconds:10,signalAmberSeconds:2},
 capture:{width:1280,height:704,fps:24,frameCount:124,near:.06,far:320,fov:58,passes:['rgb','semantic','depth','entity','surface','uv','uv-u','uv-v','normal']},
 budgets:{maxEntities:320,maxParts:10000,maxDrawCallsPerBeautyPass:64,maxTrianglesPerBeautyPass:220000,maxMaterialVariants:32},materials:structuredClone(MATERIALS),
 traveler:{walkSpeed:2.3,runSpeed:4.5,radius:.24,height:TRAVELER_SPEC.height,eyeHeight:1.60,stepHeight:.32,defaultPerspective:'first',vehicleSpeed:8,vehicleTurnRate:.8,interactionDistance:2.5,thirdPersonDistance:4.2,maxSlopeDegrees:40,driverFov:CAR_SPEC.driverFov,driverEyeHeight:CAR_SPEC.eye[1],jumpSpeed:4.1,gravity:9.81},
 registration:{address:['worldId','rulesVersion','entityKey','partKey','face'],faceOrder:FACES,backgroundId:0,minimumConfidence:.7,appearanceSpace:'part-local UV or heightfield XZ UV; rigid cabin coordinates linked to its owning car',allProjectable:true},
 authority:{concept:['provide_intent'],creator:['publish_versioned_rules'],executor:['spawn'],artist:['submit_observation'],traveler:['observe','walk','jump','switch_perspective','enter_vehicle','drive','exit_vehicle','toggle_door']}
 };}
function grassField(random){
 const width=620,depth=1300,nx=64,nz=128,heights=[];
 const relief=5.8+random()*5.2,scale=37+random()*24,phase=random()*Math.PI*2;
 const hills=Array.from({length:8},()=>({x:-230+random()*430,z:-500+random()*1000,r:55+random()*95,a:.2+random()*.8}));
 // Three seed-shaped foreground hills guarantee useful rolling ground near accepted walking views.
 hills.push({x:-15+12*Math.sin(phase),z:-55,r:28+scale*.18,a:.85},{x:42,z:15,r:33+scale*.08,a:.65},{x:-55,z:52,r:26+scale*.07,a:.6});
 for(let iz=0;iz<=nz;iz++)for(let ix=0;ix<=nx;ix++){
  const x=(ix/nx-.5)*width,z=(iz/nz-.5)*depth,worldX=x-260;
  const edge=smooth(Math.min(width/2-Math.abs(x),depth/2-Math.abs(z))/40);
  const cityClear=smooth((-worldX-50)/70);
  let h=.14+relief*(.10+.09*Math.sin(x/scale+phase)*Math.cos(z/(scale*1.3)+phase));
  for(const q of hills)h+=relief*q.a*Math.exp(-((x-q.x)**2+(z-q.z)**2)/q.r**2);
  heights.push(.04+(h-.04)*edge*cityClear);
 }
 return {field:{width,depth,nx,nz,heights},relief,scale,phase};
}

export function buildWorld(seed=0,{demo:includeDemo=false}={}){
 assert(['number','string'].includes(typeof seed)&&String(seed).length<80,'Invalid world seed');
 const random=seededRandom(seed),rules=makeRules(seed),entities=[],parts=[],terrains=[];
 const environments=[{id:'earth',label:'Earth',gravity:9.81,bounds:{min:[-2100,-1000,-2100],max:[2100,10000,2100]},sky:'#dfe6e6'}];
 let demo=null;
 if(includeDemo){rules.worldId+='-earth-moon-demo';rules.worldFamily=rules.worldId;rules.budgets.maxParts=11000;rules.coordinates.extentMeters=6000;}
 const add=(key,type,position,pieces,options={})=>{
  const entity={key,type,category:type,semantic:type,position:[...position],yaw:0,params:{},behavior:{kind:'static'},...options};
  entities.push(entity);
  for(const p of pieces)parts.push({...p,key:`${key}/${p.key}`,entityKey:key,category:p.category??type,semantic:p.semantic??p.material,space:p.space??'exterior',projectable:true});
  return entity;
 };
 add('terrain/base','terrain',[0,0,0],[box('ground',[4000,.1,4000],[0,-.05,0],'earth',{walkable:true,artificialBoundary:true})]);
 terrains.push({key:'terrain/base',position:[0,0,0],yaw:0,field:{width:4000,depth:4000,nx:1,nz:1,heights:[0,0,0,0]}});
 const meadow=grassField(random),meadowPos=[-260,0,0];
 add('terrain/grassland','terrain',meadowPos,[box('ground',[1,1,1],[0,0,0],'grass',{heightfield:meadow.field,walkable:true})],{params:{relief:meadow.relief,hillScale:meadow.scale,phase:meadow.phase}});
 terrains.push({key:'terrain/grassland',position:meadowPos,yaw:0,field:meadow.field});
 add('terrain/beach','terrain',[370,0,0],[box('sand',[270,.16,2200],[0,0,0],'sand',{walkable:true,artificialBoundary:true})]);
 terrains.push({key:'terrain/beach',position:[370,0,0],yaw:0,field:{width:270,depth:2200,nx:1,nz:1,heights:[.08,.08,.08,.08]}});
 add('water/sea','water',[1070,.12,0],[box('sea',[1370,.06,3000],[0,0,0],'water',{artificialBoundary:true})],{semantic:'ocean',params:{waterLevel:.12}});
 const ground=(x,z)=>Math.max(...terrains.map(t=>sampleTerrain(t,x,z)?.height??-Infinity));
 // Select a real valley facing a higher nearby ridge, rather than placing the camera on a flat-looking crest.
 let grassView=null;
 for(let x=-310;x<=-220;x+=10)for(let z=-20;z<=80;z+=10)for(const yaw of [-Math.PI/4,0,Math.PI/4]){
  const y=ground(x,z),distance=35,tx=x-Math.sin(yaw)*distance,tz=z-Math.cos(yaw)*distance,ty=ground(tx,tz);
  const behind=ground(x+Math.sin(yaw)*5,z+Math.cos(yaw)*5);
  const sample=sampleTerrain(terrains[1],x,z);
  if(sample.normal[1]<Math.cos(22*Math.PI/180)||behind>y+1.0)continue;
  const score=ty-y;
  if(!grassView||score>grassView.score)grassView={spawn:[x,y,z],yaw,target:[tx,ty,tz],score};
 }
 assert(grassView,'No safe rolling grassland viewpoint');
 const rigPositions=new Map();
 for(const joint of createTravelerRig()){
  const parent=joint.rig.parentKey?rigPositions.get(joint.rig.parentKey):[-9.3,.24,0];
  assert(parent,`Missing rig parent ${joint.rig.parentKey}`);
  const position=parent.map((v,i)=>v+joint.rig.offset[i]);rigPositions.set(joint.key,position);
  add(joint.key,joint.rig.joint==='root'?'person':'person_joint',position,joint.parts,{rotation:[0,0,0],rig:joint.rig,params:{height:TRAVELER_SPEC.height},category:'person',semantic:'traveler',selfCollider:false});
 }
 const road=[];
 road.push(box('carriageway',[10,.08,1500],[0,.08,0],'asphalt',{walkable:true}));
 for(let side of [-1,1]){
  road.push(box(`parking-bay-${side}`,[2.8,.08,1500],[side*6.4,.08,0],'asphalt',{walkable:true}));
  road.push(box(`sidewalk-${side}`,[3,.22,1500],[side*9.3,.13,0],'pavement',{walkable:true}));
  road.push(box(`curb-${side}`,[.18,.27,1500],[side*7.86,.145,0],'concrete',{walkable:true}));
 }
 for(let i=0;i<120;i++)road.push(box(`center-mark-${i}`,[.10,.008,3.1],[0,.126,-600+i*10],'marking'));
 // Short coplanar stripe segments avoid near-plane clipping artifacts from 1500m thin boxes.
 for(let side of [-1,1])for(let segment=0;segment<30;segment++)road.push(box(`edge-mark-${side}-${segment}`,[.08,.01,50],[side*4.4,.127,-725+segment*50],'marking'));
 add('road/main','road',[0,0,0],road,{params:{width:10,length:1500},semantic:'city road with sidewalks and lane markings'});
 const streetOffset=random()*9;
 for(let row=0;row<8;row++)for(let side of [-1,1]){
  const width=7+random()*5,depth=8+random()*5,floors=2+Math.floor(random()*5),z=-145+row*27+streetOffset+(random()-.5)*5;
  const x=side*(14+width/2+random()*3);
  add(`building/block-${side<0?'w':'e'}-${row}`,'building',[x,ground(x,z),z],createBuildingParts({width,depth,floors,variant:Math.floor(random()*3)}),{params:{width,depth,floors,floorHeight:3.05},yaw:side<0?-Math.PI/2:Math.PI/2,semantic:'multi-storey urban building'});
 }
 for(let i=0;i<18;i++){
  const side=i%2?-1:1,z=-130+Math.floor(i/2)*29;
  add(`street/lamp-${i}`,'streetlight',[side*10.3,.24,z],createStreetProps({kind:'lamp'}),{yaw:side>0?Math.PI:0});
 }
 for(let i=0;i<6;i++)add(`street/bench-${i}`,'bench',[(i%2?-1:1)*10.2,.05,-75+i*28],createStreetProps({kind:'bench'}),{yaw:Math.PI/2});
 for(let i=0;i<8;i++)add(`street/planter-${i}`,'planter',[(i%2?-1:1)*8.8,.04,-103+i*27],createStreetProps({kind:'planter'}));
 const trafficSpeed=3+seededRandom(`${seed}:traffic-speed`)()*3.5;
 for(let i=1;i<=8;i++){
  const parked=i<3,x=parked?(i===1?6.3:-6.3):(i%2?2.35:-2.35),z=i===1?18:i===2?39:-125+i*24;
  const yaw=i%2?0:Math.PI,key=`car/C${i}`,carVariant=Math.floor(random()*3);
  add(key,'vehicle',[x,.13,z],createCarParts({variant:carVariant,material:i%2?'vehicle_blue':'vehicle_clay'}),{
   params:{...CAR_SPEC,speed:trafficSpeed,bodyVariant:carVariant},yaw,semantic:'ordinary passenger sedan',asset:'sedan',
   behavior:parked?{kind:'static'}:{kind:'traffic',direction:i%2?-1:1,minZ:-600,maxZ:600},
   cabin:{spaceId:`cabin:${key}`,linkedEntity:key,fov:CAR_SPEC.driverFov,eye:[...CAR_SPEC.eye],entry:[...CAR_SPEC.entry],exit:[...CAR_SPEC.entry],forward:[...CAR_SPEC.front],bounds:{min:[-.76,.46,-1.0],max:[.76,1.36,1.5]},interiorRecipe:'sedan-cabin-v1'},
   collision:{kind:'box',size:[1.90,1.5,4.55],center:[0,.75,0]}
  });
 }
 // Vegetation is genuinely regenerated by the world seed, with a navigable clear band near each spawn.
 for(let i=0;i<48;i++){
  let x=-365+random()*290,z=-125+random()*280;
  if(Math.hypot(x-grassView.spawn[0],z-grassView.spawn[2])<12)x-=25;
  const h=4.3+random()*4.7,r=1.15+random()*1.1,variant=['oak','pine','willow'][Math.floor(random()*3)];
  add(`tree/meadow-${i}`,'tree',[x,ground(x,z),z],createTreeParts({height:h,radius:r,variant,random}),{yaw:random()*Math.PI*2,params:{height:h,radius:r,variant},semantic:`${variant} tree`});
 }
 for(let i=0;i<16;i++){
  const side=i%2?-1:1,x=side*(9.9+random()),z=-138+Math.floor(i/2)*32;
  add(`tree/street-${i}`,'tree',[x,ground(x,z),z],createTreeParts({height:4.8+random()*1.5,radius:1.2+random()*.3,variant:'oak',random}),{params:{variant:'oak'},semantic:'street tree'});
 }
 const grass=[];
 for(let i=0;i<100;i++){
  const x=grassView.spawn[0]+(random()-.5)*100,z=grassView.spawn[2]-20+(random()-.5)*120,y=ground(x,z);
  for(let j=0;j<3;j++)grass.push(box(`tuft-${i}-${j}`,[.035,.3+random()*.24,.12],[x+(j-1)*.09,y+.18,z],'grass',{rotation:[0,random()*Math.PI,0]}));
 }
 add('vegetation/grass','vegetation',[0,0,0],grass,{semantic:'grass tufts'});
 for(let i=0;i<12;i++){
  const x=287+random()*45,z=-120+random()*250;
  add(`tree/coast-${i}`,'tree',[x,ground(x,z),z],createTreeParts({height:3.8+random()*2.0,radius:1.2+random()*.7,variant:'willow',random}),{params:{variant:'willow'},semantic:'coastal tree'});
 }
 const coastal=[];
 for(let i=0;i<14;i++){const x=369+random()*13;let z=-90+random()*195;if(Math.hypot(x-374,z-8)<7)z+=16;coastal.push(box(`rock-${i}`,[1.0+random()*2,.35+random()*.8,1+random()*1.5],[x,.20,z],'stone',{rotation:[random()*.15,random()*Math.PI,random()*.15],solid:true}));}
 for(let i=0;i<60;i++)coastal.push(box(`boardwalk-${i}`,[2.7,.15,.44],[326,.14,-15+i*.5],'wood',{walkable:true}));
 add('shore/coast','shore',[0,0,0],coastal,{semantic:'sand, coastal rocks and timber boardwalk'});
 const roomWidth=10+random()*5,roomDepth=10+random()*5,roomPos=[0,.05,125];
 add('room/main','room',roomPos,createRoomParts({width:roomWidth,depth:roomDepth,variant:Math.floor(random()*6),random}),{params:{width:roomWidth,depth:roomDepth,height:3.4,doorWidth:1.5},semantic:'procedurally arranged living room, study, bedroom or library'});
 add('door/room-entry','door',[-.73,.21,125+roomDepth/2], [box('panel',[1.44,2.31,.065],[.72,1.155,0],'wood',{solid:true}),box('handle',[.10,.036,.11],[1.29,1.12,-.072],'metal')],{
  behavior:{kind:'hinged_door'},params:{closedYaw:0,openYaw:-Math.PI/2,width:1.44,height:2.31,hinge:'left'},semantic:'hinged room door',interaction:{kind:'toggle_door',radius:2.3}
 });
 const constructionFloors=5+Math.floor(random()*3);
 add('building/construction','building',[55,0,-25],createBuildingParts({width:11,depth:12,floors:constructionFloors,construction:true,interval:1.1}),{params:{width:11,depth:12,floors:constructionFloors,floorHeight:3.05},behavior:{kind:'construction',initialFloors:1,startSeconds:0,secondsPerFloor:1.1},semantic:'building under construction'});
 const pool=[],poolWidth=6+random()*5,poolDepth=4.5+random()*4,poolArea=(poolWidth-.22)*(poolDepth-.22);
 pool.push(box('bottom',[poolWidth,.18,poolDepth],[0,.09,0],'pavement',{walkable:true}));
 for(let side of [-1,1]){pool.push(box(`wall-x-${side}`,[.2,1.12,poolDepth+.3],[side*poolWidth/2,.56,0],'concrete',{solid:true}));pool.push(box(`wall-z-${side}`,[poolWidth+.2,1.12,.2],[0,.56,side*poolDepth/2],'concrete',{solid:true}));}
 add('pool/basin','pool',[70,0,105],pool,{semantic:'rectangular filling pool'});
 add('water/pool','water',[70,.22,105],[box('surface',[poolWidth-.22,.035,poolDepth-.22],[0,0,0],'water')],{
  behavior:{kind:'water_level',startSeconds:0,initialLevel:.22,maxLevel:1.04,area:poolArea,flowRate:poolArea*.12},params:{area:poolArea},semantic:'rising pool water',evolution:{kind:'constant_inflow',units:'m,m3/s',maxLevel:1.04}
 });
 add('pool/faucet','faucet',[70,0,105-poolDepth/2-.2],[box('post',[.12,1.42,.12],[0,.71,0],'metal',{solid:true}),box('spout',[.13,.13,.9],[0,1.40,.39],'metal'),box('stream',[.065,1.2,.065],[0,.81,.79],'water')],{semantic:'running water faucet'});
 // Optional isolated demo geometry is never silently added to production dataset worlds.
 if(includeDemo){
  demo={earthPad:[90,0,25],moonPad:[5000,0,0],rocketKey:'rocket/R1',version:'earth-moon-local-environments-v1',environmentModel:'local-patches-not-planets'};
  environments.push({id:'moon',label:'Moon',gravity:1.62,bounds:{min:[4500,-1000,-500],max:[5500,10000,500]},sky:'#11151e'});
  add('demo/earth-pad','landing_pad',[90,0,25],[box('apron',[13,.10,13],[0,-.01,0],'concrete',{walkable:true}),box('mark-a',[.16,.012,7],[0,.046,0],'marking'),box('mark-b',[7,.012,.16],[0,.046,0],'marking')],{semantic:'rocket launch and landing pad'});
  add('demo/launch-control','building',[89,0,-13],createBuildingParts({width:12,depth:8,floors:1,variant:1}),{params:{width:12,depth:8,floors:1,floorHeight:3.05},semantic:'launch site control building'});
  const launchRandom=seededRandom(`${seed}:launch-trees`);
  for(const [i,position] of [[0,[73,0,3]],[1,[108,0,-6]],[2,[75,0,-24]],[3,[106,0,10]]])add(`demo/launch-tree-${i}`,'tree',position,createTreeParts({height:5.2+i*.27,radius:1.5,variant:'pine',random:launchRandom}),{params:{height:5.2+i*.27,radius:1.5,variant:'pine'},semantic:'launch site tree'});
  add('rocket/R1','rocket',demo.earthPad,createRocketParts(),{params:{...ROCKET_SPEC,speed:0},asset:'passenger-rocket',semantic:'rocket with a windowed passenger cabin',
   cabin:{spaceId:'cabin:rocket/R1',linkedEntity:'rocket/R1',fov:65,eye:[...ROCKET_SPEC.eye],entry:[...ROCKET_SPEC.entry],exit:[...ROCKET_SPEC.entry],forward:[...ROCKET_SPEC.front],bounds:{min:[-1.03,3.31,-1.0],max:[1.03,5.34,1.05]},interiorRecipe:'rocket-cabin-v1'},
   collision:{kind:'box',size:[2.7,7.2,2.7],center:[0,3.6,0]}});
  const moonRandom=seededRandom(`${seed}:moon`),width=800,depth=800,nx=96,nz=96,heights=[];
  const craters=[{x:-28,z:-42,r:20,d:3.2},{x:44,z:-29,r:23,d:4},{x:-62,z:25,r:28,d:3.5},{x:16,z:-103,r:35,d:4.5},{x:86,z:73,r:32,d:4},...Array.from({length:14},()=>({x:(moonRandom()-.5)*580,z:(moonRandom()-.5)*580,r:15+moonRandom()*28,d:2+moonRandom()*4}))];
  for(let iz=0;iz<=nz;iz++)for(let ix=0;ix<=nx;ix++){
   const x=(ix/nx-.5)*width,z=(iz/nz-.5)*depth;let h=.55*Math.sin(x/39)*Math.cos(z/47);
   for(const c of craters){const rr=Math.hypot(x-c.x,z-c.z)/c.r;h+=-c.d*Math.exp(-rr*rr*2.2)+c.d*.43*Math.exp(-(((rr-1.0)/.19)**2));}
   h*=smooth((Math.hypot(x,z)-12)/9);heights.push(h);
  }
  const field={width,depth,nx,nz,heights};
  add('terrain/moon','terrain',[5000,0,0],[box('surface',[1,1,1],[0,0,0],'stone',{heightfield:field,walkable:true})],{semantic:'lunar cratered ground',params:{craters:craters.length,environment:'moon'}});
  terrains.push({key:'terrain/moon',position:[5000,0,0],yaw:0,field});
  const moonTerrain=terrains.at(-1),rocks=[];
  for(let i=0;i<32;i++){
   let x=(moonRandom()-.5)*160,z=(moonRandom()-.5)*150;if(Math.hypot(x,z)<11)x+=18;
   const y=sampleTerrain(moonTerrain,5000+x,z).height,s=.5+moonRandom()*1.6;
   rocks.push(box(`rock-${i}`,[s,.55*s,s*.81],[x,y+.26*s,z],'stone',{solid:true,rotation:[moonRandom()*.2,moonRandom()*3.14,moonRandom()*.15]}));
   if(i%4===0)rocks.push(box(`rock-${i}-shard`,[s*.51,s*.41,s*.6],[x+s*.4,y+s*.25,z+.25],'concrete',{rotation:[.2,i,.1],solid:true}));
  }
  add('moon/rocks','rock',[5000,0,0],rocks,{semantic:'lunar rocks'});
  add('demo/moon-pad','landing_pad',[5000,0,0],[box('pad',[10,.09,10],[0,-.001,0],'metal',{walkable:true}),box('mark-a',[.14,.012,5.5],[0,.05,0],'marking'),box('mark-b',[5.5,.012,.14],[0,.05,0],'marking')],{semantic:'lunar landing pad'});
 }
 // Assign deterministic 24-bit encoding addresses, resolving rather than silently accepting collisions.
 const usedEntities=new Set(),usedBases=new Set(),entityIds=new Map(),partKeys=new Set();
 for(const e of entities){assert(!entityIds.has(e.key),`Duplicate entity ${e.key}`);let id=hash32(`entity:${e.key}`)%0xffffff+1;while(usedEntities.has(id))id=id%0xffffff+1;usedEntities.add(id);entityIds.set(e.key,id);e.entityId=id;}
 for(const p of parts){
  assert(!partKeys.has(p.key),`Duplicate part ${p.key}`);partKeys.add(p.key);
  let slot=hash32(`surface:${p.key}`)%Math.floor(0xffffff/6);while(usedBases.has(slot))slot=(slot+1)%Math.floor(0xffffff/6);usedBases.add(slot);
  p.entityId=entityIds.get(p.entityKey);p.surfaceBase=slot*6+1;
  if(p.windowProfile)for(const edge of ['lower','upper']){const bounds=p.windowProfile[edge];assert(Array.isArray(bounds)&&bounds.length===2&&bounds.every(Number.isFinite)&&bounds[0]>=-.5&&bounds[1]<=.5&&bounds[0]<bounds[1],`Invalid window profile ${p.key}`);}
  if(p.shape){assert(['ellipsoid','tapered_ellipsoid'].includes(p.shape.kind)&&p.shape.segments===4,`Invalid body shape ${p.key}`);assert(Number.isFinite(p.shape.exponent??2)&&(p.shape.exponent??2)>=1&&(p.shape.exponent??2)<=8,`Invalid body exponent ${p.key}`);if(p.shape.kind==='tapered_ellipsoid')for(const edge of ['lowerScale','upperScale'])assert(Array.isArray(p.shape[edge])&&p.shape[edge].length===2&&p.shape[edge].every(v=>Number.isFinite(v)&&v>0&&v<=1),`Invalid body taper ${p.key}`);}
  p.geometryToken=`g-${hash32(JSON.stringify([ASSET_VERSION,p.key,p.size,p.position,p.rotation,p.heightfield??null,...(p.windowProfile?[{windowProfile:p.windowProfile}]:[]),...(p.shape?[{shape:p.shape}]:[])])).toString(16)}`;
 }
 const car1=entities.find(e=>e.key==='car/C1');
 const zones=[
  {key:'city',label:'City Street',spawn:[-9.3,.24,0],yaw:0,overview:[32,28,38],target:[0,5,-20],categories:['road','building','vehicle','tree','streetlight']},
  {key:'grassland',label:'Rolling Meadow',spawn:grassView.spawn,yaw:grassView.yaw,overview:[grassView.spawn[0]+24,grassView.spawn[1]+22,grassView.spawn[2]+27],target:grassView.target,categories:['terrain','tree','vegetation']},
  {key:'beach',label:'Sandy Beach',spawn:[343+random()*12,.08,-14+random()*35],yaw:.55+random()*.95,overview:[335+random()*12,7+random()*12,20+random()*24],target:[315+random()*25,1,-25+random()*30],categories:['shore','water','tree']},
  {key:'interior',label:'Living Space',spawn:[(random()-.5)*1.8,.21,125+roomDepth/2-2.2],yaw:(random()-.5)*.45,overview:[(random()-.5)*3,2.2+random()*.7,125+roomDepth/2-1.5],target:[(random()-.5)*roomWidth*.35,1.05,125-roomDepth*.23],categories:['room','door']},
  {key:'vehicle',label:'Sedan Cabin',spawn:[car1.position[0]-1.35,.13,car1.position[2]+.15],yaw:0,overview:[9,5,24],target:[6.3,1,12],vehicleKey:'car/C1',categories:['vehicle','road','building']},
  {key:'construction',label:'Construction Progress',spawn:[55,0,-3],yaw:0,overview:[79,31,5],target:[55,8,-25],categories:['building']},
  {key:'pool',label:'Filling Pool',spawn:[70,0,105+poolDepth/2+4],yaw:0,overview:[70+(random()<.5?-1:1)*(poolWidth/2+1+random()*3),3.5+random()*3,105+poolDepth/2+2+random()*3],target:[70,.7,105],categories:['pool','water','faucet']}
 ];
 if(includeDemo)zones.push({key:'earth',label:'Earth Launchpad',spawn:[94,0,31],yaw:0,overview:[105,11,42],target:[90,3,25],categories:['landing_pad','rocket'],environment:'earth'},{key:'rocket',label:'Rocket Cabin',spawn:[91.9,0,25.3],yaw:0,overview:[96,6,18],target:[90,4,25],vehicleKey:'rocket/R1',categories:['rocket'],environment:'earth'},{key:'moon',label:'Lunar Surface',spawn:[5006,0,5],yaw:0,overview:[5025,19,28],target:[4980,-1,-35],categories:['terrain','rock','landing_pad'],environment:'moon'});
 // Match production renderer tessellation: six box faces, preserving original IDs/UV.
 const triangles=parts.reduce((n,p)=>{
  if(p.heightfield)return n+p.heightfield.nx*p.heightfield.nz*2;
  const [nx,ny,nz]=p.shape?Array(3).fill(p.shape.segments):p.windowProfile?[1,1,1]:p.size.map(v=>Math.max(1,Math.ceil(v/50)));
  return n+4*(nx*ny+ny*nz+nz*nx);
 },0);
 assert(entities.length<=rules.budgets.maxEntities,'Entity budget exceeded');assert(parts.length<=rules.budgets.maxParts,'Part budget exceeded');assert(triangles<=rules.budgets.maxTrianglesPerBeautyPass,'Triangle budget exceeded');
 const scene={schema:'codeworld.executor-scene.v1',rulesVersion:WORLD_VERSION,title:'Procedural production world',zones,entities};
 return deepFreeze({rules,scene,zones,entities,parts,terrains,environments,demo,metadata:{seed,assetVersion:ASSET_VERSION,triangles,entityCount:entities.length,partCount:parts.length,carSpec:CAR_SPEC,travelerSpec:TRAVELER_SPEC,geometryDigest:hash32(JSON.stringify(parts.map(p=>[p.key,p.geometryToken,entities.find(e=>e.key===p.entityKey).position]))).toString(16),bounds:{min:[-2000,-10,-2000],max:[includeDemo?5400:2000,100,2000]},evolution:['traffic','construction','hinged_door','water_level']}});
}

export function snapshotAt(world,seconds,overrides={}){
 assert(Number.isFinite(seconds)&&seconds>=0&&seconds<=86400,'World time must be 0..86400 seconds');
 const frame=Math.floor(seconds*world.rules.clock.fps+1e-7),time=frame/world.rules.clock.fps;
 const states=world.entities.map(e=>{
  const position=[...e.position],b=e.behavior;let floors=null,waterLevel=null;
  if(b.kind==='traffic'){const span=b.maxZ-b.minZ;position[2]=b.minZ+((e.position[2]+b.direction*e.params.speed*time-b.minZ)%span+span)%span;}
  if(b.kind==='water_level'){waterLevel=Math.min(b.maxLevel,b.initialLevel+Math.max(0,time-b.startSeconds)*b.flowRate/b.area);position[1]=waterLevel;}
  if(b.kind==='construction')floors=Math.min(e.params.floors,b.initialFloors+Math.floor(Math.max(0,time-b.startSeconds)/(b.secondsPerFloor??world.rules.clock.constructionSecondsPerFloor)));
  const override=overrides.entities instanceof Map?overrides.entities.get(e.key):overrides.entities?.[e.key];
  const state={key:e.key,type:e.type,position,yaw:e.yaw,...(e.rotation?{rotation:[...e.rotation]}:{}),floors,signal:null,waterLevel,...(override??{})};
  assert(Array.isArray(state.position)&&state.position.length===3&&state.position.every(Number.isFinite)&&Number.isFinite(state.yaw),`Invalid entity override ${e.key}`);
  if(state.rotation)assert(Array.isArray(state.rotation)&&state.rotation.length===3&&state.rotation.every(Number.isFinite),`Invalid entity rotation ${e.key}`);
  return state;
 });
 return {frame,seconds:time,entities:states,visiblePartKeys:world.parts.filter(p=>p.bornAt<=time&&(p.expiresAt===null||time<p.expiresAt)).map(p=>p.key),hiddenEntities:[...(overrides.hiddenEntities??[])]};
}

export function surfaceManifest(world){return world.parts.flatMap(p=>FACES.map((face,i)=>({id:p.surfaceBase+i,entityKey:p.entityKey,partKey:p.key,face,geometryToken:p.geometryToken,appearanceSpace:p.heightfield?'heightfield_xz_uv':'part_local_face_uv',projectable:true,bornAt:p.bornAt,expiresAt:p.expiresAt,space:p.space,semantic:p.semantic})).filter(s=>!p.heightfield||s.face==='+y'));}
