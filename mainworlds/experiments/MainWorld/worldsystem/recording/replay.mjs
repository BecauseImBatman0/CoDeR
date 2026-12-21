import * as T from './three.module.js';
import {createGbuffer} from './gbuffer.mjs';
const base64=a=>{const chunks=[];for(let i=0;i<a.byteLength;i+=32768)chunks.push(String.fromCharCode(...new Uint8Array(a.buffer,a.byteOffset+i,Math.min(32768,a.byteLength-i))));return btoa(chunks.join(''));};
try{
 const geo=await fetch('../geometry.json').then(r=>r.json()),renderer=new T.WebGLRenderer({canvas:document.querySelector('#view'),antialias:true,preserveDrawingBuffer:true});renderer.setSize(geo.width,geo.height,false);renderer.outputColorSpace=T.SRGBColorSpace;renderer.toneMapping=T.ACESFilmicToneMapping;renderer.toneMappingExposure=geo.exposure;
 const lunarSky=geo.skyBackgroundVersion===1?(await import('../source/experiments/MainWorld/worldsystem/recording/sky-background.mjs')).createLunarSky(T,renderer):null;
 const camera=new T.PerspectiveCamera(),world=new T.Scene(),home=new T.Scene(),hands=new T.Scene();world.background=new T.Color().fromArray(geo.background);if(geo.fog)world.fog=new T.Fog(new T.Color().fromArray(geo.fog.color),geo.fog.near,geo.fog.far);
 function lights(scene,descs){for(const d of descs){let l;if(d.type==='HemisphereLight')l=new T.HemisphereLight(new T.Color().fromArray(d.color),new T.Color().fromArray(d.groundColor),d.intensity);else if(d.type==='DirectionalLight')l=new T.DirectionalLight(new T.Color().fromArray(d.color),d.intensity);else if(d.type==='PointLight')l=new T.PointLight(new T.Color().fromArray(d.color),d.intensity,d.distance,d.decay);else continue;l.position.fromArray(d.position);if(l.target&&d.target){l.target.position.fromArray(d.target);scene.add(l.target);}scene.add(l);}}
 lights(world,geo.lights.world);lights(home,geo.lights.home);lights(hands,geo.lights.home);
 const materials=geo.materials.map(d=>{const options={...d,color:new T.Color().fromArray(d.color),emissive:new T.Color().fromArray(d.emissive)};delete options.id;delete options.type;if(d.type==='basic'){delete options.emissive;delete options.emissiveIntensity;delete options.roughness;delete options.metalness;}return d.type==='basic'?new T.MeshBasicMaterial(options):new T.MeshStandardMaterial(options);});
 const geometries=geo.geometries.map(d=>{const g=new T.BufferGeometry();g.setAttribute('position',new T.Float32BufferAttribute(d.positions,3));if(d.normals)g.setAttribute('normal',new T.Float32BufferAttribute(d.normals,3));g.setIndex(d.indices);if(!d.normals)g.computeVertexNormals();for(const x of d.groups){const start=Math.max(x.start,d.drawStart),end=Math.min(x.start+x.count,d.drawStart+d.indices.length);if(end>start)g.addGroup(start-d.drawStart,end-start,x.materialIndex);}return g;});
 const lines=(geo.lines??[]).map(d=>{const g=new T.BufferGeometry();g.setAttribute('position',new T.Float32BufferAttribute(d.positions,3));if(d.indices)g.setIndex(d.indices);const {positions,indices,...options}=d;const mesh=new T.LineSegments(g,new T.LineBasicMaterial({...options,color:new T.Color().fromArray(d.color)}));mesh.matrixAutoUpdate=false;mesh.frustumCulled=false;home.add(mesh);return mesh;});
 const batches=[];
 for(const [scene,bit] of [[world,1],[home,2],[hands,4]]){const groups=new Map();for(const p of geo.parts){const key=p.geometry+':'+p.materials.join(',');if(!groups.has(key))groups.set(key,[]);groups.get(key).push(p);}for(const parts of groups.values()){const p=parts[0],mesh=new T.InstancedMesh(geometries[p.geometry],p.materials.length===1?materials[p.materials[0]]:p.materials.map(i=>materials[i]),parts.length);mesh.frustumCulled=false;scene.add(mesh);batches.push({bit,mesh,parts});}}
 const target=new T.WebGLRenderTarget(geo.width,geo.height,{depthBuffer:true});target.texture.colorSpace=T.SRGBColorSpace;
 const live=new T.MeshBasicMaterial({map:target.texture,transparent:true,side:T.DoubleSide,toneMapped:true});live.onBeforeCompile=s=>{s.fragmentShader='uniform vec2 portalResolution;\n'+s.fragmentShader.replace('#include <map_fragment>','vec4 sampledDiffuseColor=texture2D(map,gl_FragCoord.xy/portalResolution);diffuseColor*=sampledDiffuseColor;').replace('#include <alphatest_fragment>','if(diffuseColor.a<.01)discard;');s.uniforms.portalResolution={value:new T.Vector2(geo.width,geo.height)};};live.customProgramCacheKey=()=> 'recorded-home-portal-v1';
 const opaque=new T.MeshBasicMaterial({color:'#68736d',side:T.DoubleSide}),portal=new T.Mesh(new T.PlaneGeometry(geo.home.width,geo.home.height),live);portal.position.fromArray(geo.home.entry);portal.position.y+=geo.home.height/2;portal.rotation.y=Math.PI/2;world.add(portal);
 const composite=new T.Scene(),ortho=new T.OrthographicCamera(-1,1,1,-1,0,1);composite.add(new T.Mesh(new T.PlaneGeometry(2,2),live));
 const gbuffer=createGbuffer(renderer,camera,geo),matrix=new T.Matrix4(),zero=new T.Matrix4().makeScale(0,0,0),white=new Uint8Array(geo.width*geo.height*4);
 const screenOverlay=geo.screenOverlay?.kind==='mainworld4.sniper-scope.v1'?(await import('../source/'+geo.screenOverlay.module)).createScreenOverlay(T,renderer,geo.width,geo.height):null;
 function frame(state,record,geometry=true,raw=false){
  const gl=renderer.getContext();
  const checkGpu=stage=>{const error=gl.getError();if(gl.isContextLost()||error!==gl.NO_ERROR)throw Error(`GPU_FRAME_INVALID frame=${record.frame} stage=${stage} contextLost=${gl.isContextLost()} error=${error}`);};
  // A lost context leaves readPixels' destination unchanged. Never publish the
  // previous frame's reusable buffers as a successful capture.
  checkGpu('before-render');
  if(record.sceneBackground){const b=record.sceneBackground;world.background=b.kind==='lunar-stars'&&lunarSky?lunarSky:new T.Color().fromArray(b.color??geo.background);}
  // Optional per-frame fog preserves flight/landing views; old records retain their frozen preset.
  if(record.sceneFog!==undefined){const f=record.sceneFog;world.fog=f?new T.Fog(new T.Color().fromArray(f.color),f.near,f.far):null;}
  camera.matrixAutoUpdate=false;camera.matrixWorld.fromArray(record.camera.world);camera.matrixWorldInverse.fromArray(record.camera.view);camera.matrix.copy(camera.matrixWorld);camera.matrixWorld.decompose(camera.position,camera.quaternion,camera.scale);camera.projectionMatrix.fromArray(record.camera.projection);camera.projectionMatrixInverse.copy(camera.projectionMatrix).invert();camera.near=record.camera.near;camera.far=record.camera.far;
  for(const d of geo.geometries)if(d.dynamic){const g=geometries[d.id];g.attributes.position.array.set(state.subarray(geo.dynamicBase+d.stateOffset,geo.dynamicBase+d.stateOffset+d.positions.length));g.attributes.position.needsUpdate=true;if(d.normals){g.attributes.normal.array.set(state.subarray(geo.dynamicBase+d.normalStateOffset,geo.dynamicBase+d.normalStateOffset+d.normals.length));g.attributes.normal.needsUpdate=true;}}
  for(const [i,mesh] of lines.entries()){const d=record.lines?.[i];mesh.visible=Boolean(d?.visible);if(d)mesh.matrix.fromArray(d.matrix);}
  for(const d of record.materials){const m=materials[d.id];m.color.fromArray(d.color);if(d.emissive&&m.emissive)m.emissive.fromArray(d.emissive);m.opacity=d.opacity;if(d.emissiveIntensity!==undefined)m.emissiveIntensity=d.emissiveIntensity;}
  const colors=new Map((record.colors??[]).map(c=>[c.key,c.color]));for(const {mesh,parts,bit} of batches){let any=false;for(const [i,p] of parts.entries()){const at=(p.id-1)*17,enabled=(state[at+16]&bit)!==0;if(enabled){matrix.fromArray(state,at);any=true;}mesh.setMatrixAt(i,enabled?matrix:zero);mesh.setColorAt(i,new T.Color().fromArray(colors.get(p.key)??[1,1,1]));}mesh.visible=any;mesh.instanceMatrix.needsUpdate=true;mesh.instanceColor.needsUpdate=true;}
  renderer.autoClear=true;renderer.setRenderTarget(null);
  const v=record.view;
  if(!v.overview&&(v.near||v.insideView)){renderer.setRenderTarget(target);renderer.setClearColor(0,0);renderer.render(home,camera);renderer.setRenderTarget(null);}
  portal.visible=!v.insideView;portal.material=v.near&&!v.overview?live:opaque;
  renderer.render(world,camera);renderer.autoClear=false;
  if(v.insideView){renderer.clearDepth();renderer.render(composite,ortho);}
  renderer.clearDepth();renderer.render(hands,camera);renderer.autoClear=true;
  screenOverlay?.render(record);
  gl.readPixels(0,0,geo.width,geo.height,gl.RGBA,gl.UNSIGNED_BYTE,white);
  checkGpu('white-readback');
  const buffer=geometry?gbuffer.capture(state,record):null;
  screenOverlay?.mask(buffer,record);
  checkGpu('after-capture');
  return raw?{white,gbuffer:buffer}:{white:base64(white),gbuffer:buffer?base64(buffer):null};
 }
 window.recordedReplay={ready:true,geometry:geo,async capture(index,withGeometry=true,raw=false){const bytes=new Uint8Array(await fetch('../packets/'+String(index).padStart(6,'0')+'.packet.gz').then(r=>r.arrayBuffer()));const packet=new Uint8Array(await new Response(new Blob([bytes]).stream().pipeThrough(new DecompressionStream('gzip'))).arrayBuffer());const length=new DataView(packet.buffer).getUint32(0,true),record=JSON.parse(new TextDecoder().decode(packet.subarray(4,4+length))),state=new Float32Array(packet.slice(4+length).buffer);return frame(state,record,withGeometry,raw);}};
 const preview=new URLSearchParams(location.search).get('frame');if(preview!==null)await window.recordedReplay.capture(Number(preview),false);
}catch(error){window.recordedReplayError=error.stack??String(error);console.error(error);}
