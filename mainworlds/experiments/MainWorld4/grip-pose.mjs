import * as T from 'three';
import {eulerQuaternion,quaternionDegrees,rawHandPose} from './smplh-live.mjs';
const v=a=>new T.Vector3(...a),rad=T.MathUtils.degToRad;
export const POSE_SCHEMA='mainworld4.weapon-pose.v1';

export function captureGrip(arms){
  const inv=arms.mount.quaternion.clone().invert();
  return {gun:{positionCm:arms.mount.position.toArray().map(x=>x*100),rotation:quaternionDegrees(arms.mount.quaternion)},fov:68,
    hands:arms.hands.map((h,i)=>{
      const joints=Array.from({length:15},()=>[0,0,0]);h.root.traverse(o=>{if(o.isBone){const j=Number(o.name.split('/').at(-1));if(j>0)joints[j-1]=quaternionDegrees(new T.Quaternion().setFromRotationMatrix(o.matrix));}});
      return {wristCm:h.root.position.clone().sub(arms.mount.position).applyQuaternion(inv).multiplyScalar(100).toArray(),rotation:quaternionDegrees(inv.clone().multiply(h.root.quaternion)),joints,shape:Array(10).fill(0),shoulderCm:arms.armStates[i].shoulder.map(x=>x*100),elbowCm:arms.armStates[i].elbow.map(x=>x*100),elbowMode:'ik',pole:i?28:-28};
    })};
}
export function blendGrip(a,b,t){
  if(t<=0)return a;if(t>=1)return b;
  const lerp=(x,y)=>x.map((n,i)=>T.MathUtils.lerp(n,y[i],t));
  const rotation=(x,y)=>quaternionDegrees(eulerQuaternion(x).slerp(eulerQuaternion(y),t));
  return {fov:T.MathUtils.lerp(a.fov,b.fov,t),gun:{positionCm:lerp(a.gun.positionCm,b.gun.positionCm),rotation:rotation(a.gun.rotation,b.gun.rotation)},hands:a.hands.map((h,i)=>{const n=b.hands[i];return {...h,wristCm:lerp(h.wristCm,n.wristCm),rotation:rotation(h.rotation,n.rotation),joints:h.joints.map((r,k)=>rotation(r,n.joints[k])),shape:lerp(h.shape,n.shape),shoulderCm:lerp(h.shoulderCm,n.shoulderCm),elbowCm:lerp(h.elbowCm,n.elbowCm),pole:T.MathUtils.lerp(h.pole,n.pole,t),elbowMode:t<.5?h.elbowMode:n.elbowMode};})};
}
// An unsaved stance keeps the authored grip. Only the default camera-space
// weapon transition is transferred; finger angles, hand shape and wrists stay.
export function resolveGripPair(hip,aim,defaultHip,defaultAim){
  const transfer=(source,from,to)=>{
    const matrix=g=>new T.Matrix4().compose(v(g.positionCm),eulerQuaternion(g.rotation),v([1,1,1]));
    const m=matrix(to.gun).multiply(matrix(from.gun).invert()).multiply(matrix(source.gun));
    const position=new T.Vector3(),rotation=new T.Quaternion();m.decompose(position,rotation,new T.Vector3());
    return {...source,gun:{positionCm:position.toArray(),rotation:quaternionDegrees(rotation)}};
  };
  return {hip:hip??(aim?transfer(aim,defaultAim,defaultHip):defaultHip),aim:aim??(hip?transfer(hip,defaultHip,defaultAim):defaultAim)};
}
export function applyGrip(arms,config,{kick=0,roll=0,bob=0,reload=0}={}){
  arms.mount.position.fromArray(config.gun.positionCm).multiplyScalar(.01);
  arms.mount.position.y+=bob*.005-Math.sin(reload*Math.PI)*.22;arms.mount.position.z+=kick*.6;
  arms.mount.quaternion.copy(eulerQuaternion(config.gun.rotation)).multiply(new T.Quaternion().setFromEuler(new T.Euler(kick*2+Math.sin(reload*Math.PI)*.4,Math.sin(reload*Math.PI)*-.28,roll)));
  arms.mount.updateWorldMatrix(true,true);arms.root.updateWorldMatrix(true,false);
  arms.armStates=arms.hands.map((hand,i)=>{
    const h=config.hands[i],poseKey=JSON.stringify([h.joints,h.shape]);if(hand.authoredPoseKey!==poseKey){hand.setManoPose(rawHandPose(h.joints),h.shape);hand.authoredPoseKey=poseKey;}
    hand.root.position.copy(v(h.wristCm).multiplyScalar(.01).applyQuaternion(arms.mount.quaternion).add(arms.mount.position));
    hand.root.quaternion.copy(arms.mount.quaternion).multiply(eulerQuaternion(h.rotation));hand.root.updateWorldMatrix(true,true);
    const wrist=hand.root.position,shoulder=v(h.shoulderCm).multiplyScalar(.01),delta=wrist.clone().sub(shoulder),d=Math.max(.001,delta.length()),dir=delta.divideScalar(d),stretch=Math.max(1,d/.5899),upper=.31*stretch,lower=.28*stretch;
    let elbow;
    if(h.elbowMode==='manual')elbow=v(h.elbowCm).multiplyScalar(.01);
    else{
      const along=(upper*upper-lower*lower+d*d)/(2*d),height=Math.sqrt(Math.max(0,upper*upper-along*along)),bend=v([0,0,1]).applyQuaternion(hand.root.quaternion);bend.addScaledVector(dir,-bend.dot(dir));
      if(bend.lengthSq()<1e-8)bend.set(i?1:-1,-1,0).addScaledVector(dir,-dir.dot(v([i?1:-1,-1,0])));
      bend.normalize();const perpendicular=dir.clone().cross(bend);bend.multiplyScalar(Math.cos(rad(h.pole))).addScaledVector(perpendicular,Math.sin(rad(h.pole)));
      elbow=shoulder.clone().addScaledVector(dir,along).addScaledVector(bend,height);
    }
    arms.arms[i].update({wrist:hand.root,shoulder,elbowPosition:elbow,wristAttachment:hand.getWristAttachment()});
    return {shoulder:shoulder.toArray(),elbow:elbow.toArray(),wrist:wrist.toArray(),upperLength:elbow.distanceTo(shoulder),forearmLength:elbow.distanceTo(wrist),requestedReach:d,stretched:stretch>1.001};
  });arms.root.updateMatrixWorld(true);
}

export function validatePose(value){
  const number=(x,min,max)=>{if(typeof x!=='number'||!Number.isFinite(x)||x<min||x>max)throw Error('Pose value out of range');};
  const vector=(x,n,min,max)=>{if(!Array.isArray(x)||x.length!==n)throw Error('Invalid pose vector length');x.forEach(v=>number(v,min,max));};
  const transform=x=>{vector(x.positionCm,3,-1000,1000);vector(x.rotation,3,-180,180);};
  if(value?.schema!==POSE_SCHEMA||!['pistol','rifle','sniper'].includes(value.weapon)||!['hip','aim'].includes(value.stance))throw Error('Invalid MainWorld4 weapon grip pose');
  const f=value.firstPerson;transform(f.gun);number(f.fov,5,120);if(f.hands?.length!==2)throw Error('Pose must include both left and right hands');
  for(const h of f.hands){vector(h.wristCm,3,-300,300);vector(h.rotation,3,-180,180);vector(h.shoulderCm,3,-300,300);vector(h.elbowCm,3,-300,300);vector(h.shape,10,-5,5);number(h.pole,-180,180);if(!['ik','manual'].includes(h.elbowMode))throw Error('Unknown elbow mode');if(h.joints?.length!==15)throw Error('Each hand requires 15 joints');h.joints.forEach(a=>vector(a,3,-180,180));}
  const b=value.body;vector(b.translation,3,-10,10);vector(b.shape,16,-5,5);if(b.rotations?.length!==52)throw Error('SMPL-H requires 52 joints');b.rotations.forEach(a=>vector(a,3,-180,180));transform(b.gun);number(b.anchor,0,51);if(!Number.isInteger(b.anchor))throw Error('Invalid weapon anchor joint');
  return structuredClone(value);
}
