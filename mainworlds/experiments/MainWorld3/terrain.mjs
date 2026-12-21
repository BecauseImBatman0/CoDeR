import * as T from 'three';
const smooth=(a,b,x)=>{const t=Math.max(0,Math.min(1,(x-a)/(b-a)));return t*t*(3-2*t);};
const dot=(n,a)=>n.x*a[0]+n.y*a[1]+n.z*a[2];
const unit=a=>{const l=Math.hypot(...a);return a.map(x=>x/l);};
const lobe=(n,center,width)=>Math.exp(-(1-dot(n,unit(center)))/(width*width));
const grainHash=(x,y,z)=>{let h=Math.imul(x,374761393)^Math.imul(y,668265263)^Math.imul(z,1442695041);h=Math.imul(h^(h>>>13),1274126177);return ((h^(h>>>16))>>>0)/4294967295*2-1;};
function grain(x,y,z){const a=Math.floor(x),b=Math.floor(y),c=Math.floor(z),u=smooth(0,1,x-a),v=smooth(0,1,y-b),w=smooth(0,1,z-c),mix=(a,b,t)=>a+(b-a)*t;return mix(mix(mix(grainHash(a,b,c),grainHash(a+1,b,c),u),mix(grainHash(a,b+1,c),grainHash(a+1,b+1,c),u),v),mix(mix(grainHash(a,b,c+1),grainHash(a+1,b,c+1),u),mix(grainHash(a,b+1,c+1),grainHash(a+1,b+1,c+1),u),v),w);}
export const TERRAIN_PALETTES={
 forest:['#374e43','#57735a','#73885d','#b2a780','#829181','#d0d4bd'],
 desert:['#743d32','#9a4f36','#ba6741','#d78c56','#e6b27b','#70473b'],
 ice:['#244f64','#478899','#7db4c0','#b5d6d9','#e1e9df','#9dbdc5'],
 moon:['#575b65','#787d87','#979ca3','#b7b9bc','#d1d0c8','#858b97'],
 volcanic:['#3e3639','#584547','#75544b','#a56b53','#ce9869','#8d7972'],
 salt:['#958899','#b3a2b0','#d1bcc2','#e7d6ce','#eee6d5','#bfa9a9'],
 moss:['#4a5f51','#687854','#8e9566','#b4ab77','#747c70','#d1c09a'],
 giant:['#245961','#3d8283','#bcb78c','#6a8862','#405f50','#8e9a80'],
};
export const SURFACE_RELIEF={version:'geometric-relief-v2',moon:'crater rims and moon-dust grain',volcanic:'folded lava ropes and basalt seams',salt:'raised salt-cell boundaries and terraces',moss:'moss cushions and eroded gullies',forest:'soil clumps and rock seams',desert:'wind ripples and sediment ledges',ice:'snow drifts and pressure grooves',giant:'island rock grain and ocean swells'};
// Relief is evaluated in three-dimensional coordinates, avoiding UV seams and
// poles. The same displaced vertices drive white RGB, depth and reprojection.
export function terrainRelief(p,n,height,material){
  const x=n.x*p.radius,y=n.y*p.radius,z=n.z*p.radius;
  if(p.kind==='forest'){
    const soil=.22*grain(x*.9,y*.9,z*.9)+.065*grain(x*1.9+17,y*1.9-9,z*1.9+23);
    const rock=.09*Math.sin(height*14+x*.4)-.045*Math.pow(Math.max(0,Math.cos(x*1.5+z*.7)),8);
    return (material>=4?rock:soil)*(1-.55*smooth(.96,.995,n.y));
  }
  if(p.kind==='desert'){
    const phase=x*3.6+1.2*Math.sin(z*.65)+y*.6;
    return .105*Math.sin(phase)+.035*Math.sin(phase*2+.6)+.055*Math.sin(height*19+z*.3);
  }
  if(p.kind==='ice'){
    const drift=.11*Math.sin(x*1.85+.6*Math.sin(z*.5)+z*.3)+.025*Math.sin(z*3.4+y*.7);
    const groove=-.085*Math.pow(Math.max(0,Math.cos(x*1.2-z*.75+.4*Math.sin(y))),12);
    return drift+groove;
  }
  if(p.kind==='moon')return .15*grain(x*1.4,y*1.4,z*1.4)+.04*Math.sin(x*3+z*1.2);
  if(p.kind==='volcanic')return .12*Math.sin(x*2.2+1.8*Math.sin(z*.55)+y*.8)+.065*grain(x*1.3,y*1.3,z*1.3);
  if(p.kind==='salt'){const cells=Math.min(Math.abs(Math.sin(x*.85+.25*Math.sin(z))),Math.abs(Math.sin(z*.9+y*.5)));return .19*Math.exp(-cells*cells/.014)-.03;}
  if(p.kind==='moss')return .19*grain(x*.85,y*.85,z*.85)+.065*Math.sin(x*1.8+z*.6)*Math.sin(z*1.9+y*.8);
  return .21*grain(x*.8+3,y*.8,z*.8-7)+.05*Math.sin(height*22+x*.3);
}
export function terrainSample(p,n,withRelief=true){
  let height=0,material=0;
  const cap=smooth(.88,.97,n.y);
  if(p.kind==='forest'){
    const coast=n.z+.32*Math.sin(n.x*4)+.18*n.y,river=Math.abs(n.x+.18*Math.sin(n.z*5+.4));
    const mountain=lobe(n,[-.7,.15,-.6],.27)*3.8+lobe(n,[-.6,-.1,-.78],.21)*2.9;
    height=.3+.55*Math.sin(n.x*4+n.y*2)*Math.sin(n.z*3-1)+mountain;
    height-=2*(1-smooth(-.55,-.2,coast));
    const channel=(1-smooth(.025,.085,river))*(1-cap);height-=channel*1.6;
    material=height<-.4?0:height<.05&&(coast<-.18||river<.12)?3:mountain>3?5:mountain>1.25?4:n.y+.2*Math.sin(n.z*6)>.2?2:1;
    height=height*(1-cap)+.1*cap;if(cap>.9)material=2;
  } else if(p.kind==='desert'){
    const canyon=Math.abs(n.x+.2*Math.sin(n.z*5+n.y*2));
    const shelf=1-smooth(.07,.19,canyon);
    height=.65+.22*Math.sin(n.z*7+n.x*4)-2.05*shelf;
    const mesa=lobe(n,[-.68,.57,.4],.29)+lobe(n,[.76,-.22,.61],.24);
    height+=smooth(.2,.65,mesa)*1.85;
    const crater=lobe(n,[.2,-.66,-.7],.24);height-=1.2*smooth(.55,.9,crater);height+=.55*Math.exp(-(((crater-.48)/.14)**2));
    material=height<-.9?0:height<-.35?1:height<.28?2:height<.9?3:height<1.5?2:4;
    height=height*(1-cap)+.35*cap;if(cap>.9)material=4;
  } else if(p.kind==='ice'){
    const fissure=Math.min(Math.abs(n.x+.2*Math.sin(n.z*4))+.3*(1-smooth(-.1,.2,n.z))+.35*(1-smooth(-.7,-.35,n.y))+.3*smooth(.65,.92,n.y),Math.abs(n.z-.18-.14*Math.sin(n.y*5))+.018+.25*smooth(-.2,.15,n.x)+.25*(1-smooth(-.2,.2,n.y)));
    const glacier=lobe(n,[-.7,.5,-.4],.36)*2.9+lobe(n,[.55,-.5,-.65],.3)*2.3;
    const lake=lobe(n,[.5,.62,.6],.28);
    height=.35+glacier+.2*Math.sin(n.y*9+n.z*6)-1.7*(1-smooth(.012,.052,fissure))-1.7*smooth(.5,.9,lake);
    material=height<-.9?0:height<-.35?1:height<.12?2:glacier>1.45?4:3;
    height=height*(1-cap)+.15*cap;if(cap>.9)material=4;
  } else if(p.kind==='moon'){
    height=.15+.18*Math.sin(n.x*7+n.z*3);
    for(const [c,w,d] of [[[.55,.55,.62],.28,2.5],[[-.6,.35,.7],.2,1.7],[[.25,-.6,-.7],.35,2.8],[[-.65,-.6,-.25],.17,1.3],[[.6,.2,-.65],.14,1]]){
      const a=Math.acos(Math.max(-1,Math.min(1,dot(n,unit(c)))))/w;
      height-=d*(1-smooth(.55,.95,a));height+=d*.3*Math.exp(-(((a-1)/.18)**2));
    }
    material=height<-.8?0:height<-.2?1:height>.6?4:2;
    height=height*(1-cap)+.2*cap;
  } else if(p.kind==='volcanic'){
    const a=Math.acos(Math.max(-1,Math.min(1,dot(n,unit([-.55,.5,.65])))));
    const caldera=4.4*Math.exp(-(((a-.38)/.22)**2))-2.1*(1-smooth(.18,.3,a));
    const flow=Math.abs(n.x+.24*Math.sin(n.z*6+n.y*2));
    height=.4+caldera+.5*Math.sin(n.x*5)*Math.sin(n.z*4)-.65*(1-smooth(.025,.12,flow))*(1-cap);
    material=a<.22?3:flow<.065?4:caldera>2?1:height>.7?2:0;
    height=height*(1-cap)+.3*cap;
  } else if(p.kind==='salt'){
    const basin=lobe(n,[.5,.55,.65],.55),contour=basin*5,step=Math.floor(contour);
    height=.45-2.1*basin+.16*(step+smooth(.15,.8,contour-step))+.25*Math.sin(n.z*5-n.x*2);
    material=basin>.8?1:basin>.5?2:height>.55?4:3;
    height=height*(1-cap)+.25*cap;
  } else if(p.kind==='moss'){
    const hills=2.7*lobe(n,[-.65,.45,.55],.4)+2.2*lobe(n,[.55,-.35,-.65],.45);
    const valley=Math.abs(n.x+.23*Math.sin(n.z*5+n.y));
    height=.4+hills+.6*Math.sin(n.x*5+n.y*2)*Math.sin(n.z*4)-1.1*(1-smooth(.035,.14,valley))*(1-cap);
    material=height<-.2?0:hills>1.6?3:height>.65?2:1;
    height=height*(1-cap)+.3*cap;
  } else {
    const shore=1+.22*Math.sin(n.x*15+n.z*9)*Math.sin(n.y*12-n.z*7);
    const islands=Math.max(lobe(n,[0,1,0],.34),lobe(n,[-.8,.18,.55],.36),lobe(n,[.7,.1,.7],.32),lobe(n,[.3,-.65,-.7],.4),lobe(n,[-.7,-.55,-.4],.25))*shore;
    height=-1.6+3.3*smooth(.32,.9,islands)+.18*Math.sin(n.x*12+n.z*9)*smooth(.45,.7,islands);
    material=height<-.55?0:height<-.25?1:height<.15?2:height<1?3:4;
    height=height*(1-cap)+.4*cap;if(cap>.9)material=3;
  }
  const relief=withRelief?terrainRelief(p,n,height,material):0;
  return {height:height+relief,material,baseHeight:height,relief};
}
export const waterLevel=p=>p.kind==='forest'?-.42:p.kind==='giant'?-.48:p.kind==='ice'?-.82:-Infinity;
export function waterHeight(p,n,withRelief=true){
  const level=waterLevel(p);if(!withRelief||!Number.isFinite(level))return level;
  const x=n.x*p.radius,y=n.y*p.radius,z=n.z*p.radius;
  if(p.kind==='ice')return level+.025*Math.sin(x*1.4+z*.5)-.055*Math.pow(Math.max(0,Math.cos(x*1.05-z*.6)),14);
  if(p.kind==='forest')return level+.06*Math.sin(x*1.7+z*.8+y*.3)+.025*Math.sin(z*2.8+x*.7);
  return level+.14*Math.sin(x*1.3+z*.55+.7*Math.sin(y*.3))+.055*Math.sin(x*2.1-z*1.1+y*.5);
}
export function surfaceRadius(p,n){return p.radius+Math.max(terrainSample(p,n).height,waterHeight(p,n));}
export function waterGeometry(p,withRelief=true){
  const geometry=new T.SphereGeometry(1,384,256),position=geometry.attributes.position,n=new T.Vector3();
  for(let i=0;i<position.count;i++){n.fromBufferAttribute(position,i).normalize();position.setXYZ(i,...n.multiplyScalar(p.radius+waterHeight(p,n,withRelief)).toArray());}
  geometry.computeVertexNormals();geometry.computeBoundingSphere();geometry.userData.surfaceRelief={...SURFACE_RELIEF,kind:p.kind,water:true,enabled:withRelief};return geometry;
}
export function terrainGeometry(p,withRelief=true){
  const geometry=new T.SphereGeometry(1,384,256),position=geometry.attributes.position,n=new T.Vector3();
  for(let i=0;i<position.count;i++){n.fromBufferAttribute(position,i).normalize();position.setXYZ(i,...n.multiplyScalar(p.radius+terrainSample(p,n,withRelief).height).toArray());}
  geometry.computeVertexNormals();
  const groups=TERRAIN_PALETTES[p.kind].map(()=>[]),index=geometry.index.array,a=new T.Vector3(),b=new T.Vector3(),c=new T.Vector3();
  for(let i=0;i<index.length;i+=3){a.fromBufferAttribute(position,index[i]);b.fromBufferAttribute(position,index[i+1]);c.fromBufferAttribute(position,index[i+2]);const normal=a.add(b).add(c).normalize();groups[terrainSample(p,normal,false).material].push(index[i],index[i+1],index[i+2]);}
  geometry.clearGroups();let start=0;for(let i=0;i<groups.length;i++){geometry.addGroup(start,groups[i].length,i);start+=groups[i].length;}geometry.setIndex(groups.flat());geometry.computeBoundingSphere();geometry.userData.surfaceRelief={...SURFACE_RELIEF,kind:p.kind,water:false,enabled:withRelief};return geometry;
}
