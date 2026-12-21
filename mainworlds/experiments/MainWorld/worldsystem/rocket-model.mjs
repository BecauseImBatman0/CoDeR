import {hatchFrameParts} from './rocket-hatch.mjs';
import {cabinParts} from './rocket-cabin.mjs';
// Reference: tmp/rocket1.png. Editable, addressable 3D geometry, not a billboard.
const part=(key,size,position,material='plaster',extra={})=>({key,size,position,rotation:[0,0,0],material,solid:false,walkable:false,bornAt:0,expiresAt:null,projectable:true,...extra});
const mesh=(key,geometry,position=[0,0,0],material='plaster',extra={})=>part(key,[1,1,1],position,material,{meshGeometry:geometry,...extra});
export const HULL_PROFILE=[[4.1,2.35],[4.7,2.65],[6.4,3.15],[8.5,3.6],[10.1,3.82],[12,3.98],[14,3.94],[16,3.62],[18,3.05],[20,2.23],[22,1.18],[23.5,.22]];
export function hullRadius(y){
 const p=HULL_PROFILE,i=Math.max(0,Math.min(p.length-2,p.findIndex((q,j)=>j<p.length-1&&y<=p[j+1][0]))),a=p[i],b=p[i+1],t=Math.max(0,Math.min(1,(y-a[0])/(b[0]-a[0])));
 const slope=j=>j===0?(p[1][1]-p[0][1])/(p[1][0]-p[0][0]):j===p.length-1?(p[j][1]-p[j-1][1])/(p[j][0]-p[j-1][0]):(p[j+1][1]-p[j-1][1])/(p[j+1][0]-p[j-1][0]);
 return (2*t**3-3*t*t+1)*a[1]+(t**3-2*t*t+t)*(b[0]-a[0])*slope(i)+(-2*t**3+3*t*t)*b[1]+(t**3-t*t)*(b[0]-a[0])*slope(i+1);
}
export const FIN_OUTLINE=[[2.5,4.55],[3.55,9.6],[4.3,8.05],[7.15,5.15],[7.45,1.0],[7.22,.82],[3.05,3.4]];
export const FIN_ANGLES=[Math.PI/3,Math.PI,Math.PI*5/3];
export function detailedRocketParts(){
 const p=[],F=9.915,windowY=F+1.7;
 p.push(mesh('body/tank',{kind:'profile-shell',profile:HULL_PROFILE,segments:64,step:.28,thickness:.22,hatch:{angle:Math.PI/2,halfAngle:.285,bottom:F,top:F+2.7},window:{angle:Math.PI,y:windowY,radius:1.12}}));
 p.push(mesh('nose/tip',{kind:'lathe',points:[[.22,0],[.22,.32],[.2,.46],[.13,.56],[0,.6]],segments:32},[0,23.5,0]));
 // Fine circumferential seams follow the pear-shaped hull, as in the supplied model.
 for(const y of [4.7,6.4,10.1,16,19.65])p.push(mesh('body/seam-'+y,{kind:'torus',radius:hullRadius(y)+.015,tube:.038},[0,y,0],'plaster',{rotation:[Math.PI/2,0,0]}));
 const portZ=-hullRadius(windowY)-.04;
 p.push(mesh('cabin/port-flange',{kind:'torus',radius:1.16,tube:.105},[0,windowY,portZ]));
 p.push(mesh('cabin/port-inner-rim',{kind:'torus',radius:1.055,tube:.035},[0,windowY,portZ-.085],'metal'));
 p.push(mesh('cabin/window',{kind:'cylinder',top:1.06,bottom:1.06,height:.07},[0,windowY,portZ],'glass',{rotation:[Math.PI/2,0,0],insideWindow:true}));
 for(let i=0;i<12;i++){const a=i*Math.PI/6;p.push(mesh('cabin/port-bolt-'+i,{kind:'cylinder',top:.047,bottom:.047,height:.06},[Math.sin(a)*1.17,windowY+Math.cos(a)*1.17,portZ-.11],'metal',{rotation:[Math.PI/2,0,0]}));}
 // The reference's prominent upper porthole faces the launch-pad entrance.
 const frontY=17,frontZ=hullRadius(frontY),tilt=.30;
 const port=(key,g,x,v,d,material='plaster',axis=false)=>p.push(mesh('nose/'+key,g,[x,frontY+v*Math.cos(tilt)+d*Math.sin(tilt),frontZ-v*Math.sin(tilt)+d*Math.cos(tilt)],material,{rotation:[(axis?Math.PI/2:0)-tilt,0,0]}));
 port('port-mount',{kind:'lathe',points:[[1.16,0],[1.35,0],[1.35,.32],[1.18,.4]],segments:64},0,0,-.32,'plaster',true);
 port('port-rim',{kind:'torus',radius:1.26,tube:.075},0,0,.08);
 port('port-glass',{kind:'cylinder',top:1.19,bottom:1.19,height:.06},0,0,.065,'glass',true);
 port('port-inner-ring',{kind:'torus',radius:1.16,tube:.025},0,0,.105);
 for(let i=0;i<12;i++){const a=i*Math.PI/6;port('port-bolt-'+i,{kind:'cylinder',top:.044,bottom:.044,height:.06},Math.sin(a)*1.28,Math.cos(a)*1.28,.15,'metal',true);}
 // Small circular service cover below the window.
 p.push(mesh('body/service-cover',{kind:'cylinder',top:.42,bottom:.42,height:.09},[0,7.75,hullRadius(7.75)+.02],'plaster',{rotation:[Math.PI/2,0,0]}));
 p.push(mesh('body/service-rim',{kind:'torus',radius:.43,tube:.035},[0,7.75,hullRadius(7.75)+.075]));
 for(let i=0;i<6;i++){const a=i*Math.PI/3;p.push(mesh('body/service-bolt-'+i,{kind:'cylinder',top:.04,bottom:.04,height:.05},[Math.sin(a)*.33,7.75+Math.cos(a)*.33,hullRadius(7.75)+.09],'metal',{rotation:[Math.PI/2,0,0]}));}
 p.push(mesh('engine/collar',{kind:'cylinder',top:1.5,bottom:1.2,height:.6},[0,3.9,0],'metal'));
 // One broad, hollow bell and ribbed throat; bottom has an actual recessed opening.
 p.push(mesh('engine/bell',{kind:'lathe',points:[[3.18,.12],[3.18,.3],[2.98,.55],[2.5,1.02],[1.9,1.55],[1.28,2.12],[.9,2.8],[.88,3.65],[.72,3.65],[.74,2.8],[1.11,2.04],[1.75,1.44],[2.37,.9],[2.84,.44],[3.03,.22],[3.03,.12],[3.18,.12]],segments:64},[0,0,0],'metal'));
 for(let i=0;i<9;i++)p.push(mesh('engine/throat-rib-'+i,{kind:'torus',radius:.91,tube:.032},[0,2.72+i*.1,0],'metal',{rotation:[Math.PI/2,0,0]}));
 FIN_ANGLES.forEach((a,i)=>p.push(mesh('tail/fin-'+i,{kind:'fin',outline:FIN_OUTLINE,thickness:.24},[0,0,0],'plaster',{rotation:[0,-a,0]})));
 p.push(mesh('cabin/floor',{kind:'cylinder',top:3.58,bottom:3.58,height:.18},[0,F-.09,0],'pavement'));
 p.push(mesh('cabin/ceiling',{kind:'cylinder',top:3.65,bottom:3.65,height:.16},[0,F+3.1,0]));
 for(const z of [-1.03,1.03])p.push(part('hatch/jamb-'+z,[.5,2.7,.12],[3.8,F+1.35,z],'metal',{solid:true}));
 p.push(part('hatch/lintel',[.5,.18,2.18],[3.8,F+2.65,0],'metal',{solid:true}));
 p.push(part('hatch/threshold',[1.15,.16,1.94],[3.6,F-.08,0],'metal',{walkable:true}));
 p.push(...hatchFrameParts(),...cabinParts());
 return p;
}
// Collision slices follow the tapered hull and fins; the east boarding route stays clear.
export function rocketColliders(origin){
 const result=[],add=(key,center,half,yaw=0,walkable=false)=>result.push({key:'rocket-shell/'+key,entityKey:'urban/block-06/rocket',center:center.map((v,i)=>v+origin[i]),half,yaw,solid:!walkable,walkable});
 const N=64,F=9.915;
 for(let lo=4.1,j=0;lo<F+3;lo+=.4,j++){
  const hi=Math.min(lo+.4,F+3),y=(lo+hi)/2,R=hullRadius(y)-.11;
  for(let i=0;i<N;i++){
   const a=(i+.5)*2*Math.PI/N;
   if(hi>F&&a>Math.PI/2-.285&&a<Math.PI/2+.285)continue;
   add(`hull-${j}-${i}`,[Math.sin(a)*R,y,Math.cos(a)*R],[.15,(hi-lo)/2,R*Math.tan(Math.PI/N)+.008],a-Math.PI/2);
  }
 }
 for(let i=-17;i<=17;i++){const z=i*.2,edge=Math.abs(z)+.1,w=Math.sqrt(Math.max(0,3.57**2-edge**2));add('floor-'+i,[0,F-.09,z],[w,.09,.1],0,true);}
 add('ceiling',[0,F+3.1,0],[3.55,.08,3.55]);
 // Narrow radial slices avoid the large invisible boxes a triangular tail would create.
 for(const [i,a] of FIN_ANGLES.entries())for(let r=2.5,j=0;r<7.45;r+=.2,j++){
  const x=Math.min(r+.1,7.44),ys=[];
  for(let k=0;k<FIN_OUTLINE.length;k++){const u=FIN_OUTLINE[k],v=FIN_OUTLINE[(k+1)%FIN_OUTLINE.length];if((u[0]<=x&&v[0]>x)||(v[0]<=x&&u[0]>x))ys.push(u[1]+(v[1]-u[1])*(x-u[0])/(v[0]-u[0]));}
  if(ys.length>=2){const lo=Math.min(...ys),hi=Math.max(...ys);add(`fin-${i}-${j}`,[x*Math.cos(a),(lo+hi)/2,x*Math.sin(a)],[.11,(hi-lo)/2,.15],-a);}
 }
 for(let j=0;j<8;j++){const y=.15+j*.45,R=y<2.8?3.18-(y-.15)*.87:.9;for(let i=0;i<32;i++){const a=(i+.5)*Math.PI/16;add(`bell-${j}-${i}`,[Math.sin(a)*R,y+.225,Math.cos(a)*R],[.18,.225,R*Math.tan(Math.PI/32)+.02],a-Math.PI/2);}}
 return result;
}
