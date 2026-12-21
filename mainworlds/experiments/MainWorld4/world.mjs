import * as T from 'three';
import {hash32} from '../creator-world/lib/world.mjs';
import {capsuleHitsBox} from '../MainWorld/worldsystem/solid-collision.mjs';
import {WHITE_PROFILE} from '../MainWorld/worldsystem/white-profile.mjs';

// Keep the existing recording adapter ID; each recording freezes this geometry.
export const WORLD_ID='mainworld4-crossfire-v1';
export const MAP_REVISION='courtyard-a-20260916';
export const SPAWN=[12,0,22];
export const ROUTES=[
  [[-10,0,-6],[-11,0,-1],[-12,0,-8]],
  [[1,.8,-7],[4,.8,-5],[-2,.8,-5]],
  [[13,0,-12],[12,0,-7],[14,0,-3]],
  [[-12,0,-23],[-14,0,-27],[-12,0,-15]],
  [[0,0,-27],[6,0,-26],[-5,0,-27]],
  [[13,0,-27],[13,0,-20],[10,0,-25]],
];
export function groundHeight(x,z){
  if(z>=-10&&z<=2){if(x>=-6&&x<=6)return .8;if(x>6&&x<=10&&z>=-7&&z<=-2)return .8*(10-x)/4;}
  return 0;
}

export function buildWorld(scene){
  const batches=new Map(),parts=[],solids=[],rayObjects=[],materials=new Map(),geometries=new Map();
  const C={plaster:'#ded9c9',light:'#eae5d7',sand:'#c5b99c',trim:'#d0c6b1',road:'#a4a59f',pave:'#bbb5a6',wood:'#a49b85',metal:'#858e85',teal:'#91aaa1',leaf:'#a6b199',dark:'#7b8379'};
  const mat=color=>{if(!materials.has(color))materials.set(color,new T.MeshStandardMaterial({color,roughness:.92}));return materials.get(color);};
  function geometry(kind){
    if(!geometries.has(kind)){
      let g;if(kind==='cylinder')g=new T.CylinderGeometry(.5,.5,1,16);else if(kind==='sphere')g=new T.SphereGeometry(.5,16,10);else if(kind==='leaf'){g=new T.BufferGeometry();g.setAttribute('position',new T.Float32BufferAttribute([0,0,0,-.5,0,.38,0,.1,1, .5,0,.38,0,0,0,0,.1,1],3));g.computeVertexNormals();}else if(kind==='ramp'){
        g=new T.BufferGeometry();const v=[[-.5,-.5,-.5],[-.5,.5,-.5],[.5,-.5,-.5],[-.5,-.5,.5],[-.5,.5,.5],[.5,-.5,.5]],ids=[0,1,2,3,5,4,1,4,5,1,5,2,0,3,4,0,4,1,0,2,5,0,5,3];g.setAttribute('position',new T.Float32BufferAttribute(ids.flatMap(i=>v[i]),3));g.computeVertexNormals();
      }else g=new T.BoxGeometry();geometries.set(kind,g);
    }return geometries.get(kind);
  }
  function add(key,kind,p,s,color=C.plaster,rotation=[0,0,0],solid=false){
    const q=new T.Quaternion().setFromEuler(new T.Euler(...rotation)),matrix=new T.Matrix4().compose(new T.Vector3(...p),q,new T.Vector3(...s)),bucket=kind+color;
    if(!batches.has(bucket))batches.set(bucket,{geometry:geometry(kind),material:mat(color),items:[]});batches.get(bucket).items.push({key,matrix});parts.push({key,kind,matrix:matrix.toArray(),surfaceId:hash32(WORLD_ID+'/'+MAP_REVISION+'/'+key)});
    if(solid)solids.push({key,center:p,half:s.map(x=>x/2),axes:[[1,0,0],[0,1,0],[0,0,1]].map(a=>new T.Vector3(...a).applyQuaternion(q).toArray())});
  }
  const box=(k,p,s,c=C.plaster,solid=false,r)=>add(k,'box',p,s,c,r,solid);
  const beam=(k,a,b,width,c=C.dark)=>{const d=new T.Vector3(...b).sub(new T.Vector3(...a)),q=new T.Quaternion().setFromUnitVectors(new T.Vector3(0,1,0),d.clone().normalize()),r=new T.Euler().setFromQuaternion(q);add(k,'cylinder',a.map((v,i)=>(v+b[i])/2),[width,d.length(),width],c,[r.x,r.y,r.z]);};
  const wall=(k,x,z,w,h,d=.5,c=C.plaster)=>{box(k,[x,h/2,z],[w,h,d],c,true);box(k+'/coping',[x,h+.08,z],[w+.12,.16,d+.18],C.light);};
  function crate(k,x,z,w=1.8,h=1.7,d=1.8,base=groundHeight(x,z),cover=true){
    box(k+'/case',[x,base+h/2,z],[w,h,d],C.wood,true);for(const dx of [-w*.48,w*.48])for(const dz of [-d*.48,d*.48])box(k+`/post/${dx}/${dz}`,[x+dx,base+h/2,z+dz],[.085,h+.04,.085],C.trim);
    for(const y of [.08,h-.09]){box(k+'/front-rail'+y,[x,base+y,z+d/2+.014],[w,.10,.07],C.trim);box(k+'/side-rail'+y,[x+w/2+.014,base+y,z],[.07,.10,d],C.trim);}
    for(let i=1;i<6;i++){box(k+'/front-seam'+i,[x-w/2+w*i/6,base+h/2,z+d/2+.008],[.012,h,.012],C.dark);box(k+'/side-seam'+i,[x+w/2+.008,base+h/2,z-d/2+d*i/6],[.012,h,.012],C.dark);}
    if(cover){box(k+'/tarpaulin',[x,base+h+.025,z],[w+.07,.09,d+.07],C.teal);for(const side of [-1,1])box(k+'/cover-flap'+side,[x+side*(w/2+.025),base+h-.11,z],[.05,.25,d+.07],C.teal);}
  }
  function barrel(k,x,z){const y=groundHeight(x,z);add(k+'/drum','cylinder',[x,y+.48,z],[.65,.96,.65],C.metal);box(k+'/collision',[x,y+.44,z],[.54,.88,.54],C.metal,true);for(const h of [.08,.82])add(k+'/rim'+h,'cylinder',[x,y+h,z],[.68,.05,.68],C.dark);}
  function window(k,x,y,z,w=1,h=1.6){box(k+'/recess',[x,y,z],[w,h,.055],C.dark);box(k+'/shutter',[x,y,z+.035],[w*.89,h*.92,.055],C.teal);for(let i=0;i<7;i++)box(k+'/slat'+i,[x,y-h*.4+i*h*.13,z+.08],[w*.90,.035,.035],C.trim);for(const dx of [-w/2,w/2])box(k+'/jamb'+dx,[x+dx,y,z+.02],[.08,h+.16,.12],C.light);box(k+'/sill',[x,y-h/2,z+.1],[w+.2,.12,.28],C.light);}
  function building(k,x,z,w,d,h,color=C.plaster){box(k+'/shell',[x,h/2,z],[w,h,d],color,true);box(k+'/footing',[x,.25,z],[w+.12,.5,d+.12],C.sand);box(k+'/roof',[x,h,z],[w+.4,.25,d+.4],C.light);for(const dz of [-d/2,d/2])box(k+'/parapet'+dz,[x,h+.35,z+dz],[w+.24,.6,.23],color);for(let dx=-w/2+1;dx<w/2;dx+=2.25)for(let y=2.3;y<h-.6;y+=2.7)window(k+`/window/${dx}/${y}`,x+dx,y,z+d/2+.035,.85,1.45);}
  function arch(k,x,z,r=2,stem=2,depth=1){for(const side of [-1,1])box(k+'/pier'+side,[x+side*(r+.4),stem/2,z],[.8,stem,depth],C.sand,true);for(let i=0;i<20;i++){const a=(i+.5)*Math.PI/20;box(k+'/voussoir'+i,[x+Math.cos(a)*(r+.24),stem+Math.sin(a)*(r+.24),z],[.42,.64,depth],C.trim,true,[0,0,a-Math.PI/2]);}}
  function palm(k,x,z,h=6){
    for(let i=0;i<8;i++)add(k+'/trunk'+i,'cylinder',[x+Math.sin(i*.12)*.12,.4+(i+.5)*h/8,z],[.32-i*.017,h/8+.02,.32-i*.017],C.wood,[0,0,-.035]);
    for(let i=0;i<11;i++){const a=i*Math.PI*2/11;for(let j=0;j<3;j++){const r=.3+j*.67,y=h+.5+Math.sin((j+1)*.8)*.6-j*.23;add(k+`/frond/${i}/${j}`,'leaf',[x+Math.sin(a)*r,y,z+Math.cos(a)*r],[.8-j*.16,1,1.6],C.leaf,[.2+j*.32,a,0]);}}
    box(k+'/planter',[x,.28,z],[1.25,.56,1.25],C.trim,true);
  }
  box('ground/sand',[0,-.18,-4],[46,.36,66],C.pave);
  box('road/east',[12,.003,-3],[8,.014,58],C.road);box('road/entry',[4,.004,20],[25,.014,8],C.road);
  for(let z=-30;z<25;z+=1.2){for(const x of [8.02,15.95])box(`curb/${x}/${z}`,[x,.075,z],[.24,.15,1.18],Math.round(z/1.2)%2?C.light:C.sand);}
  for(let z=10;z<25;z+=.55)for(let x=16.3;x<18;x+=.4)box(`sidewalk/brick/${x}/${z}`,[x,.06,z],[.37,.09,.5],C.trim);
  // Raised crate court, accessible from the east ramp. Main street stays level.
  box('site/platform', [0,.4,-4],[12,.8,12],C.sand);
  for(let x=-5.5;x<6;x+=1)for(let z=-9.5;z<2;z+=1)box(`site/tile/${x}/${z}`,[x,.807,z],[.985,.014,.985],C.trim);
  add('site/east-ramp','ramp',[8,.4,-4.5],[4,.8,5],C.pave);
  wall('site/front-wall',0,2.15,12.4,1.65,.5);wall('site/west-wall',-6.1,-4,.45,1.6,12);
  wall('site/east-south-wall',6.1,.1,.45,1.5,3.7);wall('site/east-north-wall',6.1,-8.6,.45,1.5,2.7);
  // Foreground return wall forces a choice of approach and hides enemy spawns.
  wall('entry/blind-return',12,7,7.6,3.25,.65);wall('entry/left-corner',5.5,11,1,4,7,C.sand);
  building('entry/west-house',-4.2,12.8,14.5,9,7.8,C.sand);building('entry/east-house',20,17,7.4,18,9.4);
  building('west/market',-19,3,7,23,6.5,C.sand);building('west/tower',-16.6,-15,3.8,5,7.2,C.sand);
  building('east/residence',20,-12,6,22,7.4);building('rear/residence',-13,-31,9,6,7.3,C.sand);building('rear/right-house',13,-32,10,4,6.3);
  wall('boundary/north',0,-34,44,5,1);wall('boundary/south',0,26,44,5,1);wall('boundary/west',-22,-4,.6,6,60);wall('boundary/east',22,-4,.6,6,60);
  // Western vaulted passage and small service yard: real opening, not a decal.
  arch('west/passage',-11,-11,2.1,2,1.5);wall('west/arch-wing',-7.1,-11,3.4,4.8,1.5);box('west/passage-roof',[-11,4.95,-11],[7.4,.5,1.7],C.sand);
  wall('rear/divider',-5,-23,1,3.2,5);wall('east/corner',14,-18,6,3.3,.6);
  // Hotel: arched windows, two balcony levels, carved railings, rooftop lounge.
  building('hotel',0,-18,19,7,8.9,C.light);
  box('hotel/ground-band',[0,.55,-14.4],[19.1,1.1,.16],C.sand);
  for(const x of [-7.5,-4.5,-1.5,1.5,4.5,7.5]){
    box('hotel/pilaster'+x,[x,4.4,-14.32],[.22,7.8,.3],C.trim);
    window('hotel/tall-window'+x,x+1.1,4.25,-14.3,1.5,3.5);
    for(let j=0;j<12;j++){const a=(j+.5)*Math.PI/12;box(`hotel/window-arch/${x}/${j}`,[x+1.1+Math.cos(a)*.76,6.02+Math.sin(a)*.76,-14.21],[.20,.18,.15],C.teal,false,[0,0,a-Math.PI/2]);}
  }
  for(const y of [2.5,7.15]){box('hotel/balcony-floor'+y,[0,y,-13.8],[19.5,.23,1.35],C.trim);beam('hotel/rail'+y,[-9.6,y+.94,-13.2],[9.6,y+.94,-13.2],.065,C.teal);for(let x=-9.5;x<9.6;x+=.38){box(`hotel/railing/${y}/${x}`,[x,y+.55,-13.2],[.025,.8,.035],C.teal);box(`hotel/railing-cross/${y}/${x}`,[x,y+.52,-13.2],[.025,.62,.035],C.teal,false,[0,0,.5]);}}
  for(const x of [-6,0,6]){add('hotel/umbrella'+x,'sphere',[x,9.9,-17],[3,.7,3],C.sand);beam('hotel/umbrella-pole'+x,[x,9,-17],[x,9.9,-17],.05);}
  box('hotel/sign',[8.7,5.9,-13.9],[.9,5.4,.17],C.teal);for(let i=0;i<6;i++)box('hotel/sign-letter'+i,[8.7,3.8+i*.77,-13.79],[.36,.35,.035],C.light);
  // A-site marker built as geometry, survives white/depth exports.
  for(const [k,p,s,r] of [['left',[-.43,.83,-4],[.07,.025,1.8],[0,-.4,0]],['right',[.43,.83,-4],[.07,.025,1.8],[0,.4,0]],['bar',[0,.832,-3.9],[.7,.025,.07],[0,0,0]]])box('site/marker-A/'+k,p,s,C.teal,false,r);
  crate('site/crate-1',-2.9,-2.2,2,1.9,2);crate('site/crate-2',.1,-1.5,1.8,1.7,1.7);crate('site/crate-3',3.7,-7.8,2.2,1.8,2);crate('site/double-stack',-3.5,-8,2,3.3,1.6, .8,false);
  crate('street/crate',7,11,1.7,1.4,1.2,0,false);crate('west/crate',-13,1,1.8,1.8,1.6);crate('rear/crate',4,-24,2.3,1.9,1.8);crate('rear/stack',-8,-27,2,2.6,1.8);crate('east/crate',16,-10,1.6,2.3,2);
  for(const [i,x,z] of [[0,11,-1],[1,12,-1.5],[2,-8,-8],[3,10,-24]])barrel('barrel/'+i,x,z);
  for(const [i,x,z,h] of [[0,-7,-12.5,5.8],[1,8,-12.5,6.7],[2,16,-15,6.3],[3,-15,6,5.2]])palm('palm/'+i,x,z,h);
  // Cables, lamps, dishes, shop shutters and wall fittings establish street scale.
  for(const [i,x,z] of [[0,16,4],[1,15,-22]]){beam('utility/pole'+i,[x,0,z],[x,10,z],.16,C.wood);for(const y of [8.6,9.4]){beam(`utility/crossarm/${i}/${y}`,[x-1,y,z],[x+1,y,z],.1,C.wood);for(const dx of [-.8,0,.8])add(`utility/insulator/${i}/${y}/${dx}`,'cylinder',[x+dx,y+.14,z],[.13,.25,.13],C.light);}}
  for(const dx of [-.8,0,.8])for(let i=0;i<12;i++){const at=t=>[16+dx-t,9.5-Math.sin(t*Math.PI)*1.5,4-26*t];beam(`utility/wire/${dx}/${i}`,at(i/12),at((i+1)/12),.025);}
  for(const [i,x,z,y] of [[0,4,-18,9.5],[1,18,-12,8],[2,-17,2,7]]){add('roof/dish'+i,'sphere',[x,y,z],[1.1,.18,1.1],C.trim,[.7,0,0]);beam('roof/dish-stand'+i,[x,y-.8,z],[x,y,z],.06);}
  for(let i=0;i<4;i++){const x=-9+i*2.4;box('market/shutter'+i,[x,1.4,17.34],[1.8,2.8,.09],C.metal);for(let y=.12;y<2.8;y+=.18)box(`market/shutter-slat/${i}/${y}`,[x,y,17.4],[1.78,.026,.04],C.dark);}
  box('market/awning',[-5,3.35,17.8],[10.5,.12,1.6],C.trim,false,[.1,0,0]);box('pharmacy/sign',[-11.55,3.5,15],[.17,2.4,1.3],C.teal);box('pharmacy/cross-v',[-11.65,3.5,15],[.04,1,.22],C.light);box('pharmacy/cross-h',[-11.65,3.5,15],[.04,.22,.85],C.light);
  for(let i=0;i<7;i++){const z=22-i*5;beam('east/drainpipe'+i,[16.23,.1,z],[16.23,5.5,z],.07,C.metal);box('east/wall-light'+i,[16.18,3.1,z],[.22,.26,.43],C.dark);}
  for(const [key,b] of batches){const mesh=new T.InstancedMesh(b.geometry,b.material,b.items.length);mesh.name='world/'+key;b.items.forEach((p,i)=>mesh.setMatrixAt(i,p.matrix));mesh.computeBoundingSphere();mesh.castShadow=mesh.receiveShadow=true;scene.add(mesh);b.mesh=mesh;rayObjects.push(mesh);}
  scene.updateMatrixWorld(true);
  return {batches,parts,solids,rayObjects,groundHeight,rules:{worldId:WORLD_ID,mapRevision:MAP_REVISION,style:{whiteProfile:WHITE_PROFILE}},
    blocked(point,radius=.32,height=1.78){return Math.abs(point[0])>17.6||point[2]<-33||point[2]>25||solids.some(b=>capsuleHitsBox(point,radius,height,.12,b));},
    manifest(){return {schema:'mainworld4.addressed-surfaces.v1',worldId:WORLD_ID,mapRevision:MAP_REVISION,seed:20260916,rules:this.rules,parts,solids,spawn:SPAWN,routes:ROUTES,addressing:'stable part key + triangle index + barycentric coordinates',geometryDigest:hash32(JSON.stringify(parts)).toString(16)};},
  };
}
