import * as T from 'three';
import {loadHandAndArmModels,createManoHandRig,createSmplhArmRig} from '../smplh-ego-world/shared/smplh-resources.mjs';
import {CONTACT_POSES} from '../smplh-ego-world/shared/ego-contact-poses.mjs';
import {solveEgoArm} from '../MainWorld/worldsystem/ego-primitives.mjs';
import {weaponGeometry} from './world.mjs';
import {loadGrip,GRIP_STORAGE_KEY} from './sword-grip.mjs';
import {WHITE_PROFILE} from '../MainWorld/worldsystem/white-profile.mjs';
const V=a=>new T.Vector3(...a),Q=(x,y,z)=>new T.Quaternion().setFromRotationMatrix(new T.Matrix4().makeBasis(V(x),V(y),V(z)));
const smooth=x=>{x=T.MathUtils.clamp(x,0,1);return x*x*(3-2*x);};
const restQ={right:Q([0,0,-1],[-1,0,0],[0,1,0]),left:Q([0,0,1],[1,0,0],[0,1,0])};
// Reuse MainWorld's surface-fitted cylindrical grasp, including thumb opposition.
const contact=CONTACT_POSES.bottle,gripCenter=V(contact.center),gripQ=new T.Quaternion().setFromAxisAngle(V([0,0,1]),Math.PI/2);
const embeddedQ=new T.Quaternion().setFromEuler(new T.Euler(Math.PI,0,0));
const downQ=new T.Quaternion().setFromEuler(new T.Euler(-2.15,0,-.05));
const blendPose=(a,b,t)=>({joints:a.joints.map((row,i)=>row.map((v,j)=>T.MathUtils.lerp(v,b.joints[i][j],t))),spread:a.spread.map((v,i)=>T.MathUtils.lerp(v,b.spread[i],t)),thumbOpposition:T.MathUtils.lerp(a.thumbOpposition,b.thumbOpposition,t)});
export class WeaponInteractions{
 constructor(scene,builder,{actor,notify,onExtract}){
  Object.assign(this,{scene,builder,actor,notify,onExtract,ready:false,owned:false,pointing:false,pointAmount:0,phase:'embedded',elapsed:0,white:false,pulse:0});
  this.root=new T.Group();this.root.name='traveler/mainworld-hands';scene.add(this.root);this.hands={};this.arms={};this.armState={};this.originals=new Map();
  this.stone=new T.Group();this.stone.name='stone-sword/stone';this.stone.position.set(7,.05,68);scene.add(this.stone);
  const rock=this.material(0x777d77),dark=this.material(0x253b3c),gold=this.material(0xc9ad70,.55);
  this.mesh(new T.CylinderGeometry(.64,.78,.12,9),[0,.06,0],rock,this.stone,'foundation');
  const boulder=this.mesh(new T.IcosahedronGeometry(1,1),[0,.30,0],rock,this.stone,'split-boulder');boulder.scale.set(.65,.36,.40);boulder.rotation.y=.17;
  this.mesh(new T.BoxGeometry(.12,.008,.045),[0,.641,.20],dark,this.stone,'blade-slot');
  for(const side of [-1,1]){const crack=this.mesh(new T.BoxGeometry(.21,.008,.012),[side*.14,.617,.20],dark,this.stone,'fissure/'+side);crack.rotation.z=side*-.15;}
  this.rune=this.mesh(new T.TorusGeometry(.57,.012,6,64),[0,.13,0],gold,this.stone,'oath-ring');this.rune.rotation.x=Math.PI/2;
  for(let i=0;i<9;i++){const a=i/9*Math.PI*2;const rune=this.mesh(new T.BoxGeometry(.035,.014,.11),[Math.cos(a)*.65,.128,Math.sin(a)*.65],gold,this.stone,'rune/'+i);rune.rotation.y=-a;}
  builder.colliders.push({key:'stone-sword/boulder',entityKey:'stone-sword',center:[7,.37,68],half:[.66,.37,.40],yaw:0,solid:true,walkable:false});
  this.sword=this.makeSword();scene.add(this.sword);this.sword.position.set(7,1.20,68.20);this.sword.quaternion.copy(embeddedQ);this.setGrip(loadGrip());addEventListener('storage',e=>{if(e.key===GRIP_STORAGE_KEY)this.setGrip(loadGrip());});
 }
 material(color,metalness=0){const m=new T.MeshStandardMaterial({color,metalness,roughness:metalness?.36:.83});this.originals.set(m,{color:m.color.clone(),metalness,emissive:m.emissive.clone()});return m;}
 mesh(g,p,m,parent,name){const o=new T.Mesh(g,m);o.position.fromArray(p);o.name=parent.name+'/'+name;o.castShadow=o.receiveShadow=true;parent.add(o);return o;}
 makeSword(){
  const g=new T.Group();g.name='stone-sword/blade';const steel=this.material(0xd0dce0,.8),gold=this.material(0xcfa35a,.65),leather=this.material(0x47322b);
  // Origin is the grasp centre; the entire grip has the fitted bottle's 33 mm radius.
  this.mesh(new T.CylinderGeometry(.033,.033,.19,20),[0,0,0],leather,g,'grip');
  for(let i=0;i<10;i++)this.mesh(new T.TorusGeometry(.0333,.0013,5,24),[0,-.083+i*.018,0],gold,g,'grip-binding/'+i).rotation.x=Math.PI/2;
  this.mesh(new T.SphereGeometry(.046,16,10),[0,-.12,0],gold,g,'pommel');
  this.mesh(new T.BoxGeometry(.31,.043,.067),[0,.117,0],gold,g,'guard');
  for(const s of [-1,1]){const end=this.mesh(new T.SphereGeometry(.034,12,8),[s*.15,.116,0],gold,g,'guard-end/'+s);end.scale.set(1,.7,.9);}
  // Diamond cross section and a pointed tip, rather than a flat box blade.
  const vertices=[],indices=[],rings=[[.135,.054,.015],[.78,.04,.011],[.98,0,0]];
  for(const [y,w,d] of rings)vertices.push(-w,y,0,0,y,d,w,y,0,0,y,-d);
  for(let r=0;r<2;r++)for(let j=0;j<4;j++){const a=r*4+j,b=r*4+(j+1)%4,c=a+4,d=b+4;indices.push(a,b,c,b,d,c);}indices.push(0,2,1,0,3,2);
  const geo=new T.BufferGeometry();geo.setAttribute('position',new T.Float32BufferAttribute(vertices,3));geo.setIndex(indices);geo.computeVertexNormals();this.mesh(geo,[0,0,0],steel,g,'steel');return g;
 }
 setGrip(config){this.gripConfig=config;this.gripPose=config.pose;
  const baseHQ=gripQ.clone().invert(),wrist=gripCenter.clone().negate().applyQuaternion(baseHQ).add(V(config.wristOffset));
  const hq=baseHQ.multiply(new T.Quaternion().setFromEuler(new T.Euler(...config.wristDegrees.map(T.MathUtils.degToRad))));
  this.gripRotation=hq.clone().invert();this.gripCenter=wrist.negate().applyQuaternion(this.gripRotation);
 }
 async initialize(){const models=await loadHandAndArmModels();const skin=this.material(0xc59b7e);
  for(const side of ['left','right']){const h=createManoHandRig({model:models.hands[side],side,material:skin,identity:'traveler/hand/'+side}),a=createSmplhArmRig({model:models.arms[side],side,material:skin,identity:'traveler/arm/'+side});this.hands[side]=h;this.arms[side]=a;this.root.add(h.root,a.root);}
  this.weaponCache={};for(const type of ['sword','spear','staff']){const weapon=weaponGeometry(type);weapon.name='traveler/weapon/'+type;weapon.visible=false;this.root.add(weapon);this.weaponCache[type]=weapon;weapon.traverse(o=>{if(o.isMesh)this.originals.set(o.material,{color:o.material.color.clone(),metalness:o.material.metalness,emissive:o.material.emissive.clone()});});}
  this.ready=true;this.setWhite(this.white);this.update(0);return this;
 }
 get busy(){return ['approach','reach','grasp','pull','lower'].includes(this.phase);}
 nearby(){const p=this.actor.position;return !this.owned&&Math.hypot(p[0]-7,p[2]-68)<1.8&&Math.abs(p[1]-.05)<.35;}
 start(){if(this.busy||this.owned)return false;if(!this.ready){this.notify('Hand models are still loading, please wait.');return false;}if(!this.nearby())return false;
  this.equip(null);this.phase='approach';this.elapsed=0;this.startPosition=V(this.actor.position);this.startYaw=this.actor.yaw;this.startPitch=this.actor.pitch;this.actor.flying=false;this.actor.jumpHeight=this.actor.jumpVelocity=0;this.actor.setPerspective('first');this.notify('Gripping the hilt, drawing the Sword in the Stone...');return true;
 }
 equip(type){if(this.busy)return false;this.pointing=false;this.pointAmount=0;
  if(this.weapon)this.weapon.visible=false;
  this.type=type;this.weapon=type==='sword'&&this.owned?this.sword:type?this.weaponCache[type]:null;
  if(this.weapon){this.root.add(this.weapon);this.weapon.visible=true;this.setWhite(this.white);}return true;
 }
 point(value){if(this.busy||this.type!=='sword')return;this.pointing=Boolean(value);}
 update(dt,{visible=true,mounted=false}={}){
  if(!this.ready)return;
  if(mounted)this.pointing=false;
  this.elapsed+=dt;this.pulse=Math.max(0,this.pulse-dt);this.rune.material.emissive.set(this.white?0:0x99ced0);this.rune.material.emissiveIntensity=this.white?0:this.pulse*1.4;
  const gripCenter=this.gripCenter,gripQ=this.gripRotation;
  const a=this.actor;
  if(this.phase==='approach'){const u=smooth(this.elapsed/.4);a.position=this.startPosition.clone().lerp(V([6.81,.05,68.72]),u).toArray();a.yaw=this.startYaw+Math.atan2(Math.sin(-this.startYaw),Math.cos(-this.startYaw))*u;a.pitch=T.MathUtils.lerp(this.startPitch,-.52,u);if(u===1){this.phase='reach';this.elapsed=0;}}
  if(this.phase==='lower')a.position[2]=68.72+.70*smooth(this.elapsed/.4);
  this.root.position.fromArray(a.position);this.root.position.y+=a.jumpHeight??0;this.root.rotation.y=a.yaw;this.root.visible=visible&&!mounted;this.root.updateWorldMatrix(true,true);
  const right=this.hands.right,left=this.hands.left;
  left.root.position.set(-.23,.79,.08);left.root.quaternion.copy(restQ.left);left.setPose({curl:[.18,.18,.20,.22,.25],spread:[0,0,0,0,0],thumbOpposition:.2});
  let wrist=V([.23,.79,.08]),hq=restQ.right.clone(),pose=null,attached=Boolean(this.weapon);
  const hold=(center,sq)=>{hq=sq.clone().multiply(gripQ.clone().invert());wrist=center.clone().sub(gripCenter.clone().applyQuaternion(hq));};
  const gripLocal=this.root.worldToLocal(V([7,1.20,68.20]));
  if(['reach','grasp','pull','lower'].includes(this.phase)){
   const targetHQ=embeddedQ.clone().multiply(gripQ.clone().invert());const targetWrist=gripLocal.clone().sub(gripCenter.clone().applyQuaternion(targetHQ));
   if(this.phase==='reach'){const u=smooth(this.elapsed/.65);wrist.lerp(targetWrist,u);hq.slerp(targetHQ,u);pose=contact.openPose;if(u===1){this.phase='grasp';this.elapsed=0;}}
   else if(this.phase==='grasp'){hold(gripLocal,embeddedQ);pose=blendPose(contact.openPose,this.gripPose,smooth(this.elapsed/.38));if(this.elapsed>=.38){this.phase='pull';this.elapsed=0;this.weapon=this.sword;this.root.attach(this.sword);attached=true;}}
   else if(this.phase==='pull'){const u=smooth(this.elapsed/.85);hold(gripLocal.clone().add(V([0,.49*u,.10*u])),embeddedQ);pose=this.gripPose;if(u===1){this.phase='lower';this.elapsed=0;this.liftCenter=this.sword.position.clone();this.liftQ=this.sword.quaternion.clone();}}
   else {const u=smooth(this.elapsed/.85);hold(this.liftCenter.clone().lerp(V([.29,.82,-.01]),u),this.liftQ.clone().slerp(downQ,u));pose=this.gripPose;if(u===1){this.phase='held';this.owned=true;this.type='sword';this.onExtract();this.notify('Sword drawn. Hold Left Click or press F to raise and aim, release Left Click to lower; press E on aimed targets.');}}
  }else if(this.weapon){
   this.pointAmount=T.MathUtils.damp(this.pointAmount,this.pointing?1:0,8,dt);const u=smooth(this.pointAmount),pitch=T.MathUtils.clamp(a.pitch,-1.35,1.35);
   const pointedQ=new T.Quaternion().setFromEuler(new T.Euler(pitch-Math.PI/2,0,0));
   const center=V([.29,.82,-.01]).lerp(V([.17,1.46+Math.sin(pitch)*.14,-.48]),u);
   hold(center,downQ.clone().slerp(pointedQ,u));pose=this.gripPose;
  }
  right.root.position.copy(wrist);right.root.quaternion.copy(hq);if(pose)right.setJointPose(pose);else right.setPose({curl:[.18,.18,.20,.22,.25],spread:[0,0,0,0,0],thumbOpposition:.2});
  for(const side of ['left','right'])this.armState[side]=solveEgoArm('hands-raise',{},this.hands[side],this.arms[side],V([side==='right'?.19:-.19,1.34,.09]),side);
  if(attached&&this.weapon){this.weapon.position.copy(gripCenter).applyQuaternion(right.root.quaternion).add(right.root.position);this.weapon.quaternion.copy(right.root.quaternion).multiply(gripQ);
   // Legacy weapon geometry has its handle centre at y=-.08.
   if(this.weapon!==this.sword)this.weapon.position.add(V([0,.08,0]).applyQuaternion(this.weapon.quaternion));
  }
  this.root.updateWorldMatrix(true,true);
 }
 aimTarget(landmarks){if(!this.pointing||this.pointAmount<.8||!this.weapon||this.busy)return null;
  const origin=this.weapon.getWorldPosition(new T.Vector3()),direction=V([0,1,0]).applyQuaternion(this.weapon.getWorldQuaternion(new T.Quaternion())).normalize();
  const targets=[...landmarks,{key:'stone-sword-runes',kind:'sword-runes',label:'Blade aimed at plinth · E Awaken runes',point:[7,.05,68]}];let best=null;
  for(const target of targets){if(!['dummy','magic','altar','sword-runes'].includes(target.kind))continue;const center=V(target.point).add(V([0,target.kind==='sword-runes'?.35:1,0])),offset=center.sub(origin),distance=offset.dot(direction);if(distance<.1||distance>7)continue;if(offset.addScaledVector(direction,-distance).length()<(target.kind==='sword-runes'?.8:1.1)&&(!best||distance<best.distance))best={...target,distance,label:target.kind==='sword-runes'?target.label:'Blade aimed · '+target.label};}return best;
 }
 setWhite(value){this.white=value;for(const [m,o] of this.originals){m.color.copy(value?new T.Color(WHITE_PROFILE.albedo):o.color);m.metalness=value?0:o.metalness;m.emissive.copy(value?new T.Color(0):o.emissive);m.emissiveIntensity=0;}}
 state(){const gripCenter=this.gripCenter;const r=this.hands.right;let gripError=null,seams={};if(r&&this.weapon){const expected=gripCenter.clone().applyMatrix4(r.root.matrixWorld);const actual=this.weapon.localToWorld(V(this.weapon===this.sword?[0,0,0]:[0,-.08,0]));gripError=expected.distanceTo(actual);}
  for(const side of ['left','right'])if(this.hands[side]){const h=this.hands[side],arm=this.arms[side],attr=arm.mesh.geometry.attributes.position;seams[side]=Math.max(...h.getWristAttachment().map((p,i)=>p.position.clone().applyMatrix4(h.root.matrixWorld).distanceTo(new T.Vector3().fromBufferAttribute(attr,arm.seamIndices[i]).applyMatrix4(arm.root.matrixWorld))));}
  return {ready:this.ready,gripConfig:this.gripConfig,handModel:'MANO',armModel:'SMPL+H',phase:this.phase,busy:this.busy,owned:this.owned,pointing:this.pointing,pointAmount:this.pointAmount,visible:this.root.visible,gripError,wristSeamError:seams,arms:this.armState,swordPosition:this.sword.getWorldPosition(new T.Vector3()).toArray(),swordDirection:V([0,1,0]).applyQuaternion(this.sword.getWorldQuaternion(new T.Quaternion())).toArray(),runesActive:this.pulse>0,white:this.white};}
}
