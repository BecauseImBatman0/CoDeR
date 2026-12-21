// Shared-world checkpoints contain parameters only; traveler state is never saved here.
const clone=structuredClone;
const mix=(a,b,t)=>{
 if(typeof a==='number'&&typeof b==='number')return a+(b-a)*t;
 if(Array.isArray(a)&&Array.isArray(b)&&a.length===b.length)return a.map((v,i)=>mix(v,b[i],t));
 if(a&&b&&typeof a==='object'&&typeof b==='object'&&!Array.isArray(a))return Object.fromEntries(Object.entries(a).map(([k,v])=>[k,k in b?mix(v,b[k],t):clone(v)]));
 return clone(a);
};
export class SharedTimeline {
 constructor({capture,restore,simulate,settled,cutKey=()=>null,maxTime=86400}){Object.assign(this,{capture,restore,simulate,settled,cutKey,maxTime});this.lastCutKey=cutKey();this.time=0;this.end=0;this.running=true;this.rate=1;this.revision=0;this.frames=[{time:0,value:capture(),cut:true}];}
 state(){return {time:this.time,running:this.running,rate:this.rate,end:this.end,revision:this.revision,scope:'shared-world',travelersIndependent:true};}
 save(cut=false){const nextKey=this.cutKey();cut||=nextKey!==this.lastCutKey;this.lastCutKey=nextKey;const value=this.capture(),last=this.frames.at(-1);if(!cut&&JSON.stringify(last.value)===JSON.stringify(value))return;if(last.time===this.time){last.value=value;last.cut||=cut;return;}this.frames.push({time:this.time,value,cut});}
 branch(){if(this.time<this.end-1e-7){this.frames=this.frames.filter(f=>f.time<=this.time);this.end=this.time;this.revision++;}this.save(true);}
 changed(){this.branch();this.save(true);}
 seek(target){
  if(!Number.isFinite(target)||target<0||target>this.maxTime)throw Error('World time must be between 0 and 86400 seconds');
  if(target<=this.end){
   let lo=0,hi=this.frames.length;while(lo<hi){const mid=(lo+hi)>>1;if(this.frames[mid].time<=target)lo=mid+1;else hi=mid;}
   const a=this.frames[Math.max(0,lo-1)],b=this.frames[lo];
   this.restore(b&&!b.cut?mix(a.value,b.value,(target-a.time)/(b.time-a.time)):clone(a.value));this.time=target;this.lastCutKey=this.cutKey();return;
  }
  if(this.time!==this.end)this.seek(this.end);
  while(this.time<target-1e-8){const dt=this.settled()?target-this.time:Math.min(.05,target-this.time);this.simulate(dt);this.time+=dt;if(this.cutKey()!==this.lastCutKey||this.time-this.frames.at(-1).time>=.099999||target-this.time<1e-8)this.save();}
  this.time=target;this.end=target;
 }
 // Live simulation records actual contact outcomes. Replaying existing future
 // uses those same outcomes, independent of the currently selected traveler.
 tick(dt,live){const target=Math.min(this.maxTime,this.time+dt);if(target<=this.end){this.seek(target);return false;}
  if(this.time<this.end)this.seek(this.end);
  live(target-this.time);this.time=target;this.end=target;
  if(this.cutKey()!==this.lastCutKey||this.time-this.frames.at(-1).time>=.099999)this.save();return true;
 }
 checkpoint(){if(this.time>=this.end-1e-7)this.save();}
}
