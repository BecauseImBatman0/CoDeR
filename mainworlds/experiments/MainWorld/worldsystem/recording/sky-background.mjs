// MainWorld3 (port 8024) starfield, captured once as a lunar sky background.
// Seed, layers, palette, glow and base color follow MainWorld3/starfield.mjs.
// Keep it in the frozen recording source; stars have no surface/depth addresses.
export function createLunarSky(T,renderer){
 let seed=9142026;const random=()=>{seed=(Math.imul(seed,1664525)+1013904223)>>>0;return seed/4294967296;};
 const scene=new T.Scene();scene.background=new T.Color('#071d29');
 const canvas=document.createElement('canvas');canvas.width=canvas.height=32;const context=canvas.getContext('2d'),gradient=context.createRadialGradient(16,16,0,16,16,16);
 gradient.addColorStop(0,'#ffffff');gradient.addColorStop(.15,'rgba(255,255,255,.95)');gradient.addColorStop(.4,'rgba(255,255,255,.3)');gradient.addColorStop(1,'rgba(255,255,255,0)');context.fillStyle=gradient;context.fillRect(0,0,32,32);
 const glow=new T.CanvasTexture(canvas),layers=[['distant-stars',4200,2300,4700,12,.9],['galactic-band',2600,2500,4500,9,.65,true],['bright-stars',220,2200,4600,36,.95],['middle-stars',1200,380,1750,2.3,.88],['navigation-dust',1400,45,720,.45,.62]],palette=['#d9eaff','#a5c9e2','#efd7b0','#e2e5dd','#93b7cc'];
 const meshes=[];
 for(const [name,count,near,far,size,opacity,band] of layers){
  const positions=[],colors=[];
  for(let i=0;i<count;i++){
   const point=new T.Vector3(random()*2-1,random()*2-1,random()*2-1).normalize();
   if(band){point.y*=.2;point.normalize().applyAxisAngle(new T.Vector3(0,0,1),.43);}
   point.multiplyScalar(near+(far-near)*Math.cbrt(random()));positions.push(...point.toArray());colors.push(...new T.Color(palette[Math.floor(random()*palette.length)]).toArray());
  }
  const geometry=new T.BufferGeometry();geometry.setAttribute('position',new T.Float32BufferAttribute(positions,3));geometry.setAttribute('color',new T.Float32BufferAttribute(colors,3));
  const points=new T.Points(geometry,new T.PointsMaterial({size,map:glow,vertexColors:true,transparent:true,opacity,depthWrite:false,blending:T.AdditiveBlending,sizeAttenuation:true,toneMapped:false}));points.name=name;scene.add(points);meshes.push(points);
 }
 const target=new T.WebGLCubeRenderTarget(1024,{type:T.HalfFloatType,generateMipmaps:false,minFilter:T.LinearFilter,magFilter:T.LinearFilter});target.texture.colorSpace=T.LinearSRGBColorSpace;
 const camera=new T.CubeCamera(.1,6000,target),toneMapping=renderer.toneMapping,size=renderer.getSize(new T.Vector2()),ratio=renderer.getPixelRatio(),viewport=renderer.getViewport(new T.Vector4()),scissor=renderer.getScissor(new T.Vector4()),scissorTest=renderer.getScissorTest();
 // PointsMaterial uses renderer height, even for cube targets. Fix the bake
 // viewport so live startup, resized windows and offline output agree.
 try{renderer.setPixelRatio(1);renderer.setSize(1024,1024,false);renderer.setScissorTest(false);renderer.toneMapping=T.NoToneMapping;camera.update(renderer,scene);}finally{renderer.toneMapping=toneMapping;renderer.setPixelRatio(ratio);renderer.setSize(size.x,size.y,false);renderer.setViewport(viewport);renderer.setScissor(scissor);renderer.setScissorTest(scissorTest);for(const mesh of meshes){mesh.geometry.dispose();mesh.material.dispose();}glow.dispose();}
 target.texture.name='moon/mainworld3-layered-stars-v1';target.texture.userData={source:'MainWorld3/starfield.mjs',seed:9142026,layers:layers.map(([name,count])=>({name,count})),background:'#071d29'};
 return target.texture;
}
