// Addressable rigid parts: no visibility cuts or object scaling during stow/deploy.
export const STOW_SECONDS=4,GUIDE_SECTIONS=6,GUIDE_LENGTH=1.75;
const clamp=x=>Math.max(0,Math.min(1,x)),ease=x=>{x=clamp(x);return x*x*(3-2*x);};
export function accessPose(stow,height,floor){
 const rail=ease(stow/.3)*Math.PI/2,fold=-ease((stow-.3)/.45)*Math.PI/2,guide=ease((stow-.75)/.25);
 const c=Math.cos(fold),s=Math.sin(fold),pivot=[3.8-.4*s,height,0];
 const point=p=>[pivot[0]+c*p[0]-s*p[1],pivot[1]+s*p[0]+c*p[1],p[2]];
 // XYZ Euler angles for the product Rz(fold) * Rx(rail), including its gimbal limit.
 const railRotation=x=>{const sx=Math.sin(x),cx=Math.cos(x),m13=s*sx;return Math.abs(m13)<.9999999?[Math.atan2(c*sx,cx),Math.asin(m13),Math.atan2(s*cx,c)]:[Math.atan2(sx,c*cx),Math.asin(clamp((m13+1)/2)*2-1),0];};
 return {deck:{position:pivot,rotation:[0,0,fold]},rails:[-1,1].map(side=>({side,position:point([0,0,side*1.1]),rotation:railRotation(-side*rail)})),guides:Array.from({length:GUIDE_SECTIONS},(_,i)=>{const extended=i*(floor-GUIDE_LENGTH)/(GUIDE_SECTIONS-1);return extended+(floor-GUIDE_LENGTH-extended)*guide;})};
}
