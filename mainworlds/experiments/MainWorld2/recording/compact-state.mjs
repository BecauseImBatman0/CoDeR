import * as T from 'three';
const transform=o=>[...o.position.toArray(),...o.quaternion.toArray(),...o.scale.toArray(),Number(o.visible)];
const restore=(o,a)=>{o.position.fromArray(a);o.quaternion.fromArray(a,3);o.scale.fromArray(a,7);o.visible=Boolean(a[10]);o.updateMatrix();};
const visible=o=>{for(let p=o;p;p=p.parent)if(!p.visible)return false;return true;};
const dragonFields=['position','yaw','mounted','grounded','lookYaw','lookPitch','cameraDistance','lift','speed','wingOpen','wingPhase','wingEffort','wingFrequency','flightPose'];
// Live sampling reads only this bounded object/rig catalog, never scene geometry.
export class KingdomCompactState{
 constructor(runtime){Object.assign(this,runtime);this.weapons=[this.hands.sword,...Object.values(this.hands.weaponCache)];this.rigs=['left','right'].map(side=>({hand:this.hands.hands[side],arm:this.hands.arms[side]}));this.catalog={schema:'mainworld.compact-trajectory.v2',adapter:'mainworld2.state.v1',objects:this.objects.map((o,i)=>o.name||'object-'+i),rigs:this.rigs.map(r=>r.hand.root.name),weapons:this.weapons.map(o=>o.name)};}
 sample({time,overview,profile,input={},events=[]}){
  const {actor,hands,camera,dragon}=this;
  return {time,overview,profile:profile.id,input,events,pose:{position:camera.position.toArray(),quaternion:camera.quaternion.toArray(),fov:camera.fov,near:camera.near,far:camera.far,sourceAspect:camera.aspect},
   actor:{position:[...actor.position],yaw:actor.yaw,pitch:actor.pitch,perspective:actor.perspective,distance:actor.distance,jumpHeight:actor.jumpHeight,jumpVelocity:actor.jumpVelocity,flying:actor.flying,gait:structuredClone(actor.gait)},
   dragon:Object.fromEntries(dragonFields.map(k=>[k,structuredClone(dragon[k])])),
   objects:this.objects.map(transform),handRoot:transform(hands.root),rigs:this.rigs.map(({hand,arm})=>({hand:transform(hand.root),arm:transform(arm.root),pose:hand.getPose(),shoulder:arm.joints.shoulder.toArray(),elbow:arm.joints.elbow.toArray()})),
   weapons:this.weapons.map(o=>({matrix:o.matrixWorld.toArray(),visible:visible(o)})),
   hands:{phase:hands.phase,elapsed:hands.elapsed,owned:hands.owned,type:hands.type??null,pointing:hands.pointing,pointAmount:hands.pointAmount,gripConfig:structuredClone(hands.gripConfig),pulse:hands.pulse},scene:this.sceneState()
  };
 }
 apply(s){
  Object.assign(this.actor,structuredClone(s.actor));Object.assign(this.dragon,structuredClone(s.dragon));this.dragon.lastFlightPose=NaN;this.dragon.renderPose(s.time);
  this.restoreScene(s);this.objects.forEach((o,i)=>restore(o,s.objects[i]));restore(this.hands.root,s.handRoot);Object.assign(this.hands,structuredClone(s.hands));this.hands.setGrip(s.hands.gripConfig);this.hands.weapon=s.hands.type==='sword'&&s.hands.owned?this.hands.sword:this.hands.weaponCache[s.hands.type]??null;
  for(const [i,{hand,arm}] of this.rigs.entries()){const d=s.rigs[i];restore(hand.root,d.hand);restore(arm.root,d.arm);hand.setJointPose(d.pose);arm.update({wrist:hand.root,shoulder:new T.Vector3(...d.shoulder),elbowPosition:new T.Vector3(...d.elbow),wristAttachment:hand.getWristAttachment()});}
  for(const [i,o] of this.weapons.entries()){this.scene.add(o);const d=s.weapons[i];new T.Matrix4().fromArray(d.matrix).decompose(o.position,o.quaternion,o.scale);o.visible=d.visible;o.updateMatrix();}
  this.scene.updateMatrixWorld(true);
 }
}
