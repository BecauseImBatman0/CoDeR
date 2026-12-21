import {CompactState} from './compact-state.mjs';
export function recordingResources(){
 const entry=new URL(location.href);if(entry.pathname.endsWith('/'))entry.pathname+='index.html';
 return [...new Set([entry.href,...performance.getEntriesByType('resource').map(r=>r.name)].map(name=>new URL(name).pathname).filter(p=>p.includes('/experiments/')).map(p=>p.slice(p.indexOf('/experiments/')+1)).filter(p=>/\.(mjs|js|json|bin|txt|html|css|mp3|wav)$/.test(p)&&!p.includes('/api/')&&!p.includes('/runs/recordings/')))];
}
export class WorldRecorder {
 constructor(runtime,{change,prepare,restore}){Object.assign(this,{runtime,change,prepare,restore});this.active=false;this.busy=false;this.frames=0;this.seconds=0;this.pending=0;this.error=null;this.events=[];this.result=null;this.calls=new Map();this.serial=0;this.lastNotify=0;this.samples=[];this.metrics={count:0,totalMs:0,maxMs:0};}
 worker(){if(this.writer)return this.writer;this.writer=new Worker(new URL('./writer-worker.mjs',import.meta.url),{type:'module'});this.writer.onmessage=({data:d})=>{if(d.reply){const p=this.calls.get(d.reply);this.calls.delete(d.reply);d.error?p.reject(Error(d.error)):p.resolve(d.value);}else if(d.type==='status'){this.pending=d.pending;this.error=d.error;this.change(this.state());}};this.writer.onerror=e=>{this.error=e.message;for(const p of this.calls.values())p.reject(Error(e.message));this.calls.clear();this.change(this.state());};return this.writer;}
 send(type,value){const call=++this.serial;return new Promise((resolve,reject)=>{this.calls.set(call,{resolve,reject});this.worker().postMessage({call,type,value});});}
 state(){return {schema:'compact-v2',active:this.active,busy:this.busy,id:this.id,frames:this.frames,seconds:this.seconds,pending:this.pending,error:this.error,result:this.result,paused:false,metrics:{...this.metrics,meanMs:this.metrics.totalMs/Math.max(1,this.metrics.count)}};}
 note(type,detail){if(this.active){const d=this.runtime.describe({});this.events.push({type,detail,seconds:(performance.now()-this.started)/1000,...(d.worldClock?{worldTime:d.time,travelerId:d.activeTravelerId}:{} )});}}
 checkpoint(){if(!this.active)return;const next=this.nextSample;this.capture({},performance.now());this.nextSample=next;}
 due(now){return this.active&&now>=this.nextSample;}
 async start(){if(this.active||this.busy)return;this.stopWatching();this.busy=true;this.error=null;this.change(this.state());try{
  await this.prepare();this.compact=new (this.runtime.CompactState??CompactState)(this.runtime);
  // Navigation documents are absent from Resource Timing. Freeze each world's
  // actual entry as well as its loaded dependencies for standalone offline replay.
  const entry=new URL(location.href);if(entry.pathname.endsWith('/'))entry.pathname+='index.html';
  const resources=[...new Set([entry.href,...performance.getEntriesByType('resource').map(r=>r.name)].map(name=>new URL(name).pathname).filter(p=>p.includes('/experiments/')).map(p=>p.slice(p.indexOf('/experiments/')+1)).filter(p=>/\.(mjs|js|json|bin|txt|html|css|mp3|wav)$/.test(p)&&!p.includes('/api/')&&!p.includes('/runs/recordings/')))];
  const initial=this.runtime.describe({});
  this.id=null;this.result=null;this.frames=0;this.seconds=0;this.samples=[];this.events=[];this.stopRequested=false;this.metrics={count:0,totalMs:0,maxMs:0};this.active=true;this.started=performance.now();this.nextSample=this.started;this.lastFlush=this.started;this.capture({},this.started);this.change(this.state());
  const result=await this.send('start',{schema:'mainworld.compact-trajectory.v2',catalog:this.compact.catalog,profile:initial.profile,worldId:this.runtime.world.rules.worldId,resources,...(initial.worldClock?{worldClock:initial.worldClock,activeTravelerId:initial.activeTravelerId,travelers:initial.travelers.map(({id,name})=>({id,name})),timeSemantics:{seconds:"monotonic recording elapsed seconds",worldTime:"shared world timeline seconds; may rewind",travelerSeconds:"independent traveler elapsed seconds"}}:{})});
  this.id=result.id;this.result=result;this.flush();

 }catch(e){this.error=e.message;this.active=false;this.restore();throw e;}finally{this.busy=false;this.change(this.state());if(this.stopRequested&&this.active)await this.stop();}}
 capture(input={},now=performance.now()){
  if(!this.active)return;const t=performance.now();this.seconds=Math.max(this.seconds,(now-this.started)/1000);this.nextSample=Math.max(this.nextSample+1000/60,now+1);
  const sample=this.compact.sample({...this.runtime.describe(input),events:this.events.splice(0)});sample.frame=this.frames++;sample.seconds=this.seconds;this.samples.push(sample);this.latestSample=sample;
  const ms=performance.now()-t;this.metrics.count++;this.metrics.totalMs+=ms;this.metrics.maxMs=Math.max(this.metrics.maxMs,ms);
  if(now-this.lastFlush>=1000)this.flush(now);if(now-this.lastNotify>=250){this.lastNotify=now;this.change(this.state());}
 }
 flush(now=performance.now()){if(!this.id||!this.samples.length)return;const samples=this.samples;this.samples=[];this.lastFlush=now;for(let i=0;i<samples.length;i+=120)this.send('chunk',{id:this.id,samples:samples.slice(i,i+120)}).catch(e=>{this.error=e.message;this.change(this.state());});}
 stopWatching(){clearTimeout(this.resultTimer);this.pollGeneration=(this.pollGeneration??0)+1;}
 watchResult(){
  this.stopWatching();const generation=this.pollGeneration,id=this.result?.id;if(!id||!this.result?.autoRenderId||this.active)return;
  const poll=async()=>{
   try{const response=await fetch(new URL('../api/recordings/'+id,import.meta.url));if(!response.ok)throw Error('Status unavailable');const result=await response.json();if(this.pollGeneration!==generation)return;this.result=result;this.change(this.state());const row=result.renders?.find(r=>r.id===result.autoRenderId);if(!row||!['queued','preparing'].includes(row.state))return;}catch{}
   if(this.pollGeneration===generation)this.resultTimer=setTimeout(poll,2500);
  };this.resultTimer=setTimeout(poll,0);
 }
 async stop(){if(this.busy||!this.active)return;this.capture({},performance.now());this.active=false;this.busy=true;this.change(this.state());this.restore();this.flush();try{this.result=await this.send('finish',{id:this.id,frames:this.frames,duration:this.seconds,metrics:this.metrics});this.error=null;return this.result;}catch(e){this.error=e.message;throw e;}finally{this.busy=false;this.change(this.state());this.watchResult();}}
 async recover(){if(this.active||this.busy)return;this.busy=true;this.change(this.state());try{const results=await this.send('recover');this.result=results.at(-1)??this.result;this.id=this.result?.id??this.id;this.error=null;return this.result;}finally{this.busy=false;this.change(this.state());this.watchResult();}}
 pendingSessions(){return this.send('pending');}
}
