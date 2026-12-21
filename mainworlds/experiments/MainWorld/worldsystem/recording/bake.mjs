// Evaluate the captured parameters in the frozen white world, then derive the
// existing lossless video / depth / surface-address bundle. No live-page work.
import {binaryBridge} from './binary-bridge.mjs';
import {launchBrowser} from './browser.mjs';
import {fileURLToPath} from 'node:url';
import fs from 'node:fs/promises';import path from 'node:path';import {pathToFileURL} from 'node:url';import {gzipSync,gunzipSync} from 'node:zlib';import {spawn} from 'node:child_process';import {once} from 'node:events';
const began=performance.now(),timings={},engine=path.dirname(fileURLToPath(import.meta.url));
const args=process.argv.slice(2),arg=n=>args[args.indexOf('--'+n)+1],trajectory=path.resolve(arg('trajectory')),run=path.resolve(arg('run')),project=path.resolve(arg('project')),port=Number(arg('port')),settings={profile:arg('profile'),exposure:Number(arg('exposure')),hemisphereIntensity:Number(arg('hemisphere')),sunIntensity:Number(arg('sun'))};
const read=async p=>JSON.parse(await fs.readFile(p,'utf8')),write=async(p,o)=>fs.writeFile(p,JSON.stringify(o));
const metadata=await read(path.join(trajectory,'recording.json')),status=await read(path.join(trajectory,'status.json')),samples=[];
for(const file of (await fs.readdir(path.join(trajectory,'chunks'))).sort())samples.push(...JSON.parse(gunzipSync(await fs.readFile(path.join(trajectory,'chunks',file)))));
if(samples.length!==status.frames)throw Error('Saved sample count mismatch');
// Captured wall times are independent of render FPS. Hold the last observation
// until the next sample: no invented interaction states or physics re-simulation.
const count=Math.max(1,Math.ceil(status.duration*24)),mapping=[];let cursor=0;
for(let i=0;i<count;i++){while(cursor+1<samples.length&&samples[cursor+1].seconds<=i/24)cursor++;mapping.push(cursor);}
await fs.mkdir(path.join(run,'packets'),{recursive:true});await fs.symlink(path.join(trajectory,'source'),path.join(run,'source'),'dir');await fs.copyFile(path.join(trajectory,'source-hashes.json'),path.join(run,'source-hashes.json'));await fs.cp(path.join(trajectory,'replay'),path.join(run,'replay'),{recursive:true});
// Keep the frozen world and Three.js; version the export engine separately.
for(const name of ['replay.mjs','gbuffer.mjs'])await fs.copyFile(path.join(engine,name),path.join(run,'replay',name));
// Allowlisted scene adapters retain their frozen world, sharing the export engine.
const adapters={
 'mainworld4-crossfire-v1':['mainworld4','experiments/MainWorld4/'],
 'silverhaven-v2-dragon':['mainworld2','experiments/MainWorld2/'],
 'mainworld3-small-solar-system-v1':['mainworld3','experiments/MainWorld3/'],
};
const [app,entry]=adapters[metadata.worldId]??['mainworld','experiments/MainWorld/worldsystem/'];
// Frozen legacy hand solvers carry state across samples. Expand in order;
// only fully evaluated packets are distributed across GPU render workers.
const bridge=await binaryBridge();
let browser;
try{
 browser=await launchBrowser(project,args.includes('--backend')?arg('backend'):'auto');
 await write(path.join(run,'render-backend.json'),browser.mainworldRenderBackend);
 const p=await browser.newPage({viewport:{width:1280,height:704}}),rel=path.relative(project,trajectory).split(path.sep).join('/');
 await p.goto(`http://127.0.0.1:${port}/${rel}/source/${entry}?offline=1`,{waitUntil:'networkidle',timeout:120000});
 await p.waitForFunction(app=>window[app]?.offline?.ready||window[app+'Error']||window[app]?.offlineError,app,{timeout:120000});
 const error=await p.evaluate(app=>window[app+'Error']||window[app]?.offlineError,app);if(error)throw Error(error);
 // Detailed multi-planet geometry can exceed the bridge's 128 MiB per-request
 // limit. Keep its exact JSON contract, but transfer bounded binary chunks.
 const initializationBytes=await p.evaluate(({app,catalog,settings})=>{
  window.__mainworldInitialization=new TextEncoder().encode(JSON.stringify(window[app].offline.initialize(catalog,settings)));
  return window.__mainworldInitialization.byteLength;
 },{app,catalog:metadata.catalog,settings});
 const chunkBytes=16*1024**2,initializationChunks=[];
 try{
  for(let offset=0;offset<initializationBytes;offset+=chunkBytes){
   const length=Math.min(chunkBytes,initializationBytes-offset);
   const bytes=await bridge.receive(p,async({url,offset,length})=>{
    const body=window.__mainworldInitialization.subarray(offset,offset+length),r=await fetch(url,{method:'POST',body});
    await r.arrayBuffer();if(!r.ok)throw Error('Geometry chunk transfer failed at '+offset);
   },{offset,length});
   if(bytes.length!==length)throw Error('Incomplete geometry chunk at '+offset);
   initializationChunks.push(bytes);
  }
 }finally{await p.evaluate(()=>{delete window.__mainworldInitialization;});}
 const init=JSON.parse(Buffer.concat(initializationChunks,initializationBytes));initializationChunks.length=0;
 timings.initializeSeconds=(performance.now()-began)/1000;timings.expandWorkers=1;
 await write(path.join(run,'initialization-transfer.json'),{encoding:'utf8-json',transport:'local-binary-chunks',bytes:initializationBytes,chunkBytes,chunks:Math.ceil(initializationBytes/chunkBytes)});
 await write(path.join(run,'geometry.json'),init.geometry);await write(path.join(run,'world.json'),init.world);await write(path.join(run,'initial.json'),samples[0]);
 let lastSample=-1,lastExpanded;const expansionStart=performance.now();
 for(let i=0;i<count;i++){
  if(mapping[i]!==lastSample){const bytes=await bridge.receive(p,async({app,sample,url})=>{const x=window[app].offline.expand(sample),h=new TextEncoder().encode(JSON.stringify(x.record)),head=new Uint8Array(4);new DataView(head.buffer).setUint32(0,h.length,true);const r=await fetch(url,{method:'POST',body:new Blob([head,h,Float32Array.from(x.state)])});await r.arrayBuffer();if(!r.ok)throw Error('State transfer failed');},{app,sample:samples[mapping[i]]});const length=bytes.readUInt32LE(0);lastExpanded={record:JSON.parse(bytes.subarray(4,4+length)),state:bytes.subarray(4+length)};lastSample=mapping[i];if(i%12===11)await p.evaluate(()=>globalThis.gc?.());}
  const x=lastExpanded;x.record.frame=i;x.record.videoSeconds=i/24;
  const h=Buffer.from(JSON.stringify(x.record)),state=x.state,packet=Buffer.alloc(4+h.length+state.byteLength);packet.writeUInt32LE(h.length);h.copy(packet,4);state.copy(packet,4+h.length);await fs.writeFile(path.join(run,'packets',String(i).padStart(6,'0')+'.packet.gz'),gzipSync(packet,{level:1}));
  if(i%24===0){const progress={phase:'evaluate',frame:i,total:count,elapsedSeconds:(performance.now()-began)/1000};console.log(JSON.stringify(progress));await write(path.join(run,'progress.json'),progress);}
 }
timings.expandSeconds=(performance.now()-expansionStart)/1000;
}finally{await browser?.close();await bridge.close();}
await write(path.join(run,'resampling.json'),{source:status.id,duration:status.duration,fps:24,frames:count,mapping,method:'last observation at or before each 24 fps output timestamp'});
await write(path.join(run,'status.json'),{id:path.basename(run),state:'preparing',frames:count});
await write(path.join(run,'timings.json'),timings);

if(samples.some(s=>s.worldClock)){
 const frames=mapping.map((index,frame)=>{const s=samples[index];return {frame,recordingSeconds:frame/24,worldTime:s.worldTime??s.time,worldClock:s.worldClock,activeTravelerId:s.activeTravelerId};});
 await write(path.join(run,'world-time.json'),{schema:'mainworld.shared-world-time.v1',source:status.id,frames});
 const agents=new Map();mapping.forEach((index,frame)=>{const s=samples[index];for(const a of s.travelers??[]){if(!agents.has(a.id))agents.set(a.id,{id:a.id,name:a.name,samples:[]});agents.get(a.id).samples.push({frame,recordingSeconds:frame/24,worldTime:s.worldTime??s.time,revision:s.worldClock?.revision,...a});}});
 await write(path.join(run,'agent-trajectories.json'),{schema:'mainworld.shared-world-agents.v1',source:status.id,travelers:[...agents.values()]});
}

const script=path.join(engine,'prepare.mjs');const child=spawn('node',[script,'--backend',browser.mainworldRenderBackend.kind,'--trajectory',trajectory,'--run',run,'--port',String(port),'--project',project],{stdio:'inherit',env:{...process.env,UV_THREADPOOL_SIZE:process.env.UV_THREADPOOL_SIZE??'16'}});const [code]=await once(child,'exit');if(code!==0)throw Error('Derived capture failed: '+code);
timings.totalSeconds=(performance.now()-began)/1000;await write(path.join(run,'timings.json'),{...await read(path.join(run,'timings.json')),...timings});
await write(path.join(run,'status.json'),{id:path.basename(run),state:'complete',frames:count});
await fs.copyFile(path.join(trajectory,'source/experiments/MainWorld/worldsystem/recording/derived-result.html'),path.join(run,'index.html'));
