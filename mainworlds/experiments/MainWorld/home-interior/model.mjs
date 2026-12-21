import * as T from 'three';
import {KEYBOARD} from './piano-layout.mjs';
import {walls,doorSpecs,rooms,point,SCALE,HEIGHT,THICKNESS,PIANO,ENTRY_LANDING,BOTTLE} from './layout.mjs';
const unit = new T.Vector3(1,1,1);
export function createHome(scene,{decorate}={}) {
 const source=new T.Group(); source.name='home-reference-v5-piano';
 const rendered=new T.Group();scene.add(rendered);
 const materials={white:new T.MeshStandardMaterial({color:'#e4e7e3',roughness:.92}),light:new T.MeshStandardMaterial({color:'#f4f5f0',roughness:.92}),detail:new T.MeshStandardMaterial({color:'#b9c1bb',roughness:.92}),inset:new T.MeshStandardMaterial({color:'#7c8981',roughness:.92})};
 materials.water=new T.MeshStandardMaterial({color:'#a6c6cc',roughness:.22,metalness:.08});
 const meshes=[],solids=[],doors=[],sections=new Map();let serial=0;
 function mesh(name,geometry,position,mat='white',parent=source,section='furniture',solid=false){
  const m=new T.Mesh(geometry,materials[mat]);m.name=name;m.position.fromArray(position);parent.add(m);
  m.userData={key:`home/${name}/${serial++}`,section,material:mat,projectable:true};meshes.push(m);if(solid)solids.push(m);return m;
 }
 const box=(name,size,p,mat='white',parent=source,section='furniture',solid=false)=>mesh(name,new T.BoxGeometry(...size),p,mat,parent,section,solid);
 const cyl=(name,r,h,p,mat='white',parent=source,section='furniture',solid=false)=>mesh(name,new T.CylinderGeometry(r,r,h,24),p,mat,parent,section,solid);
 const sphere=(name,r,p,mat='white',parent=source,section='furniture')=>mesh(name,new T.SphereGeometry(r,20,12),p,mat,parent,section);
 function line(name,a,b,r=.012,mat='detail',parent=source,section='furniture'){
  const av=new T.Vector3(...a),bv=new T.Vector3(...b),delta=bv.clone().sub(av);const m=cyl(name,r,delta.length(),av.add(bv).multiplyScalar(.5).toArray(),mat,parent,section);m.quaternion.setFromUnitVectors(new T.Vector3(0,1,0),delta.normalize());return m;
 }
 function group(name,x,z,yaw=0,parent=source){const g=new T.Group();g.name=name;const p=point(x,z);g.position.set(p[0],0,p[1]);g.rotation.y=yaw;parent.add(g);return g;}
 box('floor',[10.91,.18,10.11],[0,-.09,0],'light',source,'floor');
 const landing=ENTRY_LANDING;box('entry/landing',[landing.maxX-landing.minX,.18,landing.maxZ-landing.minZ],[(landing.minX+landing.maxX)/2,-.09,(landing.minZ+landing.maxZ)/2],'light',source,'floor');
 box('ceiling',[10.91,.12,10.11],[0,HEIGHT+.06,0],'light',source,'ceiling');
 // A real opening is omitted from the wall, with lintel above each door/window.
 for(const wall of walls){
  const vertical=wall.a[0]===wall.b[0],start=wall.a[vertical?1:0],end=wall.b[vertical?1:0];
  const intervals=[...(wall.doors??[]).map(v=>({start:v[0],end:v[1],kind:'door'})),...(wall.windows??[]).map(v=>({start:v[0],end:v[1],kind:'window'}))].sort((a,b)=>a.start-b.start);
  function segment(a,b,lo,hi,section){if(b-a<.01||hi<=lo)return;const mid=(a+b)/2,p=vertical?point(wall.a[0],mid):point(mid,wall.a[1]);box(`wall/${wall.id}`,vertical?[THICKNESS,hi-lo,(b-a)*SCALE]:[(b-a)*SCALE,hi-lo,THICKNESS],[p[0],(lo+hi)/2,p[1]],'white',source,section,true);}
  function full(a,b){segment(a,b,0,.72,'walls-low');segment(a,b,.72,HEIGHT,'walls-high');}
  let cursor=start;
  for(const opening of intervals){full(cursor,opening.start);if(opening.kind==='door')segment(opening.start,opening.end,2.15,HEIGHT,'walls-high');else{
   segment(opening.start,opening.end,0,.72,'walls-low');segment(opening.start,opening.end,.72,.93,'walls-high');segment(opening.start,opening.end,2.23,HEIGHT,'walls-high');
   const q=vertical?point(wall.a[0],(opening.start+opening.end)/2):point((opening.start+opening.end)/2,wall.a[1]);
   const length=(opening.end-opening.start)*SCALE;
   box(`window/${wall.id}/sill`,vertical?[.28,.045,length]:[length,.045,.28],[q[0],.95,q[1]],'light',source,'walls-high');
   for(const y of [.98,2.20])box(`window/${wall.id}/rail`,vertical?[.06,.035,length]:[length,.035,.06],[q[0],y,q[1]],'detail',source,'walls-high');
   for(const a of [opening.start,(opening.start+opening.end)/2,opening.end]){const p=vertical?point(wall.a[0],a):point(a,wall.a[1]);box(`window/${wall.id}/mullion`,[.035,1.25,.035],[p[0],1.59,p[1]],'detail',source,'walls-high');}
  }cursor=opening.end;}full(cursor,end);
 }
 for(const spec of doorSpecs){
  const g=group(`door/${spec.id}`,...spec.hinge);g.rotation.y=spec.yaw;
  const section=`door/${spec.id}`;
  // Slightly overlap the doorway edges so a closed leaf leaves no visible light gaps.
  box(`door/${spec.id}/panel`,[spec.width+.008,2.158,.044],[spec.width/2,1.075,0],'white',g,section,true);
  for(const y of [.59,1.59])box(`door/${spec.id}/inset`,[spec.width-.20,.73,.016],[spec.width/2,y,.028],'light',g,section);
  for(const z of [-.045,.045]){cyl('door/handle-mount',.025,.02,[spec.width-.15,1.01,z],'detail',g,section).rotation.x=Math.PI/2;line('door/lever',[spec.width-.24,1.02,z*1.5],[spec.width-.10,1.02,z*1.5],.012,'detail',g,section);}
  for(const y of [.25,1.8])cyl('door/hinge',.014,.09,[0,y,0],'detail',g,section);
  doors.push({...spec,root:g,target:spec.yaw,section});
 }
 // Kitchen: top run, return with sink, two cooking rings, lower cabinetry.
 function cabinet(name,w,d,x,z,parent=source){const g=parent===source?group(name,x,z):parent;box(name+'/body',[w,.86,d],[0,.43,0],'white',g,'furniture',true);box(name+'/top',[w+.025,.045,d+.025],[0,.895,0],'light',g);for(let a=-w/2+.3;a<w/2;a+=.6){box(name+'/front',[.575,.68,.026],[a,.45,d/2+.018],'light',g);line(name+'/pull',[a-.1,.71,d/2+.042],[a+.1,.71,d/2+.042],.008,'detail',g);}return g;}
 cabinet('kitchen/north',3.99,.52,95,26);
 const sink=cabinet('kitchen/return',.52,1.9,171,74);
 box('sink/rim',[.46,.025,.64],[0,.928,-.16],'detail',sink);box('sink/bowl',[.37,.025,.53],[0,.935,-.16],'inset',sink);
 line('sink/tap',[.16,.94,-.52],[.16,1.19,-.52],.017,'detail',sink);line('sink/spout',[.16,1.19,-.52],[-.04,1.19,-.52],.017,'detail',sink);
 const stove=group('kitchen/hob',143,26);box('hob/base',[.79,.018,.45],[0,.93,0],'detail',stove);
 for(const x of [-.20,.20])mesh('hob/ring',new T.TorusGeometry(.105,.013,8,28),[x,.95,0],'inset',stove).rotation.x=Math.PI/2;
 // Same bottle dimensions as the fitted MANO contact model; all pieces move together.
 const bottleRoot=new T.Group();bottleRoot.name='kitchen/bottle';bottleRoot.position.fromArray(BOTTLE.position);source.add(bottleRoot);
 const bottleMesh=(name,geo,p,mat='light')=>mesh('bottle/'+name,geo,p,mat,bottleRoot,'dynamic');
 bottleMesh('body',new T.CylinderGeometry(.033,.034,.17,32),[0,-.015,0]);
 bottleMesh('shoulder',new T.CylinderGeometry(.016,.033,.035,32),[0,.0875,0]);
 bottleMesh('neck',new T.CylinderGeometry(.016,.016,.024,24),[0,.117,0]);
 bottleMesh('cap',new T.CylinderGeometry(.019,.019,.018,24),[0,.137,0],'detail');
 for(const y of [-.083,-.07,.035]){const ring=bottleMesh('ring',new T.TorusGeometry(.0338,.0011,8,32),[0,y,0],'white');ring.rotation.x=Math.PI/2;}
 const bottle={root:bottleRoot,homePosition:bottleRoot.position.clone(),held:false};
 // Dining table and six chairs follow the left-side arrangement in the reference.
 const table=group('dining/table',47,94);box('table/top',[.72,.06,1.87],[0,.77,0],'light',table,'furniture',true);
 for(const x of [-.28,.28])for(const z of [-.78,.78])box('table/leg',[.055,.74,.055],[x,.37,z],'white',table,'furniture',true);
 function chair(x,z,yaw){const g=group('dining/chair',x,z,yaw);box('chair/seat',[.42,.065,.43],[0,.47,0],'light',g,'furniture',true);box('chair/back',[.43,.48,.05],[0,.73,.20],'white',g,'furniture',true);for(const xx of [-.16,.16])for(const zz of [-.15,.15])box('chair/leg',[.04,.45,.04],[xx,.225,zz],'detail',g);}
 chair(47,49,Math.PI);chair(47,139,0);for(const z of [80,110]){chair(25,z,-Math.PI/2);chair(68,z,Math.PI/2);}
 // The unlabeled gridded areas are interpreted as storage, not invented extra rooms.
 for(const y of [25,45,65,85,103]){const g=group('utility/west-storage',197,y);box('storage/body',[.43,1.95,.45],[0,.975,0],'white',g,'furniture',true);box('storage/front',[.035,1.82,.405],[.24,.98,0],'light',g);}
 for(const x of [216,237,258,271]){const g=group('utility/north-storage',x,25);box('storage/body',[.45,1.95,.45],[0,.975,0],'white',g,'furniture',true);box('storage/front',[.41,1.82,.028],[0,.98,.24],'light',g);}
 const storage=group('living/storage',245,391);box('storage/base',[1.62,.74,.70],[0,.37,0],'white',storage,'furniture',true);box('storage/top',[1.65,.03,.73],[0,.755,0],'light',storage);for(let i=0;i<5;i++)for(const y of [.21,.55])box('storage/panel',[.30,.30,.025],[-.64+i*.32,y,-.367],'light',storage);
 // Beds: retain the two positions/head directions, normalize schematic bed lengths to 2 m.
 function bed(name,x,z,yaw){const g=group(name,x,z,yaw);box(name+'/frame',[1.5,.28,2.05],[0,.19,0],'white',g,'furniture',true);box(name+'/mattress',[1.45,.20,1.99],[0,.43,0],'light',g,'furniture',true);box(name+'/duvet',[1.46,.10,1.47],[0,.56,.22],'white',g);box(name+'/headboard',[1.57,.85,.08],[0,.49,-1.05],'white',g,'furniture',true);for(const xx of [-.37,.37]){const pillow=box(name+'/pillow',[.61,.12,.36],[xx,.60,-.69],'light',g);pillow.rotation.x=.08;}}
 bed('bedroom-north/bed',373,59,0);bed('bedroom-south/bed',373,363,Math.PI);
 const sofa=group('living/sofa',144,394,Math.PI);box('sofa/base',[1.52,.27,.64],[0,.23,0],'white',sofa,'furniture',true);box('sofa/back',[1.53,.52,.15],[0,.58,-.31],'white',sofa,'furniture',true);for(const x of [-.73,.73])box('sofa/arm',[.13,.48,.70],[x,.38,0],'light',sofa);for(const x of [-.34,.34]){box('sofa/cushion',[.62,.14,.53],[x,.43,.025],'light',sofa);box('sofa/back-cushion',[.63,.35,.10],[x,.67,-.20],'light',sofa);}
 // Basin, bathtub, shower tray and toilet with recognizable white-model silhouettes.
 const basin=group('washroom/basin',346,170);cyl('basin/pedestal',.11,.72,[0,.36,0],'white',basin,'furniture',true);sphere('basin/bowl',.23,[0,.78,0],'light',basin).scale.set(1,.35,1);cyl('basin/hollow',.15,.016,[0,.854,0],'detail',basin);line('basin/tap',[0,.85,-.15],[0,1.03,-.15],.016,'detail',basin);
 const tub=group('bath/tub',390,174);
 box('tub/bottom',[1.14,.12,.66],[0,.06,0],'white',tub,'furniture',true);
 for(const x of [-.54,.54]){box('tub/wall',[.07,.44,.66],[x,.34,0],'white',tub,'furniture',true);box('tub/rim',[.075,.05,.67],[x,.535,0],'light',tub);}
 for(const z of [-.30,.30]){box('tub/wall',[1.12,.44,.07],[0,.34,z],'white',tub,'furniture',true);box('tub/rim',[1.12,.05,.075],[0,.535,z],'light',tub);}
 line('tub/tap',[.40,.54,-.24],[.40,.76,-.24],.018,'detail',tub);
 line('tub/spout',[.40,.76,-.24],[.40,.76,-.05],.018,'detail',tub);
 line('tub/outlet',[.40,.76,-.05],[.40,.71,-.05],.018,'detail',tub);
 const lever=box('tub/tap-lever',[.14,.025,.04],[.40,.785,-.24],'detail',tub,'dynamic');
 const water=box('tub/water',[1.00,.008,.52],[0,.15,0],'water',tub,'dynamic');
 const stream=cyl('tub/running-water',.012,1,[.40,.43,-.05],'water',tub,'dynamic');
 const bath={open:false,level:.15,minLevel:.125,maxLevel:.48,area:1.00*.52,flowRate:.013,root:tub,lever,water,stream,
  toggle(){this.open=!this.open;this.update(0);return this.open;},
  update(dt){this.level=Math.min(this.maxLevel,this.level+(this.open?this.flowRate/this.area*dt:0));water.position.y=this.level;lever.rotation.y=this.open?-Math.PI/2:0;stream.visible=this.open;stream.scale.y=.71-this.level;stream.position.y=(.71+this.level)/2;tub.userData.water={open:this.open,level:this.level};},
  state(){return {open:this.open,level:this.level,fill:(this.level-this.minLevel)/(this.maxLevel-this.minLevel),flowRate:this.open?this.flowRate:0,streamVisible:stream.visible};}
 };bath.update(0);
 const shower=group('bath/shower',429,175);box('shower/tray',[.61,.12,.64],[0,.06,0],'light',shower);box('shower/recess',[.49,.008,.52],[0,.125,0],'detail',shower);line('shower/rail',[.24,.9,-.24],[.24,2.1,-.24],.014,'detail',shower);line('shower/head-arm',[.24,2.1,-.24],[.06,2.1,-.12],.014,'detail',shower);cyl('shower/head',.085,.025,[.06,2.09,-.12],'detail',shower);
 const wc=group('washroom/toilet',430,244,-Math.PI/2);sphere('toilet/pedestal',.23,[0,.26,.05],'white',wc).scale.set(.8,1.05,1.35);sphere('toilet/bowl',.25,[0,.43,.06],'light',wc).scale.set(1,.38,1.3);cyl('toilet/seat',.18,.03,[0,.52,.07],'detail',wc).scale.z=1.35;box('toilet/cistern',[.41,.45,.19],[0,.53,-.23],'white',wc,'furniture',true);cyl('toilet/flush',.018,.006,[.08,.76,-.23],'detail',wc);
 // Grand piano: curved tail, soundboard, raised lid, keyboard, three legs, lyre and bench.
 const piano=new T.Group();piano.name='piano/grand';piano.position.set(PIANO.anchor[0],0,PIANO.anchor[1]+.25);piano.rotation.y=PIANO.yaw;piano.scale.set(PIANO.planScale,1,PIANO.planScale);source.add(piano);
 // The case ends behind the key hinges, leaving the full original black-key length exposed.
 function outline(front=.775){const s=new T.Shape();s.moveTo(-.775,front);s.lineTo(.775,front);s.lineTo(.775,.44);s.bezierCurveTo(.75,.06,.39,-.08,.40,-.44);s.bezierCurveTo(.42,-1.00,.24,-1.4,-.11,-1.4);s.bezierCurveTo(-.51,-1.4,-.775,-1.24,-.775,-.94);s.closePath();return s;}
 function bodyGeo(depth,front=.775){const g=new T.ExtrudeGeometry(outline(front),{depth,bevelEnabled:false,curveSegments:32});g.rotateX(Math.PI/2);return g;}
 mesh('piano/case',bodyGeo(.24),[0,.99,0],'white',piano,'piano',true);
 mesh('piano/soundboard',bodyGeo(.018),[0,1.005,0],'detail',piano,'piano');
 const lid=new T.Group();lid.name='piano/lid-hinge';lid.position.set(-.775,1.06,0);lid.rotation.z=.46;piano.add(lid);
 // The raised lid ends behind the music desk, as on a grand piano.
 const lidMesh=mesh('piano/raised-lid',bodyGeo(.045,.50),[.775,0,0],'light',lid,'piano');
 // Geometry shape y becomes world z with rotateX(+pi/2), with thickness downward.
 for(const x of [-.72,.70])line('piano/rim',[x,1.03,.38],[x,1.03,.775],.025,'light',piano,'piano');
 line('piano/lid-prop',[.53,1.01,.27],[.55,1.70,.27],.017,'detail',piano,'piano');
 for(let i=0;i<26;i++){const x=-.64+i*.039;line('piano/string',[x,1.018,.42],[x*.70-.10,1.018,-1.1+Math.max(0,x)*.7],.0025,'light',piano,'piano');}
 for(const z of [-.8,-.35,.25])box('piano/harp-brace',[1.12,.028,.025],[-.12,1.035,z],'white',piano,'piano');
 box('piano/keybed',[1.57,.12,.41],[0,.79,.95],'white',piano,'piano',true);
 const keyboard=new T.Group();keyboard.name='piano/keyboard';keyboard.scale.set(1/PIANO.planScale,1,1/PIANO.planScale);keyboard.position.z=.815-KEYBOARD.hingeZ/PIANO.planScale;piano.add(keyboard);
 const pianoKeys=[],{keyWidth,keyLength,baseY,hingeZ,halfThickness,blackLength,blackHeight,blackRise}=KEYBOARD;let blacks=0;
 for(let k=0;k<KEYBOARD.whiteKeys;k++){
  const x=(k-(KEYBOARD.whiteKeys-1)/2)*keyWidth,pivot=new T.Group();pivot.position.set(x,baseY,hingeZ);keyboard.add(pivot);
  const key=box('piano/key-white',[keyWidth*(1-.0015/.024),halfThickness*2,keyLength],[0,0,keyLength/2],'light',pivot,'piano-keys');
  const note='CDEFGAB'[k%7]+(1+Math.floor(k/7));key.userData.note=note;key.userData.keyIndex=k;pianoKeys.push({pivot,mesh:key,x,note});
  if(k<KEYBOARD.whiteKeys-1&&![2,6].includes(k%7)){box('piano/key-black',[keyWidth*(.014/.024),blackHeight,blackLength],[x+keyWidth/2,baseY+halfThickness+blackRise-blackHeight/2,hingeZ+blackLength/2],'inset',keyboard,'piano');blacks++;}
 }
 // Leave room below the deeper key travel instead of letting keys intersect their support.
 const keybed=meshes.find(m=>m.name==='piano/keybed');keybed.position.y=.78;keybed.scale.y=.7;
 box('piano/fallboard',[1.47,.14,.038],[0,.99,.785],'white',piano,'piano');
 for(const x of [-.79,.79])box('piano/cheek',[.075,.14,.40],[x,.855,.94],'white',piano,'piano');
 const desk=box('piano/music-desk',[.62,.34,.028],[0,1.175,.58],'light',piano,'piano');desk.rotation.x=-.18;
 for(const [x,z] of [[-.65,.60],[.64,.59],[-.30,-1.11]]){const leg=cyl('piano/leg',.058,.70,[x,.43,z],'white',piano,'piano',true);leg.scale.z=.85;cyl('piano/caster',.05,.04,[x,.065,z],'detail',piano,'piano').rotation.z=Math.PI/2;}
 for(const x of [-.14,.14])line('piano/lyre',[x,.74,.55],[x,.19,.68],.018,'white',piano,'piano');box('piano/lyre-base',[.37,.055,.16],[0,.18,.70],'white',piano,'piano');for(const x of [-.10,0,.10])box('piano/pedal',[.054,.023,.18],[x,.13,.82],'detail',piano,'piano');
 box('piano/bench-seat',[1.0,.12,.40],[0,.51,2.315],'light',piano,'piano',true);for(const x of [-.40,.40])for(const z of [2.185,2.445])box('piano/bench-leg',[.045,.45,.045],[x,.225,z],'white',piano,'piano',true);
 decorate?.({box,materials});
 source.updateMatrixWorld(true);
 // Merge static geometry by material/section. Preserve source mesh and triangle addresses.
 const groups=new Map();
 for(const m of meshes){if(['dynamic','piano-keys'].includes(m.userData.section))continue;const key=m.userData.section+'|'+m.userData.material;if(!groups.has(key))groups.set(key,[]);groups.get(key).push(m);}
 const batches=[];
 for(const [key,list] of groups){const [section,material]=key.split('|'),door=doors.find(d=>d.section===section),parent=door?.root;
  const positions=[],normals=[],inverse=parent?parent.matrixWorld.clone().invert():new T.Matrix4();let triangle=0;
  for(const m of list){const g=m.geometry.index?m.geometry.toNonIndexed():m.geometry.clone(),matrix=inverse.clone().multiply(m.matrixWorld);g.applyMatrix4(matrix);positions.push(...g.attributes.position.array);normals.push(...g.attributes.normal.array);m.userData.triangleStart=triangle;triangle+=g.attributes.position.count/3;g.dispose();}
  const geometry=new T.BufferGeometry();geometry.setAttribute('position',new T.Float32BufferAttribute(positions,3));geometry.setAttribute('normal',new T.Float32BufferAttribute(normals,3));geometry.computeBoundingSphere();const batch=new T.Mesh(geometry,materials[material]);batch.name=key;rendered.add(batch);batches.push({batch,section,door});if(!sections.has(section))sections.set(section,[]);sections.get(section).push(batch);
 }
 const edgeMaterial=new T.LineBasicMaterial({color:'#687b6b',transparent:true,opacity:.20});
 for(const section of [...sections.keys()]){
  const list=meshes.filter(m=>m.userData.section===section),door=doors.find(d=>d.section===section),inverse=door?door.root.matrixWorld.clone().invert():new T.Matrix4(),positions=[];
  for(const m of list){const g=new T.EdgesGeometry(m.geometry,35);g.applyMatrix4(inverse.clone().multiply(m.matrixWorld));positions.push(...g.attributes.position.array);g.dispose();}
  const g=new T.BufferGeometry();g.setAttribute('position',new T.Float32BufferAttribute(positions,3));const batch=new T.LineSegments(g,edgeMaterial);batch.name='outline/'+section;rendered.add(batch);batches.push({batch,section,door});
 }
 const dynamics=meshes.filter(m=>m.userData.section==='dynamic').map(source=>{const batch=new T.Mesh(source.geometry,source.material);batch.matrixAutoUpdate=false;rendered.add(batch);return {source,batch};});
 const keyInstances=new T.InstancedMesh(pianoKeys[0].mesh.geometry,materials.light,pianoKeys.length);keyInstances.name='piano/keys';keyInstances.frustumCulled=false;rendered.add(keyInstances);
 function mode(value){for(const {batch,section} of batches)batch.visible=!(section==='ceiling'&&value!=='walk')&&!(section==='walls-high'&&value!=='walk');}
 function sync(){source.updateMatrixWorld(true);for(let i=0;i<pianoKeys.length;i++){keyInstances.setMatrixAt(i,pianoKeys[i].mesh.matrixWorld);keyInstances.setColorAt(i,new T.Color(pianoKeys[i].pivot.rotation.x>.003?'#cbd9bf':'#ffffff'));}keyInstances.instanceMatrix.needsUpdate=true;keyInstances.instanceColor.needsUpdate=true;for(const {batch,door} of batches)if(door){batch.matrixAutoUpdate=false;batch.matrix.copy(door.root.matrixWorld);}for(const {source,batch} of dynamics){batch.matrix.copy(source.matrixWorld);batch.visible=source.visible&&source.parent.visible;}rendered.updateMatrixWorld(true);}
 function colliders(){source.updateMatrixWorld(true);return solids.map(m=>{m.geometry.computeBoundingBox();const b=m.geometry.boundingBox.clone().applyMatrix4(m.matrixWorld);return {mesh:m,key:m.userData.key,min:b.min.toArray(),max:b.max.toArray()};});}
 mode('overview');sync();
 return {source,rendered,meshes,materials,doors,piano,keyboard,pianoKeys,bath,bottle,sections,mode,sync,colliders,rooms,metadata:{width:10.75,depth:9.95,height:HEIGHT,scale:SCALE,piano:{...PIANO,blackKeys:blacks},meshCount:meshes.length,drawBatches:batches.length,triangles:meshes.reduce((n,m)=>n+(m.geometry.index?.count??m.geometry.attributes.position.count)/3,0)}};
}
