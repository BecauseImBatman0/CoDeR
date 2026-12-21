import {buildPianoHandPlan,solveFinger} from '../mano-piano/piano-motion.mjs';

export const BAR_REACH=Object.freeze({maxOffset:.012,pitchGain:.18,grid:.003,maxIKError:.002,moveDuration:.24,moveEndLead:.04});

/** One stable right-hand position per bar, reached during the bar-end lift. */
export function buildBarReachPlan(hand,score,geometry,keys,base){
 if(hand.side!=='right')return base;
 const secondsPerBar=score.meter[0]*60/score.bpm;
 const barIndex=e=>Math.floor((e.start+1e-8)/secondsPerBar);
 const count=score.tracks.find(t=>t.side==='right').bars,origin=base.groups[0].x;
 const firstKey=base.events[0].keyX;
 const anchors=Array.from({length:count},(_,bar)=>{
  const events=base.events.filter(e=>barIndex(e)===bar),first=events[0];
  const desired=bar===0?0:Math.max(-BAR_REACH.maxOffset,Math.min(BAR_REACH.maxOffset,(first.keyX-firstKey)*BAR_REACH.pitchGain));
  const sign=Math.sign(desired);let offset=0,maxError=0;
  for(let step=Math.round(Math.abs(desired)/BAR_REACH.grid);step>=0;step--){
   const candidate=sign*step*BAR_REACH.grid,palm=[origin+candidate,geometry.palmHeight,geometry.palmZ];
   let error=0;
   for(const event of events)for(const[press,clearance,pose]of [[0,geometry.hoverClearance,event.hover.pose],[0,0,event.touch.pose],[1,0,event.down.pose]])
    error=Math.max(error,solveFinger(hand,geometry,event.finger,event.keyX,palm,press,clearance,pose).error);
   if(error<=BAR_REACH.maxIKError){offset=candidate;maxError=error;break;}
   if(step===0)throw Error(`No stable right-hand workspace for bar ${bar+1}`);
  }
  return {bar:bar+1,firstNote:first.note,firstKeyX:first.keyX,desiredOffset:desired,offset,x:origin+offset,maxIKError:maxError};
 });
 const template={...base,groups:anchors,events:base.events.map(e=>({...e,group:barIndex(e)}))};
 const plan=buildPianoHandPlan(hand,score,{...geometry,moveDuration:BAR_REACH.moveDuration,moveEndLead:BAR_REACH.moveEndLead,moveLift:0},keys,template);
 return {...plan,barAnchors:anchors};
}
