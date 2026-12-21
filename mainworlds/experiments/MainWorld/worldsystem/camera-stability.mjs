// Smooth only changes in walking support height. Input look, jumping and world
// transport remain immediate; recorded poses already contain this correction.
export const CAMERA_SETTLE_SECONDS=.12;
const mode=a=>`${a.perspective}:${a.vehicleKey??''}:${Boolean(a.flying)}:${Boolean(a.inHome)}`;
export const cameraFootState=a=>({position:[...a.position],ground:a.position[1]-(a.jumpHeight??0),mode:mode(a)});
const near=(a,b)=>Math.hypot(...a.map((v,i)=>v-b[i]))<.75;
export function updateCameraStability(a,before,dt){
 const after=cameraFootState(a),old=a.cameraStability;
 const groundStep=after.ground-before.ground;
 const walking=a.perspective==='first'&&!a.vehicleKey&&!a.flying;
 const continuous=before.mode===after.mode&&near(before.position,after.position);
 let offset=old?.mode===before.mode&&near(old.position,before.position)?old.offset:0;
 if(walking&&continuous&&Math.abs(groundStep)<=Math.max(.45,a.rules.stepHeight)){
  offset=Math.max(-.4,Math.min(.4,offset-groundStep))*Math.exp(-dt/CAMERA_SETTLE_SECONDS);
 }else offset=0;
 a.cameraStability={...after,offset:Math.abs(offset)<1e-6?0:offset};
}
export function stabilizedCamera(a,pose){
 const s=a.cameraStability;
 if(!s||s.mode!==mode(a)||!near(s.position,a.position))return pose;
 return {...pose,position:pose.position.map((v,i)=>v+(i===1?s.offset:0)),target:pose.target.map((v,i)=>v+(i===1?s.offset:0))};
}
