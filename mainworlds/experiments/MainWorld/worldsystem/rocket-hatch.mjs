import {hullRadius} from './rocket-model.mjs';
export const HATCH_TRAVEL=.72,HATCH_SECONDS=2.2;
const F=9.915;
export const hatchYaw=amount=>-HATCH_TRAVEL*(amount*amount*(3-2*amount));
const part=(key,size,position,material='metal',extra={})=>({key,size,position,rotation:[0,0,0],material,solid:false,walkable:false,bornAt:0,expiresAt:null,projectable:true,...extra});
const patch=(key,bottom,top,start,length,offset,thickness,material='metal')=>part(key,[1,1,1],[0,0,0],material,{meshGeometry:{kind:'hull-patch',bottom,top,start,length,offset,thickness}});
export function hatchParts(){
 const p=[patch('panel',F+.02,F+2.67,Math.PI/2-.287,.574,.075,.10,'plaster')];
 // Raised perimeter gasket and two panel stiffeners, all curved to the same hull.
 for(const y of [F+.065,F+2.60])p.push(patch('seal-'+y,y,y+.045,Math.PI/2-.28,.56,.097,.025));
 for(const a of [Math.PI/2-.275,Math.PI/2+.255])p.push(patch('edge-'+a,F+.11,F+2.60,a,.018,.098,.025));
 for(const y of [F+.53,F+2.04])p.push(patch('rib-'+y,y,y+.055,Math.PI/2-.24,.48,.103,.025,'plaster'));
 for(const side of [-1,1]){
  const x=hullRadius(F+1.3)+(side===1?.22:-.13);
  p.push(part('handle-'+side,[.075,.58,.075],[x,F+1.3,.58]));
  for(const dy of [-.26,.26])p.push(part(`handle-mount-${side}-${dy}`,[.19,.08,.10],[x-side*.065,F+1.3+dy,.58]));
 }
 for(const z of [-.65,.65])for(const y of [F+.18,F+2.48])p.push(part('latch-'+z+'-'+y,[.09,.14,.11],[hullRadius(y)+.10,y,z]));
 return p;
}
export function hatchFrameParts(){
 const p=[];
 for(const y of [F-.04,F+2.73]){
  p.push(patch('hatch/slide-track-'+y,y,y+.075,Math.PI/2-.287-HATCH_TRAVEL,.574+HATCH_TRAVEL,.16,.07));
  p.push(patch('hatch/track-groove-'+y,y+.02,y+.043,Math.PI/2-.287-HATCH_TRAVEL,.574+HATCH_TRAVEL,.19,.025,'plaster'));
 }
 for(const a of [Math.PI/2-.31,Math.PI/2+.287])p.push(patch('hatch/frame-'+a,F,F+2.72,a,.025,.09,.28));
 p.push(part('hatch/control-housing',[.15,.36,.23],[3.59,F+1.32,-1.20],'metal'));
 p.push(part('hatch/control-button',[.03,.12,.12],[3.49,F+1.32,-1.20],'signal_green'));
 return p;
}
export function hatchColliders(origin,amount){
 const boxes=[],yaw=hatchYaw(amount);
 for(let j=0;j<5;j++)for(let i=0;i<12;i++){
  const y=F+.02+(j+.5)*2.65/5,a=Math.PI/2-.287+(i+.5)*.574/12+yaw,r=hullRadius(y)+.025;
  boxes.push({key:`rocket-hatch/${j}-${i}`,entityKey:'rocket-access/hatch',center:[origin[0]+Math.sin(a)*r,origin[1]+y,origin[2]+Math.cos(a)*r],half:[.06,2.65/10,r*Math.tan(.574/24)+.004],yaw:a-Math.PI/2,solid:true,walkable:false});
 }
 return boxes;
}
