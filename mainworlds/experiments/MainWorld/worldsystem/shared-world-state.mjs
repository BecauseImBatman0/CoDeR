import {capsuleHitsBox} from './solid-collision.mjs';
const clone=structuredClone;
const doorFields=['target','velocity','autoClosing','closePaused','crossing','closeDelay'];
const pose=o=>({position:o.position.toArray(),quaternion:o.quaternion.toArray()});
const restorePose=(o,s)=>{o.position.fromArray(s.position);o.quaternion.fromArray(s.quaternion);o.updateMatrixWorld(true);};
export function sharedWorldState({getActor,actors,rocket,home,ego,workshopPool,cupFill}){
 const capture=()=>({
  rocket:clone(rocket.data),vehicles:clone([...getActor().vehicleOverrides]),
  entities:clone([...getActor().entityOverrides].filter(([k])=>!k.startsWith('rocket-access/')&&k!=='urban/block-06/rocket')),
  doors:home.home.doors.map(d=>({angle:d.root.rotation.y,...Object.fromEntries(doorFields.map(k=>[k,clone(d[k]??null)]))})),
  homeKeys:home.home.pianoKeys.map(k=>k.pivot.rotation.x),egoKeys:ego.piano?.keys.map(k=>k.pivot.rotation.x)??[],doorVelocity:ego.doorVelocity,
  bath:{open:home.home.bath.open,level:home.home.bath.level},
  ...(workshopPool?{workshopPool:workshopPool.parameters()}:{}),
  ...(cupFill?{cupFill:cupFill.parameters()}:{}),
  bottle:{...pose(home.home.bottle.root),held:home.home.bottle.held,visible:home.home.bottle.root.visible},
  props:[...ego.stations.values()].flatMap(s=>s.object&&!['phone-pickup','hands-raise'].includes(s.id)?[{id:s.id,...pose(s.object)}]:[])
 });
 const restore=s=>{
  const a=getActor();a.vehicleOverrides.clear();for(const [k,v] of s.vehicles)a.vehicleOverrides.set(k,clone(v));
  a.entityOverrides.clear();for(const [k,v] of s.entities)a.entityOverrides.set(k,clone(v));rocket.restore(s.rocket);
  home.home.doors.forEach((d,i)=>{const {angle,...fields}=s.doors[i];Object.assign(d,clone(fields));d.root.rotation.y=angle;});
  Object.assign(home.home.bath,s.bath);home.home.bath.update(0);
  if(workshopPool)workshopPool.restoreParameters(s.workshopPool);
  if(cupFill)cupFill.restoreParameters(s.cupFill);
  restorePose(home.home.bottle.root,s.bottle);home.home.bottle.held=s.bottle.held;home.home.bottle.root.visible=s.bottle.visible??true;
  for(const p of s.props){const object=ego.stations.get(p.id)?.object;if(object)restorePose(object,p);}
  s.homeKeys?.forEach((v,i)=>home.home.pianoKeys[i].pivot.rotation.x=v);s.egoKeys?.forEach((v,i)=>{if(ego.piano?.keys[i])ego.piano.keys[i].pivot.rotation.x=v;});ego.doorVelocity=s.doorVelocity??0;ego.updateColliders();home.sync();
 };
 const settled=()=>rocket.data.phase==='landed'&&Math.abs((rocket.data.windowAmount??0)-(rocket.data.windowTarget??0))<1e-6&&!rocket.hatchMoving()&&!rocket.shipMoving()&&!rocket.towerMoving()&&Math.abs(ego.doorVelocity)<.01&&!home.home.doors.some(d=>d.velocity||d.autoClosing||d.crossing?.cleared);
 const simulate=(dt,{ignoreTravelers=false,rocketDt=dt}={})=>{
  const a=rocket.actor,savedPosition=a.position;
  // Scrubbing reconstructs recorded mechanisms without transporting any agent
  // or letting a new observer block a historical hatch/lift transition.
  if(ignoreTravelers)a.position=[-10000,10000,-10000];rocket.ignoreTravelers=ignoreTravelers;
  try{for(let left=rocketDt;left>1e-9;){const step=Math.min(.05,left);rocket.step({},step,null,{moveTraveler:false});left-=step;}}finally{a.position=savedPosition;rocket.ignoreTravelers=false;}
  home.home.bath.update(dt);
  if(ego.doorVelocity>.01){const door=ego.stations.get('door-push').object;door.rotation.y=Math.min(1.45,door.rotation.y+ego.doorVelocity*dt);ego.doorVelocity*=Math.exp(-.6*dt);ego.updateColliders();}
  const player=ignoreTravelers?[-10000,-10000]:home.local(getActor().position).filter((_,i)=>i!==1);
  const motion=home.interactions.doorMotion,observe=motion.observe;if(ignoreTravelers)motion.observe=()=>{};
  try{motion.step(dt,player,null,(door,angle)=>{const old=door.root.rotation.y;door.root.rotation.y=angle;home.sync();if(!ignoreTravelers){const leaves=home.home.colliders().filter(c=>c.mesh.userData.section===door.section).map(c=>home.physicsBox(c.mesh));const hit=actors.some(a=>leaves.some(b=>capsuleHitsBox(a.position,a.inHome?.22:a.rules.radius,a.rules.height,0,{...b,axes:[[Math.cos(b.yaw),0,-Math.sin(b.yaw)],[0,1,0],[Math.sin(b.yaw),0,Math.cos(b.yaw)]]})));if(hit){door.root.rotation.y=old;home.sync();return false;}}return true;},()=>{});}finally{motion.observe=observe;}
  home.sync();
 };
 return {capture,restore,settled,simulate,cutKey:()=>rocket.data.spaceJumps??0};
}
