import * as T from 'three';

const V=p=>new T.Vector3(...p),mix=T.MathUtils.lerp;
const NECK_SCALE=.8;
const standingNeckPoint=([x,y,z])=>[x,5.5+(y-5.5)*NECK_SCALE,-3.1+(z+3.1)*NECK_SCALE];
const flightNeckZ=z=>-3.9+(z+3.9)*NECK_SCALE;

// Deterministic small-scale surface detail; the reference is a shape guide,
// never a billboard or a photograph pasted on the creature.
function scaleMaps(){
 const canvas=document.createElement('canvas');canvas.width=canvas.height=512;
 const ctx=canvas.getContext('2d');ctx.fillStyle='#969696';ctx.fillRect(0,0,512,512);
 for(let row=-1;row<10;row++)for(let col=-1;col<10;col++){
  const x=col*64+(row%2)*32,y=row*64,noise=(Math.sin(row*31.7+col*47.1)*43758.5)%1;
  ctx.beginPath();ctx.moveTo(x,y-25);ctx.bezierCurveTo(x+35,y-23,x+35,y+8,x,y+32);ctx.bezierCurveTo(x-35,y+8,x-35,y-23,x,y-25);
  const gray=175+noise*15,g=ctx.createLinearGradient(x,y-25,x,y+32);g.addColorStop(0,`rgb(${gray},${gray},${gray})`);g.addColorStop(.45,'#c4c4c4');g.addColorStop(1,'#777777');ctx.fillStyle=g;ctx.fill();ctx.lineWidth=2;ctx.strokeStyle='#5f5f5f';ctx.stroke();
  ctx.beginPath();ctx.moveTo(x-19,y-9);ctx.quadraticCurveTo(x,y-23,x+19,y-9);ctx.strokeStyle='#d8d8d8';ctx.lineWidth=1;ctx.stroke();
 }
 const map=new T.CanvasTexture(canvas);map.wrapS=map.wrapT=T.RepeatWrapping;map.colorSpace=T.SRGBColorSpace;map.anisotropy=8;
 const bump=map.clone();bump.colorSpace=T.NoColorSpace;bump.needsUpdate=true;return {map,bump};
}

function membraneMap(){
 const c=document.createElement('canvas');c.width=c.height=512;const g=c.getContext('2d');g.fillStyle='#b7a99a';g.fillRect(0,0,512,512);
 for(let i=0;i<1800;i++){const x=(i*73.17)%512,y=(i*151.31)%512;g.strokeStyle=`rgba(49,36,31,${.025+(i%7)*.007})`;g.lineWidth=.6;g.beginPath();g.moveTo(x,y);g.lineTo(x+6+(i%11),y+2+(i%4));g.stroke();}
 const m=new T.CanvasTexture(c);m.wrapS=m.wrapT=T.RepeatWrapping;m.colorSpace=T.SRGBColorSpace;m.anisotropy=8;return m;
}

function attach(d,parent,key,geo,material){
 const mesh=new T.Mesh(geo,d.materials[material]);mesh.name='dragon/'+key;mesh.castShadow=mesh.receiveShadow=true;parent.add(mesh);d.parts.push(mesh);return mesh;
}

// A smooth elliptical skin whose upper side follows the curved spine.
// The underside colour is part of this same surface, with no raised belly plates.
function torsoGeometry(sections){
 const curve=new T.CatmullRomCurve3(sections.map(([z,y])=>new T.Vector3(0,y,z)),false,'catmullrom',.45);
 const radius=new T.CatmullRomCurve3(sections.map(([, ,w,h])=>new T.Vector3(w,h,0)),false,'catmullrom',.4);
 const pos=[],uv=[],colors=[],index=[],rings=140,sides=48,length=curve.getLength();
 const rust=new T.Color('#aa4632'),dark=new T.Color('#703326'),gold=new T.Color('#ebc185');
 for(let i=0;i<=rings;i++){
  const u=i/rings,t=curve.getUtoTmapping(u),c=curve.getPoint(t),r=radius.getPoint(t),dir=curve.getTangent(t),up=new T.Vector3(0,-dir.z,dir.y);
  for(let j=0;j<sides;j++){
   const a=j/sides*Math.PI*2,p=c.clone().add(new T.Vector3(Math.cos(a)*r.x,0,0)).addScaledVector(up,Math.sin(a)*r.y);
   pos.push(...p.toArray());uv.push(j/sides*Math.PI*2*(r.x+r.y)/2/1.7,u*length/1.7);
   const underside=T.MathUtils.smoothstep(-Math.sin(a),.42,.86),shade=.13*(1+Math.sin(t*21+a*4));
   const color=rust.clone().lerp(dark,shade).lerp(gold,underside);colors.push(color.r,color.g,color.b);
  }
 }
 for(let i=0;i<rings;i++)for(let j=0;j<sides;j++){const a=i*sides+j,b=(i+1)*sides+j,c=i*sides+(j+1)%sides,e=(i+1)*sides+(j+1)%sides;index.push(a,b,c,c,b,e);}
 for(const end of [0,1]){const center=pos.length/3,c=curve.getPoint(end);pos.push(c.x,c.y,c.z);uv.push(.5,end*length/1.7);colors.push(rust.r,rust.g,rust.b);for(let j=0;j<sides;j++){const a=end*rings*sides+j,b=end*rings*sides+(j+1)%sides;index.push(center,...(end?[b,a]:[a,b]));}}
 const g=new T.BufferGeometry();g.setAttribute('position',new T.Float32BufferAttribute(pos,3));g.setAttribute('uv',new T.Float32BufferAttribute(uv,2));g.setAttribute('color',new T.Float32BufferAttribute(colors,3));g.setIndex(index);g.computeVertexNormals();return g;
}

function spikeGeometry(radius,height){
 const g=new T.ConeGeometry(radius,height,20);g.translate(0,height*.5-.045,0);return g;
}

// Snap small ornaments to the actual local skin instead of guessing positions.
function seatOnSkin(mesh,skin,seed,outward){
 const proxy=new T.Mesh(skin.geometry,new T.MeshBasicMaterial({side:T.DoubleSide}));proxy.updateMatrixWorld(true);
 const n=V(outward).normalize(),hit=new T.Raycaster(V(seed).addScaledVector(n,2),n.clone().negate(),0,4).intersectObject(proxy)[0];
 proxy.material.dispose();
 if(!hit)throw Error('No skin under '+mesh.name);
 mesh.position.copy(hit.point);mesh.quaternion.setFromUnitVectors(new T.Vector3(0,1,0),hit.face.normal.clone().normalize());
}

// Dense membrane fans use the animated finger anchors. Recess the edges
// between fingertips, producing a bat-wing outline instead of a solid paddle.
function wingSurface(){
 const bindings=[],indices=[],uv=[],colors=[],edge=[3,4,5,6,7,0,1,3],radial=9,across=12;
 for(let panel=0;panel<edge.length-1;panel++){
  const start=bindings.length,a=edge[panel],b=edge[panel+1];
  for(let row=0;row<=radial;row++)for(let col=0;col<=across;col++){
   const r=row/radial,t=col/across,scallop=panel<4?.22*Math.sin(Math.PI*t):0,q=r*(1-scallop);
   bindings.push({a,b,t,q,bulge:Math.sin(Math.PI*r)*Math.sin(Math.PI*t)*.18});uv.push(t*1.4,r*2.6);
   const tip=(a===3||a===4||b===3||b===4)?q:Math.max(0,q-.25);
   const color=new T.Color('#b28b6c').lerp(new T.Color('#647f83'),T.MathUtils.smoothstep(tip,.25,1));colors.push(color.r,color.g,color.b);
  }
  for(let row=0;row<radial;row++)for(let col=0;col<across;col++){const a=start+row*(across+1)+col,b=a+across+1;indices.push(a,b,a+1,a+1,b,b+1);}
 }
 const geo=new T.BufferGeometry();geo.setAttribute('position',new T.Float32BufferAttribute(new Float32Array(bindings.length*3),3));geo.setAttribute('uv',new T.Float32BufferAttribute(uv,2));geo.setAttribute('color',new T.Float32BufferAttribute(colors,3));geo.setIndex(indices);return {geo,bindings};
}

export function updateWingSurface(w,points){
 const attr=w.geo.attributes.position;
 if(!w.bindings){points.forEach((p,i)=>attr.setXYZ(i,...p));}
 else for(let i=0;i<w.bindings.length;i++){
  const {a,b,t,q,bulge}=w.bindings[i],p=points[2].map((v,j)=>mix(v,mix(points[a][j],points[b][j],t),q));p[1]-=bulge;attr.setXYZ(i,...p);
 }
 w.pose=points;attr.needsUpdate=true;w.geo.computeVertexNormals();w.geo.computeBoundingSphere();
}

export function updateReferencePose(d,dt,time){
 const target=!d.grounded&&!(d.position[2]>190&&d.position[2]<238&&Math.abs(d.position[0])<22)?1:0;
 d.flightPose+=(target-d.flightPose)*(1-Math.exp(-dt*2.8));
 if(Math.abs(d.flightPose-target)<1e-5)d.flightPose=target;
 const amount=d.flightPose;
 if(d.lastFlightPose!==amount){
  const attr=d.body.geometry.attributes.position;
  for(let i=0;i<attr.array.length;i++)attr.array[i]=mix(d.bodyRest[i],d.bodyFlight[i],amount);
  attr.needsUpdate=true;d.body.geometry.computeVertexNormals();d.body.geometry.computeBoundingSphere();
  for(const part of d.neckAttachments){part.mesh.position.fromArray(part.position.map((v,i)=>mix(v,part.flightPosition[i],amount)));part.mesh.rotation.x=mix(part.rotation,part.flightRotation,amount);}
  d.head.position.fromArray(d.headRest.map((v,i)=>mix(v,[0,5.35,flightNeckZ(-9.3)][i],amount)));
  for(const w of d.wings){w.group.position.y=mix(5.55,5.15,amount);w.group.position.z=mix(-3.4,-3.6,amount);}
  // Extend the curled standing tail behind the body into a long flight rudder.
  const flight=[[0,3.7,3.4],[.1,3.6,6.1],[.25,3.5,8.7],[.4,3.35,11.3],[.3,3.2,13.7],[.1,3.1,15.7],[0,3,17]];
  const points=d.tailPoints.map((p,i)=>p.map((v,j)=>mix(v,flight[i][j],amount))),curve=new T.CatmullRomCurve3(points.map(V)),frames=curve.computeFrenetFrames(40,false),radii=new T.CatmullRomCurve3(d.tailRadii.map(r=>new T.Vector3(r,0,0)),false,'catmullrom',.35);
  const tailAttr=d.tail[0].geometry.attributes.position;
  for(let i=0;i<=40;i++){const u=i/40,t=curve.getUtoTmapping(u),c=curve.getPoint(t),r=radii.getPoint(t).x;for(let j=0;j<20;j++){const a=j/20*Math.PI*2,p=c.clone().addScaledVector(frames.normals[i],Math.cos(a)*r).addScaledVector(frames.binormals[i],Math.sin(a)*r*.92);tailAttr.setXYZ(i*20+j,p.x,p.y,p.z);}}
  for(const end of [0,1]){const c=curve.getPoint(end);tailAttr.setXYZ(820+end,c.x,c.y,c.z);}
  tailAttr.needsUpdate=true;d.tail[0].geometry.computeVertexNormals();d.tail[0].geometry.computeBoundingSphere();
  d.tailCrests.forEach((mesh,i)=>{const t=i/20,c=curve.getPoint(t),r=radii.getPoint(t).x,tangent=curve.getTangent(t);mesh.position.copy(c).add(new T.Vector3(0,r*.8,0));mesh.rotation.y=Math.atan2(tangent.x,tangent.z);});
  d.lastFlightPose=amount;
 }
 // Keep the muzzle looking ahead while the neck changes from upright to extended.
 d.head.rotation.x=.22*amount+.018*Math.sin(time*.85);
 d.legs.forEach((leg,i)=>{leg.rotation.x=mix(Math.sin(time*3+i*Math.PI)*Math.min(.14,Math.abs(d.speed)*.02),i%2===0?1.02:.88,amount);leg.position.y=mix(3.7,3.5,amount);});
}

export function buildReferenceDragon(d){
 const {map,bump}=scaleMaps();
 d.materials={};
 for(const [key,color] of Object.entries({scale:0xa74732,scaleLight:0xb86943,belly:0xdcc18b,horn:0xa99870,wing:0xffffff,wingVein:0x583e36,eye:0xdba83b,pupil:0x171b17,nostril:0x211615,crest:0x613336,skin:0xffffff})){
  const scales=['scale','scaleLight','belly','skin'].includes(key);
  d.materials[key]=new T.MeshStandardMaterial({color,roughness:key==='eye'?.3:.82,metalness:.02,side:key==='wing'?T.DoubleSide:T.FrontSide,map:scales?map:key==='wing'?membraneMap():null,bumpMap:scales?bump:null,bumpScale:scales?.065:0,vertexColors:key==='skin'||key==='wing',emissive:key==='eye'?0x8a4a0e:0,emissiveIntensity:key==='eye'?.25:0});
 }
 d.geometries={sphere:new T.SphereGeometry(1,24,16),cone:new T.ConeGeometry(1,1,12),box:new T.BoxGeometry(1,1,1),cylinder:new T.CylinderGeometry(1,1,1,12)};
 const sections=[[4.2,3.7,.20,.30],[3,3.75,1.25,1.25],[1.5,3.9,1.6,1.65],[-.5,4.3,1.72,1.85],[-2,4.6,1.5,1.5],[-3.1,5.5,1.1,1.15],[-3.55,7,.86,.95],[-3.85,8.65,.71,.80],[-4.6,9.9,.67,.72],[-5.75,10.3,.57,.60]].map(([z,y,w,h])=>{if(z>=-3.1)return [z,y,w,h];const [,ny,nz]=standingNeckPoint([0,y,z]);return [nz,ny,w,h];});
 d.body=attach(d,d.root,'body',torsoGeometry(sections),'skin');
 const back=Array.from({length:141},(_,i)=>new T.Vector3().fromBufferAttribute(d.body.geometry.attributes.position,i*48+12));
 const backAt=(value,axis)=>{
  for(let i=0;i<back.length-1;i++){const a=back[i],b=back[i+1];if((a[axis]-value)*(b[axis]-value)<=0&&Math.abs(b[axis]-a[axis])>1e-6){const t=(value-a[axis])/(b[axis]-a[axis]),p=a.clone().lerp(b,t),dir=b.clone().sub(a);return {p,angle:Math.atan2(dir.y,-dir.z),index:i+t};}}
  return {p:back[back.length-1].clone(),angle:1.2,index:140};
 };

 // Narrow, armoured head, swept horns and serrated cheek frills.
 d.head=new T.Group();d.head.position.fromArray(standingNeckPoint([0,10.3,-5.65]));d.root.add(d.head);
 const skull=torsoGeometry([[1,.04,.4,.42],[.35,.1,.8,.67],[-.5,0,.86,.59],[-1.2,-.2,.61,.36],[-2,-.3,.5,.24],[-2.45,-.37,.20,.12]]);
 const skullMesh=attach(d,d.head,'head/skull',skull,'skin');
 d.limbSkin(d.head,'head/mouth-seam',[[0,-.38,-.5],[0,-.48,-1.2],[0,-.48,-2.15]],[.66,.50,.32],'nostril',.085);
 d.limbSkin(d.head,'head/jaw',[[0,-.49,-.4],[0,-.60,-1.3],[0,-.53,-2.12]],[.60,.46,.27],'belly',.22);
 for(const side of [-1,1]){
  d.mesh(d.head,'head/eye'+side,'sphere','eye',[side*.77,.16,-.57],[.155,.105,.24]);
  d.mesh(d.head,'head/pupil'+side,'sphere','pupil',[side*.907,.17,-.61],[.018,.075,.10]);
  d.limbSkin(d.head,'head/brow'+side,[[side*.52,.12,-1.0],[side*.70,.28,-.56],[side*.58,.37,.12]],[.12,.18,.19],'scaleLight');
  d.mesh(d.head,'head/nostril'+side,'sphere','nostril',[side*.39,-.13,-1.92],[.065,.045,.12],[0,side*.3,0]);
  d.limbSkin(d.head,'head/crown-horn'+side,[[side*.35,.32,.1],[side*.9,1.0,.9],[side*1.04,1.25,1.9],[side*1.16,1.60,3.0]],[.29,.23,.13,.008],'horn');
  d.limbSkin(d.head,'head/temple-horn'+side,[[side*.55,.15,.25],[side*1.25,.5,1.3],[side*1.5,.67,2.05]],[.19,.12,.008],'horn');
  for(let i=0;i<3;i++){
   const frill=attach(d,d.head,`head/frill${side}:${i}`,spikeGeometry(.14,.75-i*.11),'crest');seatOnSkin(frill,skullMesh,[side*.65,.15-i*.2,.32+i*.12],[side,0,0]);
  }
  for(let i=0;i<6;i++)d.coneBetween(d.head,`head/tooth${side}:${i}`,[side*(.37+i*.045),-.39,-1.98+i*.24],[side*(.37+i*.045),-.57-(i%2)*.04,-1.99+i*.24],.042,'horn');
 }
 d.limbSkin(d.head,'head/nose-horn',[[0,-.06,-1.62],[0,.20,-1.72],[0,.48,-1.61]],[.14,.10,.008],'horn');

 // Long forelegs, powerful digitigrade hindquarters and separated hooked claws.
 d.legs=[];
 for(const side of [-1,1])for(const front of [-1,1]){
  const hind=front===1,leg=new T.Group();leg.position.set(side*1.2,3.7,hind?2.35:-2.15);d.root.add(leg);d.legs.push(leg);
  const points=hind?[[-side*.85,.35,0],[side*.25,-.40,-.12],[side*.70,-1.35,-.55],[side*.9,-2.20,.35],[side,-3.05,-.10],[side,-3.35,-.48]]:[[-side*.85,.55,0],[side*.20,-.25,.12],[side*.55,-1.40,.48],[side*.65,-2.2,.28],[side*.72,-2.95,-.12],[side*.8,-3.35,-.5]];
  const legSkin=d.limbSkin(leg,`leg/${side}:${front}/skin`,points,hind?[.75,.87,.57,.32,.24,.27]:[.55,.59,.35,.29,.23,.25]);
  const footX=side*(hind?1:.8);d.mesh(leg,`leg/${side}:${front}/foot`,'sphere','scale',[footX,-3.40,-.70],[.44,.21,.48]);
  for(let i=0;i<3;i++){
   const spread=i-1,tip=[footX+spread*.40,-3.4,-1.46];
   d.limbSkin(leg,`leg/${side}:${front}/toe${i}`,[[footX+spread*.23,-3.38,-.84],[footX+spread*.34,-3.38,-1.17],tip],[.18,.15,.08]);
   d.limbSkin(leg,`leg/${side}:${front}/claw${i}`,[tip,[footX+spread*.47,-3.4,-1.73],[footX+spread*.49,-3.59,-1.92]],[.105,.08,.005],'horn');
  }
  d.limbSkin(leg,`leg/${side}:${front}/dewclaw`,[[footX+side*.25,-3,-.3],[footX+side*.60,-3.17,-.15],[footX+side*.65,-3.37,-.37]],[.14,.09,.006],'horn');
  for(let i=0;i<3;i++){const guard=attach(d,leg,`leg/${side}:${front}/ridge${i}`,spikeGeometry(.065,.17),'scaleLight');seatOnSkin(guard,legSkin,[side*(.6+i*.08),-1.55-i*.34,-.07],[0,0,-1]);}
 }

 // A single tapered, curled tail replaces the chain of visible cylinders.
 d.tail=[];
 const tailPoints=[[0,3.7,3.4],[.8,3.1,5.8],[2.3,2.1,8],[4.6,1.2,9.6],[6.7,.90,9.0],[7.5,1.05,7],[6.8,1.20,5.3]];
 const tail=d.limbSkin(d.root,'tail/skin',tailPoints,[.92,.74,.53,.36,.23,.13,.012]);d.tail.push(tail);d.tailPoints=tailPoints;d.tailRadii=[.92,.74,.53,.36,.23,.13,.012];d.tailCrests=[];
 const tailCurve=new T.CatmullRomCurve3(tailPoints.map(V));
 for(let i=0;i<20;i++){
  const t=i/20,c=tailCurve.getPoint(t),r=mix(.86,.10,t),blade=attach(d,d.root,'tail/crest'+i,spikeGeometry(.1*(1-t)+.04,.5*(1-t)+.1),'crest');blade.position.copy(c).add(new T.Vector3(0,r*.80,0));const tangent=tailCurve.getTangent(t);blade.rotation.y=Math.atan2(tangent.x,tangent.z);d.tailCrests.push(blade);
 }
 // Body spines retain the third-spine rider address requested by the user.
 for(let i=0;i<8;i++){
  const spine=attach(d,d.root,'dorsal-spine'+i,spikeGeometry(.17,.44+(i%2)*.06),'crest'),surface=backAt(-3.5+i,'z');spine.position.copy(surface.p);spine.position.x=0;spine.rotation.x=surface.angle;spine.userData.backIndex=surface.index;
 }
 d.riderSpine=d.parts.find(p=>p.name==='dragon/dorsal-spine2');
 for(let i=0;i<5;i++){
  const crest=attach(d,d.root,'neck/crest'+i,spikeGeometry(.13,.42+i*.025),'crest'),surface=backAt(5.5+(7.7+i*.53-5.5)*NECK_SCALE,'y');crest.position.copy(surface.p);crest.rotation.x=surface.angle;crest.userData.backIndex=surface.index;
 }

 d.wings=[];
 const folded=[[0,0,0],[1.3,2.8,-.6],[2.7,6.7,-1.8],[3.7,8,-1.7],[4.1,5,3.1],[3.5,2.5,6.9],[1.7,.3,5.8],[0,-1.3,2.9]].map(([x,y,z])=>[x*1.12,y*1.03,z*1.1]);
 const spread=[[0,0,0],[3.1,1.5,-1.5],[6.3,2.1,-3],[13.2,1,-3.3],[12.1,-.4,3.2],[8.6,-1.1,7.6],[4.3,-1.3,6.7],[0,-1.3,2.9]].map(([x,y,z])=>[x*1.18,y*1.08,z*1.12]);
 const links=[[0,1],[1,2],[2,3],[2,4],[2,5],[2,6],[0,7]];
 for(const side of [-1,1]){
  const group=new T.Group();group.position.set(side,5.55,-3.4);group.scale.x=side;d.root.add(group);
  d.limbSkin(group,`wing/${side}/socket`,[[-.65,-.15,.7],[-.32,-.08,.35],[0,0,0]],[.40,.29,.20]);
  const {geo,bindings}=wingSurface();attach(d,group,'wing/'+side+'/membrane',geo,'wing');
  const bones=links.map(([a,b],i)=>d.bone(group,`wing/${side}/bone${i}`,folded[a],folded[b],i<2?.18:.075,'wingVein'));
  const w={group,geo,bindings,folded,spread,links,bones};updateWingSurface(w,folded);d.wings.push(w);
  const claw=d.limbSkin(group,`wing/${side}/thumb`,[[0,0,0],[.25,.45,-.2],[.12,.8,-.45]],[.13,.085,.005],'horn');w.thumb=claw;
 }
 d.wingSpanMetres=2*(1+Math.max(...spread.map(p=>p[0])));
 d.root.position.fromArray(d.position);d.root.updateMatrixWorld(true);
 const flightSkin=torsoGeometry([[4.2,3.8,.2,.27],[3,3.9,1.25,1.13],[1.5,4.1,1.6,1.43],[-.5,4.35,1.72,1.5],[-2,4.55,1.4,1.2],[-3.9,4.85,1,.9],[-5.7,4.85,.80,.70],[-7.1,4.95,.70,.59],[-8.35,5.1,.65,.55],[-9.4,5.2,.57,.52]].map(([z,y,w,h])=>[z<-3.9?flightNeckZ(z):z,y,w,h]));
 d.bodyFlight=new Float32Array(flightSkin.attributes.position.array);
 const flightBack=Array.from({length:141},(_,i)=>new T.Vector3().fromBufferAttribute(flightSkin.attributes.position,i*48+12));
 flightSkin.dispose();
 d.flightPose=0;d.bodyRest=new Float32Array(d.body.geometry.attributes.position.array);d.headRest=d.head.position.toArray();
 d.neckAttachments=d.parts.filter(m=>m.name.startsWith('dragon/dorsal-spine')||m.name.startsWith('dragon/neck/crest')).map(mesh=>{const index=mesh.userData.backIndex,i=Math.min(139,Math.floor(index)),t=index-i,p=flightBack[i].clone().lerp(flightBack[i+1],t),dir=flightBack[i+1].clone().sub(flightBack[i]);return {mesh,position:mesh.position.toArray(),rotation:mesh.rotation.x,flightPosition:p.toArray(),flightRotation:Math.atan2(dir.y,-dir.z)};});
 d.initialManifest=d.parts.map(m=>({key:m.name,triangles:(m.geometry.index?.count??m.geometry.attributes.position.count)/3,matrix:m.matrixWorld.toArray()}));
}
