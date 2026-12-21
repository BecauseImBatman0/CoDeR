import * as T from 'three';
import {KEYBOARD as G,NUMBER_KEYS} from './piano-layout.mjs';
import {FIST,BEGINNER} from '../../smplh-ego-world/world/experiments/piano-single-index/single-index.mjs';
import {pianoRoll,pianoWristYaw} from '../../smplh-ego-world/world/experiments/smplh-piano/piano-arm-posture.mjs';
import {keyHeight} from '../../smplh-ego-world/world/experiments/mano-piano/piano-motion.mjs';
import {sampleScene,smooth} from '../../smplh-ego-world/shared/ego-motion.mjs';
import {solveEgoArm} from '../worldsystem/ego-primitives.mjs';
import {LivePianoAudio} from './piano-audio.mjs';
const V=a=>new T.Vector3(...a);
export class PianoPlay {
 constructor(owner){this.owner=owner;this.home=owner.home;this.audio=new LivePianoAudio();this.queue=[];this.pressed=new Map();this.current=null;this.release=null;this.cache=new Map();this.events=[];this.contact=null;this.arm=null;}
 target(note,side){const key=this.home.pianoKeys[note.keyIndex],hand=this.owner.rigs[side].hand,cache=side+note.digit;if(this.cache.has(cache))return this.cache.get(cache);
  const tip=hand.sampleTips(FIST)[1],palm=[key.x,.92,-.075],offset=()=>tip.clone().applyAxisAngle(V([0,0,1]),pianoRoll(side)).applyAxisAngle(V([0,1,0]),pianoWristYaw(hand,palm));
  // Keep the mirrored left index over the key too; its wrist yaw changes with reach.
  for(let n=0;n<40;n++){const o=offset();palm[0]=key.x-o.x;palm[2]=Math.min(-.075,G.hingeZ+G.keyLength-.04-o.z);}
  const o=offset(),z=palm[2]+o.z,q=new T.Quaternion().setFromEuler(new T.Euler(0,pianoWristYaw(hand,palm),pianoRoll(side))),touch=keyHeight(G,z)-o.y,down=keyHeight(G,z,1)-o.y;
  const result={key,palm:V([palm[0],touch,palm[2]]),q,z,touch,down,hover:touch+BEGINNER.hoverClearance};this.cache.set(cache,result);return result;
 }
 shoulder(side){return V([side==='left'?-.19:.19,1.34,.09]).applyMatrix4(this.owner.body);}
 reachable(note,side){const t=this.target(note,side),point=this.home.keyboard.localToWorld(t.palm.clone()),p=this.home.keyboard.worldToLocal(V([this.owner.player.position[0],0,this.owner.player.position[1]]));return p.z>G.hingeZ+G.keyLength+.15&&this.home.keyboard.localToWorld(t.palm.clone().setY(t.down)).distanceTo(this.shoulder(side))<.575&&this.owner.visible(point,'piano');}
 nearby(){if(this.owner.active||this.owner.release||this.owner.bottleCarry.action)return false;const side=this.owner.interactionSide();return NUMBER_KEYS.some(n=>this.reachable(n,side));}
 keyDown(digit){if(this.pressed.has(digit)||this.owner.active||this.owner.release||this.owner.bottleCarry.action)return false;const note=NUMBER_KEYS.find(n=>n.digit===digit),side=this.owner.interactionSide();if(!note||!this.reachable(note,side)||this.queue.length>=16)return false;this.audio.unlock().catch(e=>this.audio.error=e.message);const event={...note,side,held:true};this.pressed.set(digit,event);this.queue.push(event);if(!this.current&&!this.release)this.next();return true;}
 keyUp(digit){const event=this.pressed.get(digit);if(event)event.held=false;this.pressed.delete(digit);}
 next(){if(!this.queue.length)return;const event=this.queue.shift(),rig=this.owner.rigs[event.side],rest=sampleScene('hands-raise',0).hands[event.side==='left'?0:1];this.rig=rig;const from=this.current?rig.hand.root.position.clone():V(rest.position).applyMatrix4(this.owner.body),q=this.current?rig.hand.root.quaternion.clone():this.owner.rotation.clone().multiply(new T.Quaternion().fromArray(rest.quaternion));this.current={...event,event,phase:'approach',time:0,target:this.target(event,event.side),from,q,voice:null};}
 cancel(){this.queue=[];this.pressed.clear();this.audio.stop();for(const k of this.home.pianoKeys)k.pivot.rotation.x=0;this.contact=null;if(this.current){const side=this.current.side;this.release={side,time:0,from:this.rig.hand.root.position.clone().applyMatrix4(this.owner.body.clone().invert()),q:this.owner.rotation.clone().invert().multiply(this.rig.hand.root.quaternion)};this.current=null;}}
 update(dt){this.contact=null;for(const k of this.home.pianoKeys)k.pivot.rotation.x=0;if(!this.current&&!this.release&&this.queue.length)this.next();if(!this.current&&!this.release)return;
  let side=this.current?.side??this.release.side,rig=this.owner.rigs[side],p,q;const rest=sampleScene('hands-raise',0).hands[side==='left'?0:1];
  if(this.current){const c=this.current;if(!this.reachable(c,side)){this.cancel();return this.update(0);}c.time+=dt;const t=c.target,frameQ=this.home.keyboard.getWorldQuaternion(new T.Quaternion());q=frameQ.multiply(t.q);let y=t.touch;
   if(c.phase==='approach'){y=t.hover;p=this.home.keyboard.localToWorld(V([t.palm.x,y,t.palm.z])).lerp(c.from,1-smooth(c.time/.32));q=c.q.clone().slerp(q,smooth(c.time/.32));if(c.time>=.32){c.phase='prepare';c.time=0;}}
   else{if(c.phase==='prepare'){y=T.MathUtils.lerp(t.hover,t.touch,smooth(c.time/BEGINNER.prepare));if(c.time>=BEGINNER.prepare){c.phase='attack';c.time=0;}}
    else if(c.phase==='attack'){y=T.MathUtils.lerp(t.touch,t.down,smooth(c.time/BEGINNER.attack));if(c.time>=BEGINNER.attack){c.phase='hold';c.time=0;}}
    else if(c.phase==='hold'){y=t.down;if(c.time>=.1&&(!c.event.held||this.queue.length)){c.phase='release';c.time=0;}}
    else if(c.phase==='release'){y=T.MathUtils.lerp(t.down,t.hover,smooth(c.time/BEGINNER.release));}
    p=this.home.keyboard.localToWorld(V([t.palm.x,y,t.palm.z]));
   }
   rig.hand.setJointPose(FIST);rig.hand.root.position.copy(p);rig.hand.root.quaternion.copy(q);
   if(p.distanceTo(this.shoulder(side))>.585){this.cancel();return this.update(0);}
   this.arm=solveEgoArm('piano',{},rig.hand,rig.arm,this.shoulder(side),side);
   const tip=this.home.keyboard.worldToLocal(rig.hand.getTipPositions()[1]);
   if(c.phase!=='approach'&&Math.abs(tip.x-t.key.x)<G.keyWidth/2-.001&&tip.z>G.hingeZ&&tip.z<G.hingeZ+G.keyLength&&tip.y<=keyHeight(G,tip.z)+.0003){let lo=0,hi=1;for(let i=0;i<18;i++){const mid=(lo+hi)/2;if(keyHeight(G,tip.z,mid)>tip.y)lo=mid;else hi=mid;}const press=(lo+hi)/2;t.key.pivot.rotation.x=G.maxKeyAngle*press;this.contact={digit:c.digit,note:c.note,keyIndex:c.keyIndex,side,finger:1,press,tip:tip.toArray(),surfaceY:keyHeight(G,tip.z,press)};if(!c.voice&&press>.1){c.voice=this.audio.play(c);if(c.voice){this.events.push({digit:c.digit,note:c.note,side});this.events=this.events.slice(-64);}}}
   if(c.phase==='release'&&(!this.contact||this.contact.press<.1))this.audio.release(c.voice);
   if(c.phase==='release'&&c.time>=BEGINNER.release){this.audio.release(c.voice);if(this.queue.length)this.next();else this.cancel();}
  }else{const r=this.release;r.time+=dt;const amount=smooth(r.time/.32);p=r.from.clone().lerp(V(rest.position),amount).applyMatrix4(this.owner.body);q=this.owner.rotation.clone().multiply(r.q.clone().slerp(new T.Quaternion().fromArray(rest.quaternion),amount));rig.hand.root.position.copy(p);rig.hand.root.quaternion.copy(q);this.arm=solveEgoArm('piano',{},rig.hand,rig.arm,this.shoulder(side),side);if(r.time>=.32)this.release=null;}
  rig.hand.root.visible=true;rig.arm.root.visible=true;this.owner.root.visible=true;rig.hand.root.updateWorldMatrix(true,true);rig.arm.root.updateWorldMatrix(true,true);
 }
 state(){const rig=this.rig,hand=rig?.hand,seam=hand&&this.arm?hand.getWristAttachment().map((v,i)=>v.position.clone().applyMatrix4(hand.root.matrixWorld).distanceTo(new T.Vector3().fromBufferAttribute(rig.arm.mesh.geometry.attributes.position,rig.arm.seamIndices[i]).applyMatrix4(rig.arm.mesh.matrixWorld))):[];return {seamError:seam.length?Math.max(...seam):null,pose:hand?.getPose()??null,phase:this.current?.phase??(this.release?'retract':'idle'),digit:this.current?.digit??null,side:this.current?.side??this.release?.side??null,queue:this.queue.map(e=>e.digit),contact:this.contact,arm:this.arm,mapping:NUMBER_KEYS,audio:this.audio.state(),events:[...this.events],keys:NUMBER_KEYS.map(n=>({...n,angle:this.home.pianoKeys[n.keyIndex].pivot.rotation.x}))};}
}
