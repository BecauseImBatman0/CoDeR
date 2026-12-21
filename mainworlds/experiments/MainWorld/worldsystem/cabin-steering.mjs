import * as T from 'three';
import {buildSteeringWheel,solveEgoArm} from './ego-primitives.mjs';
import {loadHandAndArmModels,createManoHandRig,createSmplhArmRig} from '../../smplh-ego-world/shared/smplh-resources.mjs';
import {CONTACT_POSES} from '../../smplh-ego-world/shared/ego-contact-poses.mjs';
import {sampleScene,smooth} from '../../smplh-ego-world/shared/ego-motion.mjs';

const V=a=>new T.Vector3(...a);
import {CABIN_DRIVER_EYE} from './cabin-driver.mjs';
const CENTER=[-.38,.80,-.38],SIDES=['left','right'];

// Car-local wheel and arms. Looking around never changes the grip frame.
export class CabinSteering {
 constructor(world,scene){
  this.world=world;this.ready=false;this.error=null;this.vehicleKey=null;this.angle=0;this.elapsed=0;this.meshes=[];
  this.root=new T.Group();this.root.name='cabin/steering-and-hands';this.root.visible=false;scene.add(this.root);
  this.material=new T.MeshStandardMaterial({color:0xe4e4e4,roughness:.87});
  this.wheel=buildSteeringWheel(new T.Group(),this.material);this.wheel.position.fromArray(CENTER);this.root.add(this.wheel);
  this.replaced=new Map(world.entities.filter(e=>e.asset==='sedan').map(e=>[e.key,new Set(world.parts.filter(p=>p.entityKey===e.key&&p.key.startsWith(e.key+'/steering/')&&!p.key.endsWith('/column')).map(p=>p.key))]));
 }
 async initialize(){
  try{
   const models=await loadHandAndArmModels();
   this.hands=SIDES.map(side=>createManoHandRig({model:models.hands[side],side,material:this.material}));
   this.arms=SIDES.map(side=>createSmplhArmRig({model:models.arms[side],side,material:this.material}));
   for(const rig of [...this.hands,...this.arms])this.root.add(rig.root);
   this.pose(1);this.root.traverse(m=>{if(m.isMesh){m.userData.cabinSteeringKey='cabin-steering/'+this.meshes.length+'/'+(m.name||'surface');this.meshes.push(m);}});
   this.ready=true;
  }catch(error){this.error=error.message;throw error;}
 }
 setVehicle(actor){
  const key=this.replaced.has(actor.vehicleKey)?actor.vehicleKey:null;
  if(key!==this.vehicleKey){this.vehicleKey=key;this.angle=0;this.elapsed=0;}
 }
 step(input,dt,actor){
  this.setVehicle(actor);if(!this.vehicleKey)return;
  this.elapsed+=dt;
  const target=-.65*T.MathUtils.clamp(input.side??0,-1,1);
  // Ease both hands and the rim together, with a gentle angular speed limit.
  const delta=(target-this.angle)*(1-Math.exp(-4*dt));
  this.angle+=T.MathUtils.clamp(delta,-.85*dt,.85*dt);
 }
 pose(amount=smooth(this.elapsed/.5)){
  this.wheel.quaternion.setFromEuler(new T.Euler(-.20,0,0)).multiply(new T.Quaternion().setFromAxisAngle(V([0,0,1]),this.angle));
  const rest=sampleScene('hands-raise',0).hands;
  this.armStates=this.hands.map((hand,i)=>{
   const grip=CONTACT_POSES['wheel-'+SIDES[i]];
   hand.root.position.copy(V(grip.wrist).applyQuaternion(this.wheel.quaternion).add(this.wheel.position));
   hand.root.quaternion.copy(this.wheel.quaternion).multiply(new T.Quaternion().fromArray(grip.quaternion));
   hand.root.position.lerp(V(rest[i].position).add(V([-.38,-.33,0])),1-amount);
   hand.root.quaternion.slerp(new T.Quaternion().fromArray(rest[i].quaternion),1-amount);
   hand.setJointPose(grip.pose);
   return solveEgoArm('steering-wheel',{},hand,this.arms[i],V([-.38+(i?.19:-.19),.91,.02]),SIDES[i]);
  });
  this.root.updateMatrixWorld(true);
 }
 update(actor,pose,theme){
  this.setVehicle(actor);
  this.root.visible=Boolean(this.ready&&this.vehicleKey&&pose.space?.vehicleKey===this.vehicleKey);
  if(!this.root.visible)return;
  const car=actor.vehicleOverrides.get(this.vehicleKey);
  this.root.position.fromArray(car.position);this.root.rotation.set(0,car.yaw,0);
  this.material.color.set(theme==='semantic'?'#acc4b3':'#e4e4e4');this.pose();
 }
 filter(snapshot){
  if(!this.root.visible)return snapshot;
  const hidden=this.replaced.get(this.vehicleKey);
  return {...snapshot,visiblePartKeys:snapshot.visiblePartKeys.filter(key=>!hidden.has(key))};
 }
 state(){
  const result={ready:this.ready,error:this.error,visible:this.root.visible,vehicleKey:this.vehicleKey,angle:this.angle,contact:this.ready&&this.elapsed>=.5&&Boolean(this.vehicleKey),eye:CABIN_DRIVER_EYE,replacedPartKeys:this.root.visible?[...this.replaced.get(this.vehicleKey)]:[]};
  if(!this.ready||!this.root.visible)return result;
  return {...result,carMatrix:this.root.matrixWorld.toArray(),wheelMatrix:this.wheel.matrixWorld.toArray(),hands:this.hands.map((h,i)=>{
   const grip=CONTACT_POSES['wheel-'+SIDES[i]],expected=V(grip.wrist).applyQuaternion(this.wheel.quaternion).add(this.wheel.position);
   let seamError=0;h.getWristAttachment().forEach((point,k)=>{const actual=new T.Vector3().fromBufferAttribute(this.arms[i].mesh.geometry.attributes.position,this.arms[i].seamIndices[k]).applyMatrix4(this.arms[i].root.matrixWorld);seamError=Math.max(seamError,actual.distanceTo(point.position.clone().applyMatrix4(h.root.matrixWorld)));});
   return {side:SIDES[i],localPosition:h.root.position.toArray(),matrixWorld:h.root.matrixWorld.toArray(),gripError:h.root.position.distanceTo(expected),seamError,arm:this.armStates[i]};
  })};
 }
 manifest(){return this.meshes.map(m=>({key:m.userData.cabinSteeringKey,spaceId:this.vehicleKey?'cabin:'+this.vehicleKey:null,name:m.name,triangles:(m.geometry.index?.count??m.geometry.attributes.position.count)/3,matrixWorld:m.matrixWorld.toArray(),source:'smplh-ego-world'}));}
}
