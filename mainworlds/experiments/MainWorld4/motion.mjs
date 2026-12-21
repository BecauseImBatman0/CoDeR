// Fixed-step simulation remains authoritative. Presentation interpolates the
// last two steps, with at most one 120 Hz step of positional latency.
export const FIXED_STEP=1/120;
export const damp=(value,target,rate,dt)=>target+(value-target)*Math.exp(-rate*dt);
export const angleDelta=(from,to)=>Math.atan2(Math.sin(to-from),Math.cos(to-from));
export const dampAngle=(value,target,rate,dt)=>value+angleDelta(value,target)*(1-Math.exp(-rate*dt));
export function interpolateMotion(previous,current,alpha){
  if(!previous||alpha>=1)return current;
  const t=Math.max(0,alpha),lerp=(a,b)=>a+(b-a)*t,position=(a,b)=>a.map((v,i)=>lerp(v,b[i]));
  return {position:position(previous.position,current.position),bob:lerp(previous.bob,current.bob),gait:lerp(previous.gait,current.gait),switchAmount:lerp(previous.switchAmount??0,current.switchAmount??0),players:current.players?.map((e,i)=>{const p=previous.players?.[i]??e;return {position:position(p.position,e.position),yaw:p.yaw+angleDelta(p.yaw,e.yaw)*t,bob:lerp(p.bob,e.bob),gait:lerp(p.gait,e.gait),switchAmount:lerp(p.switchAmount??0,e.switchAmount??0),recoil:lerp(p.recoil??0,e.recoil??0),roll:lerp(p.roll??0,e.roll??0)};}),enemies:current.enemies.map((e,i)=>{const p=previous.enemies[i]??e;return {position:position(p.position,e.position),yaw:p.yaw+angleDelta(p.yaw,e.yaw)*t,phase:lerp(p.phase,e.phase),gait:lerp(p.gait,e.gait),fall:lerp(p.fall,e.fall),recoil:lerp(p.recoil??0,e.recoil??0)};})};
}
