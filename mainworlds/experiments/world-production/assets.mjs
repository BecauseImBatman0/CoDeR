// Procedural low-poly white assets. No renderer, random global state, textures or network.
export const ASSET_VERSION = 'production-assets-v1';
export const CAR_SPEC = Object.freeze({width:1.82,length:4.5,height:1.45,eye:[-0.38,1.05,0.12],entry:[-1.35,0,0.15],front:[0,0,-1],wheelbase:2.65,track:1.65,driverFov:78});
export const MATERIALS = Object.freeze(Object.fromEntries(Object.entries({
  plaster:'#cab79d',roof:'#657386',concrete:'#aeb8bf',glass:'#314e69',asphalt:'#424956',pavement:'#b9bec6',marking:'#faf3d4',earth:'#a3a88a',vehicle_blue:'#4b81bd',vehicle_clay:'#cb7654',rubber:'#30353b',clothing:'#7d7099',skin:'#c89d7b',metal:'#73808f',leaves:'#52924e',leaves_light:'#96b962',trunk:'#76503b',signal_red:'#ed423a',signal_amber:'#edb641',signal_green:'#4eae76',grass:'#88a652',sand:'#dac294',water:'#528fa8',stone:'#9198a2',wood:'#b58a60',interior_trim:'#434e5c',seat:'#8b7180',lamp:'#eff2cf',flower:'#c86ea0',bark:'#4f443c'
}).map(([key,color])=>[key,{label:key,color,...(key.startsWith('signal_')?{state:true}:{})}])));
function builder(){const parts=[];return {parts,box(key,size,position,material='concrete',options={}){parts.push({key,size,position,rotation:[0,0,0],material,solid:false,walkable:false,bornAt:0,expiresAt:null,...options,projectable:true});}};}
function beam(b,key,a,c,width,material,options={}){const d=c.map((v,i)=>v-a[i]);const length=Math.hypot(...d);const tilt=Math.atan2(d[2],d[1]);const roll=-Math.asin(d[0]/length);b.box(key,[width,length,width],a.map((v,i)=>(v+c[i])/2),material,{rotation:[tilt,0,roll],...options});}

export function createCarParts({variant=0,material='vehicle_blue'}={}){
  const b=builder(),w=CAR_SPEC.width,l=CAR_SPEC.length;
  const ext=(key,size,pos,mat=material,opt={})=>b.box(key,size,pos,mat,{space:'exterior',solid:true,...opt});
  const cab=(key,size,pos,mat='interior_trim',opt={})=>b.box(key,size,pos,mat,{space:'cabin',solid:false,...opt});
  ext('body/underbody',[1.62,.13,3.84],[0,.28,0],'rubber');
  ext('body/floor',[1.72,.16,3.7],[0,.40,0]);
  ext('body/front-bumper',[1.73,.18,.22],[0,.48,-2.15]);
  ext('body/front-grille',[.93,.20,.028],[0,.55,-2.268],'rubber');
  for(let i=0;i<5;i++)ext(`body/grille-slat-${i}`,[.88,.015,.034],[0,.48+i*.034,-2.287],'metal',{solid:false});
  ext('body/hood',[1.66,.16,1.12],[0,.71,-1.62],material,{rotation:[-.055,0,0]});
  ext('body/nose',[1.76,.24,.30],[0,.59,-2.03]);
  ext('body/trunk',[1.70,.23,.79],[0,.71,1.71]);
  ext('body/rear-bumper',[1.72,.18,.22],[0,.49,2.15]);
  ext('body/rear-plate',[.45,.14,.027],[0,.61,2.275],'marking',{solid:false});
  ext('body/roof',[1.45,.085,1.76],[0,1.405,.07]);
  for(const side of [-1,1]){
    ext(`body/sill-${side}`,[.13,.18,3.67],[side*.855,.42,0]);
    ext(`body/front-fender-${side}`,[.16,.36,1.13],[side*.83,.63,-1.57]);
    ext(`body/rear-quarter-${side}`,[.16,.34,.92],[side*.83,.64,1.59]);
    // Low opaque door panels terminate below the window aperture; no glass box blocks the driver.
    ext(`body/front-door-${side}`,[.085,.31,1.02],[side*.86,.655,-.30]);
    ext(`body/rear-door-${side}`,[.085,.31,.81],[side*.86,.655,.65]);
    ext(`body/door-seam-${side}`,[.012,.31,.012],[side*.907,.655,.24],'rubber',{solid:false});
    ext(`body/handle-front-${side}`,[.03,.03,.18],[side*.924,.76,.055],'metal',{solid:false});
    ext(`body/handle-rear-${side}`,[.03,.03,.16],[side*.924,.76,.86],'metal',{solid:false});
    ext(`body/a-pillar-${side}`,[.064,.71,.068],[side*.748,1.101,-.94],material,{rotation:[.42,0,side*.1]});
    ext(`body/b-pillar-${side}`,[.052,.57,.061],[side*.775,1.115,.24]);
    ext(`body/c-pillar-${side}`,[.095,.63,.12],[side*.748,1.09,1.08],material,{rotation:[-.40,0,0]});
    ext(`body/window-sill-${side}`,[.065,.035,1.90],[side*.849,.836,.12]);
    ext(`body/window-top-${side}`,[.049,.04,1.67],[side*.756,1.37,.08]);
    ext(`lamps/head-${side}`,[.41,.14,.035],[side*.57,.68,-2.196],'lamp',{solid:false});
    ext(`lamps/tail-${side}`,[.43,.14,.026],[side*.59,.70,2.18],'signal_red',{solid:false});
    for(const axle of [-1,1]){
      const z=axle*1.325;
      for(let i=0;i<16;i++){
        const a=i*Math.PI/8;
        ext(`wheel-${side}-${axle}/tread-${i}`,[.215,.129,.081],[side*.846,.325+Math.cos(a)*.265,z+Math.sin(a)*.265],'rubber',{rotation:[a+Math.PI/2,0,0]});
      }
      ext(`wheel-${side}-${axle}/hub`,[.232,.24,.24],[side*.85,.325,z],'metal');
      for(let i=0;i<5;i++){
        const a=i*Math.PI*2/5;
        ext(`wheel-${side}-${axle}/spoke-${i}`,[.242,.20,.035],[side*.851,.325+Math.cos(a)*.082,z+Math.sin(a)*.082],'pavement',{rotation:[a,0,0],solid:false});
      }
    }
    cab(`trim/door-${side}`,[.06,.28,1.63],[side*.794,.635,.08]);
    cab(`trim/armrest-${side}`,[.13,.08,.59],[side*.747,.73,-.08]);
    cab(`trim/door-handle-${side}`,[.06,.035,.11],[side*.719,.82,-.29],'metal');
    const x=side*.38;
    cab(`seat-front-${side}/cushion`,[.57,.15,.60],[x,.57,.38],'seat');
    cab(`seat-front-${side}/back`,[.54,.53,.15],[x,.84,.71],'seat',{rotation:[-.12,0,0]});
    cab(`seat-front-${side}/headrest`,[.29,.20,.12],[x,1.19,.77],'seat');
  }
  // Exterior-only opaque window covers. The active car's first-person cabin hides these
  // six receivers; outside views and every other car retain the exact same parts/IDs.
  const cover={solid:false,hideFromOwnCabin:true};
  ext('windows/front',[1.50,.64,.018],[0,1.10,-.96],'glass',{...cover,rotation:[.42,0,0]});
  ext('windows/rear',[1.50,.64,.018],[0,1.10,1.095],'glass',{...cover,rotation:[-.40,0,0]});
  // Lower/upper Z boundaries follow A/B/C pillar edges; B-pillar ends stay vertical.
  for(const side of [-1,1]){
    ext(`windows/side-front-${side}`,[.035,.51,1.239],[side*.768,1.101,-.4035],'glass',{...cover,rotation:[0,0,side*.15],windowProfile:{lower:[-.5,.5],upper:[(-.798+.4035)/1.239,.5]}});
    ext(`windows/side-rear-${side}`,[.035,.51,.86],[side*.768,1.101,.694],'glass',{...cover,rotation:[0,0,side*.15],windowProfile:{lower:[-.5,.5],upper:[-.5,(.911-.694)/.86]}});
  }
  // Cabin cells are separate logical space addresses but rigidly linked to the exterior pose.
  cab('trim/headliner',[1.37,.035,1.66],[0,1.35,.07],'seat');
  cab('dash/main',[1.43,.19,.38],[0,.835,-.76]);
  cab('dash/top',[1.39,.045,.44],[0,.945,-.82]);
  cab('dash/instrument-brow',[.49,.075,.18],[-.38,.984,-.61]);
  cab('dash/instruments',[.42,.075,.014],[-.38,.935,-.512],'glass');
  for(let side of [-1,1])for(let i=0;i<4;i++)cab(`dash/vent-${side}-${i}`,[.18,.008,.021],[side*.57,.862+i*.019,-.556],'metal');
  cab('dash/display',[.28,.18,.025],[.14,.866,-.549],'glass');
  cab('dash/center-stack',[.24,.32,.16],[.15,.65,-.51]);
  cab('console/base',[.24,.26,.77],[0,.55,.01]);
  cab('console/gear-stick',[.033,.16,.033],[0,.737,-.21],'metal');
  cab('console/gear-knob',[.064,.049,.07],[0,.825,-.21],'rubber');
  cab('mirror/interior',[.25,.095,.035],[.11,1.257,-.858],'glass');
  cab('mirror/stem',[.025,.11,.025],[.11,1.333,-.858]);
  const center=[-.38,.80,-.38],radius=.202;
  for(let i=0;i<24;i++){
    const a=i*Math.PI/12;
    cab(`steering/rim-${i}`,[.056,.025,.028],[center[0]+Math.cos(a)*radius,center[1]+Math.sin(a)*radius,center[2]],'rubber',{rotation:[0,0,a+Math.PI/2]});
  }
  cab('steering/hub',[.13,.105,.041],center,'interior_trim');
  for(let side of [-1,1])cab(`steering/spoke-${side}`,[.137,.03,.029],[center[0]+side*.098,center[1],center[2]],'metal');
  cab('steering/spoke-low',[.036,.13,.032],[center[0],center[1]-.092,center[2]],'metal');
  cab('steering/column',[.055,.055,.22],[-.38,.80,-.50]);
  cab('seat-rear/cushion',[1.43,.16,.51],[0,.57,1.15],'seat');
  cab('seat-rear/back',[1.41,.51,.14],[0,.85,1.43],'seat');
  for(let side of [-1,1])cab(`seat-rear/headrest-${side}`,[.27,.17,.12],[side*.43,1.17,1.45],'seat');
  if(variant%3===1)ext('body/roof-aerial',[.027,.12,.028],[0,1.49,.68],'rubber',{solid:false});
  if(variant%3===2)ext('body/trunk-lip',[1.46,.035,.12],[0,.86,2.08],material,{solid:false});
  return b.parts;
}

export function createTreeParts({height=6,radius=2,variant='oak',random=()=>.5}={}){
 const b=builder();
 for(let i=0;i<4;i++)b.box(`trunk/segment-${i}`,[.33-i*.045,height*.135,.35-i*.042],[(random()-.5)*.12,height*(.0675+i*.13),0],i%2?'bark':'trunk',{solid:true,rotation:[0,random()*.4,0]});
 if(variant==='pine'){
  for(let layer=0;layer<6;layer++){const r=radius*(1-layer*.135);for(let petal=0;petal<3;petal++)b.box(`crown/tier-${layer}-${petal}`,[r*1.75,height*.16,r*.65],[0,height*(.4+layer*.095),0],layer%2?'leaves_light':'leaves',{rotation:[0,petal*Math.PI/3,0]});}
 }else{
  const branchCount=variant==='willow'?7:9;
  for(let i=0;i<branchCount;i++){
   const angle=i*Math.PI*2/branchCount+random()*.3,spread=radius*(.46+random()*.47),y=height*(.42+random()*.28);
   const tip=[Math.cos(angle)*spread,y+height*.19,Math.sin(angle)*spread];
   beam(b,`branch/main-${i}`,[0,y-height*.18,0],tip,.10+random()*.065,'trunk');
   for(let j=0;j<3;j++){
    const size=radius*(.69+random()*.40),pos=[tip[0]+(random()-.5)*radius*.48,tip[1]+(j-1)*height*.067,tip[2]+(random()-.5)*radius*.48];
    b.box(`crown/cluster-${i}-${j}`,[size,height*(variant==='willow'?.23:.16),size*.85],pos,j===1?'leaves_light':'leaves',{rotation:[(random()-.5)*.16,random()*Math.PI,(random()-.5)*.16]});
   }
   if(variant==='willow')for(let j=0;j<2;j++)b.box(`crown/hanging-${i}-${j}`,[radius*.35,height*.28,radius*.36],[tip[0],tip[1]-height*.16,tip[2]+(j-.5)*radius*.3],'leaves');
  }
  b.box('crown/apex',[radius*1.1,height*.17,radius*1.07],[0,height*.9,0],'leaves_light',{rotation:[0,.3,0]});
 }
 for(let i=0;i<4;i++){const a=i*Math.PI/2;beam(b,`root-${i}`,[0,.17,0],[Math.cos(a)*.5,.06,Math.sin(a)*.5],.13,'trunk',{solid:true});}
 return b.parts;
}

export function createBuildingParts({width=8,depth=10,floors=4,floorHeight=3.05,construction=false,interval=1.3,variant=0}={}){
 const b=builder(),born=i=>construction&&i>0?i*interval:0;
 b.box('foundation',[width+.5,.25,depth+.5],[0,.125,0],'concrete',{solid:true});
 for(let f=0;f<floors;f++){
  const y=.25+f*floorHeight,p=`floor-${f}`,opts={bornAt:born(f),solid:true};
  b.box(`${p}/shell`,[width,floorHeight-.16,depth],[0,y+(floorHeight-.16)/2,0],variant%2?'plaster':'concrete',opts);
  b.box(`${p}/slab`,[width+.2,.16,depth+.2],[0,y+floorHeight-.08,0],'roof',opts);
  for(let side of [-1,1])for(let axis of ['x','z']){
   const span=axis==='z'?width:depth,n=Math.max(2,Math.floor(span/2.4));
   for(let j=0;j<n;j++){
    const offset=(j-(n-1)/2)*span/n,pos=axis==='z'?[offset,y+1.65,side*(depth/2+.035)]:[side*(width/2+.035),y+1.65,offset];
    b.box(`${p}/window-${axis}-${side}-${j}`,axis==='z'?[1.17,1.5,.04]:[.04,1.5,1.17],pos,'glass',{bornAt:born(f)});
    b.box(`${p}/sill-${axis}-${side}-${j}`,axis==='z'?[1.34,.075,.16]:[.16,.075,1.34],[pos[0],y+.9,pos[2]],'pavement',{bornAt:born(f)});
    b.box(`${p}/mullion-${axis}-${side}-${j}`,axis==='z'?[.04,1.5,.06]:[.06,1.5,.04],pos,'metal',{bornAt:born(f)});
   }
  }
  if(construction&&f>0)for(let x of [-1,1])for(let z of [-1,1])b.box(`${p}/temporary-pillar-${x}-${z}`,[.2,floorHeight,.2],[x*(width/2-.3),y+floorHeight/2,z*(depth/2-.3)],'concrete',{solid:true,bornAt:born(f-1),expiresAt:born(f)});
 }
 b.box('roof/cap',[width+.32,.2,depth+.32],[0,.35+floors*floorHeight,0],'roof',{bornAt:born(floors-1),solid:true});
 b.box('roof/equipment',[width*.23,.7,depth*.16],[width*.23,.80+floors*floorHeight,-depth*.19],'metal',{bornAt:born(floors-1)});
 b.box('entry/door',[1.6,2.25,.04],[0,1.35,depth/2+.03],'glass');
 b.box('entry/canopy',[2.65,.15,1.4],[0,2.65,depth/2+.53],'metal');
 return b.parts;
}

export function createRoomParts({width=12,depth=11,height=3.4,variant=0,random=null}={}){
 const b=builder(),w=width,d=depth,h=height;
 b.box('floor',[w,.16,d],[0,.08,0],'wood',{walkable:true});
 b.box('ceiling',[w+.2,.16,d+.2],[0,h+.16,0],'plaster',{solid:true});
 b.box('back-wall',[w,h,.16],[0,h/2+.16,-d/2],'plaster',{solid:true});
 for(let side of [-1,1]){
  b.box(`front-wall-${side}`,[(w-1.5)/2,h,.16],[side*(w+1.5)/4,h/2+.16,d/2],'plaster',{solid:true});
  b.box(`side-sill-${side}`,[.16,.95,d],[side*w/2,.635,0],'plaster',{solid:true});
  b.box(`side-lintel-${side}`,[.16,.56,d],[side*w/2,h-.12,0],'plaster',{solid:true});
  for(let j of [-1,0,1])b.box(`window-pillar-${side}-${j}`,[.16,h-1.3,.23],[side*w/2,h/2+.5,j*(d/2-.12)],'plaster',{solid:true});
  for(let z of [-d*.25,d*.25])b.box(`window-bar-${side}-${z}`,[.10,.07,d*.45],[side*w/2,1.8,z],'wood');
 }
 b.box('door/lintel',[1.5,h-2.4,.18],[0,2.56+(h-2.4)/2,d/2],'plaster',{solid:true});
 b.box('table/top',[2.25,.10,1.15],[-2.7,.85,-1.85],'wood',{solid:true});
 for(let x of [-1,1])for(let z of [-1,1])b.box(`table/leg-${x}-${z}`,[.09,.68,.09],[-2.7+x*.96,.50,-1.85+z*.44],'metal',{solid:true});
 for(let n=0;n<4;n++){
  const x=-2.7+(n%2?1:-1)*1.46,z=-1.85+(n<2?-.42:.42);
  b.box(`chair-${n}/seat`,[.47,.07,.47],[x,.55,z],'seat',{solid:true});
  b.box(`chair-${n}/back`,[.07,.53,.49],[x+(n%2?.21:-.21),.85,z],'seat',{solid:true});
  for(let a of [-1,1])for(let c of [-1,1])b.box(`chair-${n}/leg-${a}-${c}`,[.037,.36,.037],[x+a*.18,.34,z+c*.18],'metal');
 }
 b.box('sofa/base',[2.65,.37,1.03],[2.55,.385,-2.75],'seat',{solid:true});
 b.box('sofa/back',[2.65,.60,.19],[2.55,.84,-3.18],'seat',{solid:true});
 for(let side of [-1,1])b.box(`sofa/arm-${side}`,[.20,.45,1.03],[2.55+side*1.25,.67,-2.75],'seat',{solid:true});
 for(let n=0;n<3;n++)b.box(`sofa/cushion-${n}`,[.72,.13,.72],[2.55+(n-1)*.76,.64,-2.64],n%2?'clothing':'seat');
 for(let n=0;n<4;n++)b.box(`shelf/board-${n}`,[1.83,.055,.37],[-3.9,.30+n*.48,-d/2+.3],'wood',{solid:true});
 for(let side of [-1,1])b.box(`shelf/upright-${side}`,[.055,2.05,.37],[-3.9+side*.89,1.18,-d/2+.3],'wood');
 for(let n=0;n<13;n++)b.box(`shelf/book-${n}`,[.055+(n%3)*.019,.26+(n%4)*.027,.20],[-4.64+(n%7)*.22,.45+Math.floor(n/7)*.48,-d/2+.3],n%2?'vehicle_blue':'vehicle_clay');
 b.box('rug',[3.8,.014,3.3],[1.45,.17,.15],variant%2?'clothing':'grass');
 b.box('coffee-table/top',[1.35,.07,.68],[2.35,.53,-1.25],'wood',{solid:true});
 for(let side of [-1,1])b.box(`coffee-table/support-${side}`,[.065,.28,.58],[2.35+side*.5,.355,-1.25],'metal');
 b.box('lamp/base',[.34,.055,.34],[4.60,.19,-3.30],'metal');
 b.box('lamp/pole',[.035,1.5,.035],[4.60,.95,-3.30],'metal');
 b.box('lamp/shade',[.48,.33,.48],[4.60,1.78,-3.30],'lamp');
 b.box('wall/artwork',[1.4,.89,.025],[1.7,2.25,-d/2+.095],'vehicle_clay');
 if(random){
  // Keep the entrance/front half navigable; furniture assemblies move as units.
  const recipe=variant%6,mirror=random()<.5?-1:1;
  const dining=recipe===0||recipe===5,sofa=[0,3].includes(recipe),bed=[2,5].includes(recipe);
  b.parts.splice(0,b.parts.length,...b.parts.filter(p=>!(p.key.startsWith('table/')||p.key.startsWith('chair-'))||dining));
  b.parts.splice(0,b.parts.length,...b.parts.filter(p=>!p.key.startsWith('sofa/')||sofa));
  b.parts.splice(0,b.parts.length,...b.parts.filter(p=>!p.key.startsWith('coffee-table/')||sofa));
  function move(prefix,origin,target,yaw=0){for(const p of b.parts.filter(p=>prefix.some(k=>p.key.startsWith(k)))){const x=p.position[0]-origin[0],z=p.position[2]-origin[1];p.position[0]=target[0]+x*Math.cos(yaw)+z*Math.sin(yaw);p.position[2]=target[1]-x*Math.sin(yaw)+z*Math.cos(yaw);p.rotation[1]+=yaw;}}
  move(['table/','chair-'],[-2.7,-1.85],[-w*.245,-d*.18],random()<.5?0:Math.PI/2);
  move(['sofa/','coffee-table/'],[2.55,-2.75],[w*.23,-d*.29],recipe===3?-Math.PI/2:0);
  move(['shelf/'],[-3.9,-d/2+.3],[-w*.32,-d/2+.30]);
  move(['lamp/'],[4.6,-3.3],[w/2-.55,-d/2+.65]);
  if(bed){
   const x=recipe===5?w*.25:-w*.22,z=-d*.27;
   b.box('bed/base',[2.0,.32,2.9],[x,.40,z],'wood',{solid:true});b.box('bed/mattress',[1.96,.24,2.84],[x,.68,z],'seat',{solid:true});
   b.box('bed/headboard',[2.08,1.15,.12],[x,.78,z-1.43],'wood',{solid:true});b.box('bed/duvet',[1.99,.08,1.85],[x,.835,z+.42],'clothing');
   for(const side of [-1,1])b.box(`bed/pillow-${side}`,[.73,.13,.44],[x+side*.45,.86,z-.90],'seat');
  }
  if([1,2,4].includes(recipe)){
   const x=w*.24,z=-d*.23;
   b.box('desk/top',[2.05,.09,.85],[x,.92,z],'wood',{solid:true});
   for(const side of [-1,1])b.box(`desk/pedestal-${side}`,[.40,.72,.73],[x+side*.76,.52,z],'wood',{solid:true});
   b.box('desk/chair-seat',[.55,.10,.55],[x,.59,z+.74],'seat',{solid:true});b.box('desk/chair-back',[.55,.61,.09],[x,.92,z+1.0],'seat',{solid:true});
   b.box('desk/monitor',[.76,.48,.06],[x,1.26,z-.22],'metal');b.box('desk/monitor-stand',[.12,.18,.18],[x,1.01,z-.22],'metal');
  }
  if(recipe===4){
   for(let row=0;row<3;row++)for(let level=0;level<5;level++){
    b.box(`library/${row}/shelf-${level}`,[1.55,.05,.40],[-w/2+.30,.30+level*.48,-d*.31+row*1.9],'wood',{rotation:[0,Math.PI/2,0],solid:true});
    for(let j=0;j<6;j++)b.box(`library/${row}/book-${level}-${j}`,[.20,.25+random()*.13,.10],[-w/2+.30,.47+level*.48,-d*.31+row*1.9-.62+j*.22],'clothing');
   }
  }
  for(const p of b.parts){if(!['floor','ceiling','back-wall','door/lintel'].includes(p.key)&&!p.key.startsWith('front-wall')&&!p.key.startsWith('side-')&&!p.key.startsWith('window-')){p.position[0]*=mirror;p.rotation[1]*=mirror;}}
  // Record a geometry-level recipe for audits; material colors alone do not count.
  for(const p of b.parts)p.layoutRecipe=recipe;
 }
 return b.parts;
}

export function createStreetProps({kind='lamp'}={}){
 const b=builder();
 if(kind==='lamp'){
  b.box('base',[.35,.15,.35],[0,.075,0],'metal',{solid:true});b.box('pole',[.10,4.4,.10],[0,2.25,0],'metal',{solid:true});b.box('arm',[1.05,.08,.08],[.48,4.42,0],'metal');b.box('light',[.53,.095,.23],[.91,4.35,0],'lamp');
 }else if(kind==='bench'){
  for(let i=0;i<5;i++)b.box(`slat-${i}`,[1.7,.045,.075],[0,.52,(i-2)*.10],'wood',{solid:true});
  for(let i=0;i<3;i++)b.box(`back-${i}`,[1.7,.07,.06],[0,.72+i*.1,.24],'wood',{solid:true});
  for(let side of [-1,1])b.box(`support-${side}`,[.065,.7,.55],[side*.63,.35,.04],'metal',{solid:true});
 }else if(kind==='planter'){
  b.box('container',[1.35,.50,1.35],[0,.25,0],'concrete',{solid:true});b.box('soil',[1.19,.025,1.19],[0,.51,0],'earth');
  for(let i=0;i<7;i++)b.box(`leaf-${i}`,[.28,.30+(i%3)*.14,.28],[Math.sin(i*2.4)*.37,.67,Math.cos(i*2.4)*.37],i%2?'leaves':'flower',{rotation:[0,i,0]});
 }
 return b.parts;
}

export const ROCKET_SPEC=Object.freeze({width:2.8,length:3.2,height:7.2,eye:[0,4.5,0],entry:[1.9,0,.3],front:[0,0,-1]});
export function createRocketParts(){
 const b=builder(),n=12,r=1.27;
 const ext=(key,size,position,material='plaster',extra={})=>b.box(key,size,position,material,{space:'exterior',solid:true,...extra});
 const cab=(key,size,position,material='interior_trim',extra={})=>b.box(key,size,position,material,{space:'cabin',...extra});
 for(let i=0;i<n;i++){
  const a=i*Math.PI*2/n,pos=[Math.sin(a)*r,1.95,Math.cos(a)*r];
  ext(`hull/lower-${i}`,[.70,2.55,.10],pos,'plaster',{rotation:[0,a,0]});
  // Three front panels leave an actual viewing aperture in the cabin.
  if(![5,6,7].includes(i))ext(`hull/cabin-${i}`,[.70,2.13,.10],[pos[0],4.32,pos[2]],'plaster',{rotation:[0,a,0]});
  else{ext(`window/sill-${i}`,[.70,.45,.10],[pos[0],3.51,pos[2]],'concrete',{rotation:[0,a,0]});ext(`window/top-${i}`,[.70,.35,.10],[pos[0],5.26,pos[2]],'concrete',{rotation:[0,a,0]});}
  ext(`engine/bell-${i}`,[.34,.67,.075],[Math.sin(a)*.62,.48,Math.cos(a)*.62],'metal',{rotation:[0,a,0]});
  for(let band=0;band<3;band++)ext(`hull/band-${i}-${band}`,[.73,.055,.13],[pos[0],.76+band*1.22,pos[2]],'metal',{rotation:[0,a,0]});
 }
 ext('floor',[2.18,.13,2.18],[0,3.24,0],'metal',{walkable:true});
 ext('ceiling',[2.20,.10,2.20],[0,5.45,0],'concrete');
 for(let layer=0;layer<6;layer++){const width=1.66-layer*.22;ext(`nose/layer-${layer}`,[width,.27,width],[0,5.63+layer*.245,0],'plaster',{rotation:[0,Math.PI/4,0]});}
 for(let side of [-1,1]){
  ext(`window/pillar-${side}`,[.075,1.72,.11],[side*.85,4.4,-.99],'metal');
  ext(`fin-side-${side}`,[.15,1.65,1.1],[side*1.48,1.48,.15],'vehicle_clay',{rotation:[0,0,side*.30]});
  ext(`fin-rear-${side}`,[.88,1.6,.13],[side*.48,1.4,1.51],'vehicle_clay',{rotation:[.3,0,0]});
  beam(b,`landing/leg-${side}`,[side*.88,1.36,0],[side*1.8,.19,.2],.15,'metal',{space:'exterior',solid:true});
  ext(`landing/foot-${side}`,[.55,.13,.62],[side*1.82,.12,.20],'metal');
 }
 ext('entry/platform',[.64,.14,.78],[1.62,.24,.3],'metal',{walkable:true});
 for(let i=0;i<8;i++)ext(`entry/rung-${i}`,[.12,.04,.63],[1.34,.45+i*.36,.3],'metal');
 cab('dashboard/main',[1.53,.36,.48],[0,3.94,-.78]);
 cab('dashboard/top',[1.62,.075,.55],[0,4.15,-.83]);
 for(let side of [-1,1]){
  cab(`dashboard/display-${side}`,[.57,.27,.022],[side*.34,4.025,-.524],'glass');
  for(let j=0;j<4;j++)cab(`dashboard/button-${side}-${j}`,[.055,.04,.025],[side*.34+(j-1.5)*.11,3.81,-.515],j===0?'signal_red':'lamp');
  cab(`controls/handle-${side}`,[.055,.24,.065],[side*.22,4.08,-.40],'metal',{rotation:[-.18,0,0]});
 }
 cab('controls/yoke',[.48,.04,.045],[0,3.99,-.38],'metal');
 cab('seat/cushion',[.66,.16,.64],[0,3.75,.39],'seat');
 cab('seat/back',[.66,.84,.14],[0,4.13,.73],'seat');
 cab('seat/headrest',[.34,.24,.13],[0,4.68,.75],'seat');
 cab('trim/ceiling',[2.09,.04,2.09],[0,5.36,0],'seat');
 cab('trim/side-console',[.31,.39,.83],[.86,3.78,.09]);
 cab('trim/side-display',[.029,.24,.37],[.69,4.00,.05],'glass');
 cab('trim/cabin-floor',[2.1,.03,2.1],[0,3.325,0],'rubber');
 return b.parts;
}

// Rounded, articulated adult proportions. Six cube-face addresses are preserved
// by a shared low-poly ellipsoid warp; animation moves rigid joints, never vertices.
export const TRAVELER_SPEC=Object.freeze({height:1.775,headHeight:.24,headWidth:.175,shoulderSpan:.50,hipSpan:.31,jointCount:15,partCount:26,front:[0,0,-1]});
export function createTravelerRig(){
 const root='person/traveler',joints=[];
 const joint=(name,parent,offset)=>{const b=builder();const record={key:name==='root'?root:`${root}/${name}`,rig:{rootKey:root,joint:name,parentKey:parent===null?null:parent==='root'?root:`${root}/${parent}`,offset,restRotation:[0,0,0]},parts:b.parts};joints.push(record);return b;};
 const softJoints=new Set(['head','neck','nose','shoulder','elbow','knee','ankle']);
 const rounded=(b,key,size,position,material='clothing',extra={})=>b.box(key,size,position,material,{category:'person',shape:{kind:'ellipsoid',segments:4,...(!softJoints.has(key)?{exponent:3}:{})},...extra});
 const pelvis=joint('root',null,[0,0,0]);
 rounded(pelvis,'pelvis',[.31,.27,.225],[0,.93,0]);
 const spine=joint('spine','root',[0,1.015,0]);
 rounded(spine,'abdomen',[.285,.37,.215],[0,.085,0]);
 rounded(spine,'chest',[.375,.43,.25],[0,.280,0],'clothing',{shape:{kind:'tapered_ellipsoid',segments:4,exponent:3,lowerScale:[.78,.85],upperScale:[1,1]}});
 const head=joint('head','spine',[0,.46,0]);
 rounded(head,'neck',[.095,.150,.102],[0,.040,0],'skin');
 rounded(head,'head',[.175,.24,.205],[0,.18,-.006],'skin');
 rounded(head,'nose',[.030,.046,.023],[0,.155,-.108],'skin');
 for(const [side,label] of [[-1,'left'],[1,'right']]){
  const arm=joint(`upper-arm-${label}`,'spine',[side*.195,.400,0]);
  rounded(arm,'shoulder',[.10,.115,.13],[0,-.005,0]);
  rounded(arm,'upper-arm',[.108,.335,.13],[0,-.1475,0]);
  const forearm=joint(`forearm-${label}`,`upper-arm-${label}`,[0,-.295,0]);
  rounded(forearm,'elbow',[.088,.085,.093],[0,0,0]);
  rounded(forearm,'forearm',[.092,.320,.105],[0,-.1325,-.008]);
  const hand=joint(`hand-${label}`,`forearm-${label}`,[0,-.265,0]);
  rounded(hand,'hand',[.083,.17,.052],[0,-.067,-.012],'skin');
  const thigh=joint(`thigh-${label}`,'root',[side*.095,.925,0]);
  rounded(thigh,'thigh',[.155,.455,.175],[0,-.2125,0]);
  const shin=joint(`shin-${label}`,`thigh-${label}`,[0,-.425,0]);
  rounded(shin,'knee',[.111,.105,.124],[0,0,-.008]);
  rounded(shin,'shin',[.111,.445,.132],[0,-.205,.006]);
  const foot=joint(`foot-${label}`,`shin-${label}`,[0,-.410,0]);
  rounded(foot,'ankle',[.085,.085,.093],[0,.018,0]);
  rounded(foot,'shoe',[.125,.14,.255],[0,-.02,-.068],'rubber');
 }
 return joints;
}
// Flat factory keeps each receiver's joint identity and bone-local coordinates.
export function createTravelerParts(){return createTravelerRig().flatMap(joint=>joint.parts.map(part=>({...part,joint:joint.rig.joint})));}
