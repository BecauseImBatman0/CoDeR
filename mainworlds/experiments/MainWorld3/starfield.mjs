import * as T from 'three';
const random=(()=>{let n=9142026;return()=>{n=(Math.imul(n,1664525)+1013904223)>>>0;return n/4294967296;};})();
function glow(){const c=document.createElement('canvas');c.width=c.height=32;const g=c.getContext('2d'),gradient=g.createRadialGradient(16,16,0,16,16,16);gradient.addColorStop(0,'#ffffff');gradient.addColorStop(.15,'rgba(255,255,255,.95)');gradient.addColorStop(.4,'rgba(255,255,255,.3)');gradient.addColorStop(1,'rgba(255,255,255,0)');g.fillStyle=gradient;g.fillRect(0,0,32,32);return new T.CanvasTexture(c);}
export function buildStarfield(scene){
  const root=new T.Group();root.name='sky/layered-stars';scene.add(root);const texture=glow(),samples=[],layers=[];
  function layer(name,count,near,far,size,opacity,band=false){const positions=[],colors=[],palette=['#d9eaff','#a5c9e2','#efd7b0','#e2e5dd','#93b7cc'];
    for(let i=0;i<count;i++){
      let n=new T.Vector3(random()*2-1,random()*2-1,random()*2-1).normalize();if(band){n.y*=.2;n.normalize().applyAxisAngle(new T.Vector3(0,0,1),.43);}
      const distance=near+(far-near)*Math.cbrt(random());n.multiplyScalar(distance);positions.push(...n.toArray());const color=new T.Color(palette[Math.floor(random()*palette.length)]);colors.push(...color.toArray());if(name==='navigation-dust'||i%17===0)samples.push({id:name+'-'+i,position:n.clone()});
    }
    const geo=new T.BufferGeometry();geo.setAttribute('position',new T.Float32BufferAttribute(positions,3));geo.setAttribute('color',new T.Float32BufferAttribute(colors,3));
    const points=new T.Points(geo,new T.PointsMaterial({size,map:texture,vertexColors:true,transparent:true,opacity,depthWrite:false,blending:T.AdditiveBlending,sizeAttenuation:true,toneMapped:false}));points.name=name;root.add(points);layers.push({name,count,near,far,size});
  }
  layer('distant-stars',4200,2300,4700,12,.9);
  layer('galactic-band',2600,2500,4500,9,.65,true);
  layer('bright-stars',220,2200,4600,36,.95);
  layer('middle-stars',1200,380,1750,2.3,.88);
  layer('navigation-dust',1400,45,720,.45,.62);
  // Every point has a fixed world position. Translation creates parallax;
  // rotation moves the whole sky. No screen-space streaks or thrust animation.
  return {root,layers,project(camera){camera.updateMatrixWorld(true);return samples.map(s=>{const clip=s.position.clone().project(camera),view=s.position.clone().applyMatrix4(camera.matrixWorldInverse);return {id:s.id,x:clip.x,y:clip.y,depth:-view.z};}).filter(s=>s.depth>0&&Math.abs(s.x)<1&&Math.abs(s.y)<1);}};
}
