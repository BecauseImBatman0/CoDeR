import * as T from 'three';
import {PianoPlay} from './piano-play.mjs';
import {BottleCarry} from './bottle-carry.mjs';
import {DoorMotion} from './door-motion.mjs';
import {loadHandAndArmModels,createManoHandRig,createSmplhArmRig} from '../../smplh-ego-world/shared/smplh-resources.mjs';
import {sampleScene,smooth} from '../../smplh-ego-world/shared/ego-motion.mjs';
import {CONTACT_POSES} from '../../smplh-ego-world/shared/ego-contact-poses.mjs';
import {solveEgoArm} from '../worldsystem/ego-primitives.mjs';
const V=a=>new T.Vector3(...a),Y=V([0,1,0]);
// All targets live in world space. This controller never writes the traveler or camera.
export class HomeInteractions {
 constructor(scene,home){this.home=home;this.doorMotion=new DoorMotion(home.doors);this.root=new T.Group();this.root.name='traveler/hands';this.root.visible=false;scene.add(this.root);this.ready=false;this.active=null;this.release=null;this.body=new T.Matrix4();this.rotation=new T.Quaternion();this.rest=sampleScene('hands-raise',0).hands[1];this.palm=new T.Quaternion().fromArray(sampleScene('door-push',2.6).hands[1].quaternion);this.diagnostics=null;}
 interactionSide(){return this.bottleReservesHand!==false&&this.bottleCarry?.held?'left':'right';}
 async initialize(){const models=await loadHandAndArmModels(),material=new T.MeshStandardMaterial({color:'#e4e7e3',roughness:.92});this.rigs={};for(const side of ['right','left']){const hand=createManoHandRig({model:models.hands[side],side,material}),arm=createSmplhArmRig({model:models.arms[side],side,material});this.rigs[side]={hand,arm};this.root.add(hand.root,arm.root);hand.root.visible=false;arm.root.visible=false;hand.setJointPose(CONTACT_POSES.door.pose);}this.hand=this.rigs.right.hand;this.arm=this.rigs.right.arm;this.bottleCarry=new BottleCarry(this,this.hand,this.arm);this.pianoPlay=new PianoPlay(this);this.ready=true;}
 traveler(player){this.player=player;this.rotation.setFromAxisAngle(Y,player.yaw);this.body.compose(V([player.position[0],player.jump,player.position[1]]),this.rotation,V([1,1,1]));}
 shoulder(){return V([this.hand?.side==='left'?-.19:.19,1.34,.09]).applyMatrix4(this.body);}
 visible(target,ignoreDoor){const eye=V([this.player.position[0],1.6+this.player.jump,this.player.position[1]]),delta=target.clone().sub(eye);const forward=V([-Math.sin(this.player.yaw),0,-Math.cos(this.player.yaw)]);if(delta.clone().setY(0).normalize().dot(forward)<.2)return false;const ray=new T.Raycaster(eye,delta.clone().normalize(),0,delta.length()-.045);return !ray.intersectObjects(this.home.meshes.filter(m=>m.userData.section!=='dynamic'&&m.userData.section!==ignoreDoor),false).length;}
 target(){if(!this.player)return null;const bottle=this.bottleCarry?.target();if(bottle)return bottle;const tap=this.home.bath.lever.getWorldPosition(new T.Vector3());if(tap.distanceTo(V([this.player.position[0],1.1+this.player.jump,this.player.position[1]]))<1.05&&this.visible(tap))return {kind:'tap',label:this.home.bath.open?'Close tub faucet':'Open tub faucet'};
  const candidates=[];
  for(const d of this.home.doors){const p=d.root.worldToLocal(V([this.player.position[0],1.16+this.player.jump,this.player.position[1]])),side=p.z>=0?1:-1;
   const goal=d.yaw+side*d.swing,action='push';
   if(Math.abs(d.root.rotation.y-goal)<.015)continue;
   const local=V([T.MathUtils.clamp(p.x,.20,d.width-.20),1.16,side*(side>0?.067:.053)]);
   const world=d.root.localToWorld(local.clone()),distance=V([this.interactionSide()==='left'?-.19:.19,1.34,.09]).applyMatrix4(this.body).distanceTo(world);
   if(distance>.575||!this.visible(world,d.section))continue;
   candidates.push({kind:'door',door:d,local,side,goal,action,distance,label:'Push '+d.title});
  }return candidates.sort((a,b)=>a.distance-b.distance)[0]??null;
 }
 interact(){if(this.pianoPlay?.current||this.pianoPlay?.release){this.pianoPlay.cancel();return 'piano';}if(this.bottleCarry?.action){this.bottleCarry.cancel();return 'bottle';}if(this.active){this.releaseHands();return 'release';}if(this.release)return null;const target=this.target();if(!target)return null;if(target.kind==='tap'){this.home.bath.toggle();this.home.sync();return 'tap';}if(!this.ready)return null;if(target.kind==='bottle'){this.bottleCarry.start(target);this.root.visible=true;return 'bottle';}const rig=this.rigs[this.interactionSide()];this.hand=rig.hand;this.arm=rig.arm;this.hand.setJointPose(CONTACT_POSES.door.pose);this.doorMotion.push(target.door,target.goal);this.active={...target,time:0,phase:'reach',contact:false};target.door.velocity=0;target.door.target=target.door.root.rotation.y;this.root.visible=true;this.pose(0);return target.door.id;}
 releaseHands(){this.pianoPlay?.cancel();this.bottleCarry?.cancel();if(!this.active)return;this.release={time:0,position:this.hand.root.position.clone().applyMatrix4(this.body.clone().invert()),quaternion:this.rotation.clone().invert().multiply(this.hand.root.quaternion)};this.active=null;}
 pose(dt){if(!this.ready)return;for(const rig of Object.values(this.rigs)){rig.hand.root.visible=false;rig.arm.root.visible=false;}if(!this.active&&!this.release){this.bottleCarry.pose(dt);this.root.visible=Boolean(this.bottleCarry.held||this.bottleCarry.action);return;}this.root.visible=true;this.hand.root.visible=true;this.arm.root.visible=true;const rest=sampleScene('hands-raise',0).hands[this.hand.side==='left'?0:1];const position=V(rest.position).applyMatrix4(this.body),quaternion=this.rotation.clone().multiply(new T.Quaternion().fromArray(rest.quaternion));
  if(this.active){const a=this.active,target=a.door.root.localToWorld(a.local.clone());if(target.distanceTo(this.shoulder())>.585){this.releaseHands();return this.pose(0);}const amount=smooth(a.time/.45);position.lerp(target,amount);const q=a.door.root.getWorldQuaternion(new T.Quaternion()).multiply(new T.Quaternion().setFromAxisAngle(Y,a.side>0?0:Math.PI)).multiply(this.palm);quaternion.slerp(q,amount);a.contact=a.time>=.45;a.phase=a.contact?a.action:'reach';}
  if(this.release){this.release.time+=dt;const t=smooth(this.release.time/.32);position.copy(this.release.position.clone().applyMatrix4(this.body)).lerp(V(rest.position).applyMatrix4(this.body),t);quaternion.copy(this.rotation.clone().multiply(this.release.quaternion)).slerp(this.rotation.clone().multiply(new T.Quaternion().fromArray(rest.quaternion)),t);if(t>=1)this.release=null;}
  this.hand.root.position.copy(position);this.hand.root.quaternion.copy(quaternion);this.diagnostics=solveEgoArm('door-push',{},this.hand,this.arm,this.shoulder(),this.hand.side);this.bottleCarry.pose(dt);this.root.updateMatrixWorld(true);
 }
 step(dt,moveDoor){if(this.active){this.active.time+=dt;const a=this.active;if(a.time>=.45){a.door.target=a.goal;a.door.velocity=Math.sign(a.goal-a.door.root.rotation.y)*1.3;}if(a.time>=1.45)this.releaseHands();}
  this.doorMotion.step(dt,this.player.position,this.active?.door,moveDoor,()=>this.releaseHands());
  this.pose(dt);this.pianoPlay?.update(dt);
 }
 state(){const seam=this.ready&&this.diagnostics?this.hand.getWristAttachment().map((v,i)=>v.position.clone().applyMatrix4(this.hand.root.matrixWorld).distanceTo(new T.Vector3().fromBufferAttribute(this.arm.mesh.geometry.attributes.position,this.arm.seamIndices[i]).applyMatrix4(this.arm.mesh.matrixWorld))):[];return {piano:this.pianoPlay?.state()??null,bottle:this.bottleCarry?.state()??null,hand:this.hand?.side??null,seamError:seam.length?Math.max(...seam):null,ready:this.ready,phase:this.active?.phase??(this.release?'release':'idle'),door:this.active?.door?.id??null,contact:this.active?.contact??false,visible:this.root.visible,arm:this.diagnostics,wrist:this.hand?.root.position.toArray()??null,target:this.active?this.active.door.root.localToWorld(this.active.local.clone()).toArray():null};}
}
