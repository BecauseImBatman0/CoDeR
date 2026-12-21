// A separate performance layer: the original plan and its keyframes stay intact.
export const BAR_LIFT = Object.freeze({height: .020, duration: .36, peakBeforeEnd: .17, releaseDuration: .12});
const smooth = (a,b,t) => {const x=Math.max(0,Math.min(1,(t-a)/(b-a)));return x*x*x*(10+x*(-15+6*x));};

export function createBarLiftPlan(base, score) {
  if(base.side!=='right')return base;
  const barSeconds=score.meter[0]*60/score.bpm;
  const lifts=Array.from({length:score.tracks.find(t=>t.side==='right').bars},(_,i)=>{
    const end=(i+1)*barSeconds, event=base.events.filter(e=>e.start<end-1e-8).at(-1);
    return {bar:i+1,start:end-BAR_LIFT.duration,peak:end-BAR_LIFT.peakBeforeEnd,end,event};
  });
  return {...base,variant:'bar-lift',lifts,
    sample(time){
      const state=base.sample(time);
      let height=0,bar=null;
      for(const lift of lifts){
        if(time>lift.start&&time<lift.end){
          height=BAR_LIFT.height*(time<=lift.peak?smooth(lift.start,lift.peak,time):1-smooth(lift.peak,lift.end,time));
          bar=lift.bar;
        }
        const event=lift.event;
        // Release the departing finger as the palm rises. Keep it at hover
        // until the original release catches up, so landing cannot re-strike
        // the preceding bar's last note. New-bar attacks retain their timing.
        if(event&&time>=lift.start&&time<=event.releaseEnd){
          const blend=smooth(lift.start,lift.start+BAR_LIFT.releaseDuration,time),f=event.finger;
          state.pose.joints[f]=state.pose.joints[f].map((v,j)=>v+(event.hover.pose.joints[f][j]-v)*blend);
          state.pose.spread[f]+=(event.hover.pose.spread[f]-state.pose.spread[f])*blend;
        }
      }
      state.palm[1]+=height;
      return {...state,barLift:{height,bar,phase:height===0?'rest':time<lifts[bar-1].peak?'rising':'falling'}};
    },
  };
}
