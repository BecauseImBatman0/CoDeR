import * as T from 'three';
import {CONTACT_POSES} from '../../smplh-ego-world/shared/ego-contact-poses.mjs';
import {sampleScene,smooth} from '../../smplh-ego-world/shared/ego-motion.mjs';
import {solveEgoArm} from '../worldsystem/ego-primitives.mjs';
const V=a=>new T.Vector3(...a),C=CONTACT_POSES.bottle;
const mixPose=t=>({joints:C.openPose.joints.map((r,i)=>r.map((v,j)=>T.MathUtils.lerp(v,C.pose.joints[i][j],t))),spread:C.openPose.spread.map((v,i)=>T.MathUtils.lerp(v,C.pose.spread[i],t)),thumbOpposition:T.MathUtils.lerp(C.openPose.thumbOpposition,C.pose.thumbOpposition,t)});
const clearance=t=>{const a=C.approachClearance,f=Math.min(a.length-1,Math.max(0,t)*(a.length-1)),i=Math.floor(f);return T.MathUtils.lerp(a[i],a[Math.min(i+1,a.length-1)],f-i);};
export class BottleCarry {
 constructor(owner,hand,arm){this.owner=owner;this.bottle=owner.home.bottle;this.hand=hand;this.arm=arm;this.action=null;this.held=false;this.phase='table';this.rest=sampleScene('hands-raise',0).hands[1];this.grab=new T.Quaternion().fromArray(sampleScene('bottle-pickup',3.7).hands[1].quaternion);this.gripRotation=this.grab.clone().invert();this.diagnostics=null;}
 shoulder(){return V([.19,1.34,.09]).applyMatrix4(this.owner.body);}
 target(){if(this.held||this.action)return null;const q=this.owner.rotation.clone().multiply(this.grab),wrist=this.bottle.homePosition.clone().sub(V(C.center).applyQuaternion(q));if(wrist.distanceTo(this.shoulder())>.575||!this.owner.visible(wrist))return null;return {kind:'bottle',label:'Pick up bottle',wrist,quaternion:q};}
 start(target){this.action={time:0,goal:target.wrist.clone(),quaternion:target.quaternion.clone()};this.phase='reach';this.pose(0);}
 cancel(){if(!this.action||this.held||this.phase==='cancel')return;this.action={time:0,cancel:true,position:this.hand.root.position.clone().applyMatrix4(this.owner.body.clone().invert()),quaternion:this.owner.rotation.clone().invert().multiply(this.hand.root.quaternion)};this.phase='cancel';}
 pose(dt){
  const busy=this.held&&this.owner.bottleReservesHand===false&&Boolean(this.owner.active||this.owner.release||this.owner.pianoPlay?.current||this.owner.pianoPlay?.release);
  this.bottle.root.visible=!busy;
  if(busy||!this.action&&!this.held)return;
  const body=this.owner.body,rotation=this.owner.rotation,rest=V(this.rest.position),restQ=new T.Quaternion().fromArray(this.rest.quaternion);
  let position=rest.clone().applyMatrix4(body),q=rotation.clone().multiply(restQ),jointPose=C.pose;
  this.hand.root.visible=true;this.arm.root.visible=true;
  if(this.action){const a=this.action;a.time+=dt;const t=a.time;
   if(a.cancel){const amount=smooth(t/.32);position.copy(a.position.clone().lerp(rest,amount).applyMatrix4(body));q.copy(rotation).multiply(a.quaternion.clone().slerp(restQ,amount));jointPose=C.openPose;if(t>=.32){this.action=null;this.phase='table';this.hand.root.visible=false;this.arm.root.visible=false;}}
   else if(!this.held&&a.goal.distanceTo(this.shoulder())>.585){this.cancel();return this.pose(0);}
   else if(t<1){
    const reach=smooth(t/.65),grip=smooth((t-.65)/.35);this.phase=t<.65?'reach':'grip';
    const pre=a.goal.clone().add(V([0,clearance(grip),0]).applyQuaternion(a.quaternion));position.lerp(pre,reach);position.y+=.10*Math.sin(Math.PI*reach);q.slerp(a.quaternion,reach);jointPose=mixPose(grip);
   }else{
    if(!this.held){this.held=true;this.bottle.held=true;a.local=a.goal.clone().applyMatrix4(body.clone().invert());a.localQ=rotation.clone().invert().multiply(a.quaternion);}
    const lifted=a.local.clone().add(V([0,.14,0])),beside=V([rest.x,lifted.y,rest.z]);let local;
    if(t<1.30){this.phase='lift';local=a.local.clone().lerp(lifted,smooth((t-1)/.30));q.copy(rotation).multiply(a.localQ);}
    else if(t<1.75){this.phase='withdraw';local=lifted.lerp(beside,smooth((t-1.30)/.45));q.copy(rotation).multiply(a.localQ);}
    else{this.phase='lower';const amount=smooth((t-1.75)/.65);local=beside.lerp(rest,amount);q.copy(rotation).multiply(a.localQ.clone().slerp(restQ,amount));}
    position.copy(local.applyMatrix4(body));if(t>=2.40){this.action=null;this.phase='carry';}
   }
  }
  this.hand.setJointPose(jointPose);this.hand.root.position.copy(position);this.hand.root.quaternion.copy(q);
  this.diagnostics=solveEgoArm('bottle-pickup',{},this.hand,this.arm,this.shoulder(),'right');
  this.hand.root.updateWorldMatrix(true,true);this.arm.root.updateWorldMatrix(true,true);
  if(this.held){this.bottle.root.position.copy(this.hand.root.position).add(V(C.center).applyQuaternion(this.hand.root.quaternion));this.bottle.root.quaternion.copy(this.hand.root.quaternion).multiply(this.gripRotation);}
  this.bottle.root.userData={held:this.held,phase:this.phase};
 }
 state(){const seam=this.diagnostics?this.hand.getWristAttachment().map((v,i)=>v.position.clone().applyMatrix4(this.hand.root.matrixWorld).distanceTo(new T.Vector3().fromBufferAttribute(this.arm.mesh.geometry.attributes.position,this.arm.seamIndices[i]).applyMatrix4(this.arm.mesh.matrixWorld))):[];return {held:this.held,phase:this.phase,position:this.bottle.root.position.toArray(),quaternion:this.bottle.root.quaternion.toArray(),homePosition:this.bottle.homePosition.toArray(),wrist:this.hand.root.position.toArray(),wristLocal:this.hand.root.position.clone().applyMatrix4(this.owner.body.clone().invert()).toArray(),wristQuaternion:this.hand.root.quaternion.toArray(),restPosition:this.rest.position,gripCenter:C.center,gripRotation:this.gripRotation.toArray(),arm:this.diagnostics,seamError:seam.length?Math.max(...seam):null};}
}
