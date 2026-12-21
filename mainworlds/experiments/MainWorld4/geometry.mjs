import * as T from 'three';

// Beveled, closed geometry; no textures, so all detail survives depth export.
export function bevelBox(size,bevel=.003){
  const [w,h,d]=size,b=Math.min(bevel,w*.18,h*.18,d*.18),x=w/2-b,y=h/2-b;
  const shape=new T.Shape();shape.moveTo(-x,-y);shape.lineTo(x,-y);shape.lineTo(x,y);shape.lineTo(-x,y);shape.closePath();
  const g=new T.ExtrudeGeometry(shape,{depth:d-2*b,bevelEnabled:true,bevelThickness:b,bevelSize:b,bevelSegments:2,steps:1,curveSegments:1});
  g.translate(0,0,-d/2+b);return g;
}
export function outlinedPlate(points,depth,bevel=.002){
  const shape=new T.Shape();points.forEach(([x,y],i)=>i?shape.lineTo(x,y):shape.moveTo(x,y));shape.closePath();
  const g=new T.ExtrudeGeometry(shape,{depth,bevelEnabled:true,bevelThickness:bevel,bevelSize:bevel,bevelSegments:2,steps:1});g.translate(0,0,-depth/2);return g;
}
export function beam(a,b,radius,segments=10){
  const start=new T.Vector3(...a),end=new T.Vector3(...b),delta=end.clone().sub(start);
  const g=new T.CylinderGeometry(radius,radius,delta.length(),segments);g.applyQuaternion(new T.Quaternion().setFromUnitVectors(new T.Vector3(0,1,0),delta.normalize()));g.translate(...start.add(end).multiplyScalar(.5).toArray());return g;
}

// Merge static meshes by material in the same parent. Preserve component names
// in metadata and keep slide, bolt and muzzle flash as separate moving groups.
export function batchParts(root){
  const buckets=new Map();
  for(const child of [...root.children]){
    if(child.isGroup){batchParts(child);continue;}
    if(!child.isMesh||child.userData.keepSeparate)continue;
    child.updateMatrix();const indexed=child.geometry,g=indexed.index?indexed.toNonIndexed():indexed.clone();g.applyMatrix4(child.matrix);
    const key=child.material;if(!buckets.has(key))buckets.set(key,[]);buckets.get(key).push({child,g});
  }
  for(const [material,items] of buckets){
    const geometry=new T.BufferGeometry(),names=[];
    for(const attr of ['position','normal','uv']){
      const dimension=attr==='uv'?2:3,total=items.reduce((n,item)=>n+item.g.attributes.position.count,0),array=new Float32Array(total*dimension);let offset=0;
      for(const {g} of items){const source=g.attributes[attr]?.array;if(source)array.set(source,offset);offset+=g.attributes.position.count*dimension;}
      geometry.setAttribute(attr,new T.BufferAttribute(array,dimension));
    }
    for(const {child,g} of items){names.push(child.name);root.remove(child);g.dispose();child.geometry.dispose();}
    geometry.computeBoundingSphere();const mesh=new T.Mesh(geometry,material);mesh.name='details/'+names[0];mesh.userData.components=names;root.add(mesh);
  }
}
