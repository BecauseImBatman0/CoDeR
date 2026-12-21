import * as T from 'three';
import {bevelBox,beam,batchParts} from './geometry.mjs';
const v=a=>new T.Vector3(...a);

// Garments are a separate surface over the same evaluated SMPL-H body. Pants
// follow every leg deformation; boots/pockets use articulated joint frames.
export function buildClothing(parent,model,id){
  const root=new T.Group();root.name='enemy/'+id+'/clothing';parent.add(root);
  const mat={cloth:new T.MeshStandardMaterial({color:'#87917b',roughness:.98}),panel:new T.MeshStandardMaterial({color:'#74806c',roughness:.94}),seam:new T.MeshStandardMaterial({color:'#63715e',roughness:.9}),leather:new T.MeshStandardMaterial({color:'#687263',roughness:.84}),rubber:new T.MeshStandardMaterial({color:'#465142',roughness:.99}),lace:new T.MeshStandardMaterial({color:'#a8b19c',roughness:.93})};
  const rest=model.positions.subarray(0,model.meta.vertices*3),faces=[],used=new Set();
  for(let i=0;i<model.faces.length;i+=3){const ids=Array.from(model.faces.subarray(i,i+3)),ys=ids.map(j=>rest[j*3+1]);if(Math.min(...ys)<1.065&&Math.max(...ys)>.125&&Math.max(...ys)<1.115){faces.push(...ids);ids.forEach(j=>used.add(j));}}
  const ids=Array.from(used).sort((a,b)=>a-b),lookup=new Map(ids.map((j,i)=>[j,i])),geometry=new T.BufferGeometry(),positions=new Float32Array(ids.length*3),normals=new Float32Array(ids.length*3);
  geometry.setAttribute('position',new T.BufferAttribute(positions,3).setUsage(T.DynamicDrawUsage));geometry.setAttribute('normal',new T.BufferAttribute(normals,3).setUsage(T.DynamicDrawUsage));geometry.setIndex(faces.map(j=>lookup.get(j)));
  const pants=new T.Mesh(geometry,mat.cloth);pants.name='tactical-trousers';pants.frustumCulled=false;root.add(pants);
  const add=(group,name,size,at,material='panel',rot=[0,0,0])=>{const mesh=new T.Mesh(bevelBox(size,.008),mat[material]);mesh.name=name;mesh.position.fromArray(at);mesh.rotation.set(...rot);group.add(mesh);return mesh;};
  const shoes=[],pockets=[],knees=[];
  for(const [side,hip,knee,ankle] of [[1,1,4,7],[-1,2,5,8]]){
    const pocket=new T.Group();pocket.name=side>0?'left-cargo-pocket':'right-cargo-pocket';root.add(pocket);pockets.push({root:pocket,joint:hip});
    add(pocket,'cargo-pouch',[.04,.17,.11],[side*.098,-.19,.016]);add(pocket,'pocket-flap',[.045,.044,.118],[side*.101,-.13,.016],'cloth');add(pocket,'closure',[.008,.055,.018],[side*.125,-.15,.016],'seam');
    const pad=new T.Group();pad.name=side>0?'left-knee-panel':'right-knee-panel';root.add(pad);knees.push({root:pad,joint:knee});add(pad,'reinforced-knee',[.115,.13,.028],[0,.01,.072],'panel');
    const shoe=new T.Group();shoe.name=side>0?'left-combat-boot':'right-combat-boot';root.add(shoe);shoes.push({root:shoe,joint:ankle});
    const ankleY=model.jointPositions[ankle*3+1],cx=side*.024,cz=.066;
    add(shoe,'outsole',[.137,.031,.291],[cx,.0155-ankleY,cz],'rubber');
    add(shoe,'stitched-welt',[.14,.015,.291],[cx,.037-ankleY,cz],'seam');
    const toeGeometry=new T.SphereGeometry(1,24,12,0,Math.PI*2,0,Math.PI/2);toeGeometry.scale(.069,.077,.102);const toe=new T.Mesh(toeGeometry,mat.leather);toe.name='rounded-toe';toe.position.set(cx,.044-ankleY,cz+.035);shoe.add(toe);
    add(shoe,'padded-boot-upper',[.119,.181,.124],[side*.009,.129-ankleY,.013],'leather');
    add(shoe,'heel-counter',[.121,.076,.035],[side*.014,.073-ankleY,-.058],'panel');
    add(shoe,'ankle-collar',[.129,.03,.133],[side*.009,.21-ankleY,.013],'seam');
    add(shoe,'tongue',[.06,.143,.022],[side*.009,.139-ankleY,.08],'panel');
    for(let row=0;row<5;row++){
      const y=.08+row*.025-ankleY;
      for(const cross of [-1,1]){const lace=new T.Mesh(beam([side*.009-.026,y,.096],[side*.009+.026,y+cross*.012,.098],.0025,6),mat.lace);lace.name='cross-lace/'+row+'/'+cross;shoe.add(lace);}
      for(const edge of [-1,1])add(shoe,'eyelet/'+row+'/'+edge,[.008,.009,.007],[side*.009+edge*.034,y,.092],'rubber');
    }
    for(let tread=0;tread<6;tread++)for(const edge of [-1,1])add(shoe,'sole-tread/'+tread+'/'+edge,[.02,.018,.028],[cx+edge*.06,.016-ankleY,cz-.118+tread*.046],'rubber');
    batchParts(pocket);batchParts(pad);batchParts(shoe);
  }
  const hits=[];root.traverse(o=>{if(o.isMesh){o.userData.enemyId=id;o.userData.equipment=true;o.castShadow=true;hits.push(o);}});
  return {root,pants,shoes,pockets,knees,hits,update(bodyPositions,bodyNormals,jointMatrix){
    for(let k=0;k<ids.length;k++){const i=ids[k],y=rest[i*3+1],ease=y<.3?.01:.009;for(let axis=0;axis<3;axis++){positions[k*3+axis]=bodyPositions[i*3+axis]+bodyNormals[i*3+axis]*ease;normals[k*3+axis]=bodyNormals[i*3+axis];}}
    geometry.attributes.position.needsUpdate=true;geometry.attributes.normal.needsUpdate=true;
    for(const part of [...pockets,...knees,...shoes])jointMatrix(part.joint).decompose(part.root.position,part.root.quaternion,part.root.scale);
    root.updateMatrixWorld(true);
  }};
}
