import * as T from 'three';
import {hash32} from '../creator-world/lib/world.mjs';
import {PLANETS,SATELLITES,SUN,SEED,WORLD_ID,WALK_SPEED} from './config.mjs';
import {terrainGeometry,waterGeometry,TERRAIN_PALETTES,SURFACE_RELIEF,surfaceRadius,waterLevel} from './terrain.mjs';
import {forestLandscape,desertLandscape,iceLandscape,oceanLandscape,moonLandscape,volcanicLandscape,saltLandscape,mossLandscape} from './landscapes.mjs';
import {buildSatellites} from './satellites.mjs';
import {buildStarfield} from './starfield.mjs';
import {WHITE_PROFILE} from './white-profile.mjs';
const UP=new T.Vector3(0,1,0),v=a=>new T.Vector3(...a);
function random(seed){let n=seed>>>0;return()=>{n=(Math.imul(n,1664525)+1013904223)>>>0;return n/4294967296;};}

// Deterministic primitive geometry, with stable part + triangle addresses.
export class SolarBuilder {
  constructor(scene){this.scene=scene;this.materials=new Map();this.geometry=new Map();this.batches=new Map();this.parts=[];this.keys=new Set();this.colliders=[];this.walkables=[];this.context=new T.Matrix4();this.prefix='';}
  material(color,basic=false){const key=color+':'+basic;if(!this.materials.has(key))this.materials.set(key,basic?new T.MeshBasicMaterial({color}):new T.MeshStandardMaterial({color,roughness:.88}));return this.materials.get(key);}
  geom(kind){if(!this.geometry.has(kind))this.geometry.set(kind,kind==='sphere'?new T.SphereGeometry(1,64,40):kind==='rock'?new T.IcosahedronGeometry(1,0):kind==='cone'?new T.ConeGeometry(1,1,8):kind==='cylinder'?new T.CylinderGeometry(1,1,1,10):kind==='ring'?new T.TorusGeometry(1,.035,6,80):new T.BoxGeometry());return this.geometry.get(kind);}
  group(key,position,quaternion,fn){const old=this.context,prefix=this.prefix;this.context=old.clone().multiply(new T.Matrix4().compose(position,quaternion,new T.Vector3(1,1,1)));this.prefix+=key+'/';fn();this.context=old;this.prefix=prefix;}
  surface(planet,key,normal,fn){this.group(planet.id+'/'+key,v(planet.center).addScaledVector(normal,surfaceRadius(planet,normal)),new T.Quaternion().setFromUnitVectors(UP,normal),fn);}
  add(key,kind,color,position,scale,rotation=[0,0,0],basic=false){key=this.prefix+key;if(this.keys.has(key))throw Error('Duplicate part '+key);this.keys.add(key);const matrix=this.context.clone().multiply(new T.Matrix4().compose(v(position),new T.Quaternion().setFromEuler(new T.Euler(...rotation)),v(scale))),bucket=kind+'|'+color+'|'+basic;if(!this.batches.has(bucket))this.batches.set(bucket,{geometry:this.geom(kind),material:this.material(color,basic),items:[]});this.batches.get(bucket).items.push({key,matrix});this.parts.push({key,kind,color,matrix:matrix.toArray(),surfaceId:hash32(WORLD_ID+':'+key)});return matrix;}
  box(k,c,p,s,r){return this.add(k,'box',c,p,s,r);}
  beam(k,c,a,b,width=.12){const direction=v(b).sub(v(a)),q=new T.Quaternion().setFromUnitVectors(UP,direction.clone().normalize());return this.add(k,'cylinder',c,v(a).add(v(b)).multiplyScalar(.5).toArray(),[width,direction.length(),width],new T.Euler().setFromQuaternion(q).toArray().slice(0,3));}
  obstacle(planet,normal,radius,height){this.colliders.push({planet:planet.id,center:v(planet.center).addScaledVector(normal,surfaceRadius(planet,normal)+height/2).toArray(),radius,height});}
  flush(){for(const [key,b] of this.batches){const mesh=new T.InstancedMesh(b.geometry,b.material,b.items.length);mesh.name=key;for(let i=0;i<b.items.length;i++)mesh.setMatrixAt(i,b.items[i].matrix);mesh.computeBoundingSphere();this.scene.add(mesh);b.mesh=mesh;}this.scene.updateMatrixWorld(true);}
  manifest(){return {schema:'mainworld3.addressed-surfaces.v1',worldId:WORLD_ID,rules:{worldId:WORLD_ID,style:{whiteProfile:{...WHITE_PROFILE,fog:null}}},designVersion:'smooth-autopilot-v10',surfaceRelief:SURFACE_RELIEF,seed:SEED,planets:PLANETS,satellites:SATELLITES,distantBodies:this.distantBodies??[],walkSpeed:WALK_SPEED,parts:this.parts,colliders:this.colliders,walkables:this.walkables,addressing:'stable part key + triangle index + barycentric coordinates',geometryDigest:hash32(JSON.stringify(this.parts)).toString(16)};}
}

function pine(b,key,size){
  b.add(key+'/trunk','cylinder','#6a4c36',[0,2*size,0],[.15*size,4*size,.15*size]);
  for(let i=0;i<5;i++)b.add(key+'/needles'+i,'cone',i%2?'#35564e':'#29483f',[0,(2.2+i*.66)*size,0],[(1.45-i*.23)*size,2.05*size,(1.45-i*.23)*size]);
  for(let i=0;i<5;i++){const a=i*2.4;b.beam(key+'/root'+i,'#775943',[0,.25,0],[Math.cos(a)*size,.08,Math.sin(a)*size],.1*size);}
}
function camp(b,p){
  const normal=new T.Vector3(0,1,0);b.surface(p,'camp',normal,()=>{
    for(let i=0;i<12;i++){const a=i*Math.PI/6;b.add('fire-stone'+i,'rock','#90917e',[Math.cos(a)*.93,.18,Math.sin(a)*.93],[.3,.22,.25]);}
    for(let i=0;i<3;i++){const a=i*Math.PI/3;b.beam('fire-log'+i,'#614631',[-Math.cos(a)*.65,.22,-Math.sin(a)*.65],[Math.cos(a)*.65,.26,Math.sin(a)*.65],.14);}
    for(const side of [-1,1])b.box('bench'+side,'#987851',[side*2.6,.5,.7],[.65,.22,2.5]);
    b.add('tent','cone','#d5a269',[-3.8,1.1,-3.5],[1.8,2.3,1.8],[0,.4,0]);
    b.box('tent-door','#253b35',[-3.8,.65,-2.39],[.7,1.3,.035]);
    b.box('supply-crate','#9d7b50',[3.1,.4,-2],[.8,.8,.8]);
    b.beam('sign-post','#765c42',[1.9,0,3],[1.9,1.8,3],.07);b.box('sign','#d9ba7e',[1.9,1.55,3],[1.15,.5,.1],[0,-.3,0]);
    b.beam('telescope-tripod-a','#c4b88d',[-3,0,2.5],[-3,1.1,2],.06);b.beam('telescope-tripod-b','#c4b88d',[-3.5,0,1.6],[-3,1.1,2],.06);b.beam('telescope-tripod-c','#c4b88d',[-2.5,0,1.6],[-3,1.1,2],.06);b.beam('telescope','#7aa1a4',[-3,1.1,2.2],[-3,1.7,1.1],.2);
  });
}
function beacon(b,p){b.surface(p,'beacon',UP,()=>{
  b.add('plinth','cylinder',p.accent,[0,.2,0],[1.7,.4,1.7]);
  for(const side of [-1,1]){b.box('pillar'+side,p.accent,[side*1.1,1.8,0],[.38,3.2,.45]);b.box('brace'+side,p.color,[side*1.1,2.5,.2],[.6,.22,.65]);}
  b.box('lintel',p.accent,[0,3.4,0],[2.8,.45,.7]);b.add('signal','rock','#b6dfe0',[0,2.3,0],[.34,.62,.34]);
});}

export function buildSolarSystem(scene){
  const b=new SolarBuilder(scene),rnd=random(SEED);
  const direct=(key,geometry,material,position,quaternion=new T.Quaternion())=>{
    const mesh=new T.Mesh(geometry,material);mesh.name=key;mesh.position.copy(position);mesh.quaternion.copy(quaternion);scene.add(mesh);mesh.updateMatrix();b.parts.push({key,kind:'authored-mesh',matrix:mesh.matrix.toArray(),surfaceId:hash32(WORLD_ID+':'+key)});return mesh;
  };
  for(const p of PLANETS){
    direct(p.id+'/sculpted-terrain',terrainGeometry(p),TERRAIN_PALETTES[p.kind].map(color=>b.material(color)),v(p.center));
    const water=waterLevel(p);
    if(Number.isFinite(water)){
      const mat=b.material(p.kind==='ice'?'#427e96':p.kind==='forest'?'#315e6c':'#347c87');mat.roughness=.72;mat.metalness=0;
      direct(p.id+'/water',waterGeometry(p),mat,v(p.center));
    }
    if(p.kind==='forest'){camp(b,p);forestLandscape(b,p);}
    if(p.kind==='desert')desertLandscape(b,p);
    if(p.kind==='ice')iceLandscape(b,p);
    if(p.kind==='moon')moonLandscape(b,p);
    if(p.kind==='volcanic')volcanicLandscape(b,p);
    if(p.kind==='salt')saltLandscape(b,p);
    if(p.kind==='moss')mossLandscape(b,p);
    if(p.kind==='giant'){
      oceanLandscape(b,p);
      const tilt=new T.Quaternion().setFromEuler(new T.Euler(-Math.PI/2+.3,0,.4));
      for(let i=0;i<8;i++){
        const inner=p.radius*1.38+i*1.23+(i>4?1.1:0),mat=b.material(['#827f6e','#b3ad8d','#d0c9a5','#a8a68d'][i%4]);mat.side=T.DoubleSide;
        direct('giant/rings/band'+i,new T.RingGeometry(inner,inner+1.08,192,1),mat,v(p.center),tilt);
      }
    }
  }
  const distantBodies=[];
  for(let i=0;i<22;i++){
    const y=1-2*(i+.5)/22,a=i*2.3999632297+.8,normal=new T.Vector3(Math.cos(a)*Math.sqrt(1-y*y),y,Math.sin(a)*Math.sqrt(1-y*y)),center=normal.multiplyScalar(2450+(i%5)*175),radius=22+(i%6)*7,key='sky/outer-world-'+i;
    const colors=['#b0b9aa','#b98c6b','#81a6b1','#a6a3c1','#d4c5a0'],color=colors[i%5];
    direct(key+'/body',new T.SphereGeometry(radius,40,24),b.material(color),center);
    if(i%3===0){const ring=b.material('#b9b29a');ring.side=T.DoubleSide;direct(key+'/ring',new T.RingGeometry(radius*1.45,radius*1.9,64),ring,center,new T.Quaternion().setFromEuler(new T.Euler(1.05,.4*i,.3)));}
    else if(i%3===1){
      for(let j=0;j<3;j++)direct(key+'/cloud-band-'+j,new T.SphereGeometry(radius+.02,40,12,0,Math.PI*2,.54+j*.54,.14),b.material(j%2?'#d4bb9a':'#947a6a'),center);
    }else{
      for(let j=0;j<3;j++){const n=new T.Vector3(Math.sin(j*2.1)*.6,.3,Math.cos(j*2.1)).normalize();direct(key+'/basin-'+j,new T.CircleGeometry(radius*(.12+j*.025),24),b.material('#7c9095'),center.clone().addScaledVector(n,radius+.08),new T.Quaternion().setFromUnitVectors(new T.Vector3(0,0,1),n));}
    }
    distantBodies.push({key,center:center.toArray(),radius,kind:i%3===0?'ringed':i%3===1?'banded':'moon',reachable:false});
  }
  b.distantBodies=distantBodies;
  b.add('sun','sphere','#ffcc7e',SUN.center,[SUN.radius,SUN.radius,SUN.radius],[0,0,0],true);
  b.flush();
  const satellites=buildSatellites(scene,b);
  const starfield=buildStarfield(scene),stars=starfield.root;
  const fire=new T.Group();fire.name='camp/flame';fire.position.set(0,surfaceRadius(PLANETS[0],UP)+.5,0);scene.add(fire);
  for(let i=0;i<4;i++){const flame=new T.Mesh(new T.ConeGeometry(.3-i*.04,1.1+i*.15,5),b.material(i%2?'#ffe2a0':'#ec8d3e',true));flame.position.set((i-1.5)*.16,.15,0);flame.rotation.z=(i-1.5)*.17;flame.name='tongue'+i;fire.add(flame);}
  const fireLight=new T.PointLight('#ffb461',24,14,2);fireLight.position.set(0,surfaceRadius(PLANETS[0],UP)+1.5,0);scene.add(fireLight);
  return {builder:b,stars,starfield,fire,fireLight,satellites};
}

export function buildShip(scene,b){
  const root=new T.Group();root.name='ship';scene.add(root);
  function mesh(name,geo,color,pos,rot=[0,0,0]){const m=new T.Mesh(geo,b.material(color));m.name=name;m.position.set(...pos);m.rotation.set(...rot);root.add(m);return m;}
  // The cabin belly has a real opening: no hidden hull or floor beneath it.
  for(const side of [-1,1]){
    mesh('side-hull'+side,new T.BoxGeometry(.34,.7,2.65),'#b6a378',[side*1.38,-.43,-.13]);
    mesh('lower-longeron'+side,new T.BoxGeometry(.13,.13,2.8),'#897a5e',[side*.94,-.23,-.2]);
  }
  mesh('aft-bulkhead',new T.BoxGeometry(2.9,.7,.3),'#b6a378',[0,-.43,1.2]);
  mesh('aft-tank',new T.CylinderGeometry(.8,.8,1.9,10),'#8b9c94',[0,.4,1.45],[Math.PI/2,0,0]);
  const floorWindow={minX:-.91,maxX:.91,minZ:-1.28,maxZ:.68,y:-.15};
  for(const side of [-1,1])mesh('floor-side'+side,new T.BoxGeometry(.5,.14,2.8),'#76684e',[side*1.16,-.15,-.3]);
  mesh('floor-front',new T.BoxGeometry(2.8,.14,.3),'#76684e',[0,-.15,-1.44]);
  mesh('floor-rear',new T.BoxGeometry(2.8,.14,.48),'#76684e',[0,-.15,.93]);
  for(const side of [-1,1])mesh('window-edge'+side,new T.BoxGeometry(.055,.055,1.96),'#d1c39c',[side*.93,-.07,-.3]);
  for(const z of [-1.3,.7])mesh('window-cross-edge'+z,new T.BoxGeometry(1.9,.055,.055),'#d1c39c',[0,-.07,z]);
  mesh('seat-cushion',new T.BoxGeometry(.65,.18,.48),'#546b66',[0,.1,.93]);
  mesh('seat-back',new T.BoxGeometry(.7,1,.2),'#637d74',[0,.67,1.18],[.13,0,0]);
  mesh('seat-headrest',new T.BoxGeometry(.55,.26,.23),'#b4b393',[0,1.24,1.21]);
  mesh('instrument-console',new T.BoxGeometry(2.15,.38,.5),'#466265',[0,.36,-1.48],[.15,0,0]);
  const instrument=new T.Group();instrument.name='instrument-panel';instrument.position.set(0,.48,-1.12);instrument.rotation.x=-.16;root.add(instrument);
  const gauges=[];
  for(let i=0;i<3;i++){
    const dial=new T.Group();dial.name=['speed-dial','altitude-dial','heading-dial'][i];dial.position.x=-.59+i*.59;instrument.add(dial);
    const face=new T.Mesh(new T.CircleGeometry(.205,40),b.material('#163438'));face.name='face';dial.add(face);
    const bezel=new T.Mesh(new T.TorusGeometry(.214,.023,6,40),b.material('#c3b487'));bezel.name='bezel';dial.add(bezel);
    for(let j=0;j<12;j++){const a=j*Math.PI/6,tick=new T.Mesh(new T.BoxGeometry(.012,j%3===0?.045:.025,.012),b.material('#c7d9c5'));tick.name='tick'+j;tick.position.set(Math.sin(a)*.172,Math.cos(a)*.172,.012);tick.rotation.z=-a;dial.add(tick);}
    const needle=new T.Group();needle.name='needle';needle.position.z=.03;const pointer=new T.Mesh(new T.BoxGeometry(.018,.16,.014),b.material('#e7a65e'));pointer.position.y=.06;needle.add(pointer);dial.add(needle);gauges.push(needle);
    const hub=new T.Mesh(new T.CircleGeometry(.025,16),b.material('#d6c298'));hub.position.z=.045;hub.name='hub';dial.add(hub);
  }
  for(let i=0;i<6;i++){
    const base=new T.Mesh(new T.BoxGeometry(.12,.07,.08),b.material('#304f4f'));base.name='switch-base'+i;base.position.set(-.65+i*.26,-.28,-.01);instrument.add(base);
    const toggle=new T.Mesh(new T.CylinderGeometry(.012,.012,.075,6),b.material(i%2?'#b8c5b2':'#d4a773'));toggle.name='toggle'+i;toggle.position.set(-.65+i*.26,-.235,.015);toggle.rotation.x=.35;instrument.add(toggle);
  }
  for(const side of [-1,1]){
    mesh('side-console'+side,new T.BoxGeometry(.25,.35,.86),'#60756b',[side*1.03,.17,-.13]);
    mesh('stick-boot'+side,new T.SphereGeometry(.095,12,8),'#354c48',[side*.99,.38,-.2]);
    mesh('control-stick'+side,new T.CylinderGeometry(.024,.024,.23,8),'#b7b38c',[side*.99,.51,-.2],[-.15,0,side*.12]);
    mesh('control-grip'+side,new T.BoxGeometry(.1,.1,.12),'#c7b186',[side*.97,.66,-.2]);
    for(let j=0;j<4;j++)mesh('side-console-button'+side+'-'+j,new T.BoxGeometry(.08,.035,.065),j%2?'#b1bdaa':'#dc9c62',[side*1.02,.355,.05+j*.12]);
  }
  root.userData.gauges=gauges;root.userData.floorWindow=floorWindow;
  // Open glassless front: unobstructed first-person sight, opaque frames and real hull.
  for(const side of [-1,1]){
    mesh('window-post'+side,new T.BoxGeometry(.1,1.8,.1),'#c8bd96',[side*1.25,.8,-1.45],[0,0,side*.12]);
    mesh('rail'+side,new T.BoxGeometry(.075,.085,2.7),'#c8bd96',[side*1.38,1.5,-.2]);
    mesh('canopy-aft-post'+side,new T.BoxGeometry(.085,1.7,.085),'#a79e7d',[side*1.33,.72,1.13],[0,0,side*.09]);
    mesh('canopy-diagonal'+side,new T.BoxGeometry(.05,.055,2.1),'#b3b08d',[side*.82,1.7,-.18],[0,side*.38,0]);
    mesh('thruster'+side,new T.CylinderGeometry(.52,.42,1.8,10),'#65878a',[side*1.85,-.35,.65]);
    mesh('nozzle'+side,new T.CylinderGeometry(.38,.48,.35,10),'#343f3b',[side*1.85,-1.38,.65]);
    mesh('landing-strut'+side,new T.BoxGeometry(.15,1.6,.15),'#c1b083',[side*1.45,-1.45,.8],[0,0,side*.3]);
    mesh('landing-foot'+side,new T.BoxGeometry(.8,.16,1.1),'#8e7656',[side*1.7,-2.22,.8]);
  }
  mesh('front-foot',new T.BoxGeometry(.7,.16,.8),'#8e7656',[0,-2.22,-1.65]);
  mesh('front-strut',new T.BoxGeometry(.14,1.9,.14),'#c1b083',[0,-1.28,-1.65]);
  mesh('windshield-top',new T.BoxGeometry(2.5,.085,.085),'#c8bd96',[0,1.65,-1.45]);
  mesh('antenna',new T.CylinderGeometry(.045,.045,1.3,6),'#baad87',[0,2.25,1.4]);
  mesh('dish',new T.SphereGeometry(.4,16,8,0,Math.PI*2,0,Math.PI/2),'#c9c29f',[0,2.85,1.4],[.5,0,0]);
  return root;
}
