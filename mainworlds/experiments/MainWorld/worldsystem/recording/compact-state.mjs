import * as T from 'three';
const visible=o=>{for(let p=o;p;p=p.parent)if(!p.visible)return false;return true;};
const transform=o=>[...o.position.toArray(),...o.quaternion.toArray(),...o.scale.toArray(),Number(o.visible)];
const restore=(o,a)=>{o.position.fromArray(a);o.quaternion.fromArray(a,3);o.scale.fromArray(a,7);o.visible=Boolean(a[10]);o.updateMatrix();};
const angles=keys=>keys.flatMap((k,i)=>k.pivot.rotation.x?[[i,k.pivot.rotation.x]]:[]);
const setAngles=(keys,a)=>{for(const k of keys)k.pivot.rotation.x=0;for(const [i,x] of a)keys[i].pivot.rotation.x=x;};
// Fixed, small parameter catalog. No geometry/vertex reads and no world traversal
// on the live sampling path. Meshes and skinning are evaluated only by offline replay.
export class CompactState {
 constructor(runtime){
  Object.assign(this,runtime);const {home,ego,steering}=runtime;
  this.objects=[home.interactions.root,home.home.bottle.root,ego.handRoot,ego.piano.handGroup,steering.root,steering.wheel,...[...ego.stations.values()].flatMap(s=>s.object?[s.object]:[])];
  this.rigs=[...Object.values(home.interactions.rigs),...ego.hands.map((hand,i)=>({hand,arm:ego.arms[i]})),...ego.piano.hands.map((hand,i)=>({hand,arm:ego.piano.armRigs[i]})),...steering.hands.map((hand,i)=>({hand,arm:steering.arms[i]}))];
  this.catalog={schema:'mainworld.compact-trajectory.v2',objects:this.objects.map(o=>o.name),rigs:this.rigs.map(r=>r.hand.root.name),pianoMode:ego.pianoMode};
 }
 sample({time,worldClock,activeTravelerId,travelers,pose,overview,profile,input,events=[]}){
  const {home,ego,steering}=this,actor=this.getActor?.()??this.actor;
  return {time,...(worldClock?{worldTime:time,worldClock:structuredClone(worldClock),activeTravelerId,travelers:structuredClone(travelers)}:{}),pose:structuredClone(pose),overview,profile:profile.id,input,events,
   rocketAccess:this.rocket?.state(),
   ...(this.workshopPool?{workshopPool:this.workshopPool.capture()}:{}),
   ...(this.cupFill?{cupFill:this.cupFill.capture()}:{}),
   actor:{position:[...actor.position],yaw:actor.yaw,pitch:actor.pitch,perspective:actor.perspective,vehicleKey:actor.vehicleKey,distance:actor.distance,jumpHeight:actor.jumpHeight,jumpVelocity:actor.jumpVelocity,gait:structuredClone(actor.gait),vehicles:structuredClone([...actor.vehicleOverrides]),entities:structuredClone([...actor.entityOverrides])},
   objects:this.objects.map(transform),rigs:this.rigs.flatMap(({hand,arm},id)=>visible(hand.root)||visible(arm.root)?[{id,hand:transform(hand.root),arm:transform(arm.root),pose:hand.getPose(),shoulder:arm.joints.shoulder.toArray(),elbow:arm.joints.elbow.toArray()}]:[]),
   home:{active:home.active,doors:home.home.doors.map(d=>d.root.rotation.y),keys:angles(home.home.pianoKeys),bottleHeld:home.home.bottle.held,bath:{open:home.home.bath.open,level:home.home.bath.level}},
   ego:{keys:angles(ego.piano.keys),active:ego.active,time:ego.time},steering:{angle:steering.angle,elapsed:steering.elapsed,vehicleKey:steering.vehicleKey}
  };
 }
 apply(s){
  const {home,ego,steering}=this;let actor=this.getActor?.()??this.actor;const {vehicles,entities,...a}=s.actor;Object.assign(actor,structuredClone(a));actor.vehicleOverrides=new Map(structuredClone(vehicles));actor.entityOverrides=new Map(structuredClone(entities));
  if(s.travelers&&this.restoreTravelers){this.restoreTravelers(s.travelers,s.activeTravelerId);actor=this.getActor();}
  // Rendering uses the captured camera, so cabin look offsets and collision
  // integration are deliberately not re-run here.
  if(s.rocketAccess&&this.rocket)this.rocket.restore(s.rocketAccess);
  if(s.workshopPool&&this.workshopPool)this.workshopPool.restore(s.workshopPool);
  if(s.cupFill&&this.cupFill)this.cupFill.restore(s.cupFill);
  ego.recordedActive=s.ego.active;home.active=s.home.active;home.home.doors.forEach((d,i)=>{d.root.rotation.y=s.home.doors[i];});
  setAngles(home.home.pianoKeys,s.home.keys);setAngles(ego.piano.keys,s.ego.keys);home.home.bottle.held=s.home.bottleHeld;home.interactions.bottleCarry.held=s.home.bottleHeld;
  Object.assign(home.home.bath,s.home.bath);home.home.bath.update(0);Object.assign(steering,s.steering);
  this.objects.forEach((o,i)=>restore(o,s.objects[i]));
  for(const {hand,arm} of this.rigs){hand.root.visible=false;arm.root.visible=false;}
  for(const d of s.rigs){const {hand,arm}=this.rigs[d.id];restore(hand.root,d.hand);restore(arm.root,d.arm);hand.setJointPose(d.pose);arm.update({wrist:hand.root,shoulder:new T.Vector3(...d.shoulder),elbowPosition:new T.Vector3(...d.elbow),wristAttachment:hand.getWristAttachment()});}
  home.sync();ego.root.updateMatrixWorld(true);steering.root.updateMatrixWorld(true);
 }
}
