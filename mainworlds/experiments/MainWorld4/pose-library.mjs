import {validatePose} from './grip-pose.mjs';
export async function loadPoseLibrary(){
  // Frozen replays use the library captured in the trajectory catalog, so
  // updating poses after opening the game cannot change a recording.
  const frozen=location.pathname.includes('/source/experiments/MainWorld4/')&&new URLSearchParams(location.search).has('offline');
  const url=new URL(frozen?'../../../recording.json':'./poses/current.json',import.meta.url),response=await fetch(url,{cache:'no-store'});
  if(!response.ok)throw Error('Failed to load weapon pose library: '+response.status);
  const payload=await response.json(),library=frozen?(payload.catalog.poseLibrary??{schema:'mainworld4.pose-library.v1',slots:{}}):payload;if(library.schema!=='mainworld4.pose-library.v1')throw Error('Invalid weapon pose library format');
  await Promise.all([...Object.values(library.slots),...(library.enemyPose?[library.enemyPose]:[])].map(async entry=>{
    entry.pose=validatePose(entry.pose);
    if(!entry.bodyAsset?.binary){entry.evaluated=null;return;}
    const r=await fetch(new URL(entry.bodyAsset.binary,import.meta.url));
    if(!r.ok){entry.evaluated=null;return;}
    const buffer=await r.arrayBuffer();if(buffer.byteLength!==entry.bodyAsset.stateFloats*4)throw Error('Incomplete body pose data');
    if(globalThis.crypto?.subtle){const hash=Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',buffer)),b=>b.toString(16).padStart(2,'0')).join('');if(hash!==entry.bodyAsset.sha256)throw Error('Body pose data checksum mismatch');}
    entry.evaluated=new Float32Array(buffer);
  }));return library;
}
