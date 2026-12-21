import * as T from 'three';
import {terrainSample,surfaceRadius} from './terrain.mjs';
const v=a=>new T.Vector3(...a).normalize();
function random(seed){let n=seed;return()=>{n=(Math.imul(n,1664525)+1013904223)>>>0;return n/4294967296;};}
function grove(b,p,center,count,spread,seed){const r=random(seed),axis=v(center);for(let i=0;i<count;i++){const n=axis.clone().add(new T.Vector3((r()-.5)*spread,(r()-.5)*spread,(r()-.5)*spread)).normalize();if(n.y>.94||Math.abs(n.x)<.1||terrainSample(p,n).height<.15)continue;const scale=.46+r()*.38;
  b.surface(p,'grove-'+seed+'-'+i,n,()=>{
    b.add('trunk','cylinder','#745845',[0,1.8*scale,0],[.075,3.6*scale,.075]);
    // Narrow layered boughs form a pine, while the group reads as one forest canopy.
    for(let j=0;j<5;j++){const y=(1.6+j*.6)*scale,rad=(1.12-j*.19)*scale;b.add('crown'+j,'cone',j%2?'#274b40':'#3d6350',[0,y,0],[rad,1.5*scale,rad]);}
    for(let j=0;j<3;j++){const a=j*2.4;b.beam('branch'+j,'#73523b',[0,1.25*scale,0],[Math.cos(a)*.6*scale,1.65*scale,Math.sin(a)*.6*scale],.035);}
  });b.obstacle(p,n,.14,2.5*scale);
}}
function rockArch(b,p,key,n,width,height,color){b.surface(p,key,v(n),()=>{
  const count=18;for(let i=0;i<count;i++){const a=i*Math.PI/(count-1);b.add('voussoir'+i,'rock',i%3?color:p.accent,[Math.cos(a)*width,Math.sin(a)*height,0],[width*.19,height*.2,.8],[0,.07*i,-a]);}
});}
function outpost(b,p,key,n){b.surface(p,key,v(n),()=>{
  b.add('foundation','cylinder','#a39673',[0,.12,0],[2,.24,2]);
  for(const s of [-1,1])b.box('upright'+s,'#806951',[s*1.2,1.5,0],[.16,3,.2]);
  b.box('roof','#d7bc84',[0,3.1,0],[3.1,.24,2.6],[0,0,.08]);
  b.box('desk','#9c815d',[0,.8,.25],[1.6,.12,.6]);
  b.add('dish-stalk','cylinder','#bdc1ac',[.8,3.8,0],[.055,1.2,.055]);
  b.add('dish','rock','#acc9c3',[.8,4.4,0],[.7,.13,.7],[.35,0,0]);
  for(let i=0;i<3;i++)b.box('crate'+i,'#b5915e',[-1.2+i*.6,.3,1],[.5,.6,.45]);
});}
function bridge(b,p,key,normal,span,width){
  const n=v(normal),center=new T.Vector3(...p.center).addScaledVector(n,surfaceRadius(p,n)),q=new T.Quaternion().setFromUnitVectors(new T.Vector3(0,1,0),n),right=new T.Vector3(1,0,0).applyQuaternion(q),forward=new T.Vector3(0,0,1).applyQuaternion(q);
  const heightAt=x=>{const radial=center.clone().addScaledVector(right,x).sub(new T.Vector3(...p.center)).normalize();return new T.Vector3(...p.center).addScaledVector(radial,surfaceRadius(p,radial)).sub(center).dot(n);};
  const deck=Math.max(heightAt(-span/2),heightAt(span/2))+.14;
  b.surface(p,key,n,()=>{
    const count=Math.ceil(span/.32);for(let i=0;i<count;i++){const x=-span/2+(i+.5)*span/count,y=deck+.08*Math.sin((i+.5)/count*Math.PI);b.box('plank'+i,'#ad9470',[x,y,0],[span/count-.02,.13,width]);b.walkables.push({planet:p.id,point:center.clone().addScaledVector(right,x).addScaledVector(n,y+.065).toArray(),normal:n.toArray(),right:right.toArray(),forward:forward.toArray(),width:span/count+.02,depth:width});}
    for(const side of [-1,1]){b.beam('rail'+side,'#776249',[-span/2,deck+.78,side*width/2],[span/2,deck+.78,side*width/2],.045);for(let i=0;i<5;i++){const x=-span/2+i*span/4;b.beam('post'+side+'-'+i,'#776249',[x,heightAt(x)-.2,side*width/2],[x,deck+.85,side*width/2],.055);}}
  });
}
export function forestLandscape(b,p){
  for(const [i,c] of [[-.38,.82,.4],[-.7,.3,.6],[-.5,.76,-.38],[.57,.75,-.28],[.72,-.4,.52],[-.55,-.73,.2]].entries())grove(b,p,c,23,.5,501+i);
  // A timber footbridge spans the river near the far end of the camp path.
  bridge(b,p,'river-bridge',[.04,.78,-.63],7.4,1.7);
  b.surface(p,'hill-cabin',v([-.55,.8,.22]),()=>{
    b.box('walls','#ac9470',[0,.9,0],[2.8,1.8,2]);
    for(const s of [-1,1])b.box('roof'+s,'#3c5351',[s*.75,2,0],[1.8,.18,2.6],[0,0,-s*.45]);
    b.box('door','#594b37',[0,.65,1.03],[.7,1.3,.08]);b.box('window','#d8c98e',[-.85,1.05,1.04],[.48,.48,.08]);b.add('chimney','cylinder','#868b78',[.75,2.3,-.3],[.16,1.2,.16]);
  });
}
export function desertLandscape(b,p){
  rockArch(b,p,'canyon-arch',[-.38,.7,.6],2.9,2.3,'#be8054');
  outpost(b,p,'rim-observatory',[.35,.92,-.17]);
  for(const [i,c] of [[-.64,.3,.7],[.6,-.25,.75],[-.5,-.7,-.45]].entries())b.surface(p,'strata-'+i,v(c),()=>{
    for(let j=0;j<4;j++){const radius=2.1-j*.23;b.add('layer'+j,'cylinder',['#8b4935','#bb7550','#d5a16a','#dcbc8b'][j],[0,.18+j*.32,0],[radius,.33,radius*.72],[0,.1*i,0]);}
  });
  bridge(b,p,'canyon-crossing',[.16,.84,-.54],5.4,1.2);
}
export function iceLandscape(b,p){
  rockArch(b,p,'glacier-arch',[-.55,.73,-.22],3.1,2.7,'#aad4d7');
  b.surface(p,'polar-station',v([.22,.97,-.1]),()=>{
    b.add('dome','sphere','#d7e5db',[0,.15,0],[1.8,1.45,1.8]);b.box('entrance','#5e8e9b',[0,.55,1.55],[.9,1.1,.4]);
    b.beam('mast','#aec8c3',[-2,0,0],[-2,3.5,0],.065);b.box('flag','#dcaf71',[-1.5,3.1,0],[1,.55,.045]);
    for(let i=0;i<3;i++)b.box('solar-panel'+i,'#355e73',[2.2,.5,-1+i*.8],[1.1,.08,.65],[.35,0,0]);
  });
  // Three broad shelves, with a handful of slabs at their broken edge, not spikes.
  for(const [i,c] of [[-.72,.4,-.5],[.6,-.45,-.65],[.45,.35,.82]].entries())b.surface(p,'ice-shelf'+i,v(c),()=>{
    for(let j=0;j<4;j++)b.box('sheet'+j,j%2?'#c6dfdf':'#8dbdc8',[(j-1.5)*1.4,.25+(j%2)*.18,0],[1.5,.55,3.1],[0,.07*j,.03*(j-1)]);
  });
}
export function oceanLandscape(b,p){
  for(const [i,c] of [[-.75,.25,.6],[.65,.25,.7],[.2,-.65,-.7]].entries())grove(b,p,c,12,.32,700+i);
  rockArch(b,p,'tidal-arch',[-.75,.25,.6],4,2.2,'#66786d');
  b.surface(p,'lighthouse',v([-.82,.26,.5]),()=>{
    b.add('base','cylinder','#97a18a',[0,.2,0],[1.5,.4,1.5]);
    for(let i=0;i<4;i++)b.add('tower'+i,'cylinder',i%2?'#6c8279':'#d1cbb0',[0,.9+i*.9,0],[.72-i*.055,.9,.72-i*.055]);
    b.add('lantern','cylinder','#e4c68a',[0,4.15,0],[.6,.65,.6]);b.add('roof','cone','#416462',[0,4.65,0],[.9,.5,.9]);
  });
  b.surface(p,'arrival-pier',v([.13,.98,.1]),()=>{
    for(let i=0;i<13;i++)b.box('plank'+i,'#a99874',[0,.3,-i*.38],[1.9,.12,.34]);
    for(const s of [-1,1])for(let i=0;i<3;i++)b.add('piling'+s+'-'+i,'cylinder','#6e7055',[s*.82,-.05,-i*2],[.09,1.25,.09]);
  });
}

export function moonLandscape(b,p){
  b.surface(p,'ring-observatory',v([-.3,.94,.16]),()=>{
    b.add('low-dome','sphere','#cac9be',[0,.1,0],[2.3,.8,2.3]);
    b.add('equatorial-ring','ring','#7e8793',[0,1.35,0],[2,2,2],[Math.PI/2,0,0]);
    b.add('meridian-ring','ring','#b7bcbf',[0,1.35,0],[1.8,1.8,1.8],[0,.4,0]);
    b.beam('telescope','#8d9da7',[-.6,1.1,.8],[.65,2.1,-.8],.22);
    b.box('entry','#65707b',[0,.4,2.1],[.8,.8,.4]);
  });
  // Low, broad ejecta fragments cluster beside a crater instead of covering the globe.
  for(let i=0;i<8;i++){const a=i*.7;b.surface(p,'ejecta'+i,v([.55+.15*Math.cos(a),.55,.62+.15*Math.sin(a)]),()=>b.add('slab','rock',p.accent,[0,.12,0],[.5+i%3*.18,.2,.7],[0,a,0]));}
}
export function volcanicLandscape(b,p){
  outpost(b,p,'geothermal-station',[.33,.94,-.1]);
  // A compact, stepped basalt fan follows one edge of the caldera.
  b.surface(p,'basalt-fan',v([-.65,.6,.46]),()=>{
    for(let i=0;i<9;i++){const a=(i-4)*.23,r=2.6;b.add('column'+i,'cylinder',i%2?'#6c5d59':'#8d7567',[Math.sin(a)*r,.3+(i%3)*.17,Math.cos(a)*r],[.48,.6+(i%3)*.34,.48]);}
  });
  bridge(b,p,'lava-gully-crossing',[.14,.8,-.6],6,1.4);
}
export function saltLandscape(b,p){
  b.surface(p,'salt-gate',v([-.33,.9,.26]),()=>{
    for(const side of [-1,1]){b.box('pillar'+side,'#d9c9bb',[side*1.7,1.5,0],[.7,3,.85],[0,0,side*.035]);b.box('base'+side,'#a79a9f',[side*1.7,.15,0],[1.1,.3,1.2]);}
    b.box('lintel','#eadbc9',[0,3.1,0],[4.5,.6,1]);
    for(let i=0;i<5;i++)b.box('carved-band'+i,'#bbadb0',[(i-2)*.65,3.1,.53],[.35,.3,.1]);
  });
  for(const [i,c] of [[-.6,.45,-.6],[.68,-.3,.55],[-.4,-.8,.35]].entries())b.surface(p,'salt-rosette'+i,v(c),()=>{
    for(let j=0;j<7;j++){const a=j*Math.PI*2/7;b.box('plate'+j,j%2?'#eee3d4':'#d2bfc7',[Math.cos(a)*.6,.16,Math.sin(a)*.6],[1.5,.2,.75],[.12*Math.cos(a),-a,.12*Math.sin(a)]);}
  });
}
export function mossLandscape(b,p){
  b.surface(p,'hill-windmill',v([-.48,.82,.3]),()=>{
    b.add('stone-base','cylinder','#a69e80',[0,.3,0],[1.3,.6,1.3]);
    b.add('roundhouse','cylinder','#c3b48b',[0,1.4,0],[.95,2.2,.95]);
    b.add('roof','cone','#6f7864',[0,2.9,0],[1.3,1,1.3]);
    b.add('hub','cylinder','#665f4e',[0,2.55,1.08],[.2,.45,.2],[Math.PI/2,0,0]);
    for(let j=0;j<4;j++){const a=j*Math.PI/2+.3;b.beam('spoke'+j,'#8f805f',[0,2.55,1.25],[Math.cos(a)*2.3,2.55+Math.sin(a)*2.3,1.25],.055);b.box('sail'+j,'#d4c89f',[Math.cos(a)*1.55,2.55+Math.sin(a)*1.55,1.25],[1.4,.45,.08],[0,0,a]);}
    b.box('door','#5e6552',[0,.65,.96],[.6,1.3,.08]);
  });
  bridge(b,p,'moss-gully-bridge',[.12,.8,-.6],6,1.5);
  for(const [i,c] of [[-.65,.2,.7],[.6,.3,.7],[-.5,-.7,-.3]].entries())b.surface(p,'moss-boulders'+i,v(c),()=>{
    for(let j=0;j<5;j++)b.add('rounded'+j,'sphere',j%2?'#8c966b':'#737f62',[(j-2)*.75,.12,Math.sin(j)*.5],[.7,.35+j%2*.15,.65]);
  });
}
