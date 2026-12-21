import {USER_PHONE_POSE as U} from './phone-user-pose.mjs';
import {CONTACT_POSES as C} from './ego-contact-poses.mjs';
import * as T from 'three';
export const V=a=>new T.Vector3(...a);
const Q=(x,y,z)=>new T.Quaternion().setFromRotationMatrix(new T.Matrix4().makeBasis(V(x),V(y),V(z)));
const e=(x,y,z)=>new T.Quaternion().setFromEuler(new T.Euler(x,y,z));
export const smooth=x=>{x=T.MathUtils.clamp(x,0,1);return x*x*x*(10+x*(-15+6*x));};
const ramp=(t,a,b)=>smooth((t-a)/(b-a));
const mix=(a,b,s)=>V(a).lerp(V(b),s).toArray();
const blend=(a,b,s)=>a.clone().slerp(b,s);
const I=new T.Quaternion();
// Canonical MANO: fingers -Z, palm normal -Y. Orientations are anatomical frames.
const SIDE=Q([0,1,0],[0,0,1],[1,0,0]);
const PALM_FORWARD=Q([1,0,0],[0,0,1],[0,-1,0]);
const REST_R=Q([0,0,-1],[-1,0,0],[0,1,0]);
const REST_L=Q([0,0,1],[1,0,0],[0,1,0]);
export const SCENES={
 'bottle-pickup':{title:'Pick Up Bottle from Table',duration:8,description:'Reach toward the bottle, close fingers around it, and lift it off the table.',camera:[0,1.60,0],look:[0,1.00,-.60],marks:[0,2.5,3.5,6.5]},
 'phone-pickup':{title:'Pick Up Phone',duration:8,description:'Facing the street with hands off-frame; raise the phone into central view with the right hand.',camera:U.camera.position,look:U.camera.target,marks:[0,2.6,4.3,6.5]},
 'door-push':{title:'Push Open Door',duration:8,description:'Place right palm on the door panel, push forward as it swings open, then lower arm naturally.',camera:[0,1.60,0],look:[0,1.10,-.80],marks:[0,2.5,4,6]},
 'hands-raise':{title:'Raise & Lower Both Hands',duration:7,description:'Slowly lift both hands into view from the sides, hold briefly, then lower naturally.',camera:[0,1.60,0],look:[0,1.34,-.70],marks:[0,2,3.5,6.8]},
 'steering-wheel':{title:'Turn Steering Wheel',duration:10,description:'Grip the steering wheel with both hands, steer left, return to center, steer right, and recenter.',camera:[0,1.49,0],look:[0,1.09,-.55],marks:[0,2.5,5,7.5]},
};
const pose=(curl=[.18,.18,.2,.22,.25],op=.2)=>({curl,spread:[0,0,0,0,0],thumbOpposition:op});
const relaxed=pose();
const jointBlend=(a,b,t)=>({joints:a.joints.map((row,i)=>row.map((v,j)=>T.MathUtils.lerp(v,b.joints[i][j],t))),spread:a.spread.map((v,i)=>T.MathUtils.lerp(v,b.spread[i],t)),thumbOpposition:T.MathUtils.lerp(a.thumbOpposition,b.thumbOpposition,t)});
const lookup=(values,t)=>{const i=Math.min(values.length-2,Math.floor(t*(values.length-1)));return T.MathUtils.lerp(values[i],values[i+1],t*(values.length-1)-i);};
const curlMix=(a,b,s)=>a.map((v,i)=>T.MathUtils.lerp(v,b[i],s));
function hand(position,quaternion,shape=relaxed){return {position,quaternion:quaternion.toArray(),pose:shape};}
// A carried object follows the hand, so we can constrain wrist swing without sliding the grip.
function relaxHeldWrist(q,wrist,shoulder,limit=12){
 const delta=wrist.clone().sub(shoulder),distance=Math.min(.585,Math.max(.06,delta.length())),dir=delta.normalize(),back=V([0,0,1]).applyQuaternion(q);
 const along=(.31**2-.28**2+distance**2)/(2*distance),height=Math.sqrt(Math.max(0,.31**2-along**2));
 const bend=back.clone().addScaledVector(dir,-back.dot(dir));if(bend.lengthSq()<1e-9)return q;bend.normalize();
 const lower=dir.clone().multiplyScalar(along-distance).addScaledVector(bend,height).normalize();
 const angle=Math.acos(T.MathUtils.clamp(back.dot(lower),-1,1)),excess=Math.max(0,angle-T.MathUtils.degToRad(limit));
 if(excess>0){const amount=excess*excess/(excess+T.MathUtils.degToRad(1.5)),correction=new T.Quaternion().setFromUnitVectors(back,lower);q.premultiply(new T.Quaternion().slerp(correction,amount/angle));}
 return q;
}
function heldWrist(objectPosition,objectQ,localCenter,handQ){return V(objectPosition).sub(V(localCenter).applyQuaternion(handQ)).toArray();}
export function sampleScene(id,seconds){
 const spec=SCENES[id];if(!spec)throw Error('Unknown ego scene: '+id);
 const t=T.MathUtils.clamp(seconds,0,spec.duration),rightRest=[.23,.79,.08],leftRest=[-.23,.79,.08];
 let left=hand(leftRest,REST_L),right=hand(rightRest,REST_R),object={position:[0,0,0],quaternion:I.toArray()},phase='Ready',contact=false,cameraOffset=[0,0,0],cameraLookOffset=[0,0,0];
 let shoulders=[[-.19,1.34,.09],[.19,1.34,.09]],armPoleDegrees=null,manualPoseSource=null;
 if(id==='bottle-pickup'){
  const reach=ramp(t,.6,2.0),approach=ramp(t,2.0,2.8),grip=ramp(t,2.8,3.7),lift=ramp(t,3.9,6.7);
  const p=mix([.12,.86,-.42],[.04,1.31,-.40],lift),q=e(0,-.85,0).multiply(Q([0,-1,0],[0,0,-1],[1,0,0]));
  const w=V(heldWrist(p,I,C.bottle.center,q)),dorsal=V([0,1,0]).applyQuaternion(q);
  const clearance=lookup(C.bottle.approachClearance,grip);
  const stage=w.clone().add(V([.23,.075,-.035]));
  const pre=w.clone().addScaledVector(dorsal,lookup(C.bottle.approachClearance,0));
  const incoming=V(rightRest).lerp(stage,reach);incoming.x+=.08*Math.sin(Math.PI*reach);incoming.y+=.11*Math.sin(Math.PI*reach);
  incoming.lerp(pre,approach);if(t>=2.8)incoming.copy(w).addScaledVector(dorsal,clearance);
  const lean=ramp(t,.6,2.3)*(1-lift);
  shoulders=shoulders.map(p=>[p[0],p[1]-.22*lean,p[2]-.12*lean]);left.position[1]-=.22*lean;left.position[2]-=.12*lean;
  const incomingQ=blend(REST_R,q,reach);relaxHeldWrist(incomingQ,incoming,V(shoulders[1]),14);incomingQ.slerp(q,ramp(t,2.3,2.8));
  right=hand(incoming.toArray(),incomingQ,jointBlend(C.bottle.openPose,C.bottle.pose,grip));
  cameraOffset=[0,-.10*lean,-.08*lean];cameraLookOffset=[0,.15*lift-.12*lean,0];
  object={position:p,quaternion:I.toArray()};contact=t>=3.7;
  phase=t<.6?'Observing bottle':t<2.0?'Approaching from right side':t<2.8?'Curving fingers near bottle':t<3.9?'Wrapping fingers and thumb':t<6.7?'Lifting bottle':'Holding bottle steady';
 }
 if(id==='phone-pickup'){
  const lift=ramp(t,.8,4.8),finish=V(U.phone.position),endQ=new T.Quaternion().fromArray(U.phone.quaternion);
  const relative=new T.Quaternion().fromArray(U.mano.quaternion),endHandQ=endQ.clone().multiply(relative),hq=blend(REST_R,endHandQ,lift);
  shoulders[1]=[...U.shoulder];const rest=V(U.shoulder).add(V([.04,-.55,-.01]));
  const endWrist=V(U.mano.wrist).applyQuaternion(endQ).add(finish),wrist=rest.lerp(endWrist,lift);wrist.x+=.055*Math.sin(Math.PI*lift);wrist.y+=.03*Math.sin(Math.PI*lift);
  // Smooth the incoming wrist only; the held endpoint exactly reproduces the saved pose.
  const incoming=hq.clone();relaxHeldWrist(incoming,wrist,V(shoulders[1]));hq.slerp(incoming,1-ramp(t,3.7,4.8));
  right=hand(wrist.toArray(),hq,U.mano.pose);
  const oq=hq.clone().multiply(relative.clone().invert()),p=wrist.clone().sub(V(U.mano.wrist).applyQuaternion(oq));
  object={position:p.toArray(),quaternion:oq.toArray()};contact=true;armPoleDegrees=[null,U.poleDegrees*lift];manualPoseSource=U.sourceFile;
  phase=t<.8?'Facing street · hand and phone off-frame':t<4.8?'Raising phone with saved grip':'Holding saved hand and arm posture';
 }
 if(id==='door-push'){
  const reach=ramp(t,.7,2.5),push=ramp(t,2.8,5.7),release=ramp(t,5.7,7.6),angle=1.02*push;
  const hinge=V([-.43,0,-.34]),oq=e(0,angle,0),q=oq.clone().multiply(PALM_FORWARD);
  const local=V(C.door.wrist);
  const w=local.applyQuaternion(oq).add(hinge),rest=V([rightRest[0],rightRest[1],rightRest[2]-.35*push]);
  const position=rest.clone().lerp(w,reach).lerp(rest,release);
  // Detach while lowering in one uninterrupted arc, without a separate pull-back gesture.
  position.addScaledVector(V([0,0,1]).applyQuaternion(oq),.065*Math.sin(Math.PI*release));
  right=hand(position.toArray(),blend(blend(REST_R,q,reach),REST_R,release),C.door.pose);
  shoulders=shoulders.map(p=>[p[0],p[1],p[2]-.35*push]);left.position[2]-=.35*push;cameraOffset=[0,0,-.35*push];
  object={position:hinge.toArray(),quaternion:oq.toArray(),angle};contact=t>=2.5&&t<=5.7;
  phase=t<.7?'Facing door panel':t<2.5?'Reaching toward door':t<2.8?'Palm contacting panel':t<5.7?'Pushing door open':t<7.6?'Releasing and lowering arm':'Arm resting at side';
 }
 if(id==='hands-raise'){
  const lift=ramp(t,.6,2.7)*(1-ramp(t,4.4,6.6));
  const q=PALM_FORWARD; // fingers point up, thumbs face inward
  right=hand(mix(rightRest,[.15,1.36,-.40],lift),blend(REST_R,q,lift),pose([.12,.07,.08,.10,.12],.22));
  left=hand(mix(leftRest,[-.15,1.36,-.40],lift),blend(REST_L,q,lift),pose([.12,.07,.08,.10,.12],.22));
  phase=t<.6?'Arms resting at sides':t<2.7?'Raising both hands':t<4.4?'Holding hands in view':t<6.6?'Lowering smoothly':'Returned to rest';
 }
 if(id==='steering-wheel'){
  shoulders=[[-.19,1.24,.09],[.19,1.24,.09]];
  let angle=0;if(t<3)angle=.65*ramp(t,.7,2.8);else if(t<5)angle=.65*(1-ramp(t,3.2,4.8));else if(t<8)angle=-.65*ramp(t,5.2,7.6);else angle=-.65*(1-ramp(t,8,9.6));
  const center=V([0,1.13,-.38]),base=e(-.20,0,0),rot=e(0,0,angle),oq=base.clone().multiply(rot);
  object={position:center.toArray(),quaternion:oq.toArray(),angle};
  const gripSide=sign=>{
   const data=C[sign>0?'wheel-right':'wheel-left'];
   const hq=oq.clone().multiply(new T.Quaternion().fromArray(data.quaternion));
   const wrist=V(data.wrist).applyQuaternion(oq).add(center);
   return hand(wrist.toArray(),hq,data.pose);
  };
  left=gripSide(-1);right=gripSide(1);contact=true;phase=t<.7?'Gripping wheel rim':t<3?'Steering left':t<5?'Returning to center':t<8?'Steering right':'Centered and steady';
 }
 return {scene:id,seconds:t,duration:spec.duration,phase,hands:[left,right],shoulders,object,contact,cameraOffset,cameraLookOffset,armPoleDegrees,manualPoseSource};
}
