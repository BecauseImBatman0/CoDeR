import {hullRadius} from './rocket-model.mjs';
export const WINDOW_OPEN_SECONDS=1.5,WINDOW_CLOSE_SECONDS=1,WINDOW_ARRIVAL_HOLD=.2;
const Y=11.615,HALF=.37,TRAVEL=.84;
export const windowYaw=amount=>TRAVEL*amount*amount*(3-2*amount);
const patch=(key,bottom,top,start,length,offset,thickness,material='plaster')=>({key,size:[1,1,1],position:[0,0,0],rotation:[0,0,0],material,solid:false,walkable:false,bornAt:0,expiresAt:null,projectable:true,meshGeometry:{kind:'hull-patch',bottom,top,start,length,offset,thickness}});
export function windowShutterParts(){return [
 patch('panel',Y-1.25,Y+1.25,Math.PI-HALF,2*HALF,-.30,.07),
 ...[-1,1].map(side=>patch('edge-'+side,Y-1.24,Y+1.24,Math.PI+side*(HALF-.025),.02,-.34,.025,'metal'))
];}
export function windowTrackParts(){return [-1,1].map(side=>patch('track-'+side,Y+side*1.29-.035,Y+side*1.29+.035,Math.PI-HALF,2*HALF+TRAVEL,-.32,.045,'metal'));}
export function windowColliders(origin,amount){
 const boxes=[],yaw=windowYaw(amount);
 for(let j=0;j<5;j++)for(let i=0;i<16;i++){
  const y=Y-1.25+(j+.5)*.5,a=Math.PI-HALF+(i+.5)*2*HALF/16+yaw,r=hullRadius(y)-.30;
  boxes.push({key:`rocket-window/${j}-${i}`,entityKey:'rocket-access/window-shutter',center:[origin[0]+Math.sin(a)*r,origin[1]+y,origin[2]+Math.cos(a)*r],half:[.055,.25,r*Math.tan(HALF/16)+.004],yaw:a-Math.PI/2,solid:true,walkable:false});
 }
 return boxes;
}
