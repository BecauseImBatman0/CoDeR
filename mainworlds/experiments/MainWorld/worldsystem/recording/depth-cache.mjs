// Lighting does not affect surface addresses/depth. Reuse only completed,
// hash-verified captures with identical geometry, camera and evaluated state.
import fs from 'node:fs/promises';
import path from 'node:path';
import {createHash} from 'node:crypto';
const sha=b=>createHash('sha256').update(b).digest('hex');
const read=async p=>JSON.parse(await fs.readFile(p,'utf8'));
async function signature(run,geo){
  const shaders=await fs.readFile(path.join(run,'replay/gbuffer.mjs'));
  const three=await fs.readFile(path.join(run,'replay/three.core.js'));
  const renderer=await fs.readFile(path.join(run,'replay/three.module.js'));
  const screenOverlay=geo.screenOverlay?{...geo.screenOverlay,sha256:sha(await fs.readFile(path.join(run,'source',geo.screenOverlay.module)))}:undefined;
  return sha(JSON.stringify({width:geo.width,height:geo.height,triangleCount:geo.triangleCount,dynamicBase:geo.dynamicBase,home:geo.home,parts:geo.parts,geometries:geo.geometries,sides:geo.materials.map(m=>m.side),shaders:sha(shaders),three:sha(three),renderer:sha(renderer),screenOverlay}));
}
const frameKey=(record,stateSha)=>sha(JSON.stringify({camera:record.camera,view:record.view,stateSha}));
export async function depthCache(trajectory,run,geo,backend=null){
  const entries=new Map(),current=await signature(run,geo),stats={matchedGeometryRenders:0,reusedFrames:0,renderedFrames:0,sources:[]};
  if(trajectory)for(const name of (await fs.readdir(path.join(trajectory,'renders')).catch(()=>[])).sort().reverse()){
    const candidate=path.join(trajectory,'renders',name);if(path.resolve(candidate)===path.resolve(run))continue;
    try{
      if((await read(path.join(candidate,'status.json'))).state!=='complete')continue;
      const previousBackend=await read(path.join(candidate,'render-backend.json')).catch(()=>null);
      if(backend&&(previousBackend?['kind','renderer','chromium'].some(k=>previousBackend[k]!==backend[k]):backend.kind!=='software'))continue;
      if(!(await read(path.join(candidate,'capture/capture-complete.json'))).passed)continue;
      if(await signature(candidate,await read(path.join(candidate,'geometry.json')))!==current)continue;
      const meta=await read(path.join(candidate,'capture/capture.json'));stats.matchedGeometryRenders++;
      for(const [i,record] of meta.records.entries()){
        const stem='frames/'+String(i).padStart(4,'0'),state=meta.files[stem+'.state.bin.gz'],buffer=meta.files[stem+'.gbuffer.bin.gz'];
        if(!state||!buffer)continue;const key=frameKey(record,state.sha256);
        if(!entries.has(key))entries.set(key,{path:path.join(candidate,'capture',stem+'.gbuffer.bin.gz'),...buffer,source:name});
      }
    }catch{/* Older or incomplete exports remain usable on their own. */}
  }
  return {stats,async find(record,stateSha){
    const entry=entries.get(frameKey(record,stateSha));if(!entry){stats.renderedFrames++;return null;}
    try{const bytes=await fs.readFile(entry.path);if(bytes.length!==entry.bytes||sha(bytes)!==entry.sha256)throw Error('Invalid cache hash');}
    catch{stats.renderedFrames++;return null;}
    stats.reusedFrames++;if(!stats.sources.includes(entry.source))stats.sources.push(entry.source);return entry;
  }};
}
