import * as T from 'three';
export const MAX_TRAVELERS=8;
// Fixed slots keep geometry and triangle addresses stable when travelers are
// added mid-recording. Both world and indoor passes use the same rigid pose.
export class TravelerAvatars {
 constructor(world,adapter,scene,home){
  Object.assign(this,{world,home});this.slots=[];home.travelerAvatars=this.slots;
  const parts=adapter.batches.flatMap(b=>b.parts.filter(p=>p.entityKey==='person/traveler'||p.entityKey.startsWith('person/traveler/')).map(part=>({part,geometry:b.mesh.geometry,material:b.material})));
  for(let i=0;i<MAX_TRAVELERS;i++){
   const root=new T.Group(),indoor=new T.Group();root.name=indoor.name='agents/avatar-'+(i+1);scene.add(root);home.scene.add(indoor);root.visible=indoor.visible=false;
   const meshes=parts.map(({part,geometry,material})=>{const mesh=new T.Mesh(geometry,material),copy=new T.Mesh(geometry,material);mesh.name=copy.name=part.key;mesh.userData.agentPartKey=copy.userData.agentPartKey='agents/traveler-'+(i+1)+'/'+part.key;mesh.matrixAutoUpdate=copy.matrixAutoUpdate=false;root.add(mesh);indoor.add(copy);return {part,mesh,copy};});
   this.slots.push({root,indoor,meshes});
  }
 }
 rebind(adapter){const byKey=new Map(adapter.batches.flatMap(b=>b.parts.map(p=>[p.key,{geometry:b.mesh.geometry,material:b.material}])));for(const slot of this.slots)for(const {part,mesh,copy} of slot.meshes){const source=byKey.get(part.key);for(const o of [mesh,copy]){o.geometry=source.geometry;o.material=source.material;}}}
 update(actors,active,snapshot){
  const position=new T.Vector3(),scale=new T.Vector3(),q=new T.Quaternion(),e=new T.Euler(),entity=new T.Matrix4(),local=new T.Matrix4();
  this.slots.forEach((slot,i)=>{
   const a=actors[i];slot.root.visible=Boolean(a&&a!==active&&!a.vehicleKey);slot.indoor.visible=Boolean(a&&a!==active&&a.inHome);if(!a||a===active)return;
   const states=new Map(a.decorate(snapshot,false).entities.map(s=>[s.key,s]));
   for(const {part,mesh,copy} of slot.meshes){const s=states.get(part.entityKey);entity.compose(position.fromArray(s.position),q.setFromEuler(e.fromArray(s.rotation??[0,s.yaw,0])),scale.set(1,1,1));local.compose(position.fromArray(part.position),q.setFromEuler(e.fromArray(part.rotation)),scale.fromArray(part.size));mesh.matrix.multiplyMatrices(entity,local);copy.matrix.multiplyMatrices(this.home.toLocal,mesh.matrix);}
  });
 }
}
