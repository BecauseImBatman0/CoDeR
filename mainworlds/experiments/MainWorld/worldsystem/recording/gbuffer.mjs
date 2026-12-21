import * as T from './three.module.js';
export function createGbuffer(renderer,camera,geo){
 const positions=new Float32Array(geo.triangleCount*9),address=new Float32Array(geo.triangleCount*12),bary=new Float32Array(geo.triangleCount*6),layers=new Float32Array(geo.triangleCount*3);
 for(const p of geo.parts)for(let t=0;t<p.triangleCount;t++)for(let j=0;j<3;j++){
  const k=(p.firstTriangle-1+t)*3+j,g=geo.geometries[p.geometry],group=g.groups.find(x=>g.drawStart+t*3>=x.start&&g.drawStart+t*3<x.start+x.count),m=geo.materials[p.materials[group?.materialIndex??0]??p.materials[0]];
  address.set([p.firstTriangle+t,p.id,p.semantic,m.side],k*4);bary.set(j===0?[1,0]:j===1?[0,1]:[0,0],k*2);
 }
 const geometry=new T.BufferGeometry();geometry.setAttribute('position',new T.BufferAttribute(positions,3).setUsage(T.DynamicDrawUsage));geometry.setAttribute('address',new T.BufferAttribute(address,4));geometry.setAttribute('barycentric',new T.BufferAttribute(bary,2));geometry.setAttribute('layers',new T.BufferAttribute(layers,1).setUsage(T.DynamicDrawUsage));
 const material=new T.RawShaderMaterial({glslVersion:T.GLSL3,side:T.DoubleSide,blending:T.NoBlending,depthTest:true,depthWrite:true,uniforms:{view:{value:new T.Matrix4()},projection:{value:new T.Matrix4()},farZ:{value:320},passLayer:{value:1},portalClip:{value:false},eye:{value:new T.Vector3()},entry:{value:new T.Vector3(...geo.home.entry)},entrySize:{value:new T.Vector2(geo.home.width,geo.home.height)}},
vertexShader:`precision highp float;
 uniform mat4 view,projection;uniform int passLayer;in float layers;out vec3 worldPoint;in vec3 position;in vec4 address;in vec2 barycentric;
 flat out vec4 label;out vec2 bc;out vec3 cameraPoint;
 void main(){worldPoint=position;label=address;bc=barycentric;cameraPoint=(view*vec4(position,1.)).xyz;gl_Position=(int(layers+.5)&passLayer)!=0?projection*vec4(cameraPoint,1.):vec4(2.,2.,2.,1.);}`,fragmentShader:`precision highp float;precision highp int;
 uniform float farZ;uniform bool portalClip;uniform vec3 eye,entry;uniform vec2 entrySize;in vec3 worldPoint;flat in vec4 label;in vec2 bc;in vec3 cameraPoint;
 layout(location=0) out vec4 surface;layout(location=1) out vec4 baryU;layout(location=2) out vec4 baryV;layout(location=3) out vec4 normal;layout(location=4) out vec4 depth;
 #include <packing>
 vec4 packFloat(float x){uint b=floatBitsToUint(x);return vec4(float(b&255u),float((b>>8u)&255u),float((b>>16u)&255u),float((b>>24u)&255u))/255.;}
 void main(){if(portalClip){float denominator=worldPoint.x-eye.x;if(abs(denominator)<1e-8)discard;float t=(entry.x-eye.x)/denominator;vec3 p=mix(eye,worldPoint,t);if(t<=0.||t>=1.||p.y<entry.y||p.y>entry.y+entrySize.y||abs(p.z-entry.z)>entrySize.x*.5)discard;}
 if((label.w<.5&&!gl_FrontFacing)||(label.w>.5&&label.w<1.5&&gl_FrontFacing))discard;
  uint id=uint(label.x+.5);surface=vec4(float((id>>16u)&255u),float((id>>8u)&255u),float(id&255u),255.)/255.;
  if(min(bc.x,min(bc.y,1.-bc.x-bc.y))<-.00001)discard; baryU=packFloat(bc.x);baryV=packFloat(bc.y);
  vec3 n=normalize(cross(dFdx(cameraPoint),dFdy(cameraPoint)));normal=vec4(n*.5+.5,label.z/255.);
  depth=packDepthToRGBA(-cameraPoint.z/farZ);
 }`});
 const scene=new T.Scene(),mesh=new T.Mesh(geometry,material);mesh.frustumCulled=false;scene.add(mesh);
 // An opaque distant entry is a visual boundary with unknown surface ID.
 const blockerGeometry=new T.PlaneGeometry(geo.home.width,geo.home.height).toNonIndexed();blockerGeometry.rotateY(Math.PI/2);blockerGeometry.translate(geo.home.entry[0],geo.home.entry[1]+geo.home.height/2,geo.home.entry[2]);const count=blockerGeometry.attributes.position.count;blockerGeometry.setAttribute('address',new T.Float32BufferAttribute(Array.from({length:count},()=>[0,0,0,2]).flat(),4));blockerGeometry.setAttribute('barycentric',new T.Float32BufferAttribute(new Float32Array(count*2),2));blockerGeometry.setAttribute('layers',new T.Float32BufferAttribute(new Float32Array(count).fill(1),1));const blocker=new T.Mesh(blockerGeometry,material);blocker.frustumCulled=false;scene.add(blocker);
 const target=new T.WebGLRenderTarget(geo.width,geo.height,{count:5,minFilter:T.NearestFilter,magFilter:T.NearestFilter,type:T.UnsignedByteType,format:T.RGBAFormat,samples:0,depthBuffer:true});for(const t of target.textures)t.colorSpace=T.NoColorSpace;
 const pixels=new Uint8Array(geo.width*geo.height*4*5);
 return {capture(state,record){
  for(const p of geo.parts){const g=geo.geometries[p.geometry],m=state.subarray((p.id-1)*17,(p.id-1)*17+16),mask=state[(p.id-1)*17+16],a=g.dynamic?state.subarray(geo.dynamicBase+g.stateOffset,geo.dynamicBase+g.stateOffset+g.positions.length):g.positions;
   for(let i=0;i<g.indices.length;i++){const src=g.indices[i]*3,dst=(p.firstTriangle-1)*9+i*3,x=a[src],y=a[src+1],z=a[src+2];positions[dst]=m[0]*x+m[4]*y+m[8]*z+m[12];positions[dst+1]=m[1]*x+m[5]*y+m[9]*z+m[13];positions[dst+2]=m[2]*x+m[6]*y+m[10]*z+m[14];layers[(p.firstTriangle-1)*3+i]=mask;}
  }
  blocker.visible=!record.view.insideView&&(record.view.overview||!record.view.near);
  geometry.attributes.position.needsUpdate=true;geometry.attributes.layers.needsUpdate=true;
  material.uniforms.view.value.copy(camera.matrixWorldInverse);material.uniforms.projection.value.copy(camera.projectionMatrix);material.uniforms.farZ.value=camera.far;material.uniforms.eye.value.copy(camera.position);
  const auto=renderer.autoClear,old=renderer.getRenderTarget(),color=renderer.getClearColor(new T.Color()),alpha=renderer.getClearAlpha();
  try{renderer.autoClear=false;renderer.setRenderTarget(target);renderer.setClearColor(0,0);renderer.clear();material.uniforms.passLayer.value=1;material.uniforms.portalClip.value=false;renderer.render(scene,camera);
   if(!record.view.overview&&(record.view.insideView||record.view.near)){if(record.view.insideView)renderer.clearDepth();material.uniforms.passLayer.value=2;material.uniforms.portalClip.value=!record.view.insideView;renderer.render(scene,camera);}
   renderer.clearDepth();material.uniforms.passLayer.value=4;material.uniforms.portalClip.value=false;renderer.render(scene,camera);
   for(let i=0;i<5;i++)renderer.readRenderTargetPixels(target,0,0,geo.width,geo.height,pixels.subarray(i*geo.width*geo.height*4,(i+1)*geo.width*geo.height*4),undefined,i);
  }finally{renderer.setRenderTarget(old);renderer.setClearColor(color,alpha);renderer.autoClear=auto;}
  const gl=renderer.getContext(),error=gl.getError();
  if(gl.isContextLost()||error!==gl.NO_ERROR)throw Error(`GPU_FRAME_INVALID frame=${record.frame} stage=gbuffer-readback contextLost=${gl.isContextLost()} error=${error}`);
  return pixels;
 }};
}
