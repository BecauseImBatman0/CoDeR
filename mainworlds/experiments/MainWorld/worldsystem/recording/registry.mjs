import * as T from 'three';
import {solveEgoArm} from '../ego-primitives.mjs';
const visible=o=>{for(let p=o;p;p=p.parent)if(!p.visible)return false;return true;};
const under=(o,root)=>{for(let p=o;p;p=p.parent)if(p===root)return true;return false;};
const path=o=>{const a=[];for(let p=o;p?.parent;p=p.parent)a.unshift((p.name||p.type)+'['+p.parent.children.indexOf(p)+']');return a.join('/');};
const homeKeyForRecord=o=>'home/'+(o.userData.key||path(o));
const semantic=k=>/mano|hand-(left|right)/i.test(k)?2:/smplh|forearm|upper-arm/i.test(k)?3:/phone/i.test(k)?4:/bottle/i.test(k)?5:/piano/i.test(k)?6:/door/i.test(k)?7:/car\/|steering|cabin/i.test(k)?8:1;
export class RecordingRegistry {
 constructor({world,scene,home,ego,steering,camera,adapter}){
  Object.assign(this,{world,scene,home,ego,steering,camera});this.entries=[];this.geometries=[];this.geometryMap=new Map();this.materials=[];this.materialMap=new Map();this.triangleCount=0;this.dynamicFloats=0;
  // Some hidden arms create their wrist seam only on first pose. Freeze that
  // topology before recording, so later interactions cannot add triangles.
  const rigs=[...Object.values(home.interactions.rigs),...ego.hands.map((hand,i)=>({hand,arm:ego.arms[i]})),...ego.piano.hands.map((hand,i)=>({hand,arm:ego.piano.armRigs[i]}))];
  for(const {hand,arm} of rigs)if(!arm.mesh.geometry.index){const position=hand.root.position.clone();solveEgoArm('hands-raise',{},hand,arm,position.clone().add(new T.Vector3(hand.side==='left'?.16:-.16,.5,0)),hand.side);hand.root.position.copy(position);hand.root.updateMatrixWorld(true);}
  const instanceParts=new Map((adapter?.batches??[]).map(b=>[b.mesh,b.parts]));
  const canonical=new Map(),doorCopies=new Map(home.doorCopies.map(({copy,source})=>[copy,source]));
  const homeKey=o=>'home/'+(o.userData.key||path(o));
  const collect=(root,scope)=>root.traverse(o=>{
   if(!o.isMesh||o.material===home.portalMaterial||home.bottleCopies.some(x=>x.copy===o))return;
   if(o.isSkinnedMesh||o.morphTargetInfluences?.some(Boolean))throw Error('Recording requires evaluated vertices: '+o.name);
   const g=o.geometry,p=g.attributes.position;if(!p)return;
   let gd=this.geometryMap.get(g);
   if(!gd){const all=g.index?Array.from(g.index.array):Array.from({length:p.count},(_,i)=>i),start=g.drawRange.start,end=Math.min(all.length,Number.isFinite(g.drawRange.count)?start+g.drawRange.count:all.length);if(start%3||end%3)throw Error('Non-triangular draw range '+o.name+' start='+start+' end='+end+' indices='+all.length);
    gd={id:this.geometries.length,positions:Array.from(p.array),normals:g.attributes.normal?Array.from(g.attributes.normal.array):null,indices:all.slice(start,end),groups:g.groups,drawStart:start,dynamic:p.usage===T.DynamicDrawUsage||Boolean(o.userData.handModel||o.userData.armModel)};
    if(gd.dynamic){gd.stateOffset=this.dynamicFloats;this.dynamicFloats+=p.array.length;if(gd.normals){gd.normalStateOffset=this.dynamicFloats;this.dynamicFloats+=gd.normals.length;}}
    this.geometries.push(gd);this.geometryMap.set(g,gd);
   }
   const mats=(Array.isArray(o.material)?o.material:[o.material]).map(m=>{
    if(!this.materialMap.has(m)){if(m.map)throw Error('Unregistered texture map: '+o.name);const d={id:this.materials.length,type:m.isMeshBasicMaterial?'basic':'standard',color:m.color.toArray(),roughness:m.roughness??1,metalness:m.metalness??0,emissive:m.emissive?.toArray()??[0,0,0],emissiveIntensity:m.emissiveIntensity??0,side:m.side,transparent:m.transparent,opacity:m.opacity,depthWrite:m.depthWrite,depthTest:m.depthTest,toneMapped:m.toneMapped};this.materials.push(d);this.materialMap.set(m,d.id);}return this.materialMap.get(m);
   });
   for(let i=0;i<(o.isInstancedMesh?o.count:1);i++){
    const src=doorCopies.get(o),key=o.userData.agentPartKey??(src?homeKey(src):o.isInstancedMesh?((instanceParts.get(o)??o.userData.parts)?.[i]?.key??scope+'/'+path(o)+'/instance-'+i):scope==='home'?homeKey(o):'world/'+(o.userData.mainworldKey||o.userData.cabinSteeringKey||path(o)));
    let e=canonical.get(key);if(!e){e={id:this.entries.length+1,key,geometry:gd.id,materials:mats,firstTriangle:this.triangleCount+1,triangleCount:gd.indices.length/3,semantic:semantic(key),draws:[]};this.triangleCount+=e.triangleCount;this.entries.push(e);canonical.set(key,e);}
    e.draws.push({o,scope,instance:o.isInstancedMesh?i:null,hand:scope==='home'&&under(o,home.interactions.root),bottle:scope==='home'&&o.name.startsWith('bottle/')});
   }
  });
  scene.updateMatrixWorld(true);home.scene.updateMatrixWorld(true);collect(scene,'world');collect(home.home.source,'home');collect(home.interactions.root,'home');if(home.avatar)collect(home.avatar,'home');for(const slot of home.travelerAvatars??[])collect(slot.indoor,'home');
  if(this.triangleCount>=0xffffff)throw Error('Recording triangle address limit exceeded');
  this.lineObjects=[];home.home.rendered.traverse(o=>{if(o.isLineSegments)this.lineObjects.push(o);});
  const lines=this.lineObjects.map(o=>({positions:Array.from(o.geometry.attributes.position.array),indices:o.geometry.index?Array.from(o.geometry.index.array):null,color:o.material.color.toArray(),opacity:o.material.opacity,transparent:o.material.transparent,depthTest:o.material.depthTest,depthWrite:o.material.depthWrite,toneMapped:o.material.toneMapped}));
  this.dynamicBase=this.entries.length*17;this.stateFloats=this.dynamicBase+this.dynamicFloats;
  const lights=(s,transform)=>{const a=[];s.traverse(l=>{if(l.isLight){const pos=l.isHemisphereLight?l.getWorldPosition(new T.Vector3()).transformDirection(transform):l.getWorldPosition(new T.Vector3()).applyMatrix4(transform);a.push({type:l.type,color:l.color.toArray(),intensity:l.intensity,groundColor:l.groundColor?.toArray(),position:pos.toArray(),target:l.target?.getWorldPosition(new T.Vector3()).applyMatrix4(transform).toArray(),distance:l.distance,decay:l.decay});}});return a;};
  this.manifest={schema:'smplh-ego-world.reprojection-geometry.v1',recordingSchema:'mainworld.recording.v1',worldId:world.rules.worldId,width:1280,height:704,lines,triangleCount:this.triangleCount,parts:this.entries.map(({draws,...e})=>e),geometries:this.geometries,materials:this.materials,stateFloats:this.stateFloats,dynamicBase:this.dynamicBase,stateEncoding:'float32 little-endian; each part column-major world matrix[16] + layer bitmask[1] (world=1,home=2,hands overlay=4), then evaluated dynamic positions and normals',whiteProfile:structuredClone(scene.userData.whiteProfile??world.rules.style.whiteProfile),background:scene.background.isColor?scene.background.toArray():new T.Color((scene.userData.whiteProfile??world.rules.style.whiteProfile).background).toArray(),skyBackgroundVersion:scene.userData.lunarSky?1:undefined,exposure:(scene.userData.whiteProfile??world.rules.style.whiteProfile).exposure,fog:scene.fog?{color:scene.fog.color.toArray(),near:scene.fog.near,far:scene.fog.far}:null,lights:{world:lights(scene,new T.Matrix4()),home:lights(home.scene,home.toWorld)},home:{origin:home.origin,yaw:home.yaw,entry:home.world([-5.375,0,2.25]),width:1.025,height:2.15},addressing:'stable world/part/triangle/barycentric; evaluated CPU deformation; physical surfaces only, never portal texture'};
 }
 sample({time,traveler,input,events,overview,first}){
  const {home,camera}=this;this.scene.updateMatrixWorld(true);home.scene.updateMatrixWorld(true);const state=new Float32Array(this.stateFloats),matrix=new T.Matrix4(),instance=new T.Matrix4();
  const insideView=Boolean(home.renderState?.insideView),near=camera.position.distanceTo(new T.Vector3(...home.world([-5.375,1.6,2.25])))<35;
  for(const [g,gd] of this.geometryMap){if(g.attributes.position.array.length!==gd.positions.length)throw Error('Geometry topology changed during recording');if(gd.dynamic){state.set(g.attributes.position.array,this.dynamicBase+gd.stateOffset);if(gd.normals)state.set(g.attributes.normal.array,this.dynamicBase+gd.normalStateOffset);}}
  for(const e of this.entries){let mask=0,chosen=null;for(const d of e.draws){let bit=d.scope==='world'?1:2,enabled=visible(d.o);matrix.copy(d.o.matrixWorld);if(d.instance!==null){d.o.getMatrixAt(d.instance,instance);matrix.multiply(instance);enabled&&=Math.abs(matrix.determinant())>1e-12;}
    if(d.scope==='home'){matrix.premultiply(home.toWorld);enabled&&=!overview&&(insideView||near);if(d.hand||(d.bottle&&home.home.bottle.held)){if(!insideView){bit=4;enabled=visible(d.o)&&first&&!overview&&home.interactions.root.visible;}}}
    if(d.scope==='world'&&insideView&&first&&!overview&&(this.ego.active==='phone-pickup'||this.ego.recordedActive==='phone-pickup')&&(under(d.o,this.ego.handRoot)||under(d.o,this.ego.stations.get('phone-pickup').object)))bit=4;
    if(enabled){mask|=bit;chosen=matrix.toArray();}else chosen??=matrix.toArray();
   }state.set(chosen,(e.id-1)*17);state[(e.id-1)*17+16]=mask;
  }
  const projection=camera.projectionMatrix.clone();projection.elements[0]=projection.elements[5]/(1280/704);
  const cameraRecord={world:camera.matrixWorld.toArray(),view:camera.matrixWorldInverse.toArray(),projection:projection.toArray(),near:camera.near,far:camera.far,fov:camera.fov,intrinsics:{fx:projection.elements[0]*1280/2,fy:projection.elements[5]*704/2,cx:640,cy:352,near:camera.near,far:camera.far},sourceAspect:camera.aspect};
  const materials=[...this.materialMap].map(([m,id])=>({id,color:m.color.toArray(),emissive:m.emissive?.toArray(),opacity:m.opacity,emissiveIntensity:m.emissiveIntensity}));
  return {state,record:{sceneBackground:this.scene.userData.backgroundKind==='lunar-stars'?{kind:'lunar-stars'}:this.scene.background.isColor?{kind:'color',color:this.scene.background.toArray()}:undefined,sceneFog:this.scene.fog?{color:this.scene.fog.color.toArray(),near:this.scene.fog.near,far:this.scene.fog.far}:null,lines:this.lineObjects.map(o=>({visible:visible(o),matrix:home.toWorld.clone().multiply(o.matrixWorld).toArray()})),seconds:time,camera:cameraRecord,traveler,input,events,materials,colors:home.home.pianoKeys.filter(k=>k.pivot.rotation.x>.003).map(k=>({key:homeKeyForRecord(k.mesh),color:new T.Color('#cbd9bf').toArray()})),view:{insideView,near,overview,first},home:{active:home.active,doors:home.state().doors,bath:home.home.bath.state(),interaction:home.interactions.state()},ego:this.ego.getState(),cabinSteering:this.steering.state()}};
 }
}
