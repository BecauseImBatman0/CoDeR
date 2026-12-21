import {buildPianoHandPlan} from '../mano-piano/piano-motion.mjs';

const length=.26,halfThickness=.01875,previousAngle=.11;
const previousDrop=length*Math.sin(previousAngle)+halfThickness*(1-Math.cos(previousAngle));
export const DEEP_KEYS=Object.freeze({
 depthMultiplier:1.5,previousAngle,frontDrop:previousDrop*1.5,
 maxKeyAngle:Math.asin((previousDrop*1.5-halfThickness)/Math.hypot(length,halfThickness))+Math.atan2(halfThickness,length),
 palmHeight:.934,frontPalmHeight:.930,restMcpLift:.50,liftMcpMin:-.70,maxFingerSpread:.35,
});
export const deepGeometry=geometry=>({...geometry,...DEEP_KEYS});

export function buildDeepenedPlan(hand,score,geometry,keys,base){
 const g=deepGeometry(geometry);
 const groups=base.groups.map(group=>({...group.anchor,x:group.x,
  y:group.z===base.frontEdge.palmZ?DEEP_KEYS.frontPalmHeight:DEEP_KEYS.palmHeight,z:group.z}));
 const template={...base,spatialAnchors:true,groups};
 const plan=buildPianoHandPlan(hand,score,{...g,moveReleaseGuard:.25},keys,template);
 return {...plan,barAnchors:base.barAnchors,frontEdge:{...base.frontEdge,palmHeight:DEEP_KEYS.frontPalmHeight,restMcpLift:DEEP_KEYS.restMcpLift},
  compactFingers:base.compactFingers,compactCorrections:base.compactCorrections,depthScale:DEEP_KEYS};
}
