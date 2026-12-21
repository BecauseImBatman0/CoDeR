import * as T from 'three';
import {createHome} from '../home-interior/model.mjs';
import {homeFinishes} from './home-finishes.mjs';
import {HomeInteractions as BaseHomeInteractions} from '../home-interior/interactions.mjs';
class HomeInteractions extends BaseHomeInteractions {step(dt,moveDoor,{doors=true}={}){if(doors)return super.step(dt,moveDoor);const step=this.doorMotion.step;this.doorMotion.step=()=>{};try{return super.step(dt,moveDoor);}finally{this.doorMotion.step=step;}}}
import {WHITE_PROFILE} from './white-profile.mjs';
import {HOME_SITE} from './home-site.mjs';
import {walls,point,ENTRY_LANDING} from '../home-interior/layout.mjs';
const V=a=>new T.Vector3(...a);
const OUTER=/^(wall\/(north|south|east|west)$|window\/(north|south|east|west)\/|ceiling$|floor$|entry\/landing$)/;
export const HOME_SPACE_ID='interior:street-home';
export const REPLACED_ENTITIES=new Set();

// Local physics and surfaces remain in the authored room. Only boundary geometry
// and the camera are mapped to the linked street address, like a vehicle cabin.
export class HomeSpace {
 constructor(world,worldScene){
  this.id=HOME_SPACE_ID;this.active=false;this.events=[];this.error=null;this.previous=null;
  this.site=HOME_SITE;this.yaw=HOME_SITE.yaw;this.origin=[...HOME_SITE.origin];
  this.toWorld=new T.Matrix4().compose(V(this.origin),new T.Quaternion().setFromAxisAngle(V([0,1,0]),this.yaw),V([1,1,1]));this.toLocal=this.toWorld.clone().invert();
  this.scene=new T.Scene();this.addLights(this.scene);this.home=createHome(this.scene,{decorate:homeFinishes});this.home.doors.find(d=>d.id==='washroom').autoCloseEnabled=false;this.home.mode('walk');this.home.rendered.traverse(o=>{if(o.isLineSegments)o.visible=false;});
  this.interactions=new HomeInteractions(this.scene,this.home);this.interactions.bottleReservesHand=false;this.player={position:[0,0],yaw:0,pitch:0,jump:0,velocity:0};this.interactions.traveler(this.player);
  this.exterior=new T.Group();this.exterior.name='home/exterior';this.exterior.matrixAutoUpdate=false;this.exterior.matrix.copy(this.toWorld);worldScene.add(this.exterior);
  this.groundShell=new T.Group();this.exterior.add(this.groundShell);this.upperShell=new T.Group();this.upperShell.name='home/upper-floors-exterior-only';this.exterior.add(this.upperShell);
  this.portals=new T.Group();this.portals.name='home/apertures';this.groundShell.add(this.portals);
  this.entry=this.home.doors.find(d=>d.id==='entry');this.doorCopies=[];
  const staticMeshes=this.home.meshes.filter(m=>OUTER.test(m.name));
  // Upper floors close the old entry and add a window on the left of the street-facing wall.
  const upperMeshes=staticMeshes.filter(m=>!['entry/landing','wall/west'].includes(m.name));
  const upperBox=(name,size,position,material)=>{const m=new T.Mesh(new T.BoxGeometry(...size),material);m.name=name;m.position.fromArray(position);m.updateMatrixWorld();upperMeshes.push(m);};
  const wallSlice=(a,b,lo,hi)=>upperBox('wall/west-upper',[.16,hi-lo,b-a],[-5.375,(lo+hi)/2,(a+b)/2],this.home.materials.white);
  wallSlice(-4.975,-3.25,0,2.8);wallSlice(-1.75,4.975,0,2.8);wallSlice(-3.25,-1.75,0,.93);wallSlice(-3.25,-1.75,2.23,2.8);
  upperBox('window/west-left/sill',[.28,.045,1.5],[-5.375,.95,-2.5],this.home.materials.light);
  for(const y of [.98,2.20])upperBox('window/west-left/rail',[.06,.035,1.5],[-5.375,y,-2.5],this.home.materials.detail);
  for(const z of [-3.25,-2.5,-1.75])upperBox('window/west-left/mullion',[.035,1.25,.035],[-5.375,1.59,z],this.home.materials.detail);
  // Exterior shell is small and contains no furniture, inner walls or room physics.
  for(const [root,levels] of [[this.groundShell,[0]],[this.upperShell,[1,2,3,4]]]){
   const groups=new Map();for(const m of root===this.upperShell?upperMeshes:staticMeshes){if(!groups.has(m.material))groups.set(m.material,[]);groups.get(m.material).push(m);}
   for(const [material,meshes] of groups){const positions=[],normals=[];for(const level of levels)for(const m of meshes){const g=m.geometry.index?m.geometry.toNonIndexed():m.geometry.clone();g.applyMatrix4(m.matrixWorld);g.translate(0,level*HOME_SITE.floorHeight,0);positions.push(...g.attributes.position.array);normals.push(...g.attributes.normal.array);g.dispose();}const g=new T.BufferGeometry();g.setAttribute('position',new T.Float32BufferAttribute(positions,3));g.setAttribute('normal',new T.Float32BufferAttribute(normals,3));root.add(new T.Mesh(g,material));}
  }
  for(const m of this.home.meshes.filter(m=>m.userData.section==='door/entry')){const copy=new T.Mesh(m.geometry,m.material);copy.name=m.name;copy.matrixAutoUpdate=false;this.groundShell.add(copy);this.doorCopies.push({source:m,copy});}
  this.target=new T.WebGLRenderTarget(1,1,{depthBuffer:true});this.target.texture.colorSpace=T.SRGBColorSpace;
  this.portalMaterial=new T.MeshBasicMaterial({map:this.target.texture,transparent:true,side:T.DoubleSide,toneMapped:true,depthWrite:true});
  this.resolution={value:new T.Vector2(1,1)};
  this.portalMaterial.onBeforeCompile=shader=>{shader.uniforms.portalResolution=this.resolution;shader.fragmentShader='uniform vec2 portalResolution;\n'+shader.fragmentShader.replace('#include <map_fragment>','#ifdef USE_MAP\nvec4 sampledDiffuseColor = texture2D(map, gl_FragCoord.xy / portalResolution);\ndiffuseColor *= sampledDiffuseColor;\n#endif').replace('#include <alphatest_fragment>','if (diffuseColor.a < 0.01) discard;\n#include <alphatest_fragment>');};
  this.portalMaterial.customProgramCacheKey=()=> 'home-live-aperture-v3';
  // The same texture and material serve the doorway and full-screen interior.
  // Crossing never introduces a new room shader or changes its exposure.
  this.compositeScene=new T.Scene();this.compositeCamera=new T.OrthographicCamera(-1,1,1,-1,0,1);this.compositeScene.add(new T.Mesh(new T.PlaneGeometry(2,2),this.portalMaterial));
  this.distantWindowMaterial=new T.MeshBasicMaterial({color:'#68736d',side:T.DoubleSide});
  this.apertures=[];this.windowBlocks=[];
  for(const wall of walls.filter(w=>w.windows)){const vertical=wall.a[0]===wall.b[0];for(const [a,b] of wall.windows){const p=vertical?point(wall.a[0],(a+b)/2):point((a+b)/2,wall.a[1]),length=(b-a)*.025;
   this.aperture(`window/${wall.id}/${a}`,p,1.58,length,1.30,vertical);
   const glass=new T.Mesh(new T.BoxGeometry(...(vertical?[.08,1.32,length]:[length,1.32,.08])));glass.position.set(p[0],1.58,p[1]);glass.updateMatrixWorld();glass.userData.key=`home/window-boundary/${wall.id}/${a}`;this.windowBlocks.push(glass);
  }}
  for(const a of this.apertures){a.mesh.material=this.distantWindowMaterial;for(let level=1;level<HOME_SITE.floors;level++){const pane=new T.Mesh(a.mesh.geometry,this.distantWindowMaterial);pane.position.copy(a.mesh.position);pane.position.y+=level*HOME_SITE.floorHeight;pane.rotation.copy(a.mesh.rotation);pane.name=`home/floor-${level+1}/${a.id}/opaque`;this.upperShell.add(pane);}}
  for(let level=1;level<HOME_SITE.floors;level++){const pane=new T.Mesh(new T.PlaneGeometry(1.5,1.30),this.distantWindowMaterial);pane.position.set(-5.375,1.58+level*HOME_SITE.floorHeight,-2.5);pane.rotation.y=Math.PI/2;pane.name=`home/floor-${level+1}/window/west-left/opaque`;this.upperShell.add(pane);}
  this.aperture('door/entry',[-5.375,2.25],1.075,1.025,2.15,true);
  this.localCamera=new T.PerspectiveCamera();this.handScene=new T.Scene();this.addLights(this.handScene);
  this.bottleCopies=this.home.meshes.filter(m=>m.name.startsWith('bottle/')).map(source=>{const copy=new T.Mesh(source.geometry,source.material);copy.matrixAutoUpdate=false;this.handScene.add(copy);return {source,copy};});
  this.colors=new Map(Object.values(this.home.materials).map(m=>[m,m.color.clone()]));
  this.sync();
 }
 addLights(scene){scene.add(new T.HemisphereLight(WHITE_PROFILE.hemisphere.sky,WHITE_PROFILE.hemisphere.ground,WHITE_PROFILE.hemisphere.intensity));const sun=new T.DirectionalLight(WHITE_PROFILE.sun.color,WHITE_PROFILE.sun.intensity);sun.position.fromArray(WHITE_PROFILE.sun.position);scene.add(sun);}
 setWhiteProfile(profile){
  for(const scene of [this.scene,this.handScene])for(const light of scene.children){
   if(light.isHemisphereLight){light.color.set(profile.hemisphere.sky);light.groundColor.set(profile.hemisphere.ground);light.intensity=profile.hemisphere.intensity;}
   if(light.isDirectionalLight){light.color.set(profile.sun.color);light.intensity=profile.sun.intensity;light.position.fromArray(profile.sun.position);}
  }
  this.home.rendered.traverse(o=>{if(o.isLineSegments)o.visible=profile.homeOutlines;});
 }
 aperture(id,p,y,width,height,vertical){const mesh=new T.Mesh(new T.PlaneGeometry(width,height),this.portalMaterial);mesh.name='home/portal/'+id;mesh.position.set(p[0],y,p[1]);if(vertical)mesh.rotation.y=Math.PI/2;this.portals.add(mesh);this.apertures.push({id,kind:id.startsWith('window')?'window':'door',position:[p[0],y,p[1]],width,height,vertical,mesh});}
 async initialize(renderer){try{await Promise.all([this.interactions.initialize(),renderer.compileAsync(this.compositeScene,this.compositeCamera)]);
   // Compile alone does not initialize the driver's first-draw pipeline. Exercise
   // the actual screen pass during loading, then restore every renderer setting.
   const target=renderer.getRenderTarget(),auto=renderer.autoClear,clear=renderer.getClearColor(new T.Color()),alpha=renderer.getClearAlpha(),viewport=renderer.getViewport(new T.Vector4()),scissor=renderer.getScissor(new T.Vector4()),scissorTest=renderer.getScissorTest();
   try{renderer.setRenderTarget(this.target);renderer.setClearColor(0x888888,1);renderer.clear();renderer.setRenderTarget(null);renderer.autoClear=false;renderer.setScissor(0,0,1,1);renderer.setScissorTest(true);renderer.render(this.compositeScene,this.compositeCamera);}
   finally{renderer.setRenderTarget(target);renderer.setClearColor(clear,alpha);renderer.autoClear=auto;renderer.setViewport(viewport);renderer.setScissor(scissor);renderer.setScissorTest(scissorTest);}
   this.warmed=true;}catch(e){this.error=e.message;throw e;}}
 local(point){return V(point).applyMatrix4(this.toLocal).toArray();}
 world(point){return V(point).applyMatrix4(this.toWorld).toArray();}
 setTraveler(actor){this.actor=actor;const p=this.local(actor.position);this.player.position=[p[0],p[2]];this.player.yaw=actor.yaw-this.yaw;this.player.pitch=actor.pitch;this.player.jump=Math.max(0,p[1]);this.player.velocity=actor.jumpVelocity;this.interactions.traveler(this.player);}
 resetTraveler(actor){this.setTraveler(actor);this.previous=[...this.player.position];this.previousHeight=this.local(actor.position)[1];this.interactions.doorMotion.resetTraveler(this.player.position);}
 leave(){this.active=false;this.interactions.releaseHands();}
 contains(position){const [x,,z]=this.local(position),l=ENTRY_LANDING;return (x>=-5.375&&x<=5.375&&z>=-4.975&&z<=4.975)||(x>=l.minX&&x<=-5.375&&z>=l.minZ&&z<=l.maxZ);}
 physicsBox(mesh){mesh.geometry.computeBoundingBox();const b=mesh.geometry.boundingBox,mat=this.toWorld.clone().multiply(mesh.matrixWorld),center=b.getCenter(new T.Vector3()).applyMatrix4(mat),size=b.getSize(new T.Vector3()),q=new T.Quaternion(),s=new T.Vector3();mat.decompose(new T.Vector3(),q,s);return {key:mesh.userData.key??mesh.name,entityKey:'home/space',center:center.toArray(),half:size.multiply(s).multiplyScalar(.5).toArray(),yaw:new T.Euler().setFromQuaternion(q,'YXZ').y,solid:!['floor','entry/landing'].includes(mesh.name),walkable:['floor','entry/landing'].includes(mesh.name)};}
 sync(){this.home.sync();for(const {source,copy} of this.doorCopies)copy.matrix.copy(source.matrixWorld);this.exterior.updateMatrixWorld(true);
  const collision=this.home.colliders().map(c=>c.mesh),floors=this.home.meshes.filter(m=>['floor','entry/landing','ceiling'].includes(m.name));
  this.interiorBoxes=[...collision,...floors,...this.windowBlocks].map(m=>this.physicsBox(m));
  this.exteriorBoxes=[...collision.filter(m=>OUTER.test(m.name)||m.userData.section==='door/entry'),...floors,...this.windowBlocks].map(m=>this.physicsBox(m));
 }
 exteriorTarget(actor){if(actor.vehicleKey||this.active)return null;this.setTraveler(actor);const t=this.interactions.target();return t?.kind==='door'&&t.door.id==='entry'?t:null;}
 interact(actor){this.setTraveler(actor);if(!this.active&&!this.exteriorTarget(actor)&&!this.interactions.active)return null;return this.interactions.interact();}
 step(dt,actor,{mechanisms=true}={}){this.setTraveler(actor);const p=this.player.position,a=this.previous;
  const height=this.local(actor.position)[1];
  if(a&&!actor.vehicleKey){const dx=p[0]-a[0];if(Math.abs(dx)>1e-8&&(a[0]+5.375)*(p[0]+5.375)<=0){const t=(-5.375-a[0])/dx,z=a[1]+t*(p[1]-a[1]),y=(this.previousHeight??height)+t*(height-(this.previousHeight??height));if(t>=0&&t<=1&&z>1.7375&&z<2.7625&&y>=-.1&&y+actor.rules.height<=2.15){this.active=dx>0;this.events.push({action:this.active?'enter-home':'exit-home',position:[...actor.position],local:[...p]});this.events=this.events.slice(-32);}}}
  this.previous=[...p];this.previousHeight=height;if(mechanisms)this.home.bath.update(dt);
  this.interactions.step(dt,(door,angle)=>{const old=door.root.rotation.y;door.root.rotation.y=angle;this.sync();actor.environment(actor.snapshot);if(actor.blocked(actor.position)){door.root.rotation.y=old;this.sync();return false;}return true;},{doors:mechanisms});
  this.sync();
 }
 cameraFrom(camera){this.localCamera.copy(camera);this.localCamera.matrixWorld.multiplyMatrices(this.toLocal,camera.matrixWorld);this.localCamera.matrixWorld.decompose(this.localCamera.position,this.localCamera.quaternion,this.localCamera.scale);this.localCamera.matrixWorldInverse.copy(this.localCamera.matrixWorld).invert();this.localCamera.updateMatrixWorld(true);return this.localCamera;}
 render(renderer,camera,drawWorld,{overview=false,first=true}={}){
  this.updateAvatar(first);const local=this.cameraFrom(camera),near=V(camera.position.toArray()).distanceTo(V(this.world([-5.375,1.6,2.25])))<35;
  // Cover the near-clipping interval before the body crosses the physical boundary.
  const eye=local.position,entryView=first&&Math.abs(this.entry.root.rotation.y-this.entry.yaw)>.3&&eye.x>-5.375-camera.near-.08&&eye.x<-4.9&&eye.z>1.7375&&eye.z<2.7625&&eye.y>0&&eye.y<2.15;
  const insideView=!overview&&(this.active||entryView);
  const auto=renderer.autoClear,target=renderer.getRenderTarget(),clear=renderer.getClearColor(new T.Color()),alpha=renderer.getClearAlpha();
  // One camera transform serves all openings, so parallax matches across windows.
  if(!overview&&(near||insideView)){const size=renderer.getDrawingBufferSize(new T.Vector2());if(this.target.width!==size.x||this.target.height!==size.y)this.target.setSize(size.x,size.y);this.resolution.value.copy(size);
   renderer.setRenderTarget(this.target);renderer.setClearColor(0,0);renderer.autoClear=true;const hands=this.interactions.root.visible;this.interactions.root.visible=insideView&&hands;renderer.render(this.scene,local);this.interactions.root.visible=hands;renderer.setRenderTarget(target);renderer.setClearColor(clear,alpha);
  }
  this.portals.visible=!insideView;for(const a of this.apertures)a.mesh.material=a.kind==='door'&&!overview&&near?this.portalMaterial:this.distantWindowMaterial;this.groundShell.visible=!insideView;this.exterior.visible=true;
  drawWorld();
  if(!overview&&(insideView||this.interactions.root.visible)){
   renderer.autoClear=false;renderer.clearDepth();
   if(insideView)renderer.render(this.compositeScene,this.compositeCamera);
   else if(first){this.handScene.add(this.interactions.root);for(const {source,copy} of this.bottleCopies){copy.visible=this.home.bottle.held&&this.home.bottle.root.visible;copy.matrix.copy(source.matrixWorld);}renderer.render(this.handScene,local);this.scene.add(this.interactions.root);}
  }
  renderer.autoClear=auto;this.renderState={insideView,entryView,programs:renderer.info.programs.length};
 }
 linkAvatar(adapter){if(this.avatar)this.scene.remove(this.avatar);this.avatar=new T.Group();this.avatar.name='home/traveler';this.avatarParts=[];this.scene.add(this.avatar);for(const batch of adapter.batches)for(const [index,part] of batch.parts.entries())if(part.entityKey==='person/traveler'||part.entityKey.startsWith('person/traveler/')){const mesh=new T.Mesh(batch.mesh.geometry,batch.material);mesh.matrixAutoUpdate=false;this.avatar.add(mesh);this.avatarParts.push({mesh,batch,index,entityKey:part.entityKey});}}
 updateAvatar(first){if(!this.avatar)return;this.avatar.visible=this.active&&!first;const matrix=new T.Matrix4();if(this.avatar.visible)for(const {mesh,batch,index,entityKey} of this.avatarParts){const side=entityKey.match(/(?:upper-arm|forearm|hand)-(left|right)$/)?.[1];mesh.visible=!side||!this.interactions.rigs?.[side].hand.root.visible;batch.mesh.getMatrixAt(index,matrix);mesh.matrix.multiplyMatrices(this.toLocal,matrix);}}
 setTheme(theme){for(const [m,color] of this.colors){if(theme==='white')m.color.copy(color);else m.color.setHSL((color.r*113+color.g*317)%1,.24,.64);}}
 cancel(){this.interactions.releaseHands();}
 state(){return {id:this.id,building:{...HOME_SITE,upperFloors:'exterior-only',upperEntry:'closed-wall-with-left-window',exteriorWindows:'opaque',interiorWindows:'live-world'},active:this.active,render:this.renderState,ready:this.interactions.ready&&Boolean(this.warmed),error:this.error,origin:this.origin,yaw:this.yaw,localPlayer:structuredClone(this.player),doors:this.home.doors.map(d=>({id:d.id,angle:d.root.rotation.y,closedAngle:d.yaw,autoClosing:d.autoClosing,closePaused:d.closePaused})),bath:this.home.bath.state(),interaction:this.interactions.state(),events:[...this.events],apertures:this.apertures.map(({mesh,...a})=>({...a,worldPosition:this.world(a.position),traversable:a.kind==='door',outsideView:a.kind==='window'?'opaque':'live-interior',insideView:'live-world'}))};}
 buildingScene(){this.exterior.updateMatrixWorld(true);const shell=this.exterior.clone(true);shell.traverse(m=>{if(m.material===this.portalMaterial)m.material=this.distantWindowMaterial;});return shell.toJSON();}
 manifest(){return this.home.meshes.map(m=>({key:`${this.id}/${m.userData.key}`,spaceId:this.id,name:m.name,section:m.userData.section,triangles:(m.geometry.index?.count??m.geometry.attributes.position.count)/3,localMatrix:m.matrixWorld.toArray(),worldMatrix:this.toWorld.clone().multiply(m.matrixWorld).toArray()}));}
}
