import {HOME_SITE} from './home-site.mjs';
export const CONSTRUCTION_SITE=Object.freeze({
 key:'building/construction',position:[-25,.16,HOME_SITE.entry[2]],yaw:Math.PI/2,
 initialFloors:2,maxFloors:7,secondsPerFloor:60,width:22,depth:20,hoardingHeight:2.5,
 spawn:[-12,.24,HOME_SITE.entry[2]],spawnYaw:Math.PI/2,
 oldRoomZ:101,

});
export function constructionHoarding(){
 const parts=[],{width:w,depth:d,hoardingHeight:h}=CONSTRUCTION_SITE;
 const box=(key,size,position,material='metal',extra={})=>parts.push({key,size,position,material,rotation:[0,0,0],solid:false,walkable:false,bornAt:0,expiresAt:null,projectable:true,...extra});
 // Closed sheet-metal perimeter with corrugation, capped posts and concrete feet.
 const side=(name,axis,fixed,from,to)=>{
  const zAxis=axis==='z',place=(v,y,offset=0)=>zAxis?[fixed+offset,y,v]:[v,y,fixed+offset],size=(length,height,thickness)=>zAxis?[thickness,height,length]:[length,height,thickness];
  const n=Math.ceil((to-from)/2.2),span=(to-from)/n;
  for(let i=0;i<n;i++){
   const mid=from+(i+.5)*span;
   box(`${name}/sheet-${i}`,size(span-.05,h,.10),place(mid,h/2),'metal',{solid:true});
   for(let j=1;j<6;j++)box(`${name}/rib-${i}-${j}`,size(.055,h-.12,.17),place(from+(i+j/6)*span,h/2));
  }
  for(let i=0;i<=n;i++){
   const at=from+i*span;
   box(`${name}/post-${i}`,size(.14,h+.15,.18),place(at,(h+.15)/2),'metal',{solid:true});
   box(`${name}/foot-${i}`,size(.38,.18,.48),place(at,.09),'concrete',{solid:true});
  }
  for(const y of [.16,h-.05])box(`${name}/rail-${y}`,size(to-from,.10,.16),place((from+to)/2,y));
 };
 side('west','z',-w/2,-d/2,d/2);side('north','x',-d/2,-w/2,w/2);side('south','x',d/2,-w/2,w/2);
 side('east-north','z',w/2,-d/2,-1.8);side('east-south','z',w/2,1.8,d/2);
 for(const sign of [-1,1]){
  box('gate-'+sign,[.16,h,1.76],[w/2,h/2,sign*.9],'metal',{solid:true});
  for(let i=0;i<6;i++)box(`gate-rib-${sign}-${i}`,[.23,h-.1,.06],[w/2,h/2,sign*(.14+i*.29)]);
  box('gate-handle-'+sign,[.24,.3,.06],[w/2+.15,1.15,sign*.18]);
 }
 box('gate-latch',[.12,.1,.65],[w/2+.19,1.1,0]);
 return parts;
}
