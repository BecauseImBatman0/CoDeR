import * as T from 'three';
// Latitude-based sky texture: pale blue overhead, soft haze at the horizon.
// Created once and reused across material switches; no external asset request.
export function createSemanticSky(){
 const width=256,height=128,data=new Uint8Array(width*height*4);
 const zenith=[158,200,233],horizon=[216,234,245];
 for(let y=0;y<height;y++){
  const latitude=(y/(height-1)-.5)*Math.PI,amount=Math.pow(Math.max(0,Math.sin(latitude)),.55);
  for(let x=0;x<width;x++){const offset=(y*width+x)*4;for(let c=0;c<3;c++)data[offset+c]=Math.round(horizon[c]+(zenith[c]-horizon[c])*amount);data[offset+3]=255;}
 }
 const texture=new T.DataTexture(data,width,height,T.RGBAFormat);texture.name='semantic/pale-blue-sky';texture.mapping=T.EquirectangularReflectionMapping;texture.colorSpace=T.SRGBColorSpace;texture.magFilter=texture.minFilter=T.LinearFilter;texture.needsUpdate=true;return texture;
}
