import * as T from 'three';
import {buildReferenceDragon,updateWingSurface,updateReferencePose} from './dragon-model.mjs';

const clamp=T.MathUtils.clamp;
const vec=a=>new T.Vector3(...a);
const rotate=(x,z,yaw)=>[Math.cos(yaw)*x+Math.sin(yaw)*z,-Math.sin(yaw)*x+Math.cos(yaw)*z];
const stroke=phase=>{const p=((phase%1)+1)%1;return p<.4?.5-.92*(1-Math.cos(Math.PI*p/.4))/2:-.42+.92*(1-Math.cos(Math.PI*(p-.4)/.6))/2;};

// Pose in one wing's local space, then mirror the finished pose. Rotating
// mirrored groups in the same direction makes the wings flap oppositely.
function flightWingPose(spread,phase,effort){
 const p=((phase%1)+1)%1,recovery=p>.4?Math.sin(Math.PI*(p-.4)/.6)**2:0;
 const points=spread.map(p=>[...p]);
 const hinge=(ids,pivot,angle,axis)=>{
  const c=Math.cos(angle),s=Math.sin(angle);
  for(const i of ids){const q=points[i],x=q[0]-pivot[0],v=q[axis]-pivot[axis];q[0]=pivot[0]+x*c-v*s;q[axis]=pivot[axis]+x*s+v*c;}
 };
 // The outer wing sweeps back and folds on the slower recovery stroke.
 hinge([2,3,4,5,6],[...points[1]],.36*recovery,2);
 hinge([2,3,4,5,6],[...points[1]],.20*recovery,1);
 // The wrist follows the shoulder with a delay, instead of a rigid paddle.
 hinge([3,4,5,6],[...points[2]],effort*(stroke(phase-.085)-stroke(phase))*.8-.12*recovery,1);
 hinge([0,1,2,3,4,5,6],[0,0,0],stroke(phase)*effort,1);
 // The trailing membrane yields slightly; its attachment to the torso stays fixed.
 for(const i of [4,5,6])points[i][1]+=.28*effort*Math.sin(2*Math.PI*(phase-.12))*(i===6?.4:1);
 return points;
}

// A rigged, geometric creature: articulated wings, neck, jaws, claws and tail.
// Animation updates only this rig; it does not rebuild static town geometry.
export class RideableDragon{
 constructor(scene,{actor,groundAt,colliders,notify}){
  this.actor=actor;this.groundAt=groundAt;this.colliders=colliders;this.notify=notify;
  this.position=[0,26.03,213];this.yaw=0;this.mounted=false;this.grounded=true;this.lookYaw=0;this.lookPitch=-.03;this.cameraDistance=36;this.lift=0;this.speed=0;this.wingOpen=0;this.parts=[];
  this.wingPhase=0;this.wingEffort=1;this.wingFrequency=.8;
  this.root=new T.Group();this.root.name='dragon/elder';scene.add(this.root);
  buildReferenceDragon(this);
 }
 mesh(parent,key,geometry,material,position,scale,rotation=[0,0,0]){const m=new T.Mesh(this.geometries[geometry],this.materials[material]);m.name='dragon/'+key;m.position.set(...position);m.scale.set(...scale);m.rotation.set(...rotation);m.castShadow=m.receiveShadow=true;parent.add(m);this.parts.push(m);return m;}
 limbSkin(parent,key,points,radii,material='scale',flatten=.92){
  const curve=new T.CatmullRomCurve3(points.map(vec)),radiusCurve=new T.CatmullRomCurve3(radii.map(r=>new T.Vector3(r,0,0)),false,'catmullrom',.35);
  const rings=40,sides=20,frames=curve.computeFrenetFrames(rings,false),vertices=[],indices=[],uv=[];
  for(let i=0;i<=rings;i++){
   const c=curve.getPointAt(i/rings),r=radiusCurve.getPoint(curve.getUtoTmapping(i/rings)).x;
   for(let j=0;j<sides;j++){const a=j/sides*Math.PI*2,p=c.clone().addScaledVector(frames.normals[i],Math.cos(a)*r).addScaledVector(frames.binormals[i],Math.sin(a)*r*flatten);vertices.push(...p.toArray());uv.push(j/sides*2*Math.PI*r/1.7,i/rings*curve.getLength()/1.7);}
  }
  for(let i=0;i<rings;i++)for(let j=0;j<sides;j++){const a=i*sides+j,b=(i+1)*sides+j,c=i*sides+(j+1)%sides,d=(i+1)*sides+(j+1)%sides;indices.push(a,c,b,c,d,b);}
  for(const end of [0,1]){const center=vertices.length/3,c=curve.getPoint(end);vertices.push(c.x,c.y,c.z);uv.push(.5,end*curve.getLength()/1.7);for(let j=0;j<sides;j++){const a=end*rings*sides+j,b=end*rings*sides+(j+1)%sides;indices.push(center,...(end?[a,b]:[b,a]));}}
  const geo=new T.BufferGeometry();geo.setAttribute('position',new T.Float32BufferAttribute(vertices,3));geo.setAttribute('uv',new T.Float32BufferAttribute(uv,2));geo.setIndex(indices);geo.computeVertexNormals();this.geometries[key]=geo;
  const mesh=this.mesh(parent,key,key,material,[0,0,0],[1,1,1]);mesh.userData.skinStart=[...points[0]];mesh.userData.skinEnd=[...points.at(-1)];return mesh;
 }
 orientBone(m,a,b,r){const delta=vec(b).sub(vec(a));m.position.copy(vec(a).add(vec(b)).multiplyScalar(.5));m.quaternion.setFromUnitVectors(new T.Vector3(0,1,0),delta.clone().normalize());m.scale.set(r,delta.length(),r);}
 bone(parent,key,a,b,r,material){const m=this.mesh(parent,key,'cylinder',material,[0,0,0],[1,1,1]);this.orientBone(m,a,b,r);return m;}
 coneBetween(parent,key,a,b,r,material){const m=this.mesh(parent,key,'cone',material,[0,0,0],[1,1,1]);this.orientBone(m,a,b,r);return m;}
 state(){return {name:'Elder Dragon of Silverhaven',mounted:this.mounted,grounded:this.grounded,position:[...this.position],yaw:this.yaw,speed:this.speed,wingOpen:this.wingOpen,wingSpanMetres:this.wingSpanMetres,bodyLengthMetres:this.flightPose>.5?27:18.5,flightPose:this.flightPose,seat:this.riderSpine.name,riderLocalPosition:[0,this.riderSpine.position.y-.67,this.riderSpine.position.z],cameraDistance:this.cameraDistance};}
 riderPosition(){const [x,z]=rotate(this.riderSpine.position.x,this.riderSpine.position.z,this.yaw);return [this.position[0]+x,this.position[1]+this.riderSpine.position.y-.67,this.position[2]+z];}
 camera(){
  const heading=this.yaw+this.lookYaw,dir=[-Math.sin(heading),0,-Math.cos(heading)],rider=this.riderPosition();
  if(this.actor.perspective==='first'){
   // Share the third dorsal spine anchor with the rider, at their eye height.
   const eye=[rider[0],rider[1]+1.63,rider[2]];
   return {position:eye,target:eye.map((x,i)=>x+(i===1?Math.sin(this.lookPitch):dir[i]*Math.cos(this.lookPitch))),fov:88};
  }
  const anchor=[rider[0],rider[1]+2.45,rider[2]];
  const desired=[anchor[0]-dir[0]*this.cameraDistance,anchor[1]+16,anchor[2]-dir[2]*this.cameraDistance];
  let nearest=1;
  // Shorten the scenic boom at real walls and the cave roof; never put the
  // camera through the mountain just to get a more distant view of the dragon.
  for(const box of this.colliders){
   if(!box.solid)continue;
   const [ox,oz]=rotate(anchor[0]-box.center[0],anchor[2]-box.center[2],-box.yaw),[ex,ez]=rotate(desired[0]-box.center[0],desired[2]-box.center[2],-box.yaw);
   const origin=[ox,anchor[1]-box.center[1],oz],delta=[ex-ox,desired[1]-anchor[1],ez-oz];let low=0,high=1;
   for(let i=0;i<3;i++){const half=box.half[i]+.2;if(Math.abs(delta[i])<1e-8){if(Math.abs(origin[i])>half)high=-1;continue;}let a=(-half-origin[i])/delta[i],b=(half-origin[i])/delta[i];if(a>b)[a,b]=[b,a];low=Math.max(low,a);high=Math.min(high,b);}
   if(low<=high&&high>=0&&low<nearest)nearest=Math.max(.06,low-.025);
  }
  for(let t=.025;t<nearest;t+=.025){const p=anchor.map((x,i)=>x+(desired[i]-x)*t),floor=this.groundAt(p[0],p[2]);const roof=p[2]>195&&p[2]<232&&Math.abs(p[0])<15?26+17*Math.sqrt(1-(p[0]/15)**2):Infinity;
   if(p[1]<floor+.25||p[1]>roof-.4){nearest=Math.max(.06,t-.025);break;}
  }
  return {position:anchor.map((x,i)=>x+(desired[i]-x)*nearest),target:[anchor[0]+dir[0]*16,anchor[1]+Math.sin(this.lookPitch)*35,anchor[2]+dir[2]*16],fov:82};
 }
 nearby(){return !this.mounted&&this.grounded&&Math.hypot(this.actor.position[0]-this.position[0],this.actor.position[2]-this.position[2])<7.5&&Math.abs(this.actor.position[1]-this.position[1])<2;}
 collider(){return {key:'dragon/body',entityKey:'dragon',center:[this.position[0],this.position[1]+3.5,this.position[2]],half:[2.3,2.6,4.7],yaw:this.yaw,solid:true,walkable:false};}
 attachRider(){this.actor.position=this.riderPosition();this.actor.yaw=this.yaw+this.lookYaw;this.actor.pitch=this.lookPitch;this.actor.jumpHeight=this.actor.jumpVelocity=0;this.actor.flying=false;}
 interact(){
  if(!this.mounted){if(!this.nearby())return false;this.mounted=true;this.lookYaw=0;this.lookPitch=-.03;this.actor.perspective='first';this.attachRider();this.notify('Mounted the dragon. W/S Forward/Back, A/D Turn, J/K Ascend/Descend; Scroll adjusts view distance.');return true;}
  if(!this.grounded){this.notify('Press K to descend to open ground, then press E after landing to dismount.');return true;}
  for(const [side,forward] of [[3.2,0],[-3.2,0],[4.8,0],[-4.8,0],[0,-7],[0,7]]){
   const [dx,dz]=rotate(side,forward,this.yaw),x=this.position[0]+dx,z=this.position[2]+dz,y=this.groundAt(x,z);
   if(!Number.isFinite(y)||Math.abs(y-this.position[1])>1.3)continue;
   const point=[x,y,z];if(this.actor.blocked(point))continue;
   this.mounted=false;this.actor.rules.thirdPersonDistance=4.3;this.actor.position=point;this.actor.yaw=this.yaw;this.actor.pitch=-.08;this.actor.jumpHeight=this.actor.jumpVelocity=0;this.notify('Dismounted safely. The dragon will wait for you here.');return true;
  }
  this.notify('Not enough clearance on either side; move to more open ground before dismounting.');return true;
 }
 look(dx,dy){this.lookYaw=clamp(this.lookYaw-dx*.003,-2.7,2.7);this.lookPitch=clamp(this.lookPitch-dy*.0025,-.8,.8);this.attachRider();}
 blocked(point,yaw){
  if(Math.abs(point[0])>180||point[2]<-151||point[2]>330||point[1]>150)return true;
  for(const offset of [-6,0,6]){
   const [dx,dz]=rotate(0,offset,yaw),p=[point[0]+dx,point[1],point[2]+dz];
   // The cave has a curved roof; its headroom cannot be represented by a box.
   if(p[2]>195&&p[2]<232&&Math.abs(p[0])<18){const roof=26+17*Math.sqrt(Math.max(0,1-(Math.min(15,Math.abs(p[0])+2.3)/15)**2));if(p[1]+14>roof)return true;}
   for(const b of this.colliders){if(!b.solid||b.center[1]+b.half[1]<=p[1]+.45||b.center[1]-b.half[1]>=p[1]+14)continue;const [x,z]=rotate(p[0]-b.center[0],p[2]-b.center[2],-b.yaw);if(Math.hypot(Math.max(0,Math.abs(x)-b.half[0]),Math.max(0,Math.abs(z)-b.half[2]))<2.5)return true;}
  }
  return false;
 }
 step(input,dt,time){
  if(this.mounted){
   const turn=(input.side??0)*dt*(this.grounded?.6:.85),yaw=this.yaw-turn;if(!this.blocked(this.position,yaw))this.yaw=yaw;
   if(input.jump)this.lift=.8;this.lift=Math.max(0,this.lift-dt);
   const vertical=input.vertical??0,throttle=input.forward??0,targetSpeed=throttle*(this.grounded?5:input.run?25:15);this.speed+=(targetSpeed-this.speed)*Math.min(1,dt*3.5);
   const d=[-Math.sin(this.yaw)*this.speed*dt,(vertical||this.lift>0?vertical||1:0)*7*dt,-Math.cos(this.yaw)*this.speed*dt],steps=Math.max(1,Math.ceil(Math.hypot(...d)/.22));
   for(let i=0;i<steps;i++){
    const next=this.position.map((x,j)=>x+d[j]/steps),floor=this.groundAt(next[0],next[2]);
    if(this.grounded&&vertical<=0&&this.lift===0){if(!Number.isFinite(floor))continue;if(floor>this.position[1]+.5)continue;next[1]=floor;}
    else if(Number.isFinite(floor)&&next[1]<=floor+.06&&vertical<=0)next[1]=floor;
    // Water is not a landing surface. Hover above it until the rider reaches
    // a supported shore; do not let repeated descent submerge the creature.
    if(!Number.isFinite(floor)&&next[1]<.5)next[1]=.5;
    if(next[1]<-1)continue;
    if(!this.blocked(next,this.yaw)){this.position=next;this.grounded=Number.isFinite(floor)&&Math.abs(next[1]-floor)<.065;if(vertical>0||this.lift>0)this.grounded=false;}
   }
   this.attachRider();
  }
  const cave=this.position[2]>190&&this.position[2]<238&&Math.abs(this.position[0])<22;
  const targetOpen=!this.grounded&&!cave?1:0;this.wingOpen+=(targetOpen-this.wingOpen)*Math.min(1,dt*2.8);
  const climbing=(input.vertical??0)>0||this.lift>0,descending=(input.vertical??0)<0,cruise=clamp(Math.abs(this.speed)/15,0,1);
  const effort=climbing?1.08:descending?.55:T.MathUtils.lerp(1,.76,cruise),frequency=climbing?.92:descending?.48:T.MathUtils.lerp(.82,.62,cruise);
  this.wingEffort+=(effort-this.wingEffort)*(1-Math.exp(-dt*3));this.wingFrequency+=(frequency-this.wingFrequency)*(1-Math.exp(-dt*3));
  if(targetOpen)this.wingPhase=(this.wingPhase+dt*this.wingFrequency)%1;
  this.renderPose(time,dt);if(this.mounted)this.attachRider();
 }
 // Pure pose evaluation also restores captured flight state without movement integration.
 renderPose(time,dt=0){
  for(const w of this.wings){
   const flight=flightWingPose(w.spread,this.wingPhase,this.wingEffort);
   const points=w.folded.map((a,i)=>a.map((x,j)=>T.MathUtils.lerp(x,flight[i][j],this.wingOpen)));
   updateWingSurface(w,points);if(w.thumb)w.thumb.position.fromArray(points[1]);
   w.links.forEach(([a,b],i)=>this.orientBone(w.bones[i],points[a],points[b],i<2?.19:.09));
  }
  updateReferencePose(this,dt,time);this.root.position.fromArray(this.position);this.root.rotation.y=this.yaw;
 }
 setWhite(white){for(const [k,m] of Object.entries(this.materials)){if(!m.userData.semantic)m.userData.semantic={color:m.color.clone(),emissive:m.emissive.clone(),intensity:m.emissiveIntensity,map:m.map,bumpMap:m.bumpMap,vertexColors:m.vertexColors};const old=m.userData.semantic;m.color.copy(white?new T.Color('#e4e4e4'):old.color);m.emissive.copy(white?new T.Color(0):old.emissive);m.emissiveIntensity=white?0:old.intensity;m.map=white?null:old.map;m.bumpMap=white?null:old.bumpMap;m.vertexColors=white?false:old.vertexColors;m.needsUpdate=true;}}
}
