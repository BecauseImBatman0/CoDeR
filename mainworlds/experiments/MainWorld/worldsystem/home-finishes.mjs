import * as T from 'three';
import {walls,point,SCALE,THICKNESS} from '../home-interior/layout.mjs';
export function homeFinishes({box,materials}){
 materials.ceramic=new T.MeshStandardMaterial({color:'#eef0e9',roughness:.3});
 // Interior face of the street entrance; jambs remain outside its clear opening.
 const x=-5.275,lo=1.7375,hi=2.7625,width=.09;
 for(const [name,z] of [['left',lo-width/2],['right',hi+width/2]])box('entry/inner-trim/'+name,[.05,2.15,width],[x,1.075,z],'light');
 box('entry/inner-trim/top',[.05,width,hi-lo+2*width],[x,2.15+width/2,(lo+hi)/2],'light');
 box('entry/inner-trim/sill',[.05,.016,hi-lo+2*width],[x,.008,(lo+hi)/2],'light');
 // 12 cm ceramic skirting, 18 mm proud, with fine vertical grout joints.
 for(const wall of walls){
  const vertical=wall.a[0]===wall.b[0],axis=vertical?1:0,start=wall.a[axis],end=wall.b[axis];
  const sides={north:[1],south:[-1],east:[-1],west:[1]}[wall.id]??[-1,1];
  let cursor=start;const spans=[];
  for(const [a,b] of wall.doors??[]){spans.push([cursor,a]);cursor=b;}spans.push([cursor,end]);
  for(const side of sides)for(const [a,b] of spans){
   const count=Math.ceil((b-a)*SCALE/.6);for(let i=0;i<count;i++){
    const left=a+(b-a)*i/count,right=a+(b-a)*(i+1)/count,length=(right-left)*SCALE-.002;
    if(length<=0)continue;const p=vertical?point(wall.a[0],(left+right)/2):point((left+right)/2,wall.a[1]);
    p[vertical?0:1]+=side*(THICKNESS/2+.008);
    box(`skirting/${wall.id}/${side}/${a}/${i}`,vertical?[.02,.12,length]:[length,.12,.02],[p[0],.061,p[1]],'ceramic');
   }
  }
 }
}
