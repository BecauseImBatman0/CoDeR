import {MAP_REVISION,ROUTES} from './world.mjs';
export const LAYOUT_SCHEMA='mainworld4.enemy-layout.v1';
export const defaultEnemyLayout=()=>({schema:LAYOUT_SCHEMA,mapRevision:MAP_REVISION,enemies:ROUTES.map((route,id)=>({id,position:[...route[0]],rotation:[0,0,0],patrol:true,poseSlot:'rifle-hip'}))});
export function validateEnemyLayout(value){
  if(value?.schema!==LAYOUT_SCHEMA||value.mapRevision!==MAP_REVISION||!Array.isArray(value.enemies)||value.enemies.length!==6)throw Error('Enemy layout does not match current map or enemy count is not 6');
  const ids=new Set();for(const e of value.enemies){if(!Number.isInteger(e.id)||e.id<0||e.id>5||ids.has(e.id))throw Error('Enemy IDs must be unique');ids.add(e.id);
    for(const k of ['position','rotation'])if(!Array.isArray(e[k])||e[k].length!==3||e[k].some(v=>typeof v!=='number'||!Number.isFinite(v)))throw Error('Pose vectors require three finite numbers');
    if(Math.abs(e.position[0])>17.6||e.position[2]<-33||e.position[2]>25||e.position[1]<0||e.position[1]>12||e.rotation.some(v=>Math.abs(v)>180))throw Error('Pose is outside map bounds');
    if(typeof e.patrol!=='boolean'||!['rifle-hip','rifle-aim'].includes(e.poseSlot))throw Error('Unknown patrol mode or rifle pose slot');
  }return structuredClone(value);
}
export async function loadEnemyLayout(){
  const frozen=location.pathname.includes('/source/experiments/MainWorld4/')&&new URLSearchParams(location.search).has('offline'),response=await fetch(new URL(frozen?'../../../recording.json':'./poses/enemies.json',import.meta.url),{cache:'no-store'});
  if(!response.ok)throw Error('Failed to load enemy layout');const entry=await response.json(),layout=frozen?entry.catalog.enemyLayout:entry.layout;
  return layout?validateEnemyLayout(layout):defaultEnemyLayout();
}
