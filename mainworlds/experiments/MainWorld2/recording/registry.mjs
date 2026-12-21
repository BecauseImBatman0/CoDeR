import * as T from 'three';
const visible=o=>{for(let p=o;p;p=p.parent)if(!p.visible)return false;return true;};
const objectPath=o=>{const out=[];for(let p=o;p?.parent;p=p.parent)out.unshift((p.name||p.type)+'['+p.parent.children.indexOf(p)+']');return out.join('/');};
const semantic=key=>/traveler\/hand/.test(key)?2:/traveler\/arm/.test(key)?3:/dragon\//.test(key)?9:/weapon|stone-sword\/blade/.test(key)?10:/water/.test(key)?11:1;
// Scene-only adapter for MainWorld's existing replay / five-target G-buffer contract.
export class KingdomRecordingRegistry{
 constructor({scene,camera,world,worldBuilder,dragon,waterMeshes,profile}){
  Object.assign(this,{scene,camera});this.geometries=[];this.geometryMap=new Map();this.materials=[];this.materialMap=new Map();this.entries=[];let dynamicFloats=0,triangleCount=0;
  const deforming=new Set([dragon.body.geometry,dragon.tail[0].geometry,...dragon.wings.map(w=>w.geo),...waterMeshes.map(w=>w.geometry)]);
  const instanceParts=new Map([...worldBuilder.batches.values()].map(b=>[b.mesh,b.items]));scene.updateMatrixWorld(true);
  scene.traverse(o=>{
   if(!o.isMesh)return;if(o.isSkinnedMesh)throw Error('Expected evaluated mesh '+o.name);
   const g=o.geometry,p=g.attributes.position;if(!p)return;
   let gd=this.geometryMap.get(g);
   if(!gd){const all=g.index?Array.from(g.index.array):Array.from({length:p.count},(_,i)=>i),start=g.drawRange.start,end=Math.min(all.length,Number.isFinite(g.drawRange.count)?start+g.drawRange.count:all.length);if(start%3||end%3)throw Error('Non-triangle range '+o.name);
    gd={id:this.geometries.length,positions:Array.from(p.array),normals:g.attributes.normal?Array.from(g.attributes.normal.array):null,indices:all.slice(start,end),groups:g.groups,drawStart:start,dynamic:deforming.has(g)||p.usage===T.DynamicDrawUsage||Boolean(o.userData.handModel||o.userData.armModel)};
    if(gd.dynamic){gd.stateOffset=dynamicFloats;dynamicFloats+=gd.positions.length;if(gd.normals){gd.normalStateOffset=dynamicFloats;dynamicFloats+=gd.normals.length;}}
    this.geometries.push(gd);this.geometryMap.set(g,gd);
   }
   const materials=(Array.isArray(o.material)?o.material:[o.material]).map(m=>{
    if(m.map||m.bumpMap||m.vertexColors||m.isShaderMaterial)throw Error('White replay requires evaluated geometry and untextured material: '+o.name);
    if(!this.materialMap.has(m)){const id=this.materials.length;this.materialMap.set(m,id);this.materials.push({id,type:m.isMeshBasicMaterial?'basic':'standard',color:m.color.toArray(),roughness:m.roughness??1,metalness:m.metalness??0,emissive:m.emissive?.toArray()??[0,0,0],emissiveIntensity:m.emissiveIntensity??0,side:m.side,transparent:m.transparent,opacity:m.opacity,depthWrite:m.depthWrite,depthTest:m.depthTest,toneMapped:m.toneMapped});}return this.materialMap.get(m);
   });
   for(let i=0;i<(o.isInstancedMesh?o.count:1);i++){const key=o.isInstancedMesh?instanceParts.get(o)?.[i]?.key??objectPath(o)+'/instance-'+i:objectPath(o);this.entries.push({id:this.entries.length+1,key,geometry:gd.id,materials,firstTriangle:triangleCount+1,triangleCount:gd.indices.length/3,semantic:semantic(key),object:o,instance:o.isInstancedMesh?i:null});triangleCount+=gd.indices.length/3;}
  });
  if(triangleCount>=0xffffff)throw Error('Triangle address limit exceeded');
  this.dynamicBase=this.entries.length*17;this.stateFloats=this.dynamicBase+dynamicFloats;
  const lights=[];scene.traverse(l=>{if(l.isLight)lights.push({type:l.type,color:l.color.toArray(),groundColor:l.groundColor?.toArray(),intensity:l.intensity,position:l.getWorldPosition(new T.Vector3()).toArray(),target:l.target?.getWorldPosition(new T.Vector3()).toArray(),distance:l.distance,decay:l.decay});});
  this.manifest={schema:'smplh-ego-world.reprojection-geometry.v1',recordingSchema:'mainworld.recording.v1',worldId:world.rules.worldId,width:1280,height:704,lines:[],triangleCount,parts:this.entries.map(({object,instance,...e})=>e),geometries:this.geometries,materials:this.materials,dynamicBase:this.dynamicBase,stateFloats:this.stateFloats,stateEncoding:'float32 little-endian; world matrix[16] + layer mask[1], then evaluated dynamic positions and normals',whiteProfile:structuredClone(profile),background:scene.background.toArray(),exposure:profile.exposure,fog:scene.fog?{color:scene.fog.color.toArray(),near:scene.fog.near,far:scene.fog.far}:null,lights:{world:lights,home:[]},home:{enabled:false,origin:[0,0,0],yaw:0,entry:[0,-10000,0],width:.001,height:.001},addressing:'stable part/triangle/barycentric; dragon deformation, MANO and SMPL+H evaluated from captured state'};
 }
 sample(s){
  this.scene.updateMatrixWorld(true);const state=new Float32Array(this.stateFloats),matrix=new T.Matrix4(),instance=new T.Matrix4();
  for(const [g,gd] of this.geometryMap){if(g.attributes.position.array.length!==gd.positions.length)throw Error('Changed geometry topology');if(gd.dynamic){state.set(g.attributes.position.array,this.dynamicBase+gd.stateOffset);if(gd.normals)state.set(g.attributes.normal.array,this.dynamicBase+gd.normalStateOffset);}}
  for(const e of this.entries){matrix.copy(e.object.matrixWorld);if(e.instance!==null){e.object.getMatrixAt(e.instance,instance);matrix.multiply(instance);}state.set(matrix.elements,(e.id-1)*17);state[(e.id-1)*17+16]=Number(visible(e.object)&&Math.abs(matrix.determinant())>1e-12);}
  const c=this.camera,projection=c.projectionMatrix.clone();projection.elements[0]=projection.elements[5]/(1280/704);
  return {state,record:{seconds:s.time,camera:{world:c.matrixWorld.toArray(),view:c.matrixWorldInverse.toArray(),projection:projection.toArray(),near:c.near,far:c.far,fov:c.fov,sourceAspect:s.pose.sourceAspect,intrinsics:{fx:projection.elements[0]*640,fy:projection.elements[5]*352,cx:640,cy:352,near:c.near,far:c.far}},traveler:s.actor,input:s.input,events:s.events,lines:[],colors:[],materials:[...this.materialMap].map(([m,id])=>({id,color:m.color.toArray(),emissive:m.emissive?.toArray(),opacity:m.opacity,emissiveIntensity:m.emissiveIntensity})),view:{insideView:false,near:false,overview:s.overview,first:s.actor.perspective==='first'},compactSource:{frame:s.frame,seconds:s.seconds},interactionParameters:{dragon:s.dragon,hands:s.hands,scene:s.scene}}};
 }
}
