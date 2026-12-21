import * as THREE from 'three';
import {parsePianoScore} from '../egocentric-lab/lib/piano-score.mjs';
import {keyHeight,applyPianoHandPlan} from '../mano-piano/piano-motion.mjs';
import {pianoWristYaw,pianoRoll} from '../smplh-piano/piano-arm-posture.mjs';
import {deepGeometry} from '../piano-depth-1p5/depth-1p5.mjs';
export const INDEX_SOURCE='Left hand: | - - - - |\nRight hand: | E4 E4 F4 G4 |\nRight fingering: | index index index index |';
export const INDEX_SCORE={...parsePianoScore(INDEX_SOURCE,{bpm:40}),title:'Right Index · E E F G'};
// Thumb pad rests beside the index base; the three folded fingers adduct together.
export const FIST={joints:[[-.80,.95,.65],[.12,.30,.18],[1.08,1.45,.80],[1.08,1.45,.80],[1.10,1.45,.80]],spread:[0,0,-.25,0,.55],thumbOpposition:.65};
export const BEGINNER=Object.freeze({attack:.28,release:.40,prepare:.28,hoverPause:.10,hoverClearance:.065,releaseLead:.95});
const clone=p=>structuredClone(p),smooth=t=>{t=THREE.MathUtils.clamp(t,0,1);return t*t*t*(10+t*(-15+6*t));};
export function buildIndexPlan(hand,geometry,keys){
 const g={...deepGeometry(geometry),attackDuration:BEGINNER.attack,prepareDuration:BEGINNER.prepare},palmZ=-.075;
 // Every joint is fixed. Contact is driven only by wrist translation.
 const localTip=hand.sampleTips(FIST)[1];
 const tipOffset=palm=>localTip.clone().applyAxisAngle(new THREE.Vector3(0,0,1),pianoRoll('right')).applyAxisAngle(new THREE.Vector3(0,1,0),pianoWristYaw(hand,palm));
 const events=INDEX_SCORE.events.map((e,i)=>{
  const palm=[keys[e.keyIndex].x,.92,palmZ];
  for(let n=0;n<40;n++)palm[0]=keys[e.keyIndex].x-tipOffset(palm).x;
  const offset=tipOffset(palm),z=palmZ+offset.z,touch=keyHeight(g,z)-offset.y;
  const beatSeconds=60/INDEX_SCORE.bpm,start=e.startBeat*beatSeconds,releaseStart=i===3?INDEX_SCORE.durationSeconds-.70:(i+1)*beatSeconds-BEGINNER.releaseLead;
  return {...e,start,releaseStart,releaseEnd:releaseStart+BEGINNER.release,palm,hover:touch+BEGINNER.hoverClearance,touch,down:keyHeight(g,z,1)-offset.y};
 });
 const plan={side:'right',events,wristRoll:pianoRoll('right'),sample(time){
  const index=Math.max(0,events.findLastIndex(e=>time>=e.start)),e=events[index],next=events[index+1];let palm=[...e.palm];
  if(time<e.start+BEGINNER.attack)palm[1]=THREE.MathUtils.lerp(e.touch,e.down,smooth((time-e.start)/BEGINNER.attack));
  else if(time<e.releaseStart)palm[1]=e.down;
  else palm[1]=THREE.MathUtils.lerp(e.down,e.hover,smooth((time-e.releaseStart)/BEGINNER.release));
  let moving=false;
  if(next&&time>=e.releaseEnd){
   const moveStart=e.releaseEnd+BEGINNER.hoverPause,moveEnd=next.start-BEGINNER.prepare;
   const t=smooth((time-moveStart)/(moveEnd-moveStart));
   palm[0]=THREE.MathUtils.lerp(e.palm[0],next.palm[0],t);palm[1]=THREE.MathUtils.lerp(e.hover,next.hover,t);moving=t>0&&t<1&&e.keyIndex!==next.keyIndex;
   if(time>=next.start-BEGINNER.prepare)palm[1]=THREE.MathUtils.lerp(next.hover,next.touch,smooth((time-next.start+BEGINNER.prepare)/BEGINNER.prepare));
  }
  return {pose:clone(FIST),palm,yaw:pianoWristYaw(hand,palm),moving,region:index};
 }};
 return {plan,geometry:g,apply:(keys,time)=>applyPianoHandPlan(hand,plan,g,keys,time)};
}
