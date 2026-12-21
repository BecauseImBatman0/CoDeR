import {buildPianoHandPlan,solveFinger} from '../mano-piano/piano-motion.mjs';

export const COMPACT_FINGERS=Object.freeze({maxFingerSpread:.35,maxIKError:.002,grid:.003,maxCorrection:.012});

export function buildCompactFingerPlan(hand,score,geometry,keys,base){
 const g={...geometry,maxFingerSpread:COMPACT_FINGERS.maxFingerSpread,restMcpLift:base.frontEdge.restMcpLift,moveReleaseGuard:.25};
 const alternatives=base.groups.map(group=>{
  const options=[];
  for(const delta of [0,-1,1,-2,2,-3,3,-4,4]){
   const x=group.x+delta*COMPACT_FINGERS.grid,palm=[x,group.y,group.z];let error=0;
   for(const event of group.events)for(const[press,clearance,pose]of [[0,g.hoverClearance,event.hover.pose],[0,0,event.touch.pose],[1,0,event.down.pose]])
    error=Math.max(error,solveFinger(hand,g,event.finger,event.keyX,palm,press,clearance,pose).error);
   if(error<=COMPACT_FINGERS.maxIKError)options.push({x,error,correction:x-group.x});
  }
  if(!options.length)throw Error(`No compact hand pose for ${hand.side} at ${group.start}`);
  return options;
 });
 const selected=alternatives.map(options=>options[0]);
 // Retain the small, pitch-directed bar gesture while resolving the narrower
 // finger workspace. An adjacent hand position can move a few mm as well.
 if(hand.side==='right')for(let i=1;i<base.groups.length;i++){
  const from=base.groups[i-1],to=base.groups[i],direction=Math.sign(to.x-from.x);
  if(!direction||direction*(selected[i].x-selected[i-1].x)>.0029)continue;
  let best=null;
  for(const a of alternatives[i-1])for(const b of alternatives[i]){
   if(direction*(b.x-a.x)<.0029)continue;
   const cost=Math.abs(a.correction)+Math.abs(b.correction);
   if(!best||cost<best.cost)best={a,b,cost};
  }
  if(!best)throw Error('Compact hand positions would reverse the bar gesture');
  selected[i-1]=best.a;selected[i]=best.b;
 }
 const groups=base.groups.map((group,i)=>({...group.anchor,x:selected[i].x,y:group.y,z:group.z}));
 const template={...base,spatialAnchors:true,groups};
 const plan=buildPianoHandPlan(hand,score,g,keys,template);
 const barSeconds=score.meter[0]*60/score.bpm;
 const barAnchors=base.barAnchors?.map(a=>{
  const event=plan.events.find(e=>Math.abs(e.start-(a.bar-1)*barSeconds)<1e-8);
  const x=plan.groups[event.group].x;
  return {...a,x,compactCorrection:x-a.x};
 });
 return {...plan,barAnchors,frontEdge:base.frontEdge,compactFingers:COMPACT_FINGERS,
  compactCorrections:selected.map((p,i)=>({start:base.groups[i].start,...p}))};
}
