import {buildPianoHandPlan} from '../mano-piano/piano-motion.mjs';

export const FRONT_EDGE=Object.freeze({palmZ:-.120,palmHeight:.944,restMcpLift:.26,moveDuration:.38,moveLift:.014});
export const frontGeometry=geometry=>({...geometry,...FRONT_EDGE,palmHeight:geometry.frontPalmHeight??FRONT_EDGE.palmHeight,
 restMcpLift:Math.max(geometry.restMcpLift??0,FRONT_EDGE.restMcpLift),hoverClearance:.016});

export function buildFrontEdgePlan(hand,score,geometry,keys,base){
 const barSeconds=score.meter[0]*60/score.bpm;
 const anchors=base.events.map(event=>{
  const thumb=event.finger===0,barStart=Math.abs(event.start/barSeconds-Math.round(event.start/barSeconds))<1e-8;
  return {x:base.groups[event.group].x,y:thumb?geometry.palmHeight:FRONT_EDGE.palmHeight,
   z:thumb?geometry.palmZ:FRONT_EDGE.palmZ,thumb,
   moveDuration:hand.side==='right'&&barStart ? .34 : FRONT_EDGE.moveDuration,
   moveEndLead:hand.side==='right'&&barStart ? .04 : .065,
   moveLift:hand.side==='right'&&barStart?0:FRONT_EDGE.moveLift};
 });
 // Pure horizontal bar changes retain their previous short lift window.
 for(let i=1;i<anchors.length;i++)if(anchors[i].z===anchors[i-1].z&&hand.side==='right'){
  anchors[i].moveDuration=.24;anchors[i].moveEndLead=.04;anchors[i].moveLift=0;
 }
 const template={...base,spatialAnchors:true,groups:anchors,events:base.events.map((e,i)=>({...e,group:i}))};
 const plan=buildPianoHandPlan(hand,score,{...geometry,restMcpLift:FRONT_EDGE.restMcpLift,moveReleaseGuard:.25},keys,template);
 return {...plan,barAnchors:base.barAnchors,frontEdge:FRONT_EDGE};
}
