import * as T from 'three';
import {PLANETS,SATELLITES,WORLD_ID} from './config.mjs';
import {hash32} from '../creator-world/lib/world.mjs';
const TAU=Math.PI*2,UP=new T.Vector3(0,1,0);
const plane=s=>new T.Quaternion().setFromEuler(new T.Euler(s.inclination,s.node,0,'YXZ'));
export function satellitePosition(s,time){
  const p=PLANETS.find(p=>p.id===s.parent),a=s.phase+TAU*(time%s.period)/s.period;
  return new T.Vector3(Math.cos(a)*s.orbitRadius,0,Math.sin(a)*s.orbitRadius).applyQuaternion(plane(s)).add(new T.Vector3(...p.center));
}
function geometry(s){
  const g=new T.SphereGeometry(1,128,96),v=g.attributes.position,n=new T.Vector3();
  const craters=[[.6,.5,.65,.3,.46],[-.6,.25,.7,.2,.3],[.2,-.7,-.6,.4,.5],[-.65,-.6,-.25,.18,.28]].map(([x,y,z,width,depth])=>({n:new T.Vector3(x,y,z).normalize(),width,depth}));
  for(let i=0;i<v.count;i++){
    n.fromBufferAttribute(v,i).normalize();let h=.035*Math.sin(n.x*37+n.z*15)*Math.sin(n.y*31-n.z*21);
    if(s.kind==='ice-shell'){
      // Broad ice-pressure belts and incised faults are actual geometry.
      h+=.09*Math.sin(n.y*15+n.x*4)+.035*Math.sin(n.z*34+n.y*8);
      const seam=Math.abs(n.x+.2*Math.sin(n.z*5+n.y*2));h-=.18*Math.exp(-seam*seam/.0012);
    }else for(const c of craters){const a=Math.acos(T.MathUtils.clamp(n.dot(c.n),-1,1))/c.width;h-=c.depth*(1-T.MathUtils.smoothstep(a,.45,.9));h+=c.depth*.35*Math.exp(-(((a-1)/.18)**2));}
    v.setXYZ(i,...n.multiplyScalar(s.radius+h).toArray());
  }
  g.computeVertexNormals();g.computeBoundingSphere();
  // Material regions add readable geology in color; relief survives uniform white.
  const indices=g.index.array,groups=[[],[],[]],a=new T.Vector3(),b=new T.Vector3(),c=new T.Vector3();
  for(let i=0;i<indices.length;i+=3){a.fromBufferAttribute(v,indices[i]);b.fromBufferAttribute(v,indices[i+1]);c.fromBufferAttribute(v,indices[i+2]);const radius=(a.length()+b.length()+c.length())/3;a.add(b).add(c).normalize();const band=s.kind==='ice-shell'?(Math.abs(a.x+.2*Math.sin(a.z*5+a.y*2))<.045?0:a.y+.13*Math.sin(a.z*8)>.1?2:1):radius<s.radius-.12?0:radius>s.radius+.04?2:1;groups[band].push(indices[i],indices[i+1],indices[i+2]);}
  g.clearGroups();let start=0;groups.forEach((group,i)=>{g.addGroup(start,group.length,i);start+=group.length;});g.setIndex(groups.flat());g.userData.satelliteRelief={kind:s.kind,geometric:true};return g;
}
export function buildSatellites(scene,builder){
  const entries=SATELLITES.map(s=>{
    const colors=s.kind==='ice-shell'?['#577784','#9eb6ba','#d6ded3']:['#64606a','#999091','#beb2a4'];
    const mesh=new T.Mesh(geometry(s),colors.map(c=>builder.material(c)));mesh.name='satellites/'+s.id;mesh.userData.reachable=false;scene.add(mesh);
    mesh.position.copy(satellitePosition(s,0));mesh.updateMatrix();builder.parts.push({key:mesh.name,kind:'orbiting-satellite',matrix:mesh.matrix.toArray(),surfaceId:hash32(WORLD_ID+':'+mesh.name),parent:s.parent,reachable:false});
    return {config:s,mesh,plane:plane(s)};
  });
  return {
    entries,
    update(time){for(const {config:s,mesh,plane:q} of entries){mesh.position.copy(satellitePosition(s,time));mesh.quaternion.copy(q).multiply(new T.Quaternion().setFromAxisAngle(UP,-s.phase-TAU*(time%s.period)/s.period));}},
    capture(){return entries.map(({config:s,mesh})=>({id:s.id,position:mesh.position.toArray(),quaternion:mesh.quaternion.toArray()}));},
    restore(states){if(!states)return;for(const {config:s,mesh} of entries){const saved=states.find(x=>x.id===s.id);if(!saved)throw Error('Missing captured satellite '+s.id);mesh.position.fromArray(saved.position);mesh.quaternion.fromArray(saved.quaternion);}},
    exclusionBodies(){return entries.map(({config:s,mesh})=>({center:mesh.position.toArray(),radius:s.radius+5,satellite:true}));},
  };
}
