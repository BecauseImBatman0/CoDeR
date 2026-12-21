import * as THREE from 'three';
import {loadWorld} from './engine.mjs';
const $=id=>document.getElementById(id);
try {
 const response=await fetch('./manifest.json');if(!response.ok)throw new Error('Module manifest has not been generated yet');
 let manifest=await response.json();const world=await loadWorld(manifest);window.world=world;window.__WORLD_READY__=false;
 const storageKey=()=> 'delm-world:'+manifest.run_id+(manifest.growth?':v'+manifest.growth.revision:'');
 const scene=new THREE.Scene();scene.background=new THREE.Color('#dce7ed');const viewFog=new THREE.Fog('#dce7ed',180,520);scene.fog=viewFog;
 const renderer=new THREE.WebGLRenderer({antialias:true});renderer.setSize(innerWidth,innerHeight);renderer.setPixelRatio(Math.min(devicePixelRatio,2));renderer.shadowMap.enabled=true;renderer.shadowMap.type=THREE.PCFSoftShadowMap;renderer.toneMapping=THREE.ACESFilmicToneMapping;renderer.toneMappingExposure=1.18;document.body.prepend(renderer.domElement);
 const camera=new THREE.PerspectiveCamera(68,innerWidth/innerHeight,.1,1200);camera.rotation.order='YXZ';
 scene.add(new THREE.HemisphereLight(0xe9f2ff,0x8d9284,2.3));const sun=new THREE.DirectionalLight(0xfff3dc,2.6);sun.position.set(60,110,45);sun.castShadow=true;sun.shadow.camera.left=-130;sun.shadow.camera.right=130;sun.shadow.camera.top=130;sun.shadow.camera.bottom=-130;sun.shadow.mapSize.set(2048,2048);scene.add(sun);
 const geometries={box:new THREE.BoxGeometry(1,1,1),sphere:new THREE.SphereGeometry(.5,20,12),cylinder:new THREE.CylinderGeometry(.5,.5,1,20),cone:new THREE.ConeGeometry(.5,1,20),plane:new THREE.BoxGeometry(1,1,1),torus:new THREE.TorusGeometry(.35,.15,10,24)};
 const meshes=new Map(),keys=new Set();let active=0,overview=true,flying=false,semantic=false,previous=null,saved=null,savedView=null,lastInspector=null;
 let sceneControlsEnabled=false,controls=[],presentationSignature='';
 const controlKeys=new Set(),pointerControls=new Map(),buttonKeys=new Set();
 const clearInput=()=>{keys.clear();controlKeys.clear();pointerControls.clear();buttonKeys.clear();};
 const metadata=kind=>Object.entries(world.metadata).find(([key])=>key.endsWith('.'+kind))?.[1];
 const runControl=(control,dt)=>{try{world.command(control.owner,control.command,control.hold?{...control.args,dt}:{...control.args});}catch(error){clearInput();$('error').textContent=error.stack||error.message;}};
 const syncPresentation=()=>{
  const entries=Object.entries(world.metadata).filter(([key])=>/\.(controls|scene|view)$/.test(key)),signature=JSON.stringify(entries);
  if(signature===presentationSignature)return;presentationSignature=signature;clearInput();world.validatePresentation?.();
  const description=metadata('scene');$('scene-title').textContent=description?.title||'Executable Shared World';
  document.title=description?.title?description.title+' · Logical Spaces':'DeLM · Logical Spaces';
  $('scene-description').textContent=description?.description||'';$('scene-description').hidden=!description?.description;
  controls=entries.filter(([key])=>key.endsWith('.controls')).flatMap(([key,list])=>list.map(c=>({...c,owner:key.slice(0,-9),uid:key.slice(0,-9)+'/'+c.id})));
  $('scene-controls').hidden=!controls.length;$('scene-control-buttons').replaceChildren();
  for(const control of controls){const button=document.createElement('button');button.type='button';button.dataset.control=control.uid;
   button.textContent=control.label+(control.key?' ['+control.key+']':'')+(control.hold?' · Hold':'');
   if(control.hold){
    button.addEventListener('pointerdown',e=>{if(e.button!==0)return;e.preventDefault();button.focus();button.setPointerCapture?.(e.pointerId);pointerControls.set(e.pointerId,control.uid);});
    for(const type of ['pointerup','pointercancel','lostpointercapture'])button.addEventListener(type,e=>pointerControls.delete(e.pointerId));
    button.addEventListener('keydown',e=>{if(['Space','Enter'].includes(e.code)){e.preventDefault();e.stopPropagation();buttonKeys.add(control.uid);}});
    button.addEventListener('keyup',e=>{if(['Space','Enter'].includes(e.code)){e.preventDefault();e.stopPropagation();buttonKeys.delete(control.uid);}});
    button.addEventListener('blur',()=>buttonKeys.delete(control.uid));
   }else button.onclick=()=>runControl(control);
   $('scene-control-buttons').append(button);
  }
 };
 const flight={position:[0,1.7,0],yaw:0,pitch:0};
 const fit=()=>{const view=metadata('view');if(view){camera.position.set(...view.position);camera.far=Math.max(1200,new THREE.Vector3(...view.position).distanceTo(new THREE.Vector3(...view.target))*4);camera.updateProjectionMatrix();camera.lookAt(new THREE.Vector3(...view.target));return;}const box=new THREE.Box3();for(const e of world.entities.values()){if(e.visible)box.expandByPoint(new THREE.Vector3(...e.position));}if(box.isEmpty())box.setFromCenterAndSize(new THREE.Vector3(),new THREE.Vector3(30,10,30));const center=box.getCenter(new THREE.Vector3()),size=box.getSize(new THREE.Vector3()),extent=Math.max(size.x,size.z,25);camera.far=Math.max(1200,extent*4);camera.updateProjectionMatrix();camera.position.set(center.x+extent*.6,Math.max(22,extent*.85),center.z+extent*.8);camera.lookAt(center);};
 const sync=()=>{syncPresentation();for(const [id,e] of world.entities){let mesh=meshes.get(id);if(!mesh){mesh=new THREE.Mesh(geometries[e.shape],new THREE.MeshStandardMaterial({color:e.color,roughness:.88,metalness:.02}));mesh.castShadow=e.size[1]>.2;mesh.receiveShadow=true;scene.add(mesh);meshes.set(id,mesh);}mesh.position.set(...e.position);mesh.scale.set(...e.size);mesh.rotation.set(e.pitch??0,e.yaw,e.roll??0,'YXZ');mesh.visible=e.visible;mesh.material.color.set(semantic?e.color:(e.tags?.includes('water')?'#c5e0e8':'#e1e3df'));}for(const [id,mesh]of meshes)if(!world.entities.has(id)){scene.remove(mesh);mesh.material.dispose();meshes.delete(id);}};
 const current=()=>world.travelers[active];
 const covered=position=>{const g=manifest.growth;if(!g)return true;
  const cell=[Math.floor((position[0]-g.origin[0])/g.regionSize+.5),Math.floor((position[2]-g.origin[1])/g.regionSize+.5)];
  return g.loadedCells.some(c=>c[0]===cell[0]&&c[1]===cell[1]);};
 let boundaryUntil=0,discardPointerWarp=false;
 const updateViewButtons=()=>{$('fly').textContent=flying?'Return to Traveler':'Free Flight';$('fly').setAttribute('aria-pressed',String(flying));$('view').textContent=overview?'Return to Traveler':'Overview';};
 const enterFlight=()=>{const p=world.camera(current().id);flight.position=[...p.position];flight.yaw=p.yaw;flight.pitch=p.pitch;flying=true;overview=false;keys.clear();updateViewButtons();};
 const toggleFlight=()=>{if(flying){flying=false;overview=false;keys.clear();updateViewButtons();}else enterFlight();};
 const switchTraveler=()=>{active=(active+1)%world.travelers.length;flying=false;overview=false;keys.clear();updateViewButtons();};
 const captureView=()=>({mode:flying?'fly':overview?'overview':'traveler',active,flight:{position:[...flight.position],yaw:flight.yaw,pitch:flight.pitch}});
 const restoreView=value=>{
  if(!value||!['fly','overview','traveler'].includes(value.mode)||!Number.isInteger(value.active)||!world.travelers[value.active])return;
  const pose=value.flight;if(value.mode==='fly'&&(!pose||!Array.isArray(pose.position)||pose.position.length!==3||![...pose.position,pose.yaw,pose.pitch].every(Number.isFinite)||!covered(pose.position)))return;
  active=value.active;overview=value.mode==='overview';flying=value.mode==='fly';
  if(flying){flight.position=[...pose.position];flight.yaw=pose.yaw;flight.pitch=Math.max(-Math.PI/2+.01,Math.min(Math.PI/2-.01,pose.pitch));}
  keys.clear();updateViewButtons();if(overview)fit();
 };
 const persistView=()=>localStorage.setItem(storageKey()+':view',JSON.stringify(captureView()));
 window.viewer={get mode(){return flying?'fly':overview?'overview':'traveler';},get pose(){return {position:camera.position.toArray(),yaw:camera.rotation.y,pitch:camera.rotation.x};},get sceneControlsEnabled(){return sceneControlsEnabled;}};
 renderer.domElement.addEventListener('click',()=>{overview=false;if(document.pointerLockElement!==renderer.domElement)discardPointerWarp=true;try{const p=renderer.domElement.requestPointerLock();p?.catch?.(()=>{});}catch{}});
 renderer.domElement.addEventListener('click',updateViewButtons);
 document.addEventListener('mousemove',e=>{if(document.pointerLockElement===renderer.domElement&&!overview){
  // Pointer-lock acquisition can emit a cursor-recentering delta, not a user turn.
  if(discardPointerWarp){discardPointerWarp=false;return;}
  const t=flying?flight:current(),limit=flying?Math.PI/2-.01:1.35;t.yaw-=e.movementX*.0025;t.pitch=Math.max(-limit,Math.min(limit,t.pitch-e.movementY*.0025));}});
 document.addEventListener('keydown',e=>{
  if(e.code==='Escape'){clearInput();document.exitPointerLock?.();return;}
  if(e.ctrlKey||e.metaKey||e.altKey||e.target.closest?.('input,textarea,select,[contenteditable="true"]'))return;
  const bound=sceneControlsEnabled?controls.filter(c=>c.key===e.code):[];
  if(bound.length){e.preventDefault();keys.delete(e.code);controlKeys.add(e.code);if(!e.repeat)for(const control of bound)if(!control.hold)runControl(control);return;}
  if(['Tab','Space','ArrowUp','ArrowDown','ArrowLeft','ArrowRight'].includes(e.code))e.preventDefault();keys.add(e.code);if(e.repeat)return;
  if(e.code==='KeyF'){toggleFlight();return;}if(e.code==='KeyE'&&!flying)world.interact(current().id);if(e.code==='Tab')switchTraveler();
 });
 document.addEventListener('keyup',e=>{keys.delete(e.code);controlKeys.delete(e.code);});window.addEventListener('blur',clearInput);
 document.addEventListener('pointerup',e=>pointerControls.delete(e.pointerId));document.addEventListener('pointercancel',e=>pointerControls.delete(e.pointerId));
 document.addEventListener('pointerlockchange',()=>{if(document.pointerLockElement!==renderer.domElement)clearInput();});
 $('scene-control-mode').onclick=()=>{sceneControlsEnabled=!sceneControlsEnabled;clearInput();$('scene-control-mode').setAttribute('aria-pressed',String(sceneControlsEnabled));$('scene-control-mode').textContent=sceneControlsEnabled?'Scene Keyboard Controls: On':'Scene Keyboard Controls: Off';};
 $('play').onclick=()=>{world.paused=!world.paused;if(world.paused)clearInput();$('play').textContent=world.paused?'Resume':'Pause';};
 $('reset').onclick=()=>{world.reset();sync();if(overview)fit();};
 $('save').onclick=()=>{saved=world.snapshot();savedView=captureView();localStorage.setItem(storageKey(),JSON.stringify(saved));persistView();$('hint').textContent='World state and camera view saved';};
 $('load').onclick=()=>{try{saved ||=JSON.parse(localStorage.getItem(storageKey())||'null');if(saved){world.restore(saved);restoreView(savedView||JSON.parse(localStorage.getItem(storageKey()+':view')||'null'));}else $('hint').textContent='No saved state yet for this world revision';}catch(e){$('error').textContent=e.message;}};
 $('fly').onclick=toggleFlight;$('traveler').onclick=switchTraveler;$('view').onclick=()=>{overview=!overview;flying=false;keys.clear();updateViewButtons();if(overview){document.exitPointerLock?.();fit();}};$('color').onclick=()=>{semantic=!semantic;$('color').textContent=semantic?'Whitebox':'Semantic Colors';};
 window.addEventListener('resize',()=>{camera.aspect=innerWidth/innerHeight;camera.updateProjectionMatrix();renderer.setSize(innerWidth,innerHeight);});
 $('modules').textContent=JSON.stringify(world.describe(),null,2);sync();fit();updateViewButtons();
 if(manifest.growth){
  const panel=document.createElement('details');panel.open=true;const title=document.createElement('summary');title.textContent='Exploration & Background Expansion';
  const info=document.createElement('p'),toggle=document.createElement('button'),retry=document.createElement('button');retry.textContent='Retry Failed Regions';
  panel.append(title,info,toggle,retry);document.querySelector('aside').append(panel);
  $('reset').textContent='Reset to Latest Expansion';
  try{const checkpoint=JSON.parse(localStorage.getItem(storageKey())||'null');if(checkpoint){world.restore(checkpoint);restoreView(JSON.parse(localStorage.getItem(storageKey()+':view')||'null'));}}catch(error){info.textContent='Previous checkpoint not restored: '+error.message;}
  let busy=false,enabled=true,rejected=-1;
  async function pollGrowth(options={}){
   if(busy)return;busy=true;toggle.disabled=true;retry.disabled=true;
   try{
    const travelers=world.travelers.map((t,i)=>({id:t.id,position:flying&&i===active?[...flight.position]:t.seat?world.camera(t.id).position:t.position}));
    const reply=await fetch('../api/growth/visit',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({travelers,...options})});
    if(!reply.ok)throw new Error(reply.status===404?'Static preview only; run with --grow --resume-world to resume expansion':'Expansion service is unavailable');
    const status=await reply.json(),latest=status.manifest;enabled=status.enabled;toggle.textContent=enabled?'Pause Expansion':'Resume Expansion';
    if(latest.growth.revision>manifest.growth.revision&&latest.growth.revision!==rejected){
     try{
      const existing=new Set(manifest.modules),names=latest.modules.filter(name=>!existing.has(name));
      const definitions=await Promise.all(names.map(name=>import(new URL('./'+name,location.href).href)));
      world.appendModules(definitions);manifest=latest;saved=null;savedView=null;sync();if(overview)fit();
      $('modules').textContent=JSON.stringify(world.describe(),null,2);localStorage.setItem(storageKey(),JSON.stringify(world.snapshot()));persistView();
     }catch(error){rejected=latest.growth.revision;throw new Error('New region was not attached; existing world preserved: '+error.message);}
    }
    info.textContent=`${manifest.growth.loadedCells.length} region${manifest.growth.loadedCells.length===1?'':'s'} loaded · rev ${manifest.growth.revision} · `+
      (status.active?'Building '+status.active.join(','):enabled?'Prefetching near boundaries':'Expansion paused')+
      (status.pending.length?` · ${status.pending.length} queued`:'')+(status.error?' · '+status.error:'');
   }catch(error){info.textContent=error.message;}
   finally{busy=false;toggle.disabled=false;retry.disabled=false;}
  }
  toggle.onclick=()=>pollGrowth({enabled:!enabled});retry.onclick=()=>{rejected=-1;pollGrowth({retry:true});};
  setInterval(()=>pollGrowth(),2000);pollGrowth();
  setInterval(()=>{try{localStorage.setItem(storageKey(),JSON.stringify(world.snapshot()));persistView();}catch(error){info.textContent='Auto-save failed: '+error.message;}},10000);
 }
 function frame(now){try{
  // RAF can report a first timestamp earlier than a separately sampled performance.now().
  // Initialize and advance from RAF timestamps only; rebase after clock rollback.
  const validTime=Number.isFinite(now),dt=previous===null||!validTime?0:Math.min(Math.max((now-previous)/1000,0),.05);
  if(validTime)previous=now;const t=current();
  if(!world.paused&&dt>0)for(const control of controls)if(control.hold&&
   ((sceneControlsEnabled&&controlKeys.has(control.key))||[...pointerControls.values()].includes(control.uid)||buttonKeys.has(control.uid)))runControl(control,dt);
  if(flying){
   const forward=Number(keys.has('KeyW'))-Number(keys.has('KeyS')),side=Number(keys.has('KeyD'))-Number(keys.has('KeyA')),
     up=Number(keys.has('Space')||keys.has('KeyE'))-Number(keys.has('KeyQ')||keys.has('KeyC')),
     dx=side*Math.cos(flight.yaw)-forward*Math.sin(flight.yaw)*Math.cos(flight.pitch),
     dy=up+forward*Math.sin(flight.pitch),dz=-side*Math.sin(flight.yaw)-forward*Math.cos(flight.yaw)*Math.cos(flight.pitch),
     step=(keys.has('ShiftLeft')||keys.has('ShiftRight')?36:12)*dt/Math.max(1,Math.hypot(dx,dy,dz)),
     next=[flight.position[0]+dx*step,flight.position[1]+dy*step,flight.position[2]+dz*step];
   if(covered(next))flight.position=next;
   else{flight.position[1]=next[1];if(forward||side)boundaryUntil=performance.now()+2500;}
  }else if(!overview&&!world.paused){const forward=Number(keys.has('KeyW'))-Number(keys.has('KeyS')),side=Number(keys.has('KeyD'))-Number(keys.has('KeyA'));
   if(t.seat){const seat=world.seats.get(t.seat);if(seat.controlTarget&&(forward||side)){const [module,command]=seat.controlTarget.split('.');
     const checkpoint=manifest.growth?world.snapshot():null;world.command(module,command,{throttle:forward,steer:side,dt});
     if(!covered(world.camera(t.id).position)){if(checkpoint)world.restore(checkpoint);boundaryUntil=performance.now()+2500;}
   }}
   else{const before=[...t.position],speed=(keys.has('ShiftLeft')?9:4.5)*dt;world.move(t.id,(side*Math.cos(t.yaw)-forward*Math.sin(t.yaw))*speed,(-forward*Math.cos(t.yaw)-side*Math.sin(t.yaw))*speed);
    if(!covered(t.position)){t.position=before;boundaryUntil=performance.now()+2500;}}
  }
  world.tick(dt);sync();if(!overview){const p=flying?flight:world.camera(t.id);camera.position.set(...p.position);camera.rotation.set(p.pitch,p.yaw,0,'YXZ');
   if(flying&&Math.abs(p.position[1])*4>camera.far){camera.far=Math.abs(p.position[1])*4;camera.updateProjectionMatrix();}}
  scene.fog=overview||flying?null:viewFog;renderer.render(scene,camera);window.__WORLD_READY__=true;
  if(validTime&&(lastInspector===null||now<lastInspector||now-lastInspector>500)){$('status').textContent=`${world.modules.size} modules · ${world.entities.size} entities · World time ${world.time.toFixed(1)}s · ${t.id}${flying?' · Free flight · Alt '+flight.position[1].toFixed(1)+'m':t.seat?' (driving)':''}`;$('state').textContent=JSON.stringify({states:Object.fromEntries([...world.states].map(([k,s])=>[k,s.value])),seats:[...world.seats.values()].map(s=>({id:s.id,occupant:s.occupant}))},null,2);if(performance.now()<boundaryUntil)$('hint').textContent='Region ahead is not attached yet; explore loaded regions while it builds in the background';else if(sceneControlsEnabled)$('hint').textContent='Scene keyboard controls on: bound keys drive scene actions; toggle off to restore default movement. Esc releases mouse.';else if(!saved)$('hint').textContent=flying?'WASD fly · Space/E ascend · Q/C descend · Shift boost · F return to Traveler':overview?'Click scene to enter · F free flight · E interact · Tab switch Traveler':`${t.id} · ${t.seat?'WASD drive · E exit seat':'WASD move · E interact'} · F free flight`;lastInspector=now;}
  requestAnimationFrame(frame);
 }catch(error){$('error').textContent=error.stack;window.__WORLD_READY__=false;window.__WORLD_ERROR__=error.message;console.error(error);}
 }requestAnimationFrame(frame);
}catch(error){$('error').textContent=error.stack;$('status').textContent='Failed to load world';window.__WORLD_ERROR__=error.message;console.error(error);}
