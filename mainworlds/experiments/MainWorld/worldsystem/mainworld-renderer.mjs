import * as T from 'three';
import {hullRadius} from './rocket-model.mjs';
import {ProductionThreeWorld} from '../../world-production/three-world.mjs';
function geometry(spec){
 if(spec.kind==='hull-patch'){
  const pos=[],uv=[],idx=[],nx=Math.max(4,Math.ceil(spec.length*24)),ny=Math.max(1,Math.ceil((spec.top-spec.bottom)/.18));
  for(const inner of [false,true])for(let j=0;j<=ny;j++)for(let i=0;i<=nx;i++){
   const y=spec.bottom+(spec.top-spec.bottom)*j/ny,a=spec.start+spec.length*i/nx,r=hullRadius(y)+spec.offset-(inner?spec.thickness:0);pos.push(Math.sin(a)*r,y,Math.cos(a)*r);uv.push(i/nx,j/ny);
  }
  const layer=(nx+1)*(ny+1),quad=(a,b,c,d,reverse=false)=>idx.push(...(reverse?[a,c,b,b,c,d]:[a,b,c,b,d,c]));
  for(let k=0;k<2;k++)for(let j=0;j<ny;j++)for(let i=0;i<nx;i++){const a=k*layer+j*(nx+1)+i;quad(a,a+1,a+nx+1,a+nx+2,Boolean(k));}
  for(let i=0;i<nx;i++){quad(i,layer+i,i+1,layer+i+1);const a=ny*(nx+1)+i;quad(a,a+1,layer+a,layer+a+1);}
  for(let j=0;j<ny;j++)for(const i of [0,nx]){const a=j*(nx+1)+i;quad(a,a+nx+1,a+layer,a+layer+nx+1);}
  const g=new T.BufferGeometry();g.setAttribute('position',new T.Float32BufferAttribute(pos,3));g.setAttribute('uv',new T.Float32BufferAttribute(uv,2));g.setIndex(idx);g.computeVertexNormals();return g;
 }

 if(spec.kind==='fin'){
  const shape=new T.Shape();spec.outline.forEach(([x,y],i)=>i?shape.lineTo(x,y):shape.moveTo(x,y));shape.closePath();
  const g=new T.ExtrudeGeometry(shape,{depth:spec.thickness,bevelEnabled:true,bevelThickness:.06,bevelSize:.06,bevelSegments:2,steps:1});g.translate(0,0,-spec.thickness/2);return g;
 }
 if(spec.kind==='profile-shell'){
  const pos=[],norm=[],uv=[],indices=[],lo=spec.profile[0][0],hi=spec.profile.at(-1)[0],H=spec.hatch,W=spec.window;
  const levels=[lo,hi,H.bottom,H.top,W.y-W.radius,W.y+W.radius];for(let y=lo+spec.step;y<hi;y+=spec.step)levels.push(y);for(let y=W.y-W.radius+.07;y<W.y+W.radius;y+=.07)levels.push(y);levels.sort((a,b)=>a-b);
  const vertex=(a,y,inner)=>{const r=hullRadius(y)-(inner?spec.thickness:0),d=(hullRadius(Math.min(hi,y+.001))-hullRadius(Math.max(lo,y-.001)))/.002,n=new T.Vector3(Math.sin(a),-d,Math.cos(a)).normalize().multiplyScalar(inner?-1:1);pos.push(Math.sin(a)*r,y,Math.cos(a)*r);norm.push(...n.toArray());uv.push(a/(2*Math.PI),(y-lo)/(hi-lo));return pos.length/3-1;};
  const quad=(v,reverse=false)=>indices.push(...(reverse?[v[0],v[2],v[1],v[1],v[2],v[3]]:[v[0],v[1],v[2],v[1],v[3],v[2]]));
  const extent=y=>Math.asin(Math.min(1,Math.sqrt(Math.max(0,W.radius**2-(y-W.y)**2))/hullRadius(y)));
  for(let j=0;j<levels.length-1;j++){
   const y0=levels[j],y1=levels[j+1],mid=(y0+y1)/2;if(y1-y0<1e-8)continue;
   const gaps=[];
   if(mid>H.bottom&&mid<H.top)gaps.push([()=>H.angle-H.halfAngle,()=>H.angle+H.halfAngle]);
   if(Math.abs(mid-W.y)<W.radius)gaps.push([y=>W.angle-extent(y),y=>W.angle+extent(y)]);
   const spans=[];let left=()=>0;for(const [a,b] of gaps){spans.push([left,a]);left=b;}spans.push([left,()=>Math.PI*2]);
   for(const [left,right] of spans){
    const count=Math.max(2,Math.ceil((right(mid)-left(mid))*spec.segments/(2*Math.PI)));
    for(let i=0;i<count;i++){
     const angles=[left(y0)+(right(y0)-left(y0))*i/count,left(y0)+(right(y0)-left(y0))*(i+1)/count,left(y1)+(right(y1)-left(y1))*i/count,left(y1)+(right(y1)-left(y1))*(i+1)/count];
     for(const inner of [false,true])quad(angles.map((a,k)=>vertex(a,k<2?y0:y1,inner)),inner);
    }
   }
   // Thickness at the hatch and circular porthole boundaries.
   for(const gap of gaps)for(const edge of gap)quad([vertex(edge(y0),y0,false),vertex(edge(y0),y0,true),vertex(edge(y1),y1,false),vertex(edge(y1),y1,true)]);
  }
  for(const y of [lo,hi])for(let i=0;i<spec.segments;i++){const a=i*Math.PI*2/spec.segments,b=(i+1)*Math.PI*2/spec.segments;quad([vertex(a,y,false),vertex(b,y,false),vertex(a,y,true),vertex(b,y,true)]);}
  const g=new T.BufferGeometry();g.setAttribute('position',new T.Float32BufferAttribute(pos,3));g.setAttribute('normal',new T.Float32BufferAttribute(norm,3));g.setAttribute('uv',new T.Float32BufferAttribute(uv,2));g.setIndex(indices);return g;
 }

 if(spec.kind==='gable'){
  const w=spec.width/2,shape=new T.Shape();shape.moveTo(-w,0);shape.lineTo(w,0);shape.lineTo(w,spec.eave);shape.lineTo(0,spec.eave+spec.rise);shape.lineTo(-w,spec.eave);shape.closePath();
  const g=new T.ExtrudeGeometry(shape,{depth:spec.depth,bevelEnabled:false,steps:1,curveSegments:1});g.translate(0,0,-spec.depth/2);return g;
 }
 if(spec.kind==='cylinder')return new T.CylinderGeometry(spec.top,spec.bottom,spec.height,64);
 if(spec.kind==='torus')return new T.TorusGeometry(spec.radius,spec.tube,8,64);
 if(spec.kind==='lathe')return new T.LatheGeometry(spec.points.map(p=>new T.Vector2(...p)),spec.segments);
 if(spec.kind==='beam'){
  const a=new T.Vector3(...spec.from),b=new T.Vector3(...spec.to),delta=b.clone().sub(a);
  const g=new T.CylinderGeometry(spec.radius,spec.radius,delta.length(),spec.segments);
  g.applyQuaternion(new T.Quaternion().setFromUnitVectors(new T.Vector3(0,1,0),delta.normalize()));g.translate(...a.add(b).multiplyScalar(.5).toArray());return g;
 }
 if(spec.kind==='shell'){
  const pos=[],norm=[],uv=[],indices=[],count=Math.max(2,Math.ceil(spec.segments*spec.length/(2*Math.PI))),h=spec.height/2;
  const strip=(r1,y1,r2,y2,normal)=>{
   const base=pos.length/3;
   for(let i=0;i<=count;i++){const a=spec.start+spec.length*i/count;for(const [r,y,v] of [[r1,y1,0],[r2,y2,1]]){pos.push(Math.sin(a)*r,y,Math.cos(a)*r);norm.push(...(normal===1?[0,1,0]:normal===-1?[0,-1,0]:[Math.sin(a)*Math.sign(normal),0,Math.cos(a)*Math.sign(normal)]));uv.push(i/count,v);}}
   for(let i=0;i<count;i++){const a=base+i*2;if(Math.abs(normal)===1)indices.push(a,a+1,a+2,a+1,a+3,a+2);else indices.push(a,a+2,a+1,a+1,a+2,a+3);}
  };
  // Explicit inner and outer wall surfaces. Recompute orientation below using material DoubleSide.
  strip(spec.outer,-h,spec.outer,h,2);strip(spec.inner,h,spec.inner,-h,-2);strip(spec.inner,h,spec.outer,h,1);strip(spec.outer,-h,spec.inner,-h,-1);
  const g=new T.BufferGeometry();g.setAttribute('position',new T.Float32BufferAttribute(pos,3));g.setAttribute('normal',new T.Float32BufferAttribute(norm,3));g.setAttribute('uv',new T.Float32BufferAttribute(uv,2));g.setIndex(indices);return g;
 }
 throw Error('Unknown MainWorld geometry '+spec.kind);
}
function addressGeometry(g,parts){
 if(g.index){const old=g;g=g.toNonIndexed();old.dispose();}
 const p=g.attributes.position,u=g.attributes.uv,n=p.count;
 g.setAttribute('faceIndex',new T.Float32BufferAttribute(new Float32Array(n),1));
 const attrs=Array.from({length:4},()=>new Float32Array(n*4)),flat=new Float32Array(n*3);
 for(let i=0;i<n;i+=3){const a=new T.Vector3().fromBufferAttribute(p,i),b=new T.Vector3().fromBufferAttribute(p,i+1),c=new T.Vector3().fromBufferAttribute(p,i+2),normal=b.clone().sub(a).cross(c.clone().sub(a)).normalize();
  const values=[[...a.toArray(),u.getX(i)],[...b.toArray(),u.getY(i)],[...c.toArray(),u.getX(i+1)],[u.getY(i+1),u.getX(i+2),u.getY(i+2),0]];
  for(let j=0;j<3;j++){normal.toArray(flat,(i+j)*3);for(let k=0;k<4;k++)attrs[k].set(values[k],(i+j)*4);}
 }
 attrs.forEach((a,i)=>g.setAttribute('tri'+i,new T.Float32BufferAttribute(a,4)));g.setAttribute('dataNormal',new T.Float32BufferAttribute(flat,3));
 for(const [name,fn] of [['entityCode',p=>p.entityId],['surfaceCode',p=>p.surfaceBase],['receiver',p=>Number(p.projectable)]])g.setAttribute(name,new T.InstancedBufferAttribute(Float32Array.from(parts.map(fn)),1));
 return g;
}
export class MainWorldThreeWorld extends ProductionThreeWorld{
 rebuild(theme){
  const world=this.world;this.world={...world,parts:world.parts.filter(p=>!p.meshGeometry)};
  try{super.rebuild(theme);}finally{this.world=world;}
  const groups=new Map();for(const p of world.parts.filter(p=>p.meshGeometry)){const mat=theme==='white'&&!p.signalState?'white':p.material,k=JSON.stringify([mat,p.meshGeometry]);if(!groups.has(k))groups.set(k,{parts:[],mat,spec:p.meshGeometry});groups.get(k).parts.push(p);}
  for(const {parts,mat,spec} of groups.values()){
   const g=addressGeometry(geometry(spec),parts),material=new T.MeshStandardMaterial({color:mat==='white'?world.rules.style.whiteAlbedo:world.rules.materials[mat].color,roughness:.72,side:T.DoubleSide});
   const mesh=new T.InstancedMesh(g,material,parts.length);mesh.frustumCulled=false;mesh.userData.parts=parts;mesh.instanceMatrix.setUsage(T.DynamicDrawUsage);this.root.add(mesh);this.batches.push({mesh,material,parts});
  }
  if(this.snapshot)this.update(this.snapshot);
 }
}
