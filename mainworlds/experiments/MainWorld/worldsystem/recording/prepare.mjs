import {binaryBridge} from './binary-bridge.mjs';
import {launchBrowser,exportGpuPlan,orderedWork} from './browser.mjs';
import {depthCache} from './depth-cache.mjs';
import {promisify} from 'node:util';
import fs from 'node:fs/promises';
import path from 'node:path';
import {pathToFileURL} from 'node:url';
import {spawn} from 'node:child_process';
import {once} from 'node:events';
import {gzip,gunzip} from 'node:zlib';
import {createHash} from 'node:crypto';
const compress=promisify(gzip),decompress=promisify(gunzip),began=performance.now(),timings={};
const args=process.argv.slice(2),arg=n=>args[args.indexOf('--'+n)+1],run=path.resolve(arg('run')),project=path.resolve(arg('project')),port=Number(arg('port'));
const read=async p=>JSON.parse(await fs.readFile(p,'utf8')),write=async(p,v)=>{const q=p+'.pending';await fs.writeFile(q,JSON.stringify(v,null,2));await fs.rename(q,p);},sha=b=>createHash('sha256').update(b).digest('hex');
const status=await read(path.join(run,'status.json')),geo=await read(path.join(run,'geometry.json')),N=status.frames,W=1280,H=704,FPS=24;
if(!Number.isInteger(N)||N<1)throw Error('No recorded frames');
const cap=path.join(run,'capture');await fs.mkdir(path.join(cap,'frames'),{recursive:true});await fs.copyFile(path.join(run,'geometry.json'),path.join(cap,'geometry.json'));
const records=[],files={};let cache;
const ffmpeg=(args)=>{const p=spawn('ffmpeg',['-v','error','-y',...args],{stdio:['pipe','inherit','inherit']});p.done=once(p,'close').then(([code])=>{if(code!==0)throw Error('FFmpeg failed: '+code);});return p;};
async function feed(p,b){if(!p.stdin.write(b))await once(p.stdin,'drain');}
async function end(p){p.stdin.end();await p.done;}
async function command(args){const p=ffmpeg(args);await end(p);}
const white=ffmpeg(['-f','rawvideo','-pix_fmt','rgba','-s',`${W}x${H}`,'-r',String(FPS),'-i','pipe:0','-vf','vflip','-an','-c:v','ffv1','-level','3','-threads','2','-pix_fmt','bgr0',path.join(run,'white.mkv')]);
const workers=[],recoveries=[];let backend;const plan=await exportGpuPlan(N),resampling=await read(path.join(run,'resampling.json')).catch(()=>null);
async function openReplay(worker){
 const p=await worker.browser.newPage({viewport:{width:W,height:H}});worker.page=p;worker.errors=[];p.on('pageerror',e=>worker.errors.push(e.message));
 const rel=path.relative(project,run).split(path.sep).join('/');await p.goto(`http://127.0.0.1:${port}/${rel}/replay/replay.html`,{waitUntil:'networkidle',timeout:120000});await p.waitForFunction(()=>window.recordedReplay?.ready||window.recordedReplayError,null,{timeout:120000});const error=await p.evaluate(()=>window.recordedReplayError);if(error)throw Error(error);
}
const uniqueFrames=Array.from({length:N},(_,i)=>i).filter(i=>!resampling||i===0||resampling.mapping[i]!==resampling.mapping[i-1]);
let captureSeconds=0,storeSeconds=0,lastFiles,lastResult;
try{
 for(const gpuIndex of plan){
  const browser=await launchBrowser(project,workers.length?backend.kind:args.includes('--backend')?arg('backend'):'auto',{gpuIndex});
  const bridge=await binaryBridge(),worker={browser,bridge,count:0};workers.push(worker);backend??=browser.mainworldRenderBackend;
  await openReplay(worker);
  if(backend.kind==='software')break;
 }
 await write(path.join(run,'render-backend.json'),{...backend,workers:workers.map(w=>w.browser.mainworldRenderBackend),parallelFrames:workers.length,inFlightLimit:workers.length*2});
 cache=await depthCache(args.includes('--trajectory')?path.resolve(arg('trajectory')):null,run,geo,backend);
 timings.replayInitializeSeconds=(performance.now()-began)/1000;const captureStart=performance.now();
 const pending=orderedWork(uniqueFrames.length,workers,async(slot,worker)=>{
  const i=uniqueFrames[slot],t=performance.now(),packet=await decompress(await fs.readFile(path.join(run,'packets',String(i).padStart(6,'0')+'.packet.gz'))),length=packet.readUInt32LE(0),record=JSON.parse(packet.subarray(4,4+length).toString());if(record.frame!==i)throw Error('Frame order mismatch');
  const stateBytes=await compress(packet.subarray(4+length),{level:1}),cached=await cache.find(record,sha(stateBytes));
  let pixels;
  for(let attempt=0;;attempt++){
   try{pixels=await worker.bridge.receive(worker.page,async({index,url,geometry})=>{const x=await window.recordedReplay.capture(index,geometry,true);const r=await fetch(url,{method:'POST',body:new Blob(geometry?[x.white,x.gbuffer]:[x.white])});await r.arrayBuffer();if(!r.ok)throw Error('Binary pixel transfer: '+r.status);},{index:i,geometry:!cached});break;}
   catch(error){
    if(!String(error).includes('GPU_FRAME_INVALID')||attempt>=2)throw error;
    const recovery={frame:i,deviceIndex:worker.browser.mainworldRenderBackend.deviceIndex,attempt:attempt+1,error:String(error)};recoveries.push(recovery);console.warn(JSON.stringify({gpuRecovery:recovery}));
    // orderedWork serializes each worker, so only this uncommitted frame retries.
    if(worker.errors.length)throw Error(worker.errors.join('\n'));
    await worker.page.close();await openReplay(worker);
   }
  }
  if(pixels.length!==W*H*4*(cached?1:6))throw Error('Invalid raw frame size');
  if(++worker.count%12===0)await worker.page.evaluate(()=>globalThis.gc?.());captureSeconds+=(performance.now()-t)/1000;
  const compressedAt=performance.now(),bufferBytes=cached?Promise.resolve(null):compress(pixels.subarray(W*H*4),{level:1});bufferBytes.catch(()=>{});bufferBytes.then(()=>{storeSeconds+=(performance.now()-compressedAt)/1000;},()=>{});
  return {record,stateBytes,cached,pixels,bufferBytes};
 });
 try{for(let i=0;i<N;i++){
  const unique=!resampling||i===0||resampling.mapping[i]!==resampling.mapping[i-1];if(unique)lastResult=(await pending.next()).value;
  const {record:sourceRecord,stateBytes,cached,pixels}=lastResult,bufferBytes=await lastResult.bufferBytes,record={...sourceRecord,frame:i,videoSeconds:i/24},stem='frames/'+String(i).padStart(4,'0'),saveStart=performance.now();
  if(unique){
   const stateName=stem+'.state.bin.gz',bufferName=stem+'.gbuffer.bin.gz';lastFiles=[stateName,bufferName];
   await fs.writeFile(path.join(cap,stateName),stateBytes);files[stateName]={sha256:sha(stateBytes),bytes:stateBytes.length};
   if(cached){await fs.link(cached.path,path.join(cap,bufferName));files[bufferName]={sha256:cached.sha256,bytes:cached.bytes};}
   else{await fs.writeFile(path.join(cap,bufferName),bufferBytes);files[bufferName]={sha256:sha(bufferBytes),bytes:bufferBytes.length};}
  }else for(const [index,suffix] of ['.state.bin.gz','.gbuffer.bin.gz'].entries()){const name=stem+suffix;await fs.link(path.join(cap,lastFiles[index]),path.join(cap,name));files[name]=files[lastFiles[index]];}
  await feed(white,pixels.subarray(0,W*H*4));storeSeconds+=(performance.now()-saveStart)/1000;records.push(record);
  if(i%24===0){const progress={phase:'render',frame:i,total:N,workers:workers.length,elapsedSeconds:(performance.now()-began)/1000};console.log(JSON.stringify(progress));await write(path.join(run,'progress.json'),progress);}
 }}finally{await pending.return();}
 timings.captureSeconds=captureSeconds;timings.compressAndStoreSeconds=storeSeconds;timings.framePassSeconds=(performance.now()-captureStart)/1000;timings.parallelWorkers=workers.length;
 const errors=workers.flatMap(w=>w.errors);if(errors.length)throw Error(errors.join('\n'));
}finally{await write(path.join(run,'gpu-recoveries.json'),recoveries);await Promise.all(workers.map(async w=>{await w.browser.close();await w.bridge.close();}));await end(white);}
const encodeStart=performance.now();
await write(path.join(run,'progress.json'),{phase:'encode',frame:N,total:N});
await write(path.join(run,'trajectory.json'),{schema:'mainworld.recorded-trajectory.v1',fps:FPS,width:W,height:H,frameCount:N,records});
await command(['-i',path.join(run,'white.mkv'),'-an','-c:v','libx264','-threads',String(Math.max(2,Math.min(16,Number(process.env.MAINWORLD_FFMPEG_THREADS??8)))),'-preset','fast','-crf','17','-pix_fmt','yuv420p','-movflags','+faststart',path.join(run,'white.mp4')]);
const meta={schema:'smplh-ego-world.reprojection-capture.v1',id:status.id,width:W,height:H,fps:FPS,frameCount:N,sourceFrameCount:N,partial:false,geometrySha256:sha(await fs.readFile(path.join(cap,'geometry.json'))),source:{directory:'..',trajectorySha256:sha(await fs.readFile(path.join(run,'trajectory.json')))},records,files};await write(path.join(cap,'capture.json'),meta);
const clips=[];await fs.mkdir(path.join(run,'clips'),{recursive:true});
for(let start=0,index=0;start<N;start+=123,index++){
 if(index>0&&N-start===1)break;
 const valid=Math.min(124,N-start),id='clip-'+String(index).padStart(4,'0'),dir=path.join(run,'clips',id);await fs.mkdir(dir,{recursive:true});
 const filter=`trim=end_frame=${valid},setpts=PTS-STARTPTS,tpad=stop_mode=clone:stop=${124-valid}`;
 await command(['-ss',String(start/FPS),'-i',path.join(run,'white.mkv'),'-vf',filter,'-frames:v','124','-an','-c:v','ffv1','-level','3','-threads','2','-pix_fmt','bgr0',path.join(dir,'white.mkv')]);
 await fs.link(path.join(dir,'white.mkv'),path.join(dir,'memory.mkv'));
 if(index>0)await fs.link(path.join(run,'clips/clip-0000/coverage.mkv'),path.join(dir,'coverage.mkv'));
 else await command(['-f','lavfi','-i',`color=black:s=${W}x${H}:r=24`,'-frames:v','124','-an','-c:v','ffv1','-level','3','-threads','2','-pix_fmt','gray',path.join(dir,'coverage.mkv')]);
 const clip={id,index,start,validFrames:valid,paddedFrames:124-valid,overlapPrevious:index?1:0,frameIndices:Array.from({length:124},(_,i)=>Math.min(start+i,N-1)),inputs:{white:`clips/${id}/white.mkv`,memory:`clips/${id}/memory.mkv`,coverage:`clips/${id}/coverage.mkv`},prompt:null,firstFrame:null,memoryState:'unobserved: coverage=0; white retained',v4:{frames:124,fps:24,width:W,height:H,control:'pure white',visibility:'coverage > 0',visibleRGB:'memory RGB multiplied by coverage > 0 before native VAE',maskConvention:'coverage white=known; inpaint mask=1-coverage',extraCannyOrDepthChannels:false}};
 await write(path.join(dir,'request.json'),clip);clips.push(clip);console.log(JSON.stringify({prepared:id,validFrames:valid}));
}
await write(path.join(cap,'capture-complete.json'),{passed:true,frames:N,source:'evaluated recorded geometry; no physics resimulation'});
const timelineArtifacts=[];for(const name of ['world-time.json','agent-trajectories.json'])if(await fs.access(path.join(run,name)).then(()=>true).catch(()=>false))timelineArtifacts.push(name);
const artifactFiles=[...timelineArtifacts,...await fs.access(path.join(run,'engine-hashes.json')).then(()=>['engine-hashes.json','settings.json','resampling.json','render-backend.json']).catch(()=>[]),'white.mkv','white.mp4','world.json','geometry.json','trajectory.json','source-hashes.json','capture/capture.json',...clips.flatMap(c=>Object.values(c.inputs))],hashes={};for(const name of artifactFiles){const bytes=await fs.readFile(path.join(run,name));hashes[name]={sha256:sha(bytes),bytes:bytes.length};}
await write(path.join(run,'bundle.json'),{schema:'mainworld.v4-recording-bundle.v1',id:status.id,frames:N,fps:24,width:W,height:H,duration:N/24,worldId:geo.worldId,whiteProfile:await read(path.join(run,'world.json')).then(w=>w.rules.style.whiteProfile),capture:'capture/',white:'white.mkv',preview:'white.mp4',trajectory:'trajectory.json',clips,files:hashes,generatedVideo:null,inferenceSubmitted:false,notes:['V4 pure white + coverage + visible memory RGB. Depth is geometry for reprojection, not an extra model channel.','Each 124-frame window overlaps the preceding window by one real frame. Only the final window may repeat the final frame; frameIndices records every repeat.','No H3 output has been created. Supply generated videos to v4.py reproject and assemble.']});
timings.encodeAndBundleSeconds=(performance.now()-encodeStart)/1000;timings.prepareSeconds=(performance.now()-began)/1000;
await write(path.join(run,'depth-cache.json'),cache.stats);
await write(path.join(run,'timings.json'),{...await read(path.join(run,'timings.json')).catch(()=>({})),...timings});
console.log(JSON.stringify({complete:run,frames:N,clips:clips.length,timings}));
