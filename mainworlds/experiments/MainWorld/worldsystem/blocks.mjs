// MainWorld-owned planning and geometry. Box parts retain the production surface contract.
import {hash32} from '../../creator-world/lib/world.mjs';
import {seededRandom} from '../../world-production/world.mjs';
import {createBuildingParts, createTreeParts, createStreetProps} from '../../world-production/assets.mjs';

import {CONSTRUCTION_SITE,constructionHoarding} from './construction-site.mjs';
import {accessibleRocketParts,accessEntities,lunarTerrain,ACCESS_VERSION} from './rocket-system.mjs';
export const BLOCK_VERSION = ACCESS_VERSION+'-construction-v2';
const XS = [-48, 0, 106, 222], ZS = [-180, -85, 10, 85, 165];
export const STREETS = [
  ...XS.map((x,i)=>({key:`avenue-${i}`,name:['Forest Edge Rd','Central Ave','Garden Rd','East Coast Rd'][i],axis:'z',at:x,from:x===0?-750:ZS[0],to:x===0?750:ZS.at(-1),width:x===0?15.6:12,sidewalk:x===0?3:2.4})),
  ...ZS.map((z,i)=>({key:`street-${i}`,name:['North Ring St','Garden St','Market St','Workshop St','South Court St'][i],axis:'x',at:z,from:XS[0],to:XS.at(-1),width:12,sidewalk:2.4})),
];
const DESIGNS = [
  ['Edge Rowhouses','Two-Story Rowhouses · Front Yards · Forest Path','townhouses'],['North Courtyard','Stepped Apartments · Open Courtyard','apartments'],['Garden Villas','Gabled Detached Homes · Porches · Private Gardens','garden-villas'],
  ['Corner Arcade','Streetfront Shops · Continuous Awnings','shops'],['Maker Quarter','Sawtooth Workshops · Creative Studios','makers'],['Rocket Launchpad','Service Lift · Earth–Moon Flight · Ship Platform','launch-site'],
  ['Shaded Park','Tree-Lined Paths · Benches · Pocket Plaza','park'],['Workshop Quarter','Hand Interactions · Pavilion · Cafe','workshop'],['Terrace Homes','Stepped Residences · Pocket Courtyards','terraces'],
  ['Old Courtyard','Courtyard Homes · Growing Construction Site','old-court'],['Waterfront Quarter','Corner Home · Water Courtyard','water-court'],['Modern Villas','Flat-Roof Detached Homes · Terraces · Carports','modern-villas'],
];
export const BLOCKS = DESIGNS.map(([name,subtitle,kind],i)=>{
  const col=i%3,row=Math.floor(i/3),left=XS[col]+(col===1?10.8:8.4),right=XS[col+1]-(col===0?10.8:8.4),north=ZS[row]+8.4,south=ZS[row+1]-8.4;
  return {key:`block-${String(i+1).padStart(2,'0')}`,code:`B${String(i+1).padStart(2,'0')}`,name,subtitle,kind,bounds:{min:[left,north],max:[right,south]},center:[(left+right)/2,(north+south)/2],spawn:[(left+right)/2,.24,south+1.2],yaw:0,radius:30};
});

const box=(key,size,position,material='concrete',extra={})=>({key,size,position,rotation:[0,0,0],material,solid:false,walkable:false,bornAt:0,expiresAt:null,projectable:true,...extra});
function builder(){const parts=[];return {parts,add:(...args)=>parts.push(box(...args))};}
function volume(b,key,x,z,w,d,h,y=0){
  b.add(`${key}/body`,[w,h,d],[x,y+h/2,z],'plaster',{solid:true});
  b.add(`${key}/cap`,[w+.45,.18,d+.45],[x,y+h+.09,z],'roof');
  for(let floor=0;floor<Math.max(1,Math.floor(h/3));floor++)for(const side of [-1,1]){
    for(let n=0;n<Math.floor(w/3);n++){
      const px=x+(n-(Math.floor(w/3)-1)/2)*3,py=y+1.7+floor*3;
      b.add(`${key}/window-${floor}-${side}-${n}`,[1.8,1.5,.08],[px,py,z+side*(d/2+.05)],'glass');
      b.add(`${key}/sill-${floor}-${side}-${n}`,[2,.12,.27],[px,py-.8,z+side*(d/2+.10)],'pavement');
    }
    for(let n=0;n<Math.floor(d/3.5);n++)b.add(`${key}/side-${floor}-${side}-${n}`,[.08,1.5,1.9],[x+side*(w/2+.05),y+1.7+floor*3,z+(n-(Math.floor(d/3.5)-1)/2)*3.5],'glass');
  }
}
function porch(b,x,z,width=3){
  b.add('entry/door',[1.3,2.25,.10],[x,1.125,z],'wood');
  b.add('entry/porch',[width,.18,2.1],[x,2.65,z+1],'roof');
  for(const s of [-1,1])b.add(`entry/post-${s}`,[.16,2.6,.16],[x+s*(width/2-.16),1.3,z+1.85],'concrete',{solid:true});
  b.add('entry/path',[width,.12,5.5],[x,.06,z+3],'pavement',{walkable:true});
}
function villa(modern=false,variant=0){
  const b=builder();
  if(modern){
    volume(b,'ground',0,0,13,10,3.15);volume(b,'upper',-2.7,-1.1,7.6,7.8,3.05,3.33);
    b.add('terrace/deck',[5.2,.18,8],[4,3.3,-1],'pavement');
    for(const z of [-4.9,2.9])b.add(`terrace/rail-${z}`,[5.2,.9,.1],[4,3.9,z],'metal');
    b.add('terrace/rail-east',[.1,.9,7.8],[6.5,3.9,-1],'metal');
    b.add('carport/roof',[5.5,.22,8],[-9.3,2.85,-1],'roof');
    for(const z of [-4.6,2.6])b.add(`carport/post-${z}`,[.18,2.8,.18],[-11.8,1.4,z],'metal',{solid:true});
    b.add('driveway',[5.8,.1,17],[-9.3,.05,3.3],'pavement',{walkable:true});
    porch(b,2,5.08,3.8);
  }else{
    const w=variant?10:12,d=10,h=variant?5.9:6.2;
    volume(b,'house',0,0,w,d,h);
    const slope=.43,span=w/2+.7;
    for(const side of [-1,1])b.add(`roof/slope-${side}`,[span/Math.cos(slope),.24,d+1.3],[side*span/2,h+.35+Math.tan(slope)*span/2,0],'roof',{rotation:[0,0,-side*slope]});
    // Continuous gable: its two top edges coincide with the sloped roof underside.
    const eave=.35+Math.tan(slope)*(span-w/2)-.12/Math.cos(slope),rise=Math.tan(slope)*w/2;
    b.add('roof/gable',[1,1,1],[0,h,0],'plaster',{meshGeometry:{kind:'gable',width:w,depth:d,eave,rise}});
    b.add('chimney',[.7,2.2,.9],[-w*.3,h+1.8,-2.4],'stone');
    volume(b,'garden-wing',w/2+2,-1.8,4,5.5,2.8);porch(b,0,d/2+.08,4);
  }
  for(const side of [-1,1])b.add(`garden/hedge-${side}`,[.65,.75,22],[side*15,.375,0],'leaves',{solid:true});
  b.add('garden/back',[30,.75,.65],[0,.375,-11],'leaves',{solid:true});
  for(const side of [-1,1])b.add(`garden/front-${side}`,[9,.65,.55],[side*10.5,.325,11],'leaves',{solid:true});
  return b.parts;
}
function shop(width=12,depth=9,two=false){
  const b=builder();volume(b,'shop',0,0,width,depth,two?6:3.7);
  for(let x=-width/2+1.5;x<width/2;x+=3){b.add(`shopfront-${x}`,[2.4,2.35,.13],[x,1.35,depth/2+.1],'glass');b.add(`awning-${x}`,[2.8,.16,2.2],[x,2.95,depth/2+.9],'wood');}
  b.add('signboard',[width-.8,.5,.2],[0,3.35,depth/2+.14],'metal');return b.parts;
}
function launchTower(){
  const b=builder();
  for(const x of [-2.4,2.4])for(const z of [-2.4,2.4])b.add(`leg-${x}-${z}`,[.55,27,.55],[x,13.5,z],'metal',{solid:true});
  for(let floor=0;floor<7;floor++){
    const y=floor===0?.25:floor===2?10.395:1+floor*4;
    if(floor<3){
      for(const side of [-1,1]){
        b.add(`platform-${floor}-x-${side}`,[1.2,.24,5.8],[side*2.3,y-.12,0],'metal',{walkable:true});
        b.add(`platform-${floor}-z-${side}`,[3.4,.24,1.2],[0,y-.12,side*2.3],'metal',{walkable:true});
      }
    }else b.add(`platform-${floor}`,[5.8,.24,5.8],[0,y,0],'metal',{solid:true});
    for(const side of [-1,1]){
      if(!(floor===2&&side===-1))b.add(`brace-x-${floor}-${side}`,[.2,6,.2],[side*2.4,y+2,0],'metal',{rotation:[.88,0,0],solid:true});
      if(!(floor===0&&side===1))b.add(`brace-z-${floor}-${side}`,[.2,6,.2],[0,y+2,side*2.4],'metal',{rotation:[0,0,.88],solid:true});
      if(!(floor===0&&side===1))b.add(`rail-${floor}-${side}`,[5.8,.12,.12],[0,y+1,side*2.8],'metal',{solid:true});
    }
  }

  b.add('mast',[.18,5,.18],[1.5,29,1.5],'metal');return b.parts;
}
function industrial(){
  const b=builder();volume(b,'hall',0,0,23,14,4.5);
  for(let i=0;i<4;i++){b.add(`saw-roof-${i}`,[6.1,.22,15],[ -9+i*6,5.2,0],'roof',{rotation:[0,0,.22]});b.add(`clerestory-${i}`,[.12,1.3,14],[-6.1+i*6,5.05,0],'glass');}
  for(let i=-1;i<=1;i++)b.add(`loading-door-${i}`,[4.2,3.3,.1],[i*6,1.65,7.1],'metal');return b.parts;
}
function terrace(){const b=builder();for(let i=0;i<3;i++){volume(b,`tier-${i}`,-i*2,-i*1.8,23-i*4,17-i*3.6,3,3.2*i);b.add(`rail-${i}`,[23-i*4,.75,.1],[-i*2,3.5+3.2*i,8.55-i*3.6],'metal');}return b.parts;}

export function buildBlocks(base){
  const removed=new Set(base.entities.filter(e=>e.key==='road/main'||e.key.startsWith('building/block-')||e.key.startsWith('street/')||e.key.startsWith('tree/street-')).map(e=>e.key));
  const sourceSite=base.entities.find(e=>e.key===CONSTRUCTION_SITE.key),retime=t=>Math.max(0,Math.round(t/sourceSite.behavior.secondsPerFloor)-(CONSTRUCTION_SITE.initialFloors-sourceSite.behavior.initialFloors))*CONSTRUCTION_SITE.secondsPerFloor;
  const entities=base.entities.filter(e=>!removed.has(e.key)).map(e=>e.key===CONSTRUCTION_SITE.key?{...e,position:[...CONSTRUCTION_SITE.position],yaw:CONSTRUCTION_SITE.yaw,params:{...e.params,floors:CONSTRUCTION_SITE.maxFloors},behavior:{...e.behavior,initialFloors:CONSTRUCTION_SITE.initialFloors,secondsPerFloor:CONSTRUCTION_SITE.secondsPerFloor}}:e);
  const parts=base.parts.filter(p=>!removed.has(p.entityKey)).map(p=>p.entityKey===CONSTRUCTION_SITE.key?{...p,bornAt:retime(p.bornAt),expiresAt:p.expiresAt===null?null:retime(p.expiresAt),geometryToken:'g-'+hash32(JSON.stringify([p.geometryToken,CONSTRUCTION_SITE.initialFloors,CONSTRUCTION_SITE.secondsPerFloor])).toString(16)}:p);
  const usedIds=new Set(entities.map(e=>e.entityId)),usedSurfaces=new Set(parts.map(p=>(p.surfaceBase-1)/6));
  const add=(key,type,position,pieces,params={},yaw=0)=>{
    let id=hash32('entity:'+key)%0xffffff+1;while(usedIds.has(id))id=id%0xffffff+1;usedIds.add(id);
    entities.push({key,type,category:type,semantic:params.kind??type,position,yaw,params,behavior:{kind:'static'},entityId:id});
    for(const piece of pieces){const k=key+'/'+piece.key;let slot=hash32('surface:'+k)%Math.floor(0xffffff/6);while(usedSurfaces.has(slot))slot=(slot+1)%Math.floor(0xffffff/6);usedSurfaces.add(slot);parts.push({...piece,key:k,entityKey:key,entityId:id,surfaceBase:slot*6+1,category:type,semantic:piece.material,space:'exterior',geometryToken:'g-'+hash32(JSON.stringify([BLOCK_VERSION,k,piece])).toString(16)});}
  };
  const roads=builder();
  for(const street of STREETS){
    const vertical=street.axis==='z',others=STREETS.filter(s=>s.axis!==street.axis),cuts=others.map(s=>({at:s.at,half:s.width/2+s.sidewalk})).filter(c=>c.at>=street.from&&c.at<=street.to),half=street.width/2;
    const put=(key,across,y,along,w,h,d,mat,extra={})=>roads.add(street.key+'/'+key,vertical?[w,h,d]:[d,h,w],vertical?[street.at+across,y,along]:[along,y,street.at+across],mat,extra);
    // Continuous carriageways meet flush. Sidewalks and curbs stop before crossings.
    put('asphalt',0,.08,(street.from+street.to)/2,street.width,.08,street.to-street.from,'asphalt',{walkable:true});
    let start=street.from;
    for(const [i,end] of [...cuts.map(c=>c.at-c.half),street.to].entries()){
      if(end>start){const mid=(start+end)/2,len=end-start;
        for(const side of [-1,1]){
          put(`walk-${i}-${side}`,side*(half+street.sidewalk/2),.13,mid,street.sidewalk,.22,len,'pavement',{walkable:true});
          put(`curb-${i}-${side}`,side*(half+.08),.135,mid,.16,.25,len,'concrete',{walkable:true});
          // Leave a full-width walking lane behind street furniture.
          for(let t=start+14;t<end-7;t+=27){
            const p=vertical?[street.at+side*(half+street.sidewalk-.55),.24,t]:[t,.24,street.at+side*(half+street.sidewalk-.55)];
            const lamp=createStreetProps({kind:'lamp'});for(const q of lamp)roads.parts.push({...q,key:`${street.key}/lamp-${i}-${side}-${t}/${q.key}`,position:q.position.map((v,j)=>v+p[j])});
          }
        }
        for(let t=start+4;t<end-3;t+=9)put(`center-${i}-${t}`,0,.129,t,.12,.012,3,'marking');
      }
      if(cuts[i])start=cuts[i].at+cuts[i].half;
    }
  }
  for(const x of XS)for(const z of ZS){
    const v=STREETS.find(s=>s.axis==='z'&&s.at===x),hx=v.width/2+v.sidewalk,hz=8.4;
    roads.add(`junction-${x}-${z}`,[hx*2,.08,hz*2],[x,.079,z],'asphalt',{walkable:true});
    for(const side of [-1,1]){
      for(let i=-4;i<=4;i++){
        roads.add(`crosswalk-ns-${x}-${z}-${side}-${i}`,[.62,.01,2.1],[x+i*1.05,.13,z+side*7],'marking');
        roads.add(`crosswalk-ew-${x}-${z}-${side}-${i}`,[2.1,.01,.62],[x+side*(v.width/2+1),.13,z+i*1.05],'marking');
      }
    }
  }
  add('urban/roads','road',[0,0,0],roads.parts,{kind:'connected street grid'});
  const landscape=builder(),random=seededRandom('mainworld-block-landscape-v5');
  const tree=(x,z,h=5)=>{for(const p of createTreeParts({height:h,radius:1.55,variant:'oak',random}))landscape.parts.push({...p,key:`tree-${x}-${z}/${p.key}`,position:p.position.map((v,i)=>v+[x,.16,z][i])});};
  const bench=(x,z)=>{for(const p of createStreetProps({kind:'bench'}))landscape.parts.push({...p,key:`bench-${x}-${z}/${p.key}`,position:p.position.map((v,i)=>v+[x,.14,z][i])});};
  const building=(block,suffix,x,z,pieces,width,depth,kind,yaw=0)=>add(`urban/${block.key}/${suffix}`,'building',[x,.16,z],pieces,{width,depth,kind,blockId:block.key},yaw);
  for(const block of BLOCKS){
    const {key,kind,center:[cx,cz],bounds:{min:[l,n],max:[r,s]}}=block;
    landscape.add(`${key}/ground`,[r-l,.12,s-n],[cx,.06,cz],['park','garden-villas','modern-villas'].includes(kind)?'grass':'pavement',{walkable:true});
    if(kind==='townhouses'||kind==='old-court'){
      for(let i=0;i<(kind==='old-court'?2:4);i++){
        const z=kind==='old-court'?145+i*7.7:n+13+i*16;
        building(block,'home-'+i,cx,z,shop(6,9,true),6,9,'two-storey townhouse',-Math.PI/2);
      }
    }else if(kind==='apartments'){
      for(const [i,x,z,w,d,f] of [[0,29,-152,18,16,5],[1,77,-147,19,22,4],[2,33,-108,25,13,3],[3,79,-107,17,13,6]])building(block,'apartment-'+i,x,z,createBuildingParts({width:w,depth:d,floors:f,variant:i}),w,d,'courtyard apartment');
      tree(53,-141,6);tree(53,-115,6);bench(57,-128);
    }else if(kind==='garden-villas'||kind==='modern-villas'){
      for(let row=0;row<2;row++)for(let col=0;col<2;col++){
        const x=l+24+col*46,z=n+18+row*(kind==='garden-villas'?37:30);
        building(block,`villa-${row}-${col}`,x,z,villa(kind==='modern-villas',(row+col)%2),30,23,kind==='modern-villas'?'modern detached villa':'gable detached villa');tree(x+11,z-7,4.4);
      }
    }else if(kind==='shops'){
      for(let i=0;i<4;i++)building(block,'shop-'+i,cx,n+12+i*18,shop(11,10,i%2===0),11,10,'neighborhood storefront',-Math.PI/2);
    }else if(kind==='makers'){
      building(block,'sawtooth',38,-61,industrial(),23,14,'sawtooth-roof workshop');building(block,'studio',85,-52,shop(13,12,true),13,12,'brick studio');
      tree(24,-27);bench(26,-20);
    }else if(kind==='launch-site'){
      const rocket=accessibleRocketParts();
      add(`urban/${key}/rocket`,'rocket',[164,.48,-43],rocket,{kind:'launch vehicle',blockId:key,height:24.1});
      building(block,'service-tower',182,-43,launchTower(),6,6,'launch service tower');
      const control=builder();volume(control,'control',0,0,17,12,6.2);volume(control,'observation',0,-1,12,8,3,6.4);
      control.add('viewing-window',[13,1.9,.14],[0,4.6,6.12],'glass');
      control.add('antenna',[.14,4,.14],[4,11.5,-2],'metal');
      building(block,'control',198,-58,control.parts,17,12,'launch control building');
      building(block,'assembly',132,-60,industrial().map(p=>({...p,size:[p.size[0]*.72,p.size[1]*1.4,p.size[2]*1.2],position:[p.position[0]*.72,p.position[1]*1.4,p.position[2]*1.2]})),17,18,'rocket assembly hangar');
      landscape.add('launch/apron',[34,.2,32],[164,.15,-43],'concrete',{walkable:true});
      landscape.add('launch/pad',[14,.2,14],[164,.35,-43],'metal',{walkable:true});
      landscape.add('launch/access',[8,.13,33],[164,.14,-14],'pavement',{walkable:true});
      for(const side of [-1,1]){
        landscape.add(`launch/pad-mark-x-${side}`,[.2,.02,19],[164+side*10,.26,-43],'marking');
        landscape.add(`launch/pad-mark-z-${side}`,[20,.02,.2],[164,.26,-43+side*10],'marking');
      }
      // Perimeter has a ten-metre opening aligned with the block's navigation entrance.
      for(const x of [121,208])landscape.add(`launch/fence-x-${x}`,[.18,1.3,63],[x,.81,-40],'metal',{solid:true});
      landscape.add('launch/fence-north',[87,1.3,.18],[164.5,.81,-71.5],'metal',{solid:true});
      for(const [i,x,w] of [[0,140,38],[1,188.5,39]])landscape.add(`launch/fence-south-${i}`,[w,1.3,.18],[x,.81,-8.5],'metal',{solid:true});
      for(const x of [132,145,185,198])bench(x,-3.5);
    }else if(kind==='park'){
      landscape.add('park/path',[3,.14,s-n],[cx,.14,cz],'pavement',{walkable:true});
      for(let i=0;i<4;i++){tree(l+4,n+9+i*15);tree(r-4,n+13+i*15);if(i%2===0)bench(cx+3,n+15+i*15);}
    }else if(kind==='workshop'){
      building(block,'gallery',86,38,shop(14,18,false),14,18,'exhibition pavilion');
      building(block,'cafe',27,63,shop(17,10,false),17,10,'workshop cafe');tree(86,65);bench(77,65);
    }else if(kind==='terraces'){
      building(block,'terrace-a',143,39,terrace(),24,18,'stepped terrace housing');building(block,'terrace-b',189,55,terrace(),24,18,'stepped terrace housing',Math.PI);
      tree(170,34,6);tree(165,62,6);bench(163,48);
    }else if(kind==='water-court'){
      building(block,'corner-shop',42,146,shop(16,10,false),16,10,'waterside neighborhood shop');
      building(block,'low-house',86,143,shop(14,11,true),14,11,'waterside low-rise');tree(47,108,5);bench(54,114);
    }
    // Paired trees mark the block entrance, away from the clear navigation spawn.
    if(!['old-court','park'].includes(kind)){tree(cx-6,s-3,4.5);tree(cx+6,s-3,4.5);}
  }
  add('construction/hoarding','construction_hoarding',CONSTRUCTION_SITE.position,constructionHoarding(),{kind:'corrugated construction perimeter',blockId:'block-10'});
  add('urban/landscape','landscape',[0,0,0],landscape.parts,{kind:'block gardens and public spaces'});
  for(const d of accessEntities())add(d.key,d.type,d.position,d.parts,d.params,d.yaw??0);
  const moon=lunarTerrain();add(moon.key,'terrain',moon.position,[box('surface',[1,1,1],[0,0,0],'stone',{heightfield:moon.field,walkable:true})],{kind:'lunar regolith'});
  const moonRocks=[];for(let i=0;i<24;i++){const a=i*2.4,r=32+i*2.2;moonRocks.push(box('rock-'+i,[1.4+i%3,.5+(i%4)*.2,1.2], [Math.cos(a)*r,.3,Math.sin(a)*r],'stone',{solid:true,rotation:[0,a,0]}));}
  add('moon/rocks','rock',moon.position,moonRocks);
  const triangles=parts.reduce((sum,p)=>{
    if(p.heightfield)return sum+p.heightfield.nx*p.heightfield.nz*2;
    if(p.meshGeometry){const g=p.meshGeometry;return sum+(g.kind==='hull-patch'?(Math.max(4,Math.ceil(g.length*24))+1)*(Math.max(1,Math.ceil((g.top-g.bottom)/.18))+1)*4:g.kind==='fin'?128:g.kind==='profile-shell'?Math.ceil((g.profile.at(-1)[0]-g.profile[0][0])/g.step+42)*(g.segments+8)*4:g.kind==='gable'?16:g.kind==='torus'?1024:g.kind==='shell'?Math.max(2,Math.ceil(g.segments*g.length/(2*Math.PI)))*8:g.kind==='lathe'?(g.points.length-1)*g.segments*2:g.kind==='beam'?g.segments*4:256);}
    const [x,y,z]=p.shape?Array(3).fill(p.shape.segments):p.windowProfile?[1,1,1]:p.size.map(v=>Math.max(1,Math.ceil(v/50)));
    return sum+4*(x*y+y*z+z*x);
  },0);
  return {entities,parts,triangles,blocks:BLOCKS,streets:STREETS,moon};
}
