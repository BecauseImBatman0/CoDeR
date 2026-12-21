import * as T from 'three';
import {hash32} from '../creator-world/lib/world.mjs';

export const SEED=20260912;
export const ZONES=[
 {key:'river',name:'Silverhaven Bridge',subtitle:'Emerald water · Stone arch · Red-tiled banks',spawn:[-18,0,48],yaw:Math.PI/2},
 {key:'town',name:'Redtile Street',subtitle:'Half-timbered homes · Signs · Riverside lanes',spawn:[0,0,18],yaw:0},
 {key:'castle',name:'White Stag Keep',subtitle:'Gatehouse · Throne hall · Twin towers',spawn:[0,0,-64],yaw:0},
 {key:'cathedral',name:'Starvault Cathedral',subtitle:'High dome · Stained glass · Cloister & altar',spawn:[48,0,6],yaw:0},
 {key:'armory',name:'Bladeforge Market',subtitle:'Sword racks · Spears · Arquebuses · Dummies',spawn:[3,0,54],yaw:-Math.PI/2},
 {key:'stone-sword',name:'Oath Sword in the Stone',subtitle:'Draw the blade · Natural grip · Aim & interact',spawn:[6.81,.05,68.78],yaw:0,pitch:-.52},
 {key:'arcane',name:'Starlight Courtyard',subtitle:'Rune circle · Crystals · Arcane staff',spawn:[58,0,47],yaw:0},
 {key:'gate',name:'South Gate',subtitle:'Twin gate towers · Outer river · Distant peaks',spawn:[0,0,97],yaw:Math.PI},
 {key:'outer-river',name:'Dragonwatch Bridge',subtitle:'Cross the moat · Path to the outer hill',spawn:[0,.17,136.5],yaw:Math.PI},
 {key:'hill',name:'Dragonwatch Hill',subtitle:'Follow the ridge trail · Overlook Silverhaven',spawn:[0,0,151],yaw:Math.PI},
 {key:'cave',name:"Dragon's Lair",subtitle:'Summit cavern · Approach dragon & press E to mount',spawn:[10,26,194],yaw:2.4,pitch:.30},
];
export const PALETTE={stone:'#b5ad93',trim:'#d9cbae',plaster:'#e4d5b0',cream:'#eee0bf',peach:'#c8b494',wood:'#4a352a',oak:'#876146',roof:'#a94d2f',roofDark:'#733e30',slate:'#385967',iron:'#344344',steel:'#b7cad0',gold:'#cba152',grass:'#78895a',leaf:'#486740',leafLight:'#6d8044',water:'#438f9e',paving:'#bcaf91',dark:'#192e32',cloth:'#6e3240',blue:'#376777',skin:'#b68a6b',magic:'#82e5ee',glass:'#5c9baf',rock:'#777b73',rockLight:'#969589',path:'#a79a75'};
const v=a=>new T.Vector3(...a),TAU=Math.PI*2;
function rng(seed){let n=seed>>>0;return()=>{n=(Math.imul(n,1664525)+1013904223)>>>0;return n/4294967296;};}

// Surface colours stay semantic. Textures are small deterministic code-drawn
// material details, never a reference image substituted for world geometry.
function texture(kind){
 const c=document.createElement('canvas');c.width=c.height=256;const g=c.getContext('2d'),random=rng(hash32(kind));
 g.fillStyle='#dad5c9';g.fillRect(0,0,256,256);
 if(kind==='stone'||kind==='paving'){
  const h=kind==='paving'?32:64;
  for(let y=0;y<256;y+=h)for(let x=-64;x<256;x+=64){const xx=x+(y/h%2)*32,n=183+Math.floor(random()*50);g.fillStyle=`rgb(${n},${n-3},${n-10})`;g.fillRect(xx+1,y+1,62,h-2);g.strokeStyle='#eee9de';g.lineWidth=1;g.strokeRect(xx+3,y+3,57,h-7);}
 }else if(kind==='roof'){
  g.fillStyle='#bfae9f';g.fillRect(0,0,256,256);
  for(let y=0;y<256;y+=32)for(let x=-16;x<256;x+=32){const xx=x+(y/32%2)*16,n=150+Math.floor(random()*60);g.fillStyle=`rgb(${n+15},${n},${n-8})`;g.fillRect(xx+1,y,30,29);g.strokeStyle='#8a7565';g.beginPath();g.moveTo(xx+1,y+26);g.quadraticCurveTo(xx+16,y+35,xx+31,y+26);g.stroke();}
 }else if(kind==='wood'){
  for(let i=0;i<110;i++){const x=random()*256;g.strokeStyle=`rgba(55,36,20,${random()*.22})`;g.beginPath();g.moveTo(x,0);g.bezierCurveTo(x+12,80,x-9,170,x,256);g.stroke();}
 }else {for(let i=0;i<5000;i++){g.fillStyle=`rgba(70,65,45,${random()*.09})`;g.fillRect(random()*256,random()*256,2,2);}}
 const t=new T.CanvasTexture(c);t.wrapS=t.wrapT=T.RepeatWrapping;t.colorSpace=T.SRGBColorSpace;t.anisotropy=4;return t;
}

export class Builder{
 constructor(scene){this.scene=scene;this.context=new T.Matrix4();this.prefix='';this.parts=[];this.colliders=[];this.batches=new Map();this.geometry=new Map();this.materials=new Map();this.keys=new Set();this.landmarks=[];this.dynamic=[];this.counts={houses:0,swords:0,spears:0,arquebuses:0};this.textures=Object.fromEntries(['stone','paving','roof','wood','plaster'].map(k=>[k,texture(k)]));}
 material(key){if(!this.materials.has(key)){const map=['stone','trim'].includes(key)?this.textures.stone:key==='paving'?this.textures.paving:['roof','roofDark'].includes(key)?this.textures.roof:['wood','oak'].includes(key)?this.textures.wood:['plaster','cream','peach'].includes(key)?this.textures.plaster:null;const m=new T.MeshStandardMaterial({color:PALETTE[key]??key,map,roughness:['steel','gold'].includes(key)?.32:.87,metalness:['steel','iron','gold'].includes(key)?.55:0,emissive:key==='magic'?PALETTE.magic:0,emissiveIntensity:key==='magic'?1.2:0});
  if(map){m.onBeforeCompile=shader=>{shader.vertexShader=shader.vertexShader.replace('#include <uv_vertex>',`#include <uv_vertex>
  #if defined(USE_MAP) && defined(USE_INSTANCING)
   vec3 tileScale=vec3(length(instanceMatrix[0].xyz),length(instanceMatrix[1].xyz),length(instanceMatrix[2].xyz));
   vMapUv*=vec2(abs(normal.x)>.5?tileScale.z:tileScale.x,abs(normal.y)>.5?tileScale.z:tileScale.y)/2.0;
  #endif`);};m.customProgramCacheKey=()=> 'silverhaven-material-metres-v1';}
  this.materials.set(key,m);}return this.materials.get(key);}
 group(key,position,yaw,fn){const old=this.context,prefix=this.prefix;this.context=old.clone().multiply(new T.Matrix4().compose(v(position),new T.Quaternion().setFromAxisAngle(new T.Vector3(0,1,0),yaw),new T.Vector3(1,1,1)));this.prefix=prefix+key+'/';fn();this.context=old;this.prefix=prefix;}
 geom(kind){if(!this.geometry.has(kind))this.geometry.set(kind,kind==='box'?new T.BoxGeometry():kind==='cylinder'?new T.CylinderGeometry(1,1,1,12):kind==='cone'?new T.ConeGeometry(1,1,12):kind==='sphere'?new T.IcosahedronGeometry(1,1):kind==='crystal'?new T.OctahedronGeometry(1):kind==='dome'?new T.SphereGeometry(1,32,16,0,TAU,0,Math.PI/2):null);return this.geometry.get(kind);}
 add(key,kind,mat,pos,size,rot=[0,0,0],collision=null){
  key=this.prefix+key;if(this.keys.has(key))throw Error('Duplicate surface '+key);this.keys.add(key);
  const matrix=this.context.clone().multiply(new T.Matrix4().compose(v(pos),new T.Quaternion().setFromEuler(new T.Euler(...rot)),v(size))),bucket=kind+'|'+mat;
  if(!this.batches.has(bucket))this.batches.set(bucket,{geometry:this.geom(kind),material:this.material(mat),items:[]});this.batches.get(bucket).items.push({key,matrix});
  const record={key,geometry:kind,material:mat,matrix:matrix.toArray(),surfaceId:hash32('mainworld2:'+key)};this.parts.push(record);
  if(collision){const center=new T.Vector3(),q=new T.Quaternion(),scale=new T.Vector3();matrix.decompose(center,q,scale);this.colliders.push({key,entityKey:key,center:center.toArray(),half:scale.toArray().map(n=>n/2),yaw:new T.Euler().setFromQuaternion(q,'YXZ').y,solid:collision==='solid',walkable:collision==='walk'});}
  return record;
 }
 box(k,m,p,s,collision=null,rot=[0,0,0]){return this.add(k,'box',m,p,s,rot,collision);}
 cylinder(k,m,p,r,h){return this.add(k,'cylinder',m,p,[r,h,r]);}
 beam(k,m,a,b,width=.16){const mid=v(a).add(v(b)).multiplyScalar(.5),dir=v(b).sub(v(a));const q=new T.Quaternion().setFromUnitVectors(new T.Vector3(0,1,0),dir.clone().normalize());return this.add(k,'box',m,mid.toArray(),[width,dir.length(),width],new T.Euler().setFromQuaternion(q).toArray().slice(0,3));}
 custom(k,geometry){if(!this.geometry.has(k))this.geometry.set(k,geometry);return k;}
 arch(k,mat,x,y,z,r,rise,thick=.22,depth=.3,pointed=false,rotY=0){
  const kind=`arch:${r}:${rise}:${thick}:${depth}:${pointed}`;
  if(!this.geometry.has(kind)){
   const points=(rr,hh)=>{const a=[];for(let i=0;i<=32;i++){const t=i/32;if(pointed){if(t<=.5){const u=t*2;a.push(new T.Vector2(-rr*(1-u*u),hh*(1.1*u*(1-u)+u*u)));}else{const u=(t-.5)*2;a.push(new T.Vector2(rr*(2*u-u*u),hh*((1-u)*(1-u)+1.1*u*(1-u))));}}else{const theta=Math.PI*(1-t);a.push(new T.Vector2(rr*Math.cos(theta),hh*Math.sin(theta)));}}return a;};
   const shape=new T.Shape([...points(r,rise),...points(r-thick,rise-thick).reverse()]);this.custom(kind,new T.ExtrudeGeometry(shape,{depth,bevelEnabled:false,steps:1}));
  }
  return this.add(k,kind,mat,[x,y,z-depth/2],[1,1,1],[0,rotY,0]);
 }
 ring(k,mat,p,r,t=.08,rx=0){const kind=`ring:${r}:${t}`;if(!this.geometry.has(kind))this.custom(kind,new T.TorusGeometry(r,t,6,48));this.add(k,kind,mat,p,[1,1,1],[rx,0,0]);}
 flush(){for(const [key,b] of this.batches){const mesh=new T.InstancedMesh(b.geometry,b.material,b.items.length);mesh.name=key;mesh.castShadow=true;mesh.receiveShadow=true;for(let i=0;i<b.items.length;i++)mesh.setMatrixAt(i,b.items[i].matrix);mesh.computeBoundingSphere();this.scene.add(mesh);b.mesh=mesh;}this.scene.updateMatrixWorld(true);}
 manifest(){return {schema:'mainworld2.addressed-surfaces.v1',seed:SEED,worldId:'silverhaven-v1',parts:this.parts,counts:this.counts,colliders:this.colliders,materials:PALETTE,zones:ZONES,geometryDigest:hash32(JSON.stringify(this.parts)).toString(16),addressing:'stable part key + geometry triangle index + barycentric coordinates',dependencies:['MainWorld/worldsystem/white-profile.mjs','world-production/runtime.mjs','creator-world/lib/traveler.mjs']};}
}

function roof(b,k,w,d,y,rise,mat='roof'){
 const angle=Math.atan2(rise,w/2),slope=Math.hypot(w/2,rise);
 for(const side of [-1,1])b.box(k+'/slope'+side,mat,[side*w/4,y+rise/2,0],[slope+.35,.22,d+.65],null,[0,0,-side*angle]);
 b.beam(k+'/ridge','roofDark',[0,y+rise+.08,-d/2-.4],[0,y+rise+.08,d/2+.4],.24);
 for(const zz of [-d/2-.15,d/2+.15])for(const side of [-1,1])b.beam(k+`/verge${zz}:${side}`,'wood',[side*(w/2+.1),y,zz],[0,y+rise+.06,zz],.18);
 const kind=b.custom('gable',new T.BufferGeometry().setAttribute('position',new T.Float32BufferAttribute([-.5,0,0,.5,0,0,0,1,0,.5,0,0,-.5,0,0,0,1,0],3)));b.geometry.get(kind).computeVertexNormals();
 for(const zz of [-d/2,d/2])b.add(k+'/gable'+zz,kind,'cream',[0,y,zz],[w,rise,1]);
}
function windowFrame(b,k,x,y,z,w=1,h=1.5,shutters=false){
 b.box(k+'/glass','dark',[x,y,z],[w,h,.09]);
 for(const side of [-1,1]){b.box(k+'/post'+side,'oak',[x+side*w/2,y,z+.08],[.10,h+.18,.17]);b.box(k+'/rail'+side,'oak',[x,y+side*h/2,z+.08],[w+.15,.10,.17]);if(shutters)b.box(k+'/shutter'+side,'blue',[x+side*(w/2+.19),y,z+.12],[.32,h,.08],null,[0,side*.35,0]);}
 b.box(k+'/mullion','oak',[x,y,z+.10],[.07,h,.14]);b.box(k+'/cross','oak',[x,y,z+.10],[w,.07,.14]);
 b.box(k+'/sill','trim',[x,y-h/2-.1,z+.13],[w+.3,.17,.35]);
}
function house(b,k,x,z,w,d,h,yaw,variant){b.counts.houses++;b.group(k,[x,0,z],yaw,()=>{
 b.box('body',['plaster','cream','peach'][variant%3],[0,h/2,0],[w,h,d],'solid');b.box('foundation','stone',[0,.32,0],[w+.12,.64,d+.12]);
 const floors=Math.round(h/2.8);
 for(let i=0;i<=floors;i++)b.box('floor-beam'+i,'wood',[0,.65+i*(h-.65)/floors,0],[w+.22,.22,d+.19]);
 for(const side of [-1,1]){
  const zz=side*(d/2+.08);
  for(let i=0;i<=4;i++){const xx=-w/2+i*w/4;b.box(`post${side}:${i}`,'wood',[xx,h/2,zz],[.18,h,.16]);}
  for(let f=0;f<floors;f++)for(let i=0;i<2;i++){
   const xx=(i-.5)*w*.5,yy=1.9+f*2.75;
   b.group(`window${side}:${f}:${i}`,[xx,yy,zz],side===1?0:Math.PI,()=>windowFrame(b,'w',0,0,0,w*.21,1.28,variant%3===0));
  }
  for(let j=0;j<4;j++)b.beam(`diagonal${side}:${j}`,'wood',[-w/2+j*w/4,.85,zz+.01],[-w/2+(j+1)*w/4,2.7,zz+.01],.13);
 }
 for(const side of [-1,1])for(let j=0;j<=3;j++)b.box(`sidepost${side}:${j}`,'wood',[side*(w/2+.08),h/2,-d/2+j*d/3],[.16,h,.17]);
 b.box('door','oak',[0,1.1,d/2+.12],[1.13,2.2,.1]);b.arch('door-arch','trim',0,1.9,d/2+.2,.72,.72,.18,.2);
 b.cylinder('knob','gold',[.34,1.05,d/2+.22],.06,.09);
 roof(b,'roof',w,d,h,w*.58,variant%5===0?'roofDark':'roof');
 b.box('chimney','stone',[w*.24,h+w*.42,-d*.23],[.72,2.3,.78]);b.box('chimney-cap','trim',[w*.24,h+w*.42+1.13,-d*.23],[.91,.22,.96]);
 b.beam('gable-post','wood',[0,h,d/2+.06],[0,h+w*.58,d/2+.06],.18);
 windowFrame(b,'attic',0,h+.85,d/2+.09,.7,.9);
 if(variant%2===0){b.beam('sign-arm','iron',[w*.35,2.8,d/2],[w*.35,2.8,d/2+1],.08);b.box('sign','oak',[w*.35,2.35,d/2+.8],[.8,.65,.13]);b.ring('sign-crest','gold',[w*.35,2.35,d/2+.89],.21,.035);}
});}
function tree(b,k,x,z,size=1){b.group(k,[x,0,z],0,()=>{
 b.cylinder('trunk','oak',[0,1.7*size,0],.2*size,3.4*size);
 for(let i=0;i<5;i++){const a=i*2.4;b.add('crown'+i,'sphere',i%2?'leaf':'leafLight',[Math.sin(a)*.9*size,(3.4+(i%2)*.7)*size,Math.cos(a)*.8*size],[1.5*size,1.6*size,1.4*size]);}
 b.box('planter','stone',[0,.21,0],[2.7*size,.42,2.7*size],'solid');
});}
function banner(b,k,x,y,z,length=3,colour='cloth'){
 b.beam(k+'/pole','iron',[x-.7,y,z],[x+.7,y,z],.08);b.box(k+'/cloth',colour,[x,y-length/2,z],[1.2,length,.045]);b.box(k+'/stripe','gold',[x,y-length/2,z+.03],[.07,length-.2,.03]);b.ring(k+'/crest','gold',[x,y-length*.37,z+.06],.32,.045);
}
function lamp(b,k,x,z){b.group(k,[x,0,z],0,()=>{b.cylinder('post','iron',[0,1.65,0],.06,3.3);b.box('base','stone',[0,.15,0],[.4,.3,.4]);b.box('lantern','gold',[0,3.3,0],[.28,.42,.28]);b.add('cap','cone','iron',[0,3.6,0],[.25,.25,.25]);});}
function bridge(b,k,z){b.group(k,[-34,0,z],Math.PI/2,()=>{
 b.box('deck','paving',[0,.02,0],[7,.3,19],'walk');
 for(const side of [-1,1]){
  b.box('parapet'+side,'stone',[side*3.6,.65,0],[.6,1.3,19],'solid');b.box('cap'+side,'trim',[side*3.6,1.33,0],[.75,.18,19.2]);
  b.group('arch-side'+side,[side*3.55,-2,0],Math.PI/2,()=>b.arch('span','stone',0,0,0,8.8,2.05,.52,.65));
  for(let i=0;i<11;i++)b.box(`rail${side}:${i}`,'trim',[side*3.62,1.49,-8.6+i*1.72],[.78,.18,.8]);
 }
});}
function tower(b,k,x,z,r,h,spire=false){b.group(k,[x,0,z],0,()=>{
 b.cylinder('shaft','stone',[0,h/2,0],r,h);b.box('collision','stone',[0,h/2,0],[r*1.6,h,r*1.6],'solid');
 for(let y=2;y<h;y+=4)b.cylinder('course'+y,'trim',[0,y,0],r+.12,.16);
 b.cylinder('rim','trim',[0,h,0],r+.35,.8);
 for(let i=0;i<12;i++){const a=i*TAU/12;b.box('merlon'+i,'stone',[Math.sin(a)*(r+.05),h+.85,Math.cos(a)*(r+.05)],[.85,1.2,.85]);}
 for(let i=0;i<6;i++){const a=i*TAU/6;b.group('slit'+i,[Math.sin(a)*(r+.02),h*.65,Math.cos(a)*(r+.02)],a,()=>{b.box('shadow','dark',[0,0,0],[.28,1.6,.12]);b.arch('arch','trim',0,.7,.03,.28,.45,.1,.17,true);});}
 if(spire){b.add('spire','cone','slate',[0,h+6,0],[r+1,11,r+1]);b.cylinder('finial','gold',[0,h+12,0],.12,1.6);}
});}
function castle(b){b.group('castle',[0,0,-98],0,()=>{
 b.box('court','paving',[0,.04,0],[53,.08,50],'walk');
 for(const side of [-1,1]){
  b.box('front'+side,'stone',[side*15,5.4,23],[21,10.8,2],'solid');
  b.box('wall'+side,'stone',[side*26,5.4,0],[2,10.8,48],'solid');
  for(let i=0;i<14;i++){b.box(`front-tooth${side}:${i}`,'trim',[side*(5.5+i*1.5),11.4,23],[.85,1.3,2.25]);b.box(`side-tooth${side}:${i}`,'trim',[side*26,11.4,-22+i*3.4],[2.25,1.3,1.1]);}
  tower(b,'gate-tower'+side,side*7.8,23,3.1,15,true);tower(b,'corner'+side,side*25,-22,4,19,true);
  banner(b,'gate-banner'+side,side*13,9.6,24.1,4.7);
 }
 b.arch('gate-vault','trim',0,5.2,23.1,4.8,4.8,.7,2,true);
 for(let i=0;i<9;i++)b.box('raised-portcullis'+i,'iron',[-3.2+i*.8,8.7,23],[.12,2.2,.18]);
 // The keep has a real open hall, reached through the courtyard.
 b.box('keep-left','stone',[-12.5,8,-7],[2,16,27],'solid');b.box('keep-right','stone',[12.5,8,-7],[2,16,27],'solid');b.box('keep-back','stone',[0,8,-20],[27,16,2],'solid');
 for(const side of [-1,1]){b.box('keep-front'+side,'stone',[side*8.5,8,6],[8,16,1.2],'solid');banner(b,'keep-banner'+side,side*8.5,13,6.7,5.4,'blue');}
 b.box('lintel','stone',[0,12.2,6],[9,7.6,1.2],'solid');b.arch('keep-arch','trim',0,4,6.7,4.6,4.6,.5,.6,true);
 b.group('keep-roof',[0,16,-7],0,()=>roof(b,'roof',28,29,0,9,'slate'));
 b.box('carpet','cloth',[0,.025,-4],[3,.05,22]);
 for(const side of [-1,1])for(let i=0;i<4;i++){b.cylinder(`column${side}:${i}`,'trim',[side*9,6,2-i*6],.55,12);b.arch(`rib${side}:${i}`,'trim',0,10,2-i*6,9,5,.25,.3,true);}
 b.box('dais','trim',[0,.2,-16],[6,.4,5],'walk');b.box('throne-seat','oak',[0,1,-17],[1.8,.35,1.7],'solid');b.box('throne-back','oak',[0,2.1,-17.7],[1.8,2.5,.3]);
 for(const side of [-1,1])b.box('throne-arm'+side,'gold',[side*1,1.5,-17],[.16,.18,1.8]);b.ring('royal-crest','gold',[0,2.7,-17.48],.47,.09);
 b.landmarks.push({key:'throne',label:'White Stag Throne · Read inscription',point:[0,.5,-113],kind:'lore',text:'"The river divides the realm; the bridge makes it whole again." — First Bridgekeeper of Silverhaven'});
});}
function stained(b,k,x,y,z,r=2){
 b.ring(k+'/frame','trim',[x,y,z],r,.22);b.ring(k+'/inner','gold',[x,y,z+.04],r*.74,.07);
 const disk=b.custom('glass-disk',new T.CircleGeometry(1,32));b.add(k+'/glass',disk,'glass',[x,y,z-.03],[r,r,1]);
 for(let i=0;i<12;i++){const a=i*TAU/12;b.beam(k+'/spoke'+i,'trim',[x,y,z+.08],[x+Math.cos(a)*r,y+Math.sin(a)*r,z+.08],.065);b.add(k+'/petal'+i,'crystal',i%2?'gold':'blue',[x+Math.cos(a)*r*.5,y+Math.sin(a)*r*.5,z+.1],[.22,.4,.09],[0,0,a-Math.PI/2]);}
}
function cathedral(b){b.group('cathedral',[48,0,-26],0,()=>{
 b.box('floor','paving',[0,.06,0],[25,.12,48],'walk');b.box('aisle','trim',[0,.13,0],[4,.02,45]);
 for(const side of [-1,1]){
  b.box('side-base'+side,'stone',[side*12,1.65,0],[1,3.3,47],'solid');
  b.box('side-top'+side,'stone',[side*12,19.4,0],[1,7.2,47],'solid');
  for(let i=0;i<7;i++){
   const zz=-21+i*7;b.box(`pier${side}:${i}`,'stone',[side*12,10.8,zz],[1.5,21.6,1.45],'solid');
   b.box(`buttress${side}:${i}`,'stone',[side*14.3,7,zz],[2,14,1.1],'solid');
   b.beam(`flying-buttress${side}:${i}`,'trim',[side*15,12,zz],[side*11.5,21,zz],.6);
   b.cylinder(`column${side}:${i}`,'trim',[side*8.2,6.4,zz],.42,12.8);b.cylinder(`capital${side}:${i}`,'gold',[side*8.2,12.7,zz],.65,.28);
   if(i<6)b.group(`window${side}:${i}`,[side*12,0,zz+3.5],side===1?Math.PI/2:-Math.PI/2,()=>{
    b.box('glass','glass',[0,9.8,0],[5.7,13,.08]);b.arch('arch','trim',0,13,0,2.4,3.4,.25,.22,true);
    for(const face of [-1,1]){
     for(let j=-2;j<=2;j++)b.box('mullion'+face+':'+j,'trim',[j*1.15,9.5,face*.13],[.10,12,.15]);
     for(let j=0;j<4;j++){b.box('bar'+face+':'+j,'trim',[0,5+j*2.7,face*.14],[5.7,.12,.17]);for(let col=-1;col<=1;col++)b.add('jewel'+face+':'+j+':'+col,'crystal',(j+col)%2?'gold':'blue',[col*1.15,6+j*2.5,face*.22],[.45,.9,.08]);}
    }
   });
  }
 }
 for(let i=0;i<7;i++){const zz=-21+i*7;b.arch('nave-rib'+i,'trim',0,12.6,zz,8.3,11,.35,.4,true);for(const side of [-1,1])b.beam(`rib-diagonal${i}:${side}`,'trim',[side*8.2,12.8,zz],[0,23.5,Math.min(21,zz+3.5)],.23);}
 // Actual barrel vault shell; the central crossing opens into a tall dome.
 const vaultVertices=[],vaultIndices=[];
 for(let side=0;side<2;side++)for(let i=0;i<=40;i++){const a=i/40*Math.PI;vaultVertices.push(Math.cos(a),Math.sin(a),side-.5);}
 for(let i=0;i<40;i++)vaultIndices.push(i,i+1,41+i,i+1,42+i,41+i);
 const vaultGeometry=new T.BufferGeometry();vaultGeometry.setAttribute('position',new T.Float32BufferAttribute(vaultVertices,3));vaultGeometry.setIndex(vaultIndices);vaultGeometry.computeVertexNormals();
 const vault=b.custom('vault',vaultGeometry);
 for(const zz of [-16.8,16.8])b.add('vault'+zz,vault,'cream',[0,13,zz],[9.5,11,13.4]);
 for(const side of [-1,1])b.box('aisle-roof'+side,'stone',[side*10.5,18,0],[4,.35,47]);
 // Crossing collar closes the space between the circular dome and square nave.
 for(const side of [-1,1])b.box('crossing-spandrel'+side,'cream',[side*9.6,20,0],[4.8,4,21.6]);
 for(const zz of [-23.3,23.3])b.box('vault-end'+zz,'stone',[0,23.5,zz],[19,3,.4]);
 b.group('front',[0,0,23.5],0,()=>{
  for(const side of [-1,1]){b.box('wall'+side,'stone',[side*8.5,12,0],[8,24,1.2],'solid');tower(b,'bell-tower'+side,side*10,0,3.4,27,true);banner(b,'banner'+side,side*6.8,11,.8,5,'blue');}
  b.box('upper-front','stone',[0,17.5,0],[9,13,1.2],'solid');b.arch('portal','trim',0,5,0.8,4.7,6,.6,1,true);b.arch('portal-inner','gold',0,5,1.2,4.1,5.4,.1,.12,true);
  stained(b,'rose',0,17.6,.75,3.3);b.box('front-cornice','trim',[0,24,0],[20,.6,2]);
 });
 b.box('apse','stone',[0,11,-23.5],[25,22,1],'solid');stained(b,'apse-rose',0,14,-22.85,3.5);
 // Hemispherical dome, ribs and lantern, visible from both the nave and town.
 const domeMat=b.material('cream');domeMat.side=T.DoubleSide;
 b.add('dome','dome','cream',[0,22,0],[10.7,12,10.7]);
 for(let i=0;i<12;i++){const a=i*TAU/12;for(let j=0;j<12;j++){const t0=j/12*Math.PI/2,t1=(j+1)/12*Math.PI/2;b.beam(`dome-rib${i}:${j}`,'gold',[10.76*Math.cos(t0)*Math.cos(a),22+12.05*Math.sin(t0),10.76*Math.cos(t0)*Math.sin(a)],[10.76*Math.cos(t1)*Math.cos(a),22+12.05*Math.sin(t1),10.76*Math.cos(t1)*Math.sin(a)],.12);}}
 b.cylinder('lantern','trim',[0,35,0],1.5,3);b.add('lantern-roof','cone','slate',[0,37.4,0],[2,2,2]);b.beam('spire','gold',[0,38,0],[0,40.5,0],.16);b.beam('cross','gold',[-.8,39.8,0],[.8,39.8,0],.16);
 for(const side of [-1,1])for(let i=0;i<7;i++){const zz=15-i*4;b.box(`pew-seat${side}:${i}`,'oak',[side*5,.57,zz],[4.6,.22,.85],'solid');b.box(`pew-back${side}:${i}`,'oak',[side*5,1,zz+.4],[4.6,.9,.14]);for(const dx of [-1.8,1.8])b.box(`pew-leg${side}:${i}:${dx}`,'wood',[side*5+dx,.25,zz],[.15,.5,.7]);}
 b.box('altar-step','trim',[0,.15,-18],[8,.3,5],'walk');b.box('altar','trim',[0,1.05,-19],[3.8,1.5,1.3],'solid');b.box('altar-cloth','blue',[0,1.82,-19],[4,.05,1.4]);
 for(const side of [-1,1])for(let i=0;i<3;i++){b.cylinder(`candle${side}:${i}`,'gold',[side*(1+i*.7),2,-19],.07,.5);b.add(`flame${side}:${i}`,'crystal','magic',[side*(1+i*.7),2.35,-19],[.055,.15,.055]);}
 b.landmarks.push({key:'altar',label:'Starvault Altar · Kindle starlight',point:[48,0,-42],kind:'altar'});
});}

export function weaponGeometry(type){const group=new T.Group();const mat=k=>new T.MeshStandardMaterial({color:PALETTE[k],metalness:['steel','gold'].includes(k)?.7:0,roughness:.4,emissive:k==='magic'?PALETTE.magic:0,emissiveIntensity:k==='magic'?1.5:0});const box=(m,p,s)=>{const o=new T.Mesh(new T.BoxGeometry(...s),mat(m));o.position.set(...p);group.add(o);};const cyl=(m,p,r,h)=>{const o=new T.Mesh(new T.CylinderGeometry(r,r,h,8),mat(m));o.position.set(...p);group.add(o);};
 if(type==='sword'){box('steel',[0,.65,0],[.12,1.05,.035]);const tip=new T.Mesh(new T.ConeGeometry(.075,.23,4),mat('steel'));tip.position.y=1.27;tip.rotation.y=Math.PI/4;group.add(tip);box('gold',[0,.1,0],[.43,.065,.09]);cyl('wood',[0,-.08,0],.045,.3);cyl('gold',[0,-.26,0],.07,.07);}
 if(type==='spear'){cyl('oak',[0,.4,0],.035,2.3);const tip=new T.Mesh(new T.OctahedronGeometry(.16),mat('steel'));tip.position.y=1.72;tip.scale.y=2.8;tip.scale.z=.35;group.add(tip);cyl('gold',[0,1.48,0],.055,.12);}
 if(type==='staff'){cyl('wood',[0,.35,0],.045,1.9);const gem=new T.Mesh(new T.OctahedronGeometry(.19),mat('magic'));gem.position.y=1.45;gem.scale.y=1.6;group.add(gem);const ring=new T.Mesh(new T.TorusGeometry(.24,.035,6,24),mat('gold'));ring.position.y=1.45;group.add(ring);}
 return group;
}
function sword(b,k,x,y,z,rot=0){b.counts.swords++;b.group(k,[x,y,z],rot,()=>{b.box('blade','steel',[0,.8,0],[.13,1.35,.035]);b.add('tip','cone','steel',[0,1.57,0],[.085,.23,.04]);b.box('guard','gold',[0,.13,0],[.48,.075,.1]);b.cylinder('grip','wood',[0,-.09,0],.055,.35);b.add('pommel','sphere','gold',[0,-.3,0],[.08,.08,.08]);});}
function spear(b,k,x,y,z){b.counts.spears++;b.group(k,[x,y,z],0,()=>{b.cylinder('shaft','oak',[0,1.35,0],.035,2.7);b.add('head','crystal','steel',[0,2.95,0],[.12,.4,.055]);b.cylinder('collar','gold',[0,2.61,0],.052,.12);});}
function armory(b){
 b.group('armory',[14,0,51],-Math.PI/2,()=>{
  for(const side of [-1,1]){b.box('rack-post'+side,'oak',[side*3,1.2,0],[.18,2.4,.22],'solid');b.box('rack-foot'+side,'wood',[side*3,.1,0],[.6,.2,1.2],'solid');}
  for(const h of [.6,1.5])b.box('rack-beam'+h,'oak',[0,h,0],[6.3,.14,.17]);
  for(let i=0;i<9;i++)sword(b,'sword'+i,-2.6+i*.65,.7,.12);
  b.box('table','oak',[0,.86,4],[6,.18,1.3],'solid');for(const x of [-2.5,2.5])for(const zz of [3.5,4.5])b.box('tableleg'+x+':'+zz,'wood',[x,.42,zz],[.14,.84,.14]);
  for(let i=0;i<7;i++){spear(b,'spear'+i,-2.4+i*.75,0,-3);}
  for(let i=0;i<4;i++){b.counts.arquebuses++;b.group('arquebus'+i,[-2.2+i*1.45,1.01,4],Math.PI/2,()=>{b.box('stock','oak',[0,0,0],[.18,.12,1.05]);b.box('barrel','iron',[0,.09,-.46],[.07,.08,1.1]);b.box('lock','gold',[.12,.07,.12],[.08,.12,.18]);});}
  for(const side of [-1,1]){b.box('awningpost'+side,'wood',[side*3.5,1.8,3],[.15,3.6,.15],'solid');b.beam('awningframe'+side,'wood',[side*3.5,3.6,-1],[side*3.5,3.2,5],.13);}
  for(let i=0;i<10;i++)b.box('awning'+i,i%2?'cream':'cloth',[-3.15+i*.7,3.4,2],[.7,.08,6],null,[-.067,0,0]);
 });
 b.landmarks.push({key:'sword-rack',label:'Weapon Rack · Claim Longsword, Spear & Staff',point:[10,0,51],kind:'weapons'});
 for(let i=0;i<4;i++){
  b.group('dummy'+i,[24+i*3,0,66],0,()=>{b.cylinder('post','oak',[0,1,0],.11,2);b.add('body','sphere','peach',[0,1.5,0],[.45,.68,.25]);b.add('head','sphere','peach',[0,2.3,0],[.22,.25,.22]);b.beam('arms','oak',[-.9,1.75,0],[.9,1.75,0],.14);b.box('base','wood',[0,.1,0],[1.2,.2,1],'solid');});
  b.landmarks.push({key:'dummy'+i,label:'Training Dummy · E Test weapon',point:[24+i*3,0,64.5],kind:'dummy'});
 }
 // City guards' polearms and courtyard weapon stores.
 for(const side of [-1,1])for(let i=0;i<5;i++)spear(b,`castle-spear${side}:${i}`,side*(17+i*.8),0,-83);
}
function market(b){for(let i=0;i<5;i++)b.group('market'+i,[-8-i*3,0,69+i%2*7],0,()=>{
 b.box('counter','oak',[0,.85,0],[2.3,.22,1.2],'solid');for(const x of [-1,1])b.box('post'+x,'wood',[x,1.6,0],[.1,3.2,.1]);
 for(let j=0;j<6;j++)b.box('canopy'+j,j%2?'cream':i%2?'blue':'cloth',[-1.25+j*.5,3.2,0],[.5,.08,2]);
 for(let j=0;j<7;j++)b.add('goods'+j,'sphere',i%2?'gold':'leafLight',[-.9+j*.3,1.07,(j%2-.5)*.5],[.12,.14,.12]);
});}
function arcane(b){b.group('arcane',[58,0,38],0,()=>{
 b.cylinder('foundation','stone',[0,.10,0],7,.2);b.colliders.push({key:'arcane/floor',entityKey:'arcane/floor',center:[58,0,38],half:[7,.1,7],yaw:0,solid:false,walkable:true});
 b.ring('outer-rune','gold',[0,.23,0],5.4,.06,-Math.PI/2);b.ring('inner-rune','magic',[0,.24,0],3.9,.04,-Math.PI/2);
 for(let i=0;i<12;i++){const a=i*TAU/12;b.beam('rune'+i,'magic',[Math.cos(a)*4.3,.24,Math.sin(a)*4.3],[Math.cos(a+.15)*4.9,.24,Math.sin(a+.15)*4.9],.06);}
 for(let i=0;i<6;i++){const a=i*TAU/6,x=Math.sin(a)*6,z=Math.cos(a)*6;b.cylinder('plinth'+i,'stone',[x,.65,z],.55,1.1);b.add('crystal'+i,'crystal','magic',[x,1.9,z],[.28,.8,.28]);}
 b.cylinder('central-plinth','stone',[0,.8,0],.8,1.6);b.add('central-crystal','crystal','magic',[0,2.5,0],[.55,1.2,.55]);
});b.landmarks.push({key:'magic-circle',label:'Starlight Circle · Awaken crystals',point:[58,0,43],kind:'magic'});}

export function hillHeight(x,z){
 const r=Math.hypot(x/52,(z-207)/58),t=T.MathUtils.clamp((1-r)/.6,0,1);
 return 26*t*t*(3-2*t);
}
function outlands(b){
 b.box('outlands/ground','grass',[0,-.65,250.5],[240,1.3,210],'walk');
 b.box('outlands/approach','paving',[0,.035,103],[10,.07,40],'walk');
 b.box('outlands/riverbed','dark',[0,-2.1,136.5],[240,.2,18]);
 for(const z of [127.8,145.2])b.box('outlands/riverbank'+z,'stone',[0,-.8,z],[240,1.8,.65]);
 // Rotate the accepted stone-bridge factory: this river runs east to west.
 b.group('outlands/crossing',[0,0,102.5],Math.PI/2,()=>bridge(b,'bridge',0));
 b.group('citygate',[0,0,110],0,()=>{
  for(const side of [-1,1]){
   tower(b,'tower'+side,side*9,0,3.7,18,true);
   b.box('wall'+side,'stone',[side*57,4,0],[94,8,2],'solid');
   b.box('wall-cap'+side,'trim',[side*57,8.1,0],[94,.3,2.4]);
   for(let i=0;i<38;i++)b.box(`merlon${side}:${i}`,'stone',[side*(11+i*2.4),8.75,0],[1.25,1.25,2.2]);
   for(const face of [-1,1])banner(b,`banner${side}:${face}`,side*9,13,face*3.75,5,'blue');
  }
  b.arch('gateway','trim',0,5.6,0,5.4,6.4,.65,2,true);
  b.box('raised-gate-rail','iron',[0,10.3,0],[9.2,.2,.2]);
  for(let i=0;i<10;i++)b.box('raised-gate-bar'+i,'iron',[-4.05+i*.9,11,0],[.1,3.2,.14]);
  b.box('threshold','paving',[0,.055,0],[10,.11,10],'walk');
 });
 const terrain=new T.PlaneGeometry(112,124,112,124);terrain.rotateX(-Math.PI/2);
 const p=terrain.attributes.position;
 for(let i=0;i<p.count;i++){const x=p.getX(i),z=p.getZ(i)+207;p.setY(i,hillHeight(x,z)+.008);}
 terrain.computeVertexNormals();b.custom('outlands/hill-heightfield',terrain);b.add('outlands/hill','outlands/hill-heightfield','grass',[0,0,207],[1,1,1]);
 // A ribbon follows the exact terrain sampler used by the traveler.
 const positions=[],indices=[];
 for(let i=0;i<=120;i++){
  const z=148+i*.405,center=Math.sin((z-148)/49*Math.PI*2)*5;
  for(const side of [-1,1]){const x=center+side*2.7;positions.push(x,hillHeight(x,z)+.055,z);}
  if(i<120){const a=i*2;indices.push(a,a+2,a+1,a+1,a+2,a+3);}
 }
 const road=new T.BufferGeometry();road.setAttribute('position',new T.Float32BufferAttribute(positions,3));road.setIndex(indices);road.computeVertexNormals();b.custom('outlands/path-ribbon',road);b.add('outlands/hill-path','outlands/path-ribbon','path',[0,0,0],[1,1,1]);
 for(let i=0;i<18;i++){const z=155+i*2.2,x=Math.sin((z-148)/49*Math.PI*2)*5;for(const side of [-1,1])b.add(`outlands/path-stone${i}:${side}`,'sphere','rock',[x+side*3,hillHeight(x+side*3,z)+.17,z],[.4,.27,.5]);}
 b.group('dragon-cave',[0,26,213],Math.PI,()=>{
  b.arch('rock-vault','rock',0,0,0,18,20,3,34);
  const shell=b.geometry.get('arch:18:20:3:34:false'),verts=shell.attributes.position;
  for(let i=0;i<verts.count;i++){const x=verts.getX(i),y=verts.getY(i),z=verts.getZ(i),n=Math.sin(x*1.7+z*.2)*Math.cos(y*.7)*.45;verts.setXYZ(i,x+n*.6,y+(y>1?n:0),z+n*.3);}shell.computeVertexNormals();
  for(let i=0;i<15;i++){const a=.08+i/14*(Math.PI-.16);b.add('mouth-boulder'+i,'sphere',i%2?'rockLight':'rock',[Math.cos(a)*18.3,Math.sin(a)*20.3,17.5],[2.6,2.8,2.7],[i*.21,0,i*.4]);}
  b.box('floor','rockLight',[0,.015,0],[30,.03,35],'walk');
  b.box('left-wall','rock',[-16,8,0],[3,16,35],'solid');b.box('right-wall','rock',[16,8,0],[3,16,35],'solid');
  b.box('back-wall','rock',[0,8,-17],[34,16,3],'solid');
  for(const side of [-1,1])for(let i=0;i<7;i++){
   b.add(`outer-rock${side}:${i}`,'sphere',i%2?'rock':'rockLight',[side*(18+i%2*1.3),5.5+i%3,14-i*5],[4,7,4.5],[0,i*.37,.1]);
   b.add(`stalactite${side}:${i}`,'cone','rockLight',[side*(10+i%2),11.8,13-i*4.5],[.4,2.8,.4],[Math.PI,0,0]);
  }
  for(let i=0;i<8;i++)b.add('roof-rock'+i,'sphere','rock',[-14+i*4,18+4*Math.sin(i/7*Math.PI),-7],[4.8,4,9]);
  for(let i=0;i<5;i++){b.add('crystal'+i,'crystal','magic',[-12,1.4,10-i*5],[.35,1.35,.35]);}
  for(let i=0;i<24;i++)b.add('treasure'+i,'sphere','gold',[8+(i%6)*.45,.25, -7+Math.floor(i/6)*.55],[.35,.14,.35]);
 });
 for(let i=0;i<23;i++){const a=i*2.4,x=Math.sin(a)*(40+i%5*4),z=202+Math.cos(a)*(49+i%4*4);tree(b,'outlands/tree'+i,x,z,.8);}
 for(let i=0;i<10;i++){const x=-87+i*19,z=298+(i%3)*13;b.add('outlands/ridge'+i,'cone','leaf',[x,18,z],[25,45+i%3*9,23]);}
 b.landmarks.push({key:'gate-marker',label:'South Boundary Stone · Path to Dragonwatch Hill',point:[5,0,118],kind:'lore',text:'Cross Dragonwatch River and follow the stone path up the hill. The elder dragon rests in the summit cavern; approach its flank to mount.'});
}

export function buildKingdom(scene){const b=new Builder(scene),random=rng(SEED);
 // River has no foot support: use one of the bridges or flight to cross it.
 b.box('land/east','grass',[42,-.6,-15],[136,1.2,285],'walk');b.box('land/west','grass',[-79,-.6,-15],[74,1.2,285],'walk');
 b.box('land/horizon','grass',[0,-2.8,-100],[1800,1,1800]);
 b.box('river/bed','dark',[-34,-2.2,-15],[16,.2,285]);
 for(const side of [-1,1]){const xx=side===1?-25.3:-42.7;b.box('quay/'+side,'stone',[xx,-.8,-15],[1.4,2.2,285]);b.box('quay-cap/'+side,'trim',[xx,.25,-15],[1.7,.2,285]);}
 b.box('town/precinct','paving',[0,.013,-3],[43,.026,163],'walk');
 b.box('cathedral/precinct','paving',[48,.016,-23],[37,.032,63],'walk');
 b.box('street/main','paving',[0,.045,-2],[10,.03,168],'walk');b.box('street/church','paving',[24,.045,8],[48,.03,12],'walk');b.box('street/south','paving',[12,.045,52],[90,.03,12],'walk');
 b.box('promenade','paving',[-22.5,.02,-8],[5,.04,229],'walk');b.box('west-promenade','paving',[-47,.02,-10],[7,.04,235],'walk');b.box('market/square','paving',[8,.025,68],[68,.05,34],'walk');
 // Discrete paving borders and stair-like terraces make the reference's street rhythm.
 for(let i=0;i<54;i++)for(const side of [-1,1])b.box(`street/curb${side}:${i}`,'trim',[side*5.2,.07,-71+i*2.8],[.3,.14,2.73]);
 let n=0;
 for(const x of [-13.8,14.5])for(const z of [-65,-55,-45,-35,-25,-15,-5,23,33]){
  const w=8.3+random()*.9,d=8.8+random()*1.5,h=7.9+Math.floor(random()*2)*2.7;
  house(b,'house/'+n,x,z,w,d,h,x<0?Math.PI/2:-Math.PI/2,n++);
 }
 for(const z of [-85,-73,-61,-49,-37,-25,-13,-1,11,23,35,47,59,71,83]){house(b,'west-house/'+n,-57,z,9+random()*1.3,10,8+random()*3,Math.PI/2,n++);}
 for(const x of [30,45,62,78])for(const z of [-66,87])house(b,'outer-house/'+n,x,z,7+random(),9,7.5+random()*2.8,z<0?0:Math.PI,n++);
 for(const z of [-65,-35,-5,25,70]){tree(b,'quay-tree/'+z,-21,z,.75);lamp(b,'quay-lamp/'+z,-24,z+7);}
 for(const p of [[27,19],[40,24],[75,22],[78,-10],[80,-45],[45,69],[-49,15],[-49,-65],[-7,81]])tree(b,'tree/'+p.join(':'),...p,1);
 for(let i=0;i<60;i++){const a=random()*TAU,r=115+random()*35,x=12+Math.cos(a)*r,z=-15+Math.sin(a)*r;if(x>-43&&x<-25)continue;b.add('forest/'+i,'cone','leaf',[x,4,z],[2+random()*2,8+random()*7,2+random()*2]);}
 const mountain=new T.PlaneGeometry(1000,400,100,40);mountain.rotateX(-Math.PI/2);const heights=mountain.attributes.position;
 for(let i=0;i<heights.count;i++){const x=heights.getX(i),z=heights.getZ(i);const envelope=Math.sin(Math.PI*(z+200)/400);heights.setY(i,Math.max(0,envelope)*(24+18*Math.sin(x*.019)+11*Math.sin(x*.045+z*.009)+8*Math.cos(z*.03)));}mountain.computeVertexNormals();b.custom('mountains',mountain);b.add('land/mountains','mountains','leaf',[0,-2,-320],[1,1,1]);
 bridge(b,'bridge/south',48);bridge(b,'bridge/north',-40);
 castle(b);cathedral(b);armory(b);market(b);arcane(b);outlands(b);
 // Small monument on the approach; stairs are real walkable 15 cm rises.
 for(let i=0;i<4;i++)b.box('monument/step'+i,'stone',[-6,.075+i*.15,57],[4-i*.5,.15,4-i*.5],'walk');
 b.box('monument/plinth','trim',[-6,1.3,57],[1.4,1.3,1.4],'solid');sword(b,'monument/sword',-6,2.5,57);b.ring('monument/halo','gold',[-6,3.5,57],.65,.05);
 for(const p of [[-5,-64],[5,-64],[38,9],[58,9],[4,39],[-5,70]])lamp(b,'lamp/'+p.join(':'),...p);
 b.flush();
 return b;
}
