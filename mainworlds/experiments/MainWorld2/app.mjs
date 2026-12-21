import * as T from 'three';
import {buildKingdom,ZONES,hillHeight} from './world.mjs';
import {RideableDragon} from './dragon.mjs';
import {WeaponInteractions} from './weapon-interactions.mjs';
import {ProductionTraveler} from '../world-production/runtime.mjs';
import {advanceGait} from '../world-production/traveler-rig.mjs';
import {WorldRecorder} from '../MainWorld/worldsystem/recording/recorder.mjs';
import {KingdomCompactState} from './recording/compact-state.mjs';
import {KingdomRecordingRegistry} from './recording/registry.mjs';
import {WHITE_PROFILE,WHITE_PROFILES} from '../MainWorld/worldsystem/white-profile.mjs';
const $=s=>document.querySelector(s),errors=[],offline=new URL(location.href).searchParams.has('offline');let recorder=null;
function fail(e){const m=e?.message??String(e);errors.push(m);$('#fatal').hidden=false;$('#fatal').textContent='Failed to load world\n'+m;window.mainworld2Error=m;}
addEventListener('error',e=>fail(e.error??e.message));addEventListener('unhandledrejection',e=>fail(e.reason));
let toastTimer;
function toast(s){$('#toast').textContent=s;$('#toast').hidden=false;clearTimeout(toastTimer);toastTimer=setTimeout(()=>$('#toast').hidden=true,4200);}

try{
 const scene=new T.Scene(),renderer=new T.WebGLRenderer({canvas:$('#world'),antialias:true,powerPreference:'high-performance'});
 renderer.setPixelRatio(Math.min(devicePixelRatio,1.5));renderer.outputColorSpace=T.SRGBColorSpace;renderer.toneMapping=T.ACESFilmicToneMapping;renderer.toneMappingExposure=1.05;renderer.shadowMap.enabled=true;renderer.shadowMap.type=T.PCFSoftShadowMap;
 const camera=new T.PerspectiveCamera(68,innerWidth/innerHeight,.075,650);scene.add(camera);
 const hemi=new T.HemisphereLight(0xc7e3ee,0x736248,2.2);scene.add(hemi);
 const sun=new T.DirectionalLight(0xffdeb0,3.1);sun.position.set(-55,95,60);sun.castShadow=true;sun.shadow.mapSize.set(4096,4096);Object.assign(sun.shadow.camera,{left:-125,right:125,top:140,bottom:-140,near:1,far:330});sun.shadow.bias=-.00015;sun.shadow.normalBias=.15;scene.add(sun);sun.target.position.set(0,0,-25);scene.add(sun.target);
 scene.background=new T.Color('#bbd3d8');scene.fog=new T.Fog('#bdcfca',135,360);
 const worldBuilder=buildKingdom(scene);
 let dragon=null,hands=null;
 const world={rules:{worldId:'silverhaven-v2-dragon',style:{whiteProfile:WHITE_PROFILE},traveler:{radius:.26,height:1.76,eyeHeight:1.65,stepHeight:.38,maxSlopeDegrees:48,walkSpeed:4.6,runSpeed:9,jumpSpeed:4.8,defaultPerspective:'first',thirdPersonDistance:4.3},capture:{fov:68}},scene:{zones:ZONES},zones:ZONES,entities:[],parts:[],terrains:[]};
 class KingdomTraveler extends ProductionTraveler{
  environment(snapshot){this.snapshot=snapshot;this.boxes=dragon&&!dragon.mounted?[...worldBuilder.colliders,dragon.collider()]:worldBuilder.colliders;}
  support(point,maxRise=this.rules.stepHeight){let height=super.support(point,maxRise);if(Math.abs(point[0])<=56&&point[2]>=145.5&&point[2]<=269){const h=hillHeight(point[0],point[2]);if(h<=point[1]+maxRise+1e-6)height=Math.max(height,h);}return height;}
  look(dx,dy){if(hands?.busy)return;if(dragon?.mounted)dragon.look(dx,dy);else super.look(dx,dy);}
  teleport(key,snapshot){this.flying=false;return super.teleport(key,snapshot);}
  export(){return {...super.export(),flying:Boolean(this.flying)};}
  step(input,dt,snapshot){
   if(input.vertical>0)this.flying=true;
   if(!this.flying)return super.step(input,dt,snapshot);
   this.environment(snapshot);this.jumpHeight=this.jumpVelocity=0;
   const previous=[...this.position],f=input.forward??0,s=input.side??0,len=Math.max(1,Math.hypot(f,s)),speed=input.run?15:8;
   const dx=(Math.cos(this.yaw)*s-Math.sin(this.yaw)*f)*speed*dt/len,dz=(-Math.sin(this.yaw)*s-Math.cos(this.yaw)*f)*speed*dt/len,dy=(input.vertical??0)*6*dt;
   const steps=Math.max(1,Math.ceil(Math.hypot(dx,dy,dz)/.1));
   for(let i=0;i<steps;i++)for(const axis of [0,2,1]){
    const candidate=[...this.position];candidate[axis]+=[dx,dy,dz][axis]/steps;
    if(Math.abs(candidate[0])>118||candidate[2]<-153||candidate[2]>330||candidate[1]>140)continue;
    const floor=this.support(candidate,0);
    if(axis===1&&dy<0&&Number.isFinite(floor)&&candidate[1]<=floor+.12){candidate[1]=floor;this.flying=false;}
    if(candidate[1]<.02&&!Number.isFinite(floor))continue;
    if(!this.blocked(candidate))this.position=candidate;
   }
   this.distance+=Math.hypot(this.position[0]-previous[0],this.position[2]-previous[2]);
   advanceGait(this.gait,this.position.map((x,i)=>x-previous[i]),dt,this.yaw,false,this.rules.walkSpeed);
  }
 }
 let time=0,playing=true,entered=false,overview=false,theme='semantic',last=null,dragging=null,activeLandmark=null,equipped=null,hasWeapons=false,actionTime=-10,magicAwake=false,altarLit=false,lastInteraction=null;
 const actor=new KingdomTraveler(world),snapshot=()=>({seconds:time,entities:[],visiblePartKeys:[]});actor.teleport('town',snapshot());actor.position=[0,0,47];actor.yaw=.08;actor.pitch=.04;
 const pressed=new Set(),visited=new Set(),orbit={azimuth:.52,elevation:.34,radius:169};
 const waterMaterial=new T.ShaderMaterial({uniforms:{clock:{value:0},white:{value:0}},vertexShader:`varying vec2 uv0; varying vec3 pos; uniform float clock;void main(){uv0=uv;vec3 p=position;p.z+=.025*sin(p.y*1.8+clock*.8)+.015*cos(p.x*4.+clock);pos=p;gl_Position=projectionMatrix*modelViewMatrix*vec4(p,1.);}`,fragmentShader:`varying vec2 uv0; varying vec3 pos;uniform float clock;uniform float white;void main(){float wave=sin(pos.y*5.+pos.x*3.+clock)*sin(pos.x*8.-pos.y*3.+clock*.7);float shimmer=pow(max(0.,wave),16.);vec3 c=mix(vec3(.18,.43,.47),vec3(.36,.64,.64),.35+.15*sin(pos.y*.07));c+=shimmer*.22;gl_FragColor=vec4(mix(c,vec3(.79),white),1.);}`});
 const water=new T.Mesh(new T.PlaneGeometry(16,285,16,180),waterMaterial);water.name='river/water';water.rotation.x=-Math.PI/2;water.position.set(-34,-1.1,-15);scene.add(water);
 const outerWater=new T.Mesh(new T.PlaneGeometry(240,18,180,16),waterMaterial);outerWater.name='outlands/river-water';outerWater.rotation.x=-Math.PI/2;outerWater.position.set(0,-1.1,136.5);scene.add(outerWater);
 const waterMeshes=[water,outerWater],waterBases=waterMeshes.map(m=>m.geometry.attributes.position.array.slice()),whiteWater=new T.MeshStandardMaterial({color:WHITE_PROFILE.albedo,roughness:.85});
 function updateWater(){for(const [j,m] of waterMeshes.entries()){if(theme!=='white')continue;const attr=m.geometry.attributes.position,base=waterBases[j];for(let i=0;i<base.length;i+=3)attr.array[i+2]=base[i+2]+.025*Math.sin(base[i+1]*1.8+time*.8)+.015*Math.cos(base[i]*4+time);attr.needsUpdate=true;m.geometry.computeVertexNormals();}}
 const caveLight=new T.PointLight(0x99d8e2,85,42,2);caveLight.position.set(-9,33,203);scene.add(caveLight);
 const caveWarm=new T.PointLight(0xf3bc72,55,32,2);caveWarm.position.set(7,30,217);scene.add(caveWarm);
 function groundAt(x,z){actor.environment(snapshot());return actor.support([x,200,z],Infinity);}
 dragon=new RideableDragon(scene,{actor,groundAt,colliders:worldBuilder.colliders,notify:toast});dragon.step({},0,time);
 function stepWorld(input,dt){if(hands?.busy){hands.update(dt);dragon.step({},dt,time);return;}if(dragon.mounted)dragon.step(input,dt,time);else{actor.step(input,dt,snapshot());dragon.step({},dt,time);}hands?.update(dt,{mounted:dragon.mounted});}
 // The simple torso is third-person only; hands and arms reuse MainWorld model assets.
 const avatar=new T.Group();const body=new T.Mesh(new T.CylinderGeometry(.22,.30,.72,8),new T.MeshStandardMaterial({color:0x355965}));body.position.y=1.03;avatar.add(body);
 const head=new T.Mesh(new T.SphereGeometry(.18,12,8),new T.MeshStandardMaterial({color:0xcaa77f}));head.position.y=1.63;avatar.add(head);
 const limbs=[];for(const side of [-1,1]){const leg=new T.Mesh(new T.BoxGeometry(.16,.75,.2),new T.MeshStandardMaterial({color:0x3c352e}));leg.position.set(side*.12,.4,0);avatar.add(leg);limbs.push(leg);const arm=new T.Mesh(new T.BoxGeometry(.14,.68,.16),body.material);arm.position.set(side*.30,1.06,0);avatar.add(arm);limbs.push(arm);}scene.add(avatar);
 hands=new WeaponInteractions(scene,worldBuilder,{actor,notify:toast,onExtract:()=>{equipped='sword';updateHud();}});
 await hands.initialize();
 const spell=new T.Group();spell.visible=false;scene.add(spell);
 const magicMat=new T.MeshBasicMaterial({color:0x9ff6ff,transparent:true,opacity:.8});for(let i=0;i<3;i++){const r=new T.Mesh(new T.TorusGeometry(.7+i*.25,.016,5,48),magicMat);r.rotation.set(i*.5,i*.8,0);spell.add(r);}
 const magicLight=new T.PointLight(0x80dfff,0,22,2);magicLight.position.set(58,4,38);scene.add(magicLight);
 const altarLight=new T.PointLight(0x96d7ff,0,35,2);altarLight.position.set(48,9,-35);scene.add(altarLight);
 const labels={sword:'Silverhaven Longsword',spear:'Bridgeguard Spear',staff:'Starlight Staff'};
 const avatarMaterials=new Map();avatar.traverse(o=>{if(o.isMesh)avatarMaterials.set(o.material,o.material.color.clone());});
 const materialOriginals=new Map([...worldBuilder.materials.values()].map(m=>[m,{color:m.color.clone(),map:m.map,emissive:m.emissive.clone(),intensity:m.emissiveIntensity}]));
 function equip(type){recorder?.note('equip',{type});if(hands.busy)return;if(type&&!hasWeapons&&!(type==='sword'&&hands.owned)){toast('Draw the Sword in the Stone first, or press E at the Bladeforge Market weapon rack to claim gear.');return;}if(hands.equip(type)){equipped=type;updateHud();}}
 function nearest(){if(dragon.mounted)return {key:'dragon',kind:'dragon',label:dragon.grounded?'Dragon landed · E Dismount':'Riding dragon · K Descend, E Dismount after landing'};if(dragon.nearby())return {key:'dragon',kind:'dragon',label:'Elder Dragon of Silverhaven · E Mount'};if(hands.busy)return {key:'stone-sword',kind:'stone-sword',label:'Gripping hilt · Drawing the sword'};if(hands.nearby())return {key:'stone-sword',kind:'stone-sword',label:'Sword in the Stone · E Grasp hilt and draw'};const aimed=hands.aimTarget(worldBuilder.landmarks);if(aimed)return aimed;let best=null;for(const target of worldBuilder.landmarks){const d=Math.hypot(actor.position[0]-target.point[0],actor.position[2]-target.point[2]);if(d<3.3&&Math.abs(actor.position[1]-target.point[1])<2&&(!best||d<best.distance))best={...target,distance:d};}return best;}
 function interact(){recorder?.note('interact',{target:nearest()?.key??null});if(hands.busy)return;if(dragon.mounted||dragon.nearby()){dragon.interact();lastInteraction={key:'dragon',kind:'dragon',time};updateHud();render();return;}const item=nearest();if(!item)return;lastInteraction={key:item.key,kind:item.kind,time};
  if(item.kind==='stone-sword'){if(hands.start())equipped=null;updateHud();return;}
  if(item.kind==='sword-runes'){hands.pulse=2.5;toast('The blade awakens the oath runes on the plinth.');}
  if(item.kind==='weapons'){hasWeapons=true;equip('sword');toast('Claimed Longsword, Spear, and Staff. Press 1 / 2 / 3 to switch, Left Click to use.');}
  if(item.kind==='lore')toast(item.text);
  if(item.kind==='magic'){magicAwake=!magicAwake;magicLight.intensity=theme!=='white'&&magicAwake?140:0;toast(magicAwake?'Starlight awakens; the courtyard crystals answer your call.':'The crystals return to stillness.');}
  if(item.kind==='altar'){altarLit=!altarLit;altarLight.intensity=theme!=='white'&&altarLit?230:0;toast(altarLit?'Beneath the starry dome, blue candlelight illuminates the altar.':'The starlight on the altar fades.');}
  if(item.kind==='dummy'){if(!equipped)toast('Claim weapons from the Armory rack first.');else{action();toast('Practice strike · '+labels[equipped]);}}
  updateHud();
 }
 function action(){recorder?.note('weapon-use',{type:equipped});if(!entered||overview||!equipped||hands.busy||dragon.mounted)return;if(equipped==='sword')hands.point(true);actionTime=time;if(equipped==='staff'){spell.visible=true;const dir=new T.Vector3();camera.getWorldDirection(dir);spell.position.copy(camera.position).addScaledVector(dir,3);spell.quaternion.copy(camera.quaternion);}}
 function setTheme(value){if(recorder?.active&&value!=='white')return state();theme=value;const white=theme==='white';for(const [m,old] of materialOriginals){m.color.copy(white?new T.Color(WHITE_PROFILE.albedo):old.color);m.map=white?null:old.map;m.emissive.copy(white?new T.Color(0):old.emissive);m.emissiveIntensity=white?0:old.intensity;m.needsUpdate=true;}
  for(const [m,color] of avatarMaterials)m.color.copy(white?new T.Color(WHITE_PROFILE.albedo):color);magicLight.intensity=white?0:magicAwake?140:0;altarLight.intensity=!white&&altarLit?230:0;magicMat.color.set(white?WHITE_PROFILE.albedo:0x9ff6ff);
  for(const [i,m] of waterMeshes.entries()){m.material=white?whiteWater:waterMaterial;if(!white){m.geometry.attributes.position.array.set(waterBases[i]);m.geometry.attributes.position.needsUpdate=true;}}
  dragon.setWhite(white);hands.setWhite(white);caveLight.intensity=white?0:85;caveWarm.intensity=white?0:55;
  renderer.toneMappingExposure=white?WHITE_PROFILE.exposure:1.05;renderer.shadowMap.enabled=!white;hemi.color.set(white?WHITE_PROFILE.hemisphere.sky:0xc7e3ee);hemi.groundColor.set(white?WHITE_PROFILE.hemisphere.ground:0x736248);hemi.intensity=white?2:2.2;sun.color.set(white?0xffffff:0xffdeb0);sun.intensity=white?2.1:3.1;sun.position.set(...(white?[-3,7,4]:[-55,95,60]));sun.target.position.set(...(white?[0,0,0]:[0,0,-25]));scene.background.set(white?WHITE_PROFILE.background:'#bbd3d8');scene.fog=white?new T.Fog(WHITE_PROFILE.background,38,100):new T.Fog('#bdcfca',135,360);waterMaterial.uniforms.white.value=white?1:0;$('#material').textContent=white?'White Model':'Semantic Material';render();return state();
 }
 function go(key){recorder?.note('teleport',{zone:key});if(hands.busy){toast('Map travel is available once the sword is drawn.');return state();}hands.point(false);if(dragon.mounted){toast('Land the dragon and press E to dismount before using map fast travel.');return state();}const zone=actor.teleport(key,snapshot());if(zone.pitch!==undefined)actor.pitch=zone.pitch;overview=false;entered=true;document.body.classList.add('entered');document.body.classList.remove('overview');$('#welcome').hidden=true;$('#atlas').close();pressed.clear();updateHud();render();return state();}
 function setOverview(value){if(hands.busy)return;hands.point(false);overview=value;document.body.classList.toggle('overview',value);$('#atlas').close();pressed.clear();if(overview&&document.pointerLockElement)document.exitPointerLock();updateHud();render();}
 function start(){entered=true;document.body.classList.add('entered');$('#welcome').hidden=true;overview=false;document.body.classList.remove('overview');updateHud();render();lock();}
 function lock(){try{const p=$('#world').requestPointerLock?.();p?.catch(()=>toast('Hold and drag on the canvas to look around.'));}catch{}}
 function drawMap(canvas){const g=canvas.getContext('2d'),w=canvas.width,h=canvas.height,s=Math.min(w/225,h/450),ox=w*.43,oy=h*.49;const p=(x,z)=>[ox+x*s,oy+(z-62)*s];g.clearRect(0,0,w,h);g.fillStyle='#253a32';g.fillRect(0,0,w,h);
  g.fillStyle='#52704b';g.beginPath();g.ellipse(...p(0,207),52*s,58*s,0,0,Math.PI*2);g.fill();g.fillStyle='#172e2a';g.beginPath();g.ellipse(...p(0,213),18*s,20*s,0,0,Math.PI*2);g.fill();
  g.fillStyle='#48808a';g.fillRect(0,p(0,127.5)[1],w,18*s);g.strokeStyle='#a8a07c';g.lineWidth=Math.max(2,s*6);g.beginPath();g.moveTo(...p(0,85));g.lineTo(...p(0,197));g.stroke();g.strokeStyle='#b5ae91';g.lineWidth=3;g.beginPath();g.moveTo(...p(-103,110));g.lineTo(...p(-5.5,110));g.moveTo(...p(5.5,110));g.lineTo(...p(103,110));g.stroke();
  g.fillStyle='#48808a';g.fillRect(...p(-42,-150),16*s,277.5*s);g.strokeStyle='#9b956d';g.lineWidth=Math.max(2,s*7);g.beginPath();g.moveTo(...p(0,84));g.lineTo(...p(0,-80));g.moveTo(...p(-50,48));g.lineTo(...p(77,48));g.moveTo(...p(-48,-40));g.lineTo(...p(-23,-40));g.moveTo(...p(0,8));g.lineTo(...p(48,8));g.stroke();
  g.fillStyle='#967955';for(const part of worldBuilder.parts){if(part.key.endsWith('/body')&&part.key.includes('house')){const a=p(part.matrix[12],part.matrix[14]);g.fillRect(a[0]-4*s,a[1]-4*s,8*s,8*s);}}
  g.strokeStyle='#d4c493';g.lineWidth=1.5;g.strokeRect(...p(-26,-121),52*s,47*s);g.strokeRect(...p(36,-50),24*s,48*s);g.beginPath();g.arc(...p(58,38),7*s,0,Math.PI*2);g.stroke();
  for(const zone of ZONES){const a=p(zone.spawn[0],zone.spawn[2]);g.fillStyle='#e8d099';g.beginPath();g.arc(...a,canvas.id==='map'?4:2.5,0,Math.PI*2);g.fill();if(canvas.id==='map'){g.font='15px serif';g.fillText(zone.name,a[0]+8,a[1]-7);}}
  const a=p(actor.position[0],actor.position[2]);g.save();g.translate(...a);g.rotate(-actor.yaw);g.fillStyle='#d9ffff';g.beginPath();g.moveTo(0,-8);g.lineTo(-5,5);g.lineTo(0,2);g.lineTo(5,5);g.closePath();g.fill();g.restore();g.fillStyle='#c5b27b';g.font='11px serif';g.fillText('N ↑',12,20);
 }
 function updateHud(){const zone=ZONES.reduce((best,z)=>Math.hypot(actor.position[0]-z.spawn[0],actor.position[2]-z.spawn[2])<Math.hypot(actor.position[0]-best.spawn[0],actor.position[2]-best.spawn[2])?z:best,ZONES[0]);visited.add(zone.key);$('#place').textContent=zone.name;$('#description').textContent=zone.subtitle;$('#coordinates').textContent=`X ${actor.position[0].toFixed(1)} · Y ${actor.position[1].toFixed(1)} · Z ${actor.position[2].toFixed(1)}  ${actor.flying?'Flying':actor.perspective==='first'?'First Person':'Third Person'}`;const degrees=((actor.yaw*-180/Math.PI)%360+360)%360;$('#compass').textContent=['N','NE','E','SE','S','SW','W','NW'][Math.round(degrees/45)%8]+' · '+Math.round(degrees)+'°';
  activeLandmark=nearest();$('#interaction').hidden=!entered||overview||!activeLandmark||$('#atlas').open||(dragon.mounted&&!dragon.grounded);if(activeLandmark)$('#interaction span').textContent=activeLandmark.label;$('#inventory').hidden=!entered||overview;$('#reticle').hidden=!entered||overview;$('#overview-bar').hidden=!overview;$('#minimap-open').hidden=overview;drawMap($('#minimap'));if($('#atlas').open)drawMap($('#map'));
  $('#equipment').textContent=dragon.mounted?`Elder Dragon · ${dragon.grounded?'Landed':'Flying'}`:equipped?labels[equipped]:'Empty-Handed';if(equipped==='sword'&&hands.owned)$('#equipment').textContent='Oath Sword';$('#inventory small').innerHTML=dragon.mounted?'W / S Forward/Back · A / D Turn<br>J Ascend / K Descend · Shift Boost<br>Scroll Distance · V Switch View<br>E Dismount after landing':equipped==='sword'?'Hold Left Click Aim · Release Lower<br>F Toggle Raise · E Interact with aimed target<br>1 Sword · 2 Spear · 3 Staff · Q Stow':'1 Sword · 2 Spear · 3 Staff · Q Stow<br>Left Click Use · Open map for Sword in Stone';
 }
 function render(capturedPose=null){
  if(capturedPose){camera.position.fromArray(capturedPose.position);camera.quaternion.fromArray(capturedPose.quaternion);camera.fov=capturedPose.fov;camera.near=capturedPose.near;camera.far=capturedPose.far;camera.updateProjectionMatrix();camera.updateMatrixWorld(true);waterMaterial.uniforms.clock.value=time;updateWater();renderer.render(scene,camera);return;}

  if(!entered||overview){const r=orbit.radius,c=Math.cos(orbit.elevation);camera.position.set(Math.sin(orbit.azimuth)*r*c-6,Math.sin(orbit.elevation)*r,Math.cos(orbit.azimuth)*r*c-22);camera.lookAt(-6,8,-22);camera.fov=49;camera.far=750;if(theme==='white'&&scene.fog){scene.fog.near=180;scene.fog.far=420;}}
  else{const pose=dragon.mounted?dragon.camera():actor.camera();camera.position.fromArray(pose.position);camera.lookAt(...pose.target);camera.fov=pose.fov??68;camera.far=650;if(theme==='white'&&scene.fog){scene.fog.near=38;scene.fog.far=100;}}
  camera.updateProjectionMatrix();camera.updateMatrixWorld(true);waterMaterial.uniforms.clock.value=time;
  avatar.position.fromArray(actor.position);avatar.rotation.y=dragon.mounted?dragon.yaw:actor.yaw;avatar.visible=entered&&!overview&&actor.perspective==='third';limbs.forEach((o,i)=>o.rotation.x=dragon.mounted?(i%2===0?-1.2:-.8):Math.sin(actor.gait.phase+(i<2?0:Math.PI))*.4*actor.gait.weight);
  hands.update(0,{visible:entered&&!overview,mounted:dragon.mounted});limbs[1].visible=limbs[3].visible=dragon.mounted;const t=time-actionTime;
  if(spell.visible){spell.rotation.z=time;const size=1+Math.max(0,t)*2;spell.scale.setScalar(size);magicMat.opacity=Math.max(0,.8-t);if(t>.8)spell.visible=false;}
  updateWater();renderer.render(scene,camera);scene.updateMatrixWorld(true);
 }
 function advance(input={},duration=1){for(let remaining=duration;remaining>1e-8;){const dt=Math.min(remaining,1/60);time+=dt;stepWorld(input,dt);input={...input,jump:false};remaining-=dt;}updateHud();render();return state();}
 function state(){return {ready:true,worldId:'silverhaven-v2-dragon',entered,overview,theme,time,traveler:actor.export(),dragon:dragon.state(),equipment:equipped,hasWeapons,recording:recorder?.state(),hands:hands.state(),magicAwake,altarLit,visited:[...visited],lastInteraction,nearby:nearest()?.key??null,errors:[...errors],camera:{position:camera.position.toArray(),fov:camera.fov},geometry:{parts:worldBuilder.parts.length,dragonParts:dragon.parts.length,drawCalls:renderer.info.render.calls,triangles:renderer.info.render.triangles,...worldBuilder.counts}};}
 $('#start').onclick=start;$('#tour').onclick=()=>{entered=true;$('#welcome').hidden=true;document.body.classList.add('entered');setOverview(true);};$('#material').onclick=()=>setTheme(theme==='white'?'semantic':'white');
 function openMap(){if(hands.busy){toast('Map is available once the sword is drawn.');return;}hands.point(false);if(document.pointerLockElement)document.exitPointerLock();pressed.clear();$('#atlas').showModal();drawMap($('#map'));updateHud();}
 $('#map-open').onclick=openMap;$('#minimap-open').onclick=openMap;$('#map-close').onclick=()=>{$('#atlas').close();updateHud();};$('#return').onclick=()=>setOverview(false);
 for(const zone of ZONES){const button=document.createElement('button');button.dataset.zone=zone.key;button.innerHTML=`<strong>${zone.name} ↗</strong><small>${zone.subtitle}</small>`;button.onclick=()=>go(zone.key);$('#destinations').append(button);}const bird=document.createElement('button');bird.textContent='↗ Aerial Overview';bird.onclick=()=>{entered=true;$('#welcome').hidden=true;document.body.classList.add('entered');setOverview(true);};$('#destinations').append(bird);
 addEventListener('keydown',e=>{if(e.code==='KeyP'&&!e.ctrlKey&&!e.metaKey&&!e.altKey&&!['INPUT','TEXTAREA','SELECT'].includes(e.target.tagName)&&!e.target.isContentEditable){e.preventDefault();if(!e.repeat)toggleRecording();return;}if(['Space','KeyW','KeyA','KeyS','KeyD','KeyJ','KeyK'].includes(e.code)&&!$('#atlas').open)e.preventDefault();if(e.repeat)return;if(e.code==='KeyM'){if($('#atlas').open)$('#atlas').close();else openMap();return;}if($('#atlas').open)return;pressed.add(e.code);if(!entered||overview)return;if(e.code==='KeyE')interact();if(e.code==='KeyF')hands.point(!hands.pointing);if(e.code==='KeyV'&&!hands.busy)actor.setPerspective(actor.perspective==='first'?'third':'first');if(e.code==='Digit1')equip('sword');if(e.code==='Digit2')equip('spear');if(e.code==='Digit3')equip('staff');if(e.code==='KeyQ'&&(hasWeapons||hands.owned))equip(null);updateHud();});
 addEventListener('keyup',e=>pressed.delete(e.code));addEventListener('blur',()=>{pressed.clear();hands.point(false);});document.addEventListener('visibilitychange',()=>{pressed.clear();hands.point(false);last=null;});
 $('#world').addEventListener('pointerdown',e=>{if(!entered)return;if(overview){dragging={x:e.clientX,y:e.clientY};$('#world').setPointerCapture(e.pointerId);return;}if(document.pointerLockElement){if(e.button===0)action();}else{dragging={x:e.clientX,y:e.clientY};if(e.pointerType==='mouse')lock();}});
 addEventListener('pointerup',()=>{dragging=null;hands.point(false);});addEventListener('pointercancel',()=>hands.point(false));document.addEventListener('pointerlockchange',()=>{if(!document.pointerLockElement)hands.point(false);});addEventListener('pointermove',e=>{if(document.pointerLockElement===renderer.domElement&&entered&&!overview){actor.look(e.movementX,e.movementY);}else if(dragging){const dx=e.clientX-dragging.x,dy=e.clientY-dragging.y;dragging={x:e.clientX,y:e.clientY};if(overview){orbit.azimuth-=dx*.006;orbit.elevation=T.MathUtils.clamp(orbit.elevation+dy*.005,.16,1.25);}else actor.look(dx,dy);}});
 $('#world').addEventListener('wheel',e=>{if(overview){e.preventDefault();orbit.radius=T.MathUtils.clamp(orbit.radius+e.deltaY*.12,70,330);}else if(dragon.mounted){e.preventDefault();dragon.cameraDistance=T.MathUtils.clamp(dragon.cameraDistance+e.deltaY*.035,26,60);}},{passive:false});
 function resize(){renderer.setSize(innerWidth,innerHeight,false);camera.aspect=innerWidth/innerHeight;camera.updateProjectionMatrix();render();}addEventListener('resize',resize);setTheme(new URLSearchParams(location.search).get('theme')==='semantic'?'semantic':'white');resize();updateHud();
 let hudTimer=0;function frame(now){const dt=last===null?0:Math.min(.05,(now-last)/1000);last=now;if(playing){time+=dt;if(entered&&!overview&&!$('#atlas').open){stepWorld({forward:Number(pressed.has('KeyW'))-Number(pressed.has('KeyS')),side:Number(pressed.has('KeyD'))-Number(pressed.has('KeyA')),vertical:Number(pressed.has('KeyJ'))-Number(pressed.has('KeyK')),run:pressed.has('ShiftLeft')||pressed.has('ShiftRight'),jump:pressed.has('Space')},dt);pressed.delete('Space');}else if(!dragon.mounted)dragon.step({},dt,time);if(!entered)orbit.azimuth+=dt*.006;}render();if(recorder?.due(now))recorder.capture({keys:[...pressed]},now);hudTimer+=dt;if(hudTimer>.15){updateHud();hudTimer=0;}requestAnimationFrame(frame);}if(!offline)requestAnimationFrame(frame);
 window.mainworld2={state,toggleRecording,getRecorder:()=>recorder,advance,go,interact,equip,pointSword:value=>hands.point(value),setTheme,setOverview,setPlaying:value=>playing=value,manifest:()=>({...worldBuilder.manifest(),worldId:'silverhaven-v2-dragon',dragon:{parts:dragon.initialManifest,rig:'articulated wings, limbs, head; fixed bareback rider transform',state:dragon.state()}}),inspectPose:(position,yaw=0,pitch=0)=>{if(hands.busy)throw Error('Finish extracting the sword before setting traveler pose');if(dragon.mounted)throw Error('Dismount before setting traveler pose');actor.position=[...position];actor.yaw=yaw;actor.pitch=pitch;actor.jumpHeight=actor.jumpVelocity=0;actor.flying=false;actor.environment(snapshot());updateHud();render();return state();},collision:()=>actor.blocked(actor.position),setOrbit:value=>{Object.assign(orbit,value);render();},render};
 const runtime={world,scene,camera,actor,dragon,hands,worldBuilder,waterMeshes,CompactState:KingdomCompactState,
  objects:[avatar,...limbs,spell],describe:input=>({time,overview,profile:WHITE_PROFILE,input}),
  sceneState:()=>({entered,equipped,hasWeapons,magicAwake,altarLit,actionTime,lastInteraction,spellOpacity:magicMat.opacity,magicIntensity:magicLight.intensity,altarIntensity:altarLight.intensity}),
  restoreScene:s=>{time=s.time;overview=s.overview;entered=s.scene.entered;equipped=s.scene.equipped;hasWeapons=s.scene.hasWeapons;magicAwake=s.scene.magicAwake;altarLit=s.scene.altarLit??s.scene.altarIntensity>0;actionTime=s.scene.actionTime;lastInteraction=s.scene.lastInteraction;magicMat.opacity=s.scene.spellOpacity;magicLight.intensity=0;altarLight.intensity=0;}
 };
 function recordingChanged(s){
  $('#record-toggle').disabled=s.busy;$('#record-toggle').textContent=s.active?'■ P · Stop':s.busy?'Saving…':'● P · Record';
  $('#record-status').hidden=!s.id&&!s.error&&!s.busy&&!s.active;
  const elapsed=Math.floor(s.seconds),clock=String(Math.floor(elapsed/60)).padStart(2,'0')+':'+String(elapsed%60).padStart(2,'0'),row=s.result?.renders?.find(r=>r.id===s.result.autoRenderId);
  const label=row?({queued:'Trajectory saved · Video & depth queued',preparing:'Trajectory saved · Rendering video, depth & reprojection',complete:'Video, depth & reprojection ready',failed:'Trajectory saved · Render failed, retry on results page'}[row.state]??''):'';
  $('#record-message').textContent=s.error?'Save error: '+s.error:s.active?'● Recording '+clock+' · '+s.frames+' samples':s.busy?'Saving full trajectory…':label;
  $('#record-recover').hidden=!s.error;if(s.result?.id){$('#record-files').hidden=false;$('#record-files').href=new URL(s.result.url,new URL('../MainWorld/worldsystem/',import.meta.url)).href;}
 }
 recorder=new WorldRecorder(runtime,{prepare:async()=>{entered=true;overview=false;$('#welcome').hidden=true;$('#atlas').close();document.body.classList.add('entered','recording');document.body.classList.remove('overview');setTheme('white');$('#material').disabled=true;render();},restore:()=>{document.body.classList.remove('recording');$('#material').disabled=false;},change:recordingChanged});
 async function toggleRecording(){if(offline)return;try{if(recorder.busy){if(recorder.active)recorder.stopRequested=true;return;}if(recorder.active)await recorder.stop();else{await recorder.start();last=null;if(recorder.active)toast('Recording started · Press P again to stop and auto-generate white-model video, depth, and reprojection');}}catch(e){toast(e.message);}}
 $('#record-toggle').onclick=toggleRecording;$('#record-recover').onclick=()=>recorder.recover().catch(e=>toast(e.message));
 if(!offline)recorder.pendingSessions().then(rows=>{if(rows.length){$('#record-status').hidden=false;$('#record-message').textContent='Unsaved recording pending recovery';$('#record-recover').hidden=false;}}).catch(()=>{});
 addEventListener('beforeunload',e=>{if(recorder.active||recorder.pending||recorder.busy){e.preventDefault();e.returnValue='';}});
 if(offline){playing=false;let compact,registry;window.mainworld2.offline={ready:true,initialize(catalog,settings){
   compact=new KingdomCompactState(runtime);if(JSON.stringify(catalog)!==JSON.stringify(compact.catalog))throw Error('Recorded catalog differs from frozen MainWorld2');
   setTheme('white');const base=WHITE_PROFILES[settings.profile]??WHITE_PROFILE,profile={...base,exposure:settings.exposure,hemisphere:{...base.hemisphere,intensity:settings.hemisphereIntensity},sun:{...base.sun,intensity:settings.sunIntensity}};
   renderer.toneMappingExposure=profile.exposure;hemi.intensity=profile.hemisphere.intensity;hemi.color.set(profile.hemisphere.sky);hemi.groundColor.set(profile.hemisphere.ground);sun.intensity=profile.sun.intensity;sun.color.set(profile.sun.color);scene.userData.whiteProfile=profile;
   registry=new KingdomRecordingRegistry({...runtime,profile});return {geometry:registry.manifest,world:{...world,rules:{...world.rules,style:{whiteProfile:profile}}}};
  },expand(sample){compact.apply(sample);render(sample.pose);return registry.sample(sample);}};}

}catch(e){fail(e);}
