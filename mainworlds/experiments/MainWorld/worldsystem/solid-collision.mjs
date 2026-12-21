// Exact distance from a traveler's vertical capsule to a fully rotated box.
// A yaw-only box cannot represent the service tower's inclined X/Z braces.
export const tiltedSolid=(p,e)=>!p.meshGeometry&&((p.key.startsWith('urban/block-06/service-tower/')&&p.solid&&(Math.abs(p.rotation[0])>1e-8||Math.abs(p.rotation[2])>1e-8))||(p.entityKey.startsWith('rocket-access/ship-')&&(p.solid||p.walkable)&&e?.rotation&&(Math.abs(e.rotation[0])>1e-8||Math.abs(e.rotation[2])>1e-8||Math.abs(e.rotation[1])>1e-8)));
const dot=(a,b)=>a.reduce((s,v,i)=>s+v*b[i],0);
const axes=([x,y,z])=>{
 const a=Math.cos(x),b=Math.sin(x),c=Math.cos(y),d=Math.sin(y),e=Math.cos(z),f=Math.sin(z);
 return [[c*e,a*f+b*e*d,b*f-a*e*d],[-c*f,a*e-b*f*d,b*e+a*f*d],[d,-b*c,a*c]];
};
const rotate=(m,p)=>[0,1,2].map(i=>m.reduce((sum,column,j)=>sum+column[i]*p[j],0));
export function orientedBox(part,entity){
 const root=axes(entity.rotation??[0,entity.yaw,0]),local=axes(part.rotation);
 return {key:part.key,center:rotate(root,part.position).map((v,i)=>v+entity.position[i]),half:part.size.map(v=>v/2),axes:local.map(axis=>rotate(root,axis))};
}
export function capsuleHitsBox(point,radius,height,stepHeight,box){
 const low=point[1]+Math.min(height/2,stepHeight+radius),high=Math.max(low,point[1]+height-radius),start=[point[0]-box.center[0],low-box.center[1],point[2]-box.center[2]];
 const a=box.axes.map(axis=>dot(start,axis)),d=box.axes.map(axis=>axis[1]*(high-low)),cuts=[0,1];
 for(let i=0;i<3;i++)if(Math.abs(d[i])>1e-10)for(const sign of [-1,1]){const t=(sign*box.half[i]-a[i])/d[i];if(t>0&&t<1)cuts.push(t);}
 cuts.sort((x,y)=>x-y);
 const distance=t=>a.reduce((sum,v,i)=>sum+Math.max(0,Math.abs(v+d[i]*t)-box.half[i])**2,0);
 for(let k=0;k<cuts.length-1;k++){
  const lo=cuts[k],hi=cuts[k+1],mid=(lo+hi)/2;let A=0,B=0;
  for(let i=0;i<3;i++){const v=a[i]+d[i]*mid;if(Math.abs(v)>box.half[i]){const b=a[i]-Math.sign(v)*box.half[i];A+=d[i]*d[i];B+=b*d[i];}}
  const t=A?Math.max(lo,Math.min(hi,-B/A)):mid;
  if(Math.min(distance(lo),distance(hi),distance(t))<radius*radius-1e-9)return true;
 }
 return false;
}
