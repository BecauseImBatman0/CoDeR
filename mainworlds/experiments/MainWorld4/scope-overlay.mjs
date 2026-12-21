// Optical graphics are a screen overlay, never scene geometry or a surface address.
// This module is frozen with the recording and rendered by the existing GPU replay.
export const SCOPE_OVERLAY={kind:'mainworld4.sniper-scope.v1',module:'experiments/MainWorld4/scope-overlay.mjs'};

export function createScreenOverlay(T,renderer,width,height){
  const canvas=document.createElement('canvas');canvas.width=width;canvas.height=height;
  const ctx=canvas.getContext('2d'),cx=width/2,cy=height/2,outer=.39*Math.min(width,height),inner=outer-9;
  ctx.fillStyle='#101511';ctx.fillRect(0,0,width,height);
  ctx.globalCompositeOperation='destination-out';ctx.beginPath();ctx.arc(cx,cy,outer,0,Math.PI*2);ctx.fill();ctx.globalCompositeOperation='source-over';
  ctx.strokeStyle='#202722';ctx.lineWidth=9;ctx.beginPath();ctx.arc(cx,cy,outer-4.5,0,Math.PI*2);ctx.stroke();
  ctx.save();ctx.beginPath();ctx.arc(cx,cy,inner,0,Math.PI*2);ctx.clip();
  ctx.fillStyle='#253528';ctx.fillRect(cx-inner,cy,inner*2,1);ctx.fillRect(cx,cy-inner,1,inner*2);
  ctx.strokeStyle='#9c4931';ctx.lineWidth=1;ctx.beginPath();ctx.arc(cx,cy,4,0,Math.PI*2);ctx.stroke();
  ctx.fillStyle='#31472f';ctx.font='11px monospace';ctx.textBaseline='top';ctx.fillText('S8 · 6×',cx-inner+inner*2*.23,cy-inner+inner*2*.64);ctx.fillText('100 m',cx-inner+inner*2*.23,cy-inner+inner*2*.64+20);
  ctx.fillStyle='#4b6248';ctx.font='9px monospace';ctx.textAlign='center';ctx.fillText('MAINWORLD OPTICS',cx,cy+inner*.76-11);ctx.restore();
  // Precompute bottom-up spans once. Antialiased graphic edges are excluded too;
  // the subtle optical vignette below still retains valid visible scene surfaces.
  const pixels=ctx.getImageData(0,0,width,height).data,spans=[];
  for(let y=0;y<height;y++){let start=-1;for(let x=0;x<=width;x++){const covered=x<width&&pixels[(y*width+x)*4+3]>0;if(covered&&start<0)start=x;if(!covered&&start>=0){spans.push([((height-y-1)*width+start)*4,((height-y-1)*width+x)*4]);start=-1;}}}
  ctx.save();ctx.beginPath();ctx.arc(cx,cy,inner,0,Math.PI*2);ctx.clip();const vignette=ctx.createRadialGradient(cx,cy,Math.max(0,inner-36),cx,cy,inner);vignette.addColorStop(0,'#101a1600');vignette.addColorStop(1,'#101a1680');ctx.globalCompositeOperation='destination-over';ctx.fillStyle=vignette;ctx.fillRect(0,0,width,height);ctx.restore();
  const texture=new T.CanvasTexture(canvas);texture.colorSpace=T.SRGBColorSpace;texture.generateMipmaps=false;texture.minFilter=texture.magFilter=T.NearestFilter;
  const scene=new T.Scene(),camera=new T.OrthographicCamera(-1,1,1,-1,0,1),material=new T.MeshBasicMaterial({map:texture,transparent:true,depthTest:false,depthWrite:false,toneMapped:false}),quad=new T.Mesh(new T.PlaneGeometry(2,2),material);scene.add(quad);
  const enabled=record=>record.view?.scopeOverlay?.kind===SCOPE_OVERLAY.kind&&record.view.scopeOverlay.enabled;
  return {render(record){if(!enabled(record))return;const auto=renderer.autoClear;renderer.autoClear=false;renderer.render(scene,camera);renderer.autoClear=auto;},mask(buffer,record){if(!buffer||!enabled(record))return;const stride=width*height*4;for(let attachment=0;attachment<5;attachment++)for(const [start,end] of spans)buffer.fill(0,attachment*stride+start,attachment*stride+end);}};
}
