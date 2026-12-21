import {createLunarSky} from './recording/sky-background.mjs';
import {cameraFootState,updateCameraStability,stabilizedCamera} from './camera-stability.mjs';
import {verticalExitHeight} from './rocket-visibility.mjs';
import {createSemanticSky} from './semantic-sky.mjs';
import {mountWorldTime} from './world-time.mjs';
import {SharedTimeline} from './shared-timeline.mjs';
import {sharedWorldState} from './shared-world-state.mjs';
import {TravelerAvatars,MAX_TRAVELERS} from './traveler-avatars.mjs';
import {tiltedSolid,orientedBox,capsuleHitsBox} from './solid-collision.mjs';
import * as THREE from 'three';
import {DISPLAY} from './launch-display.mjs';
import {RocketAccess,ROCKET_KEY} from './rocket-system.mjs';
import {WorldRecorder} from './recording/recorder.mjs';
import {CompactState} from './recording/compact-state.mjs';
import {WHITE_PROFILE,WHITE_PROFILES} from './white-profile.mjs';
import {createMainWorld, DISTRICTS} from './world.mjs';
import {snapshotAt} from '../../world-production/world.mjs';
import {ProductionTraveler, snapshotForView, viewFov} from '../../world-production/runtime.mjs';
import {advanceGait} from '../../world-production/traveler-rig.mjs';
import {sampleTerrain} from '../../creator-world/lib/terrain.mjs';
import {MainWorldThreeWorld} from './mainworld-renderer.mjs';
import {EgoInteractions} from './ego-interactions.mjs';
import {EGO_STATIONS} from './ego-stations.mjs';
import {WorkshopPool} from './workshop-pool.mjs';
import {CupFill} from './cup-fill.mjs';
import {HOME_SITE,HOME_START} from './home-site.mjs';
import {CabinSteering} from './cabin-steering.mjs';
import {HomeSpace, REPLACED_ENTITIES, HOME_SPACE_ID} from './home-space.mjs';

const $ = selector => document.querySelector(selector);
const errors = [];
function fail(error) {
  const message = error?.message ?? String(error); errors.push(message);
  $('#fatal').textContent = `World failed to load\n${message}\nPlease use a desktop browser with WebGL 2 support.`;
  $('#fatal').hidden = false;
}
addEventListener('error', event => fail(event.error ?? event.message));
addEventListener('unhandledrejection', event => fail(event.reason));
let toastTimer;
function toast(message) { $('#toast').textContent = message; $('#toast').hidden = false; clearTimeout(toastTimer); toastTimer = setTimeout(() => $('#toast').hidden = true, 4000); }

// Flight moves the traveler itself, so camera, hands and recorded poses agree.
class FlyingTraveler extends ProductionTraveler {
  teleport(zone, snapshot) { this.flying = false; return super.teleport(zone, snapshot); }
  export() { return {...super.export(), flying: Boolean(this.flying)}; }

  flightBlocked(point) {
    if (this.blocked(point)) return true;
    // Walking permits a step-height overlap. Flight must also protect the feet
    // when descending onto furniture or roofs, without entering their geometry.
    const radius = this.rules.radius;
    return this.boxes.some(box => {
      if (!box.solid || box.center[1] + box.half[1] <= point[1] + 1e-6 ||
          box.center[1] - box.half[1] >= point[1] + this.rules.height) return false;
      const [x, z] = this.localXZ(point, box);
      return Math.hypot(Math.max(0, Math.abs(x) - box.half[0]), Math.max(0, Math.abs(z) - box.half[2])) < radius;
    });
  }

  step(input, dt, snapshot) {
    if (!Number.isFinite(dt) || dt < 0 || dt > .11) throw Error('Invalid movement timestep');
    const vertical = Math.max(-1, Math.min(1, input.vertical ?? 0));
    if (this.vehicleKey) this.flying = false;
    else if (vertical > 0) this.flying = true;
    if (!this.flying) return super.step(input, dt, snapshot);

    this.environment(snapshot);
    this.jumpHeight = 0; this.jumpVelocity = 0;
    const previous = [...this.position];
    const forward = Math.max(-1, Math.min(1, input.forward ?? 0));
    const side = Math.max(-1, Math.min(1, input.side ?? 0));
    const length = Math.max(1, Math.hypot(forward, side));
    const speed = input.run ? this.rules.runSpeed : this.rules.walkSpeed;
    const x = side / length * speed * dt, z = -forward / length * speed * dt;
    const delta = [Math.cos(this.yaw) * x + Math.sin(this.yaw) * z, vertical * 2.5 * dt,
      -Math.sin(this.yaw) * x + Math.cos(this.yaw) * z];
    const steps = Math.max(1, Math.ceil(Math.hypot(...delta) / .08));
    for (let i = 0; i < steps; i++) for (const axis of [0, 2, 1]) {
      if (!delta[axis]) continue;
      const candidate = [...this.position]; candidate[axis] += delta[axis] / steps;
      const probe = [candidate[0], this.position[1], candidate[2]];
      let ground = this.support(probe, 0);
      // Terrain above the old altitude must not be crossed sideways either.
      for (const terrain of this.world.terrains) {
        const surface = sampleTerrain(terrain, candidate[0], candidate[2]);
        if (surface) ground = Math.max(ground, surface.height);
      }
      if (candidate[1] < ground) {
        if (axis !== 1 || vertical >= 0) continue;
        candidate[1] = ground;
      }
      if (this.flightBlocked(candidate)) continue;
      this.distance += Math.hypot(candidate[0] - this.position[0], candidate[2] - this.position[2]);
      this.position = candidate;
      if (axis === 1 && vertical < 0 && Number.isFinite(ground) && candidate[1] <= ground + 1e-6) this.flying = false;
    }
    advanceGait(this.gait, this.position.map((value, i) => value - previous[i]), dt, this.yaw, !this.flying, this.rules.walkSpeed);
  }
}

try {
  let ego, home, steering, rocket, workshopPool, cupFill, recorder, lastPose=null, egoError = null;
  const offline=new URL(location.href).searchParams.get('offline')==='1';
  const actors=[];let timeline,timePanel,avatars;
  class MainTraveler extends FlyingTraveler {
    step(input,dt,snapshot){if(rocket&&rocket.data.phase!=='landed'&&rocket.inside()){rocket.walkCabin(input,dt,snapshot);return;}super.step(input,dt,snapshot);if(this===actor)steering?.step(input,dt,this);}
    camera(){if(this.vehicleKey&&!this.vehicleOverrides.has(this.vehicleKey)){const state=snapshotAt(world,seconds).entities.find(e=>e.key===this.vehicleKey);return this.cabins.camera(state);}return stabilizedCamera(this,super.camera());}
    teleport(zone,snapshot){this.cameraStability=null;return super.teleport(zone,snapshot);}
    enterVehicle(key,snapshot){if(actors.some(a=>a!==this&&a.vehicleKey===key))return {action:'blocked',reason:'Driver seat is occupied by another traveler'};return super.enterVehicle(key,snapshot);}
    environment(snapshot) { if(this.vehicleKey&&!this.vehicleOverrides.has(this.vehicleKey)){const car=snapshot.entities.find(e=>e.key===this.vehicleKey);if(car)this.vehicleOverrides.set(car.key,structuredClone(car));}super.environment(snapshot); const states=new Map(this.snapshot.entities.map(e=>[e.key,e]));this.tiltedBoxes=world.parts.filter(p=>tiltedSolid(p,states.get(p.entityKey))).map(p=>orientedBox(p,states.get(p.entityKey)));const tiltedKeys=new Set(this.tiltedBoxes.map(b=>b.key));this.boxes=this.boxes.filter(b=>!REPLACED_ENTITIES.has(b.entityKey)&&!tiltedKeys.has(b.key));if(this.inHome)this.boxes=home.interiorBoxes;else {if(rocket)this.boxes.push(...rocket.colliders());if(ego)this.boxes.push(...ego.colliders);if(workshopPool)this.boxes.push(...workshopPool.colliders);if(cupFill)this.boxes.push(...cupFill.colliders);if(home)this.boxes.push(...home.exteriorBoxes);} }
    support(point,maxRise=this.rules.stepHeight){if(this.inHome)return home.contains(point)?home.origin[1]:-Infinity;return super.support(point,maxRise);}
    blocked(point,radius=this.rules.radius,height=this.rules.height,ignoredEntity=null){if(actors.some(a=>a!==this&&!a.vehicleKey&&point[1]<a.position[1]+a.rules.height&&point[1]+height>a.position[1]&&Math.hypot(point[0]-a.position[0],point[2]-a.position[2])<radius+a.rules.radius&&Math.hypot(point[0]-a.position[0],point[2]-a.position[2])<Math.hypot(this.position[0]-a.position[0],this.position[2]-a.position[2])-1e-7))return true;if(rocket?.guardMove(point))return true;if(!this.inHome&&this.tiltedBoxes?.some(b=>capsuleHitsBox(point,radius,height,this.rules.stepHeight,b)))return true;if(this.inHome&&!home.contains(point))return true;return super.blocked(point,(this.inHome&&radius===this.rules.radius)? .22 : radius,height,ignoredEntity);}
    flightBlocked(point){return this.tiltedBoxes?.some(b=>capsuleHitsBox(point,this.rules.radius,this.rules.height,0,b))||super.flightBlocked(point);}
    export(){return {...super.export(),spaceId:this.inHome?HOME_SPACE_ID:'world',localPosition:this.inHome?home.local(this.position):null};}
  }
  const world = createMainWorld();let actor=new MainTraveler(world);actor.id='traveler-1';actor.name='Traveler 1';actor.elapsed=0;actors.push(actor);rocket=new RocketAccess(actor);rocket.travelers=()=>actors;
  const parts = new Map(world.parts.map(part => [part.key, part]));
  const renderer = new THREE.WebGLRenderer({canvas: $('#world'), antialias: true});
  renderer.setPixelRatio(Math.min(devicePixelRatio, 1.5));
  renderer.outputColorSpace = THREE.SRGBColorSpace;
  renderer.toneMapping = THREE.ACESFilmicToneMapping;renderer.toneMappingExposure=WHITE_PROFILE.exposure;
  renderer.shadowMap.enabled = false;
  const lunarSky=createLunarSky(THREE,renderer),semanticSky=createSemanticSky(),whiteBackground=new THREE.Color(WHITE_PROFILE.background);
  const scene = new THREE.Scene();scene.userData.lunarSky=lunarSky; scene.background = whiteBackground;scene.fog=new THREE.Fog(WHITE_PROFILE.background,WHITE_PROFILE.fog.near,WHITE_PROFILE.fog.far);
  scene.add(new THREE.HemisphereLight(WHITE_PROFILE.hemisphere.sky,WHITE_PROFILE.hemisphere.ground,WHITE_PROFILE.hemisphere.intensity));
  const sun = new THREE.DirectionalLight(WHITE_PROFILE.sun.color,WHITE_PROFILE.sun.intensity);sun.position.fromArray(WHITE_PROFILE.sun.position); scene.add(sun);
  const room = world.entities.find(entity => entity.key === 'room/main');
  const roomLight = new THREE.PointLight(0xfff5e5, 0, 20); roomLight.position.fromArray(room.position).add(new THREE.Vector3(0, 2.5, 0)); scene.add(roomLight);
  const adapter = new MainWorldThreeWorld(world, scene);
  ego = new EgoInteractions(scene);
  workshopPool = new WorkshopPool(scene);
  cupFill = new CupFill(scene);
  steering = new CabinSteering(world,scene);
  home = new HomeSpace(world,scene);home.linkAvatar(adapter);
  ego.doorBlocked = () => { actor.environment(baseSnapshot()); return actor.blocked(actor.position); };
  const camera = new THREE.PerspectiveCamera(world.rules.capture.fov, innerWidth / innerHeight, world.rules.capture.near, world.rules.capture.far);
  const visited = new Set(), pressed = new Set();
  let seconds = 0, playing = true, entered = false, overview = false, theme = 'white', jump = false;
  let lastTime = null, uiTime = 0, zoneKey = 'interior', dragging = null, lastInteraction = null;
  rocket.onLaunch=()=>{lastTime=performance.now();};
  const baseSnapshot = () => snapshotAt(world, seconds);
  actor.teleport('interior', baseSnapshot());home.active=true;actor.inHome=true;actor.position=home.world(HOME_START.localPosition);actor.yaw=HOME_START.yaw;actor.pitch=HOME_START.pitch;actor.environment(baseSnapshot());home.resetTraveler(actor);
  avatars=new TravelerAvatars(world,adapter,scene,home);
  const shared=sharedWorldState({getActor:()=>actor,actors,rocket,home,ego,workshopPool,cupFill});
  timeline=new SharedTimeline({...shared,simulate:dt=>shared.simulate(dt,{ignoreTravelers:true})});
  function travelerSamples(){return actors.map(a=>({id:a.id,name:a.name,seconds:a.elapsed,position:[...a.position],yaw:a.yaw,pitch:a.pitch,perspective:a.perspective,vehicleKey:a.vehicleKey,distance:a.distance,jumpHeight:a.jumpHeight,jumpVelocity:a.jumpVelocity,flying:Boolean(a.flying),inHome:Boolean(a.inHome),gait:structuredClone(a.gait),input:{...a.lastInput},pose:a.camera(),cameraStability:structuredClone(a.cameraStability??null),cabin:a.vehicleKey?(({partKeys,...c})=>structuredClone(c))(a.cabins.spaces.get(a.vehicleKey)):null}));}
  function restoreTravelers(samples,activeId){
    while(actors.length<samples.length){const a=new MainTraveler(world);a.vehicleOverrides=actor.vehicleOverrides;a.entityOverrides=actor.entityOverrides;actors.push(a);}
    actors.length=samples.length;
    samples.forEach((s,i)=>{const a=actors[i],{seconds:elapsed,pose,input,cabin,...data}=s;Object.assign(a,{cameraStability:null},structuredClone(data),{elapsed,lastInput:input});a.vehicleOverrides=actor.vehicleOverrides;a.entityOverrides=actor.entityOverrides;if(a.vehicleKey){a.cabins.enter(a.vehicleKey);Object.assign(a.cabins.spaces.get(a.vehicleKey),cabin);}else a.cabins.exit();});
    actor=actors.find(a=>a.id===activeId)??actors[0];rocket.actor=actor;home.active=actor.inHome;
  }
  function refreshTravelers(){const select=$('#traveler-select');select.replaceChildren(...actors.map(a=>{const o=document.createElement('option');o.value=a.id;o.textContent=a.name;return o;}));select.value=actor.id;$('#traveler-add').disabled=actors.length>=MAX_TRAVELERS;}
  function selectTraveler(id){
    const next=actors.find(a=>a.id===id);if(!next)throw Error('Unknown traveler: '+id);if(next===actor)return travelerSamples();
    recorder?.checkpoint();actor.phone=ego.active==='phone-pickup';actor.inHome=home.active;const carry=home.interactions.bottleCarry;actor.bottle=carry?{held:carry.held,action:carry.action,phase:carry.phase}:null;
    ego.exit();home.cancel();home.interactions.active=null;home.interactions.release=null;home.interactions.root.visible=false;
    actor=next;rocket.actor=actor;home.active=actor.inHome;if(carry)Object.assign(carry,actor.bottle??{held:false,action:null,phase:'table'});home.resetTraveler(actor);pressed.clear();jump=false;dragging=null;
    if(actor.phone&&ego.ready){ego.setTraveler(actor);ego.enter('phone-pickup');}
    recorder?.note('traveler-select',{travelerId:id,worldTime:seconds,cut:true});refreshTravelers();render();updateHud();recorder?.checkpoint();return travelerSamples();
  }
  function addTraveler({name,zone,select=true}={}){
    if(actors.length>=MAX_TRAVELERS)throw Error('Up to 8 travelers are supported');
    const a=new MainTraveler(world);a.id='traveler-'+(actors.length+1);a.name=String(name??'Traveler '+(actors.length+1)).slice(0,40);a.elapsed=0;a.vehicleOverrides=actor.vehicleOverrides;a.entityOverrides=actor.entityOverrides;a.inHome=zone?false:actor.inHome;
    if(zone)a.teleport(zone,baseSnapshot());else {a.position=[...actor.position];a.yaw=actor.yaw;a.pitch=actor.pitch;}
    rocket.actor=a;a.environment(baseSnapshot());let found=false;
    const center=[...a.position];
    for(const radius of [1.2,2,3,4]){for(let i=0;i<12;i++){const p=[center[0]+Math.cos(i*Math.PI/6)*radius,center[1],center[2]+Math.sin(i*Math.PI/6)*radius];p[1]=a.support(p);if(Number.isFinite(p[1])&&!a.blocked(p)&&!actors.some(other=>Math.hypot(other.position[0]-p[0],other.position[2]-p[2])<.7)){a.position=p;found=true;break;}}if(found)break;}
    rocket.actor=actor;if(!found)throw Error('No clear spot nearby — move to an open area before adding a traveler');
    actors.push(a);recorder?.note('traveler-add',{travelerId:a.id,worldTime:seconds});if(select)selectTraveler(a.id);refreshTravelers();render();updateHud();return {id:a.id,name:a.name};
  }
  function refreshRocketObservers(){
    const frames=[];let selectedFrame;for(const a of actors){const local=a.position.map((v,i)=>v-rocket.data.position[i]),bird=a===actor&&overview;if(!bird&&Math.hypot(local[0],local[2])<3.55&&Math.abs(local[1]-9.915)<.6)continue;
      const pose=bird?lastPose:a.camera();if(!pose)continue;const altitude=Math.max(0,Math.min(1,(pose.position[1]-30)/150));let far=bird?1800:a.position[0]>4600?1200:world.rules.capture.far+altitude*(1200-world.rules.capture.far);
      if(theme==='white'&&!bird&&a.position[0]<=4600&&altitude<1&&whiteProfile.fog)far=Math.min(far,whiteProfile.fog.far+altitude*1000);
      const c=new THREE.PerspectiveCamera(pose.fov??(bird?58:viewFov(world,pose)),camera.aspect,pose.near??world.rules.capture.near,far);c.position.fromArray(pose.position);c.lookAt(new THREE.Vector3(...pose.target));c.updateMatrixWorld(true);const frustum=new THREE.Frustum().setFromProjectionMatrix(new THREE.Matrix4().multiplyMatrices(c.projectionMatrix,c.matrixWorldInverse));frames.push(frustum);if(a===actor)selectedFrame=frustum;}
    rocket.ascentClearance=start=>{const heights=(selectedFrame?[selectedFrame]:frames).map(f=>verticalExitHeight(f,start)).filter(h=>h!==null);return heights.length?Math.max(...heights):100;};
    rocket.isObserved=s=>{const box=new THREE.Box3(new THREE.Vector3(s.position[0]-8,s.position[1]-.3,s.position[2]-8),new THREE.Vector3(s.position[0]+8,s.position[1]+24.5,s.position[2]+8));return frames.some(f=>f.intersectsBox(box));};
  }
  function seekWorldTime(value,source='api'){
    recorder?.checkpoint();timeline.checkpoint();const from=seconds;
    home.cancel();home.interactions.active=null;home.interactions.release=null;
    if(ego.active&&ego.active!=='phone-pickup')ego.exit();
    refreshRocketObservers();timeline.seek(value);seconds=timeline.time;home.resetTraveler(actor);pressed.clear();jump=false;
    recorder?.note('world-time-seek',{from,to:seconds,source,revision:timeline.revision,travelersIndependent:true,cut:true});
    render();updateHud();recorder?.checkpoint();return timeline.state();
  }
  function configureWorldTime(change,source='api'){
    if(change.rate!==undefined&&![.25,1,2,5,10].includes(change.rate))throw Error('Unsupported time scale');
    if(change.running!==undefined)timeline.running=Boolean(change.running);if(change.rate!==undefined)timeline.rate=change.rate;
    recorder?.note('world-time-control',{...timeline.state(),source});timePanel?.update();recorder?.checkpoint();return timeline.state();
  }
  function stepAgents(inputs,dt,elapsed=dt){
    refreshRocketObservers();
    const movingVehicle=actors.some(a=>a.vehicleKey&&Object.values(inputs[a.id]??{}).some(Boolean));
    if(movingVehicle)timeline.branch();
    const replaying=timeline.time<timeline.end-1e-7;
    const before=structuredClone(rocket.data),worldDt=timeline.running?dt*timeline.rate:0;
    for(let left=worldDt;left>1e-8;){const step=Math.min(.05,left);timeline.tick(step,d=>shared.simulate(d,{rocketDt:rocket.data.phase==='landed'?d:d*elapsed/worldDt}));left-=step;}
    seconds=timeline.time;
    if((before.spaceJumps??0)!==(rocket.data.spaceJumps??0))recorder?.note('rocket-space-jump',{from:rocket.data.from,to:rocket.data.to,worldTime:seconds,cut:true});
    const snapshot=baseSnapshot();
    for(const a of actors){
      rocket.actor=a;const input=inputs[a.id]??{};a.lastInput={...input};a.elapsed+=dt;if(input.look)a.look(input.look[0],input.look[1]);
      const local=a.position.map((v,i)=>v-before.position[i]);
      const cabin=Math.hypot(local[0],local[2])<3.55&&Math.abs(local[1]-9.915)<.6;
      if(worldDt&&cabin&&before.phase!=='landed')a.position=a.position.map((v,i)=>v+rocket.data.position[i]-before.position[i]);
      for(const kind of ['tower','ship']){const center=kind==='tower'?[182,before.towerHeight,-43]:[before.position[0]+5.5,before.position[1]+before.shipHeight,before.position[2]];if(worldDt&&Math.abs(a.position[0]-center[0])<1.42&&Math.abs(a.position[2]-center[2])<1.02&&Math.abs(a.position[1]-center[1])<.3)a.position[1]+=rocket.data[kind+'Height']-before[kind+'Height'];}
      const cameraBefore=cameraFootState(a);
      if(a===actor||Object.values(input).some(Boolean)||a.vehicleKey||a.jumpHeight||a.jumpVelocity||cabin)a.step(input,dt,snapshot);
      updateCameraStability(a,cameraBefore,dt);
      if(a!==actor){const [x,y,z]=home.local(a.position);a.inHome=x>-5.375&&x<5.375&&z>-4.975&&z<4.975&&y>=-.1&&y<2.8;}
    }
    rocket.actor=actor;
    if(!home.active||ego.active==='phone-pickup'){ego.setTraveler(actor);ego.step(ego.active==='phone-pickup'?dt:replaying?0:worldDt,{mechanisms:false});}
    home.step(replaying?0:worldDt,actor,{mechanisms:false});actor.inHome=home.active;
    if(replaying)timeline.seek(seconds);
    if(movingVehicle)timeline.changed();
  }
  function advanceAgents(inputs,duration){
    if(!Number.isFinite(duration)||duration<0||duration>120)throw Error('Duration must be 0..120 seconds');
    for(const id of Object.keys(inputs))if(!actors.some(a=>a.id===id))throw Error('Unknown traveler: '+id);
    const frames=Math.ceil(duration*24),dt=frames?duration/frames:0;
    for(let i=0;i<frames;i++)stepAgents(Object.fromEntries(Object.entries(inputs).map(([id,input])=>[id,{...input,jump:Boolean(input.jump)&&i===0,look:i===0?input.look:undefined}])),dt);
    timeline.checkpoint();render();updateHud();return state();
  }
  timePanel=mountWorldTime({element:$('#world-time-panel'),state:()=>timeline.state(),seek:seekWorldTime,configure:configureWorldTime,onError:toast});
  $('#traveler-add').onclick=()=>{try{addTraveler();}catch(e){toast(e.message);}};$('#traveler-select').onchange=e=>selectTraveler(e.target.value);refreshTravelers();
  const districts = DISTRICTS.map(district => ({...district, zone: world.zones.find(zone => zone.key === district.key)}));
  let whiteProfile=WHITE_PROFILE;
  const state = () => ({whiteProfile,worldId: world.rules.worldId, time: seconds, worldClock:timeline.state(),activeTravelerId:actor.id,travelers:travelerSamples(), traveler: actor.export(), zone: zoneKey,
    recording:recorder?.state(),visited: [...visited], overview, theme, entered, errors: [...errors], camera: {position: camera.position.toArray(), fov: camera.fov,
      matrixWorld: camera.matrixWorld.toArray(), projectionMatrix: camera.projectionMatrix.toArray()}, lastInteraction,
    drawCalls: renderer.info.render.calls, triangles: renderer.info.render.triangles, ego: ego.getState(), workshopPool:workshopPool.state(), cupFill:cupFill.state(), egoError, cabinSteering:steering.state(), rocket:rocket.state(), home:home.state()});

  function setWhiteProfile(id,{persist=true}={}) {
    const profile=WHITE_PROFILES[id];if(!profile)throw Error('Unknown white profile: '+id);
    whiteProfile=profile;scene.userData.whiteProfile=profile;adapter.world={...world,rules:{...world.rules,style:{...world.rules.style,whiteProfile:profile,whiteAlbedo:profile.albedo}}};
    renderer.toneMappingExposure=profile.exposure;renderer.shadowMap.enabled=profile.shadows;
    whiteBackground.set(profile.background);scene.userData.worldFog=profile.fog?new THREE.Fog(profile.background,profile.fog.near,profile.fog.far):null;scene.fog=scene.userData.worldFog;
    const hemi=scene.children.find(o=>o.isHemisphereLight);hemi.color.set(profile.hemisphere.sky);hemi.groundColor.set(profile.hemisphere.ground);hemi.intensity=profile.hemisphere.intensity;
    sun.color.set(profile.sun.color);sun.intensity=profile.sun.intensity;sun.position.fromArray(profile.sun.position);roomLight.intensity=profile.roomLightIntensity;
    // Update existing white materials without rebuilding geometry or moving the traveler.
    if(theme==='white')for(const batch of adapter.batches)if(!batch.parts[0].signalState)batch.material.color.set(profile.albedo);
    home.setWhiteProfile(profile);const whiteProfileSelect=$('#white-profile');if(whiteProfileSelect)whiteProfileSelect.value=id;
    if(persist)try{localStorage.setItem('mainworld.whiteProfile',id);}catch{}
    const url=new URL(location.href);url.searchParams.set('whiteProfile',id);history.replaceState(null,'',url);
    render();return state();
  }
  if($('#white-profile'))$('#white-profile').onchange=event=>{setWhiteProfile(event.target.value);event.target.blur();};
  function resize() {
    renderer.setPixelRatio(offline?1:Math.min(devicePixelRatio,1.5));renderer.setSize(offline?1280:innerWidth,offline?704:innerHeight,false);
    camera.aspect=offline?1280/704:innerWidth/innerHeight;camera.updateProjectionMatrix();
  }
  addEventListener('resize', resize); resize();
  function nearestDistrict() {
    if(Math.hypot(actor.position[0]-69,actor.position[2]-54)<3)return {district:districts.find(d=>d.key==='cup-fill')};
    const pool=districts.find(d=>d.key==='workshop-pool');
    if(Math.hypot(actor.position[0]-57,actor.position[2]-62)<14)return {district:pool};
    const landmark=districts.find(d=>['interior','workshop-pool','ego','pool','construction','vehicle'].includes(d.key)&&Math.hypot(actor.position[0]-d.zone.spawn[0],actor.position[2]-d.zone.spawn[2])<Math.min(d.radius,18));
    if(landmark)return {district:landmark};
    const block=world.blocks.find(b=>actor.position[0]>=b.bounds.min[0]&&actor.position[0]<=b.bounds.max[0]&&actor.position[2]>=b.bounds.min[1]&&actor.position[2]<=b.bounds.max[1]);
    if(block)return {district:districts.find(d=>d.key===block.key)};
    return districts.reduce((best, district) => {
      const distance = Math.hypot(actor.position[0] - district.zone.spawn[0], actor.position[2] - district.zone.spawn[2]);
      // Small local landmarks take precedence once the traveler reaches them.
      const score = distance < district.radius ? distance / district.radius : 2 + distance / 500;
      return !best || score < best.score ? {district, distance, score} : best;
    }, null);
  }
  function updateHud() {
    timePanel?.update();
    const launchButton=$('#rocket-launch');launchButton.hidden=home.active||(!rocket.inside()&&Math.hypot(actor.position[0]-(actor.position[0]>4600?5000:164),actor.position[2]-(actor.position[0]>4600?0:-43))>100&&Math.hypot(actor.position[0]-DISPLAY[0],actor.position[2]-DISPLAY[2])>80);launchButton.disabled=rocket.data.phase!=='landed';launchButton.textContent=rocket.data.phase==='landed'?(rocket.data.location==='moon'?'L · Return to Earth':'L · Launch Rocket'):rocket.data.phase==='countdown'?'Sealing / Countdown':'Rocket in Flight';
    const nearest = nearestDistrict(); zoneKey = nearest.district.key;
    for (const district of districts) if (Math.hypot(actor.position[0] - district.zone.spawn[0], actor.position[2] - district.zone.spawn[2]) < Math.min(district.radius, 35)) visited.add(district.key);
    $('#location-name').textContent = home.active?'Corner Home · Interior':rocket.inside()?'Rocket Cabin':actor.position[0]>4600?'Lunar Landing Zone':nearest.district.name;
    $('#location-description').textContent = home.active?'Explore freely · Push door to return outside':rocket.data.phase!=='landed'?({countdown:'Sealing hatch · Preparing for liftoff',ascent:'Rocket ascent',transfer:'Earth–Moon transit',descent:'Landing descent'}[rocket.data.phase]):rocket.inside()?'Press E at console to launch · E at hatch to open/close':actor.position[0]>4600?'Ship platform returns you to cabin · Console flies back to Earth':nearest.district.subtitle;
    $('#travel-state').textContent = `${actor.perspective === 'first' ? 'First-Person' : 'Third-Person'} · ${actor.vehicleKey ? 'Driving ' + actor.vehicleKey.split('/').at(-1) : actor.flying ? 'Flying' : 'Walking'} · Visited ${visited.size} / ${districts.length}`;
    $('#coordinates').textContent = `X ${actor.position[0].toFixed(0)} · Y ${actor.position[1].toFixed(1)} · Z ${actor.position[2].toFixed(0)}`;
    const heading = ((-actor.yaw * 180 / Math.PI) % 360 + 360) % 360;
    const direction = ['N', 'NE', 'E', 'SE', 'S', 'SW', 'W', 'NW'][Math.round(heading / 45) % 8];
    $('#compass').innerHTML = `${direction} <span>${String(Math.round(heading) % 360).padStart(3, '0')}°</span>`;
    $('#clock').textContent = `${String(Math.floor(seconds / 60)).padStart(2, '0')}:${String(Math.floor(seconds % 60)).padStart(2, '0')}`;
    const door = world.entities.find(entity => entity.key === 'door/room-entry');
    const nearHomeDoor=Boolean(home.exteriorTarget(actor)),nearLegacyDoor=Math.hypot(door.position[0]-actor.position[0],door.position[2]-actor.position[2])<=3;
    const nearDoor=nearHomeDoor||nearLegacyDoor;
    const rocketTarget=!home.active?rocket.prompt():null;
    const homeTarget=home.active?home.interactions.target():null,homeBusy=home.interactions.active||home.interactions.release||home.interactions.bottleCarry?.action;
    const car = !home.active && actor.nearbyVehicle();
    const nearbyEgo = !home.active && !actor.vehicleKey && ego.nearby(actor.position);
    $('#interaction').hidden = !entered || overview || Boolean(ego.active) || $('#map-dialog').open || !(rocketTarget || car || nearDoor || nearbyEgo || homeTarget || homeBusy);
    $('#interaction span').textContent = rocketTarget?rocketTarget.label:homeBusy?'Release (movement stays active)':homeTarget?homeTarget.label:nearbyEgo?nearbyEgo.title:actor.vehicleKey?'Exit driver seat':car?'Enter driver seat':nearHomeDoor?'Push home door':'Open / close door';
    const piano=home.interactions.pianoPlay;$('#home-piano').hidden=!home.active||!piano||!(piano.current||piano.release||piano.nearby())||overview||$('#map-dialog').open;for(const key of document.querySelectorAll('[data-home-note]'))key.classList.toggle('pressed',piano?.contact?.digit===key.dataset.homeNote);$('#home-piano-status').textContent=piano?.audio.error??'6678 = E E F G · E Release';
    $('#discoveries').textContent = `Visited ${visited.size} / ${districts.length}`;
    $('#ego-guide').hidden = !entered || overview || Boolean(ego.active) || $('#map-dialog').open || !['ego','workshop-pool'].includes(zoneKey) || home.active;
    const showPool=entered&&!overview&&!ego.active&&!$('#map-dialog').open&&!home.active&&zoneKey==='workshop-pool';
    $('#pool-controls').hidden=!showPool;if(showPool)$('#ego-guide').hidden=true;
    const poolState=workshopPool.state(),flowInput=$('#pool-flow');
    if(document.activeElement!==flowInput)flowInput.value=String(poolState.flowRate);
    flowInput.disabled=poolState.full;
    $('#pool-flow-value').textContent=poolState.full?'Full · Auto-closed':poolState.flowRate===0?'Paused':poolState.flowRate+'×';
    $('#pool-depth').textContent=`Depth ${poolState.depth.toFixed(2)} m · ${poolState.full?'Inlet closed automatically':poolState.flowing?`Rising ${(poolState.risePerSecond*100).toFixed(2)} cm/s`:'Fill paused'}`;
    $('#cup-controls').hidden=!entered||overview||Boolean(ego.active)||$('#map-dialog').open||home.active||zoneKey!=='cup-fill';
    const cupState=cupFill.state(),cupInput=$('#cup-flow');
    if(document.activeElement!==cupInput)cupInput.value=String(cupState.flowRate);
    cupInput.disabled=cupState.full;
    $('#cup-flow-value').textContent=cupState.full?'Full · Auto-closed':cupState.flowRate===0?'Paused':cupState.flowRate+'×';
    $('#cup-volume').textContent=`Volume ${Math.round(cupState.volumeMl)} mL · ${cupState.full?'Faucet closed':cupState.flowing?'Filling':'Paused'}`;
    $('#ego-load').textContent = egoError ? `Failed to load: ${egoError}. Refresh to retry.` : ego.ready ? 'Jump to any station or step close and press E. You can keep moving and looking around.' : 'Loading hands and arms…';
    document.body.classList.toggle('ego-active', Boolean(ego.active));
    $('#ego-player').hidden = !ego.active;
    if (ego.active) {
      $('#ego-title').textContent = ego.stations.get(ego.active).title;
      $('#ego-phase').textContent = ego.current?.phase ?? '';
      $('#ego-piano-mode').hidden = ego.active !== 'piano'; $('#ego-audio').hidden = ego.active !== 'piano';
      $('#ego-audio').textContent = ego.audio[ego.pianoMode].enabled ? 'Audio On' : 'Enable Audio';
    }
    for (const button of document.querySelectorAll('[data-zone]')) {
      button.classList.toggle('active', button.dataset.zone === zoneKey);
      button.querySelector('b').textContent = visited.has(button.dataset.zone) ? '✓' : '↗';
    }
    drawMap($('#minimap'), false);
    if ($('#map-dialog').open) drawMap($('#atlas'), true);
  }
  function render(replayPose=null) {
    // Continuous inlet is an analytic function of shared world time. Scrubbing
    // cannot accumulate integration drift; offline replay uses the saved parameter.
    if(!offline)workshopPool.setTime(seconds);
    if(!offline)cupFill.setTime(seconds);
    scene.background=actor.position[0]>4600?lunarSky:theme==='semantic'?semanticSky:whiteBackground;
    scene.userData.backgroundKind=actor.position[0]>4600?'lunar-stars':'earth';
    const snapshot = baseSnapshot(); actor.environment(snapshot);
    ego.setTraveler(actor);home.setTraveler(actor);
    if(!offline&&ego.active==='phone-pickup'&&!ego.release)ego.poseHands();
    const pose = replayPose??(overview ? (actor.position[0]>4600?{position:[5080,100,110],target:[5000,0,0]}:{position: [355, 340, 420], target: [80, 0, -8]}) : actor.camera());lastPose=pose;
    // Atmospheric visibility follows the observer, not a remote rocket launch.
    // Increasing camera altitude gradually opens the view for onboard flight.
    const altitude=Math.max(0,Math.min(1,(pose.position[1]-30)/150));
    scene.fog=overview||actor.position[0]>4600||altitude>=1?null:scene.userData.worldFog;
    if(scene.fog){scene.fog.color.set(theme==='semantic'?'#d8eaf5':whiteProfile.fog?.color??whiteProfile.background);scene.fog.near=whiteProfile.fog.near+altitude*200;scene.fog.far=whiteProfile.fog.far+altitude*1000;}
    camera.far=overview?1800:actor.position[0]>4600?1200:world.rules.capture.far+altitude*(1200-world.rules.capture.far);
    camera.near = pose.near ?? world.rules.capture.near;
    camera.fov = pose.fov ?? (overview ? 58 : viewFov(world, pose));
    camera.position.fromArray(pose.position); camera.lookAt(new THREE.Vector3().fromArray(pose.target)); camera.updateProjectionMatrix();
    if(!replayPose)steering.update(actor,pose,theme);
    const visibleSnapshot=steering.filter(snapshotForView(actor.decorate(snapshot,!overview),parts,pose));
    visibleSnapshot.hiddenEntities=[...(visibleSnapshot.hiddenEntities??[]),...REPLACED_ENTITIES];
    if(rocket.inside())visibleSnapshot.visiblePartKeys=visibleSnapshot.visiblePartKeys.filter(k=>!parts.get(k)?.insideWindow);
    adapter.update(visibleSnapshot);camera.updateMatrixWorld(true);
    avatars.update(actors,actor,snapshot);
    home.render(renderer,camera,()=>adapter.render(renderer,camera),{overview,first:actor.perspective==='first'&&!actor.vehicleKey});
    // Portable hands use the same existing home-hand overlay in indoor views.
    if(home.renderState.insideView&&(ego.active==='phone-pickup'||(offline&&ego.recordedActive==='phone-pickup'))&&!overview&&actor.perspective==='first'){
      const objects=[ego.handRoot,ego.stations.get('phone-pickup').object],saved=objects.map(o=>({o,parent:o.parent,index:o.parent.children.indexOf(o),position:o.position.clone(),quaternion:o.quaternion.clone(),scale:o.scale.clone()}));
      const auto=renderer.autoClear,bottles=home.bottleCopies.map(({copy})=>copy.visible);
      try{for(const {o} of saved){o.updateWorldMatrix(true,false);const m=home.toLocal.clone().multiply(o.matrixWorld);home.handScene.add(o);m.decompose(o.position,o.quaternion,o.scale);}home.bottleCopies.forEach(({copy})=>copy.visible=false);renderer.autoClear=false;renderer.clearDepth();renderer.render(home.handScene,home.cameraFrom(camera));}
      finally{for(const {o,parent,index,position,quaternion,scale} of saved){parent.add(o);parent.children.splice(parent.children.indexOf(o),1);parent.children.splice(index,0,o);o.position.copy(position);o.quaternion.copy(quaternion);o.scale.copy(scale);o.updateMatrixWorld(true);}home.bottleCopies.forEach(({copy},i)=>copy.visible=bottles[i]);renderer.autoClear=auto;}
    }

  }
  function setOverview(value) {
    recorder?.note('overview',{value,cut:true});
    if (ego.active) exitEgo(true);
    overview = value; pressed.clear(); jump = false;home.cancel();
    document.body.classList.toggle('overview', value); $('#overview-bar').hidden = !value;
    if (value && document.pointerLockElement) document.exitPointerLock();
    render(); updateHud();
  }
  function begin() { entered = true; document.body.classList.add('entered'); $('#welcome').hidden = true; }
  function teleport(key) {
    if(rocket.data.phase!=='landed'){toast('Wait for the rocket to land before teleporting');return;}rocket.cancelRide();
    recorder?.note('teleport',{zone:key,cut:true});
    if (!world.zones.some(zone => zone.key === key)) throw new Error(`Unknown district: ${key}`);
    if (ego.active) exitEgo(true);
    home.leave();actor.inHome=false;begin(); setOverview(false); actor.teleport(key, baseSnapshot());home.resetTraveler(actor); actor.setPerspective('first');if(key==='cup-fill')actor.pitch=-.61;
    pressed.clear(); jump = false; render(); updateHud();
  }
  function interact() {
    if (overview) return;timeline.branch();recorder?.note('interact',{travelerId:actor.id,worldTime:seconds});
    if(home.active||home.exteriorTarget(actor)||home.interactions.active){lastInteraction={action:'home-interact',target:home.interact(actor)};timeline.changed();render();updateHud();return lastInteraction;}
    const rocketAction=rocket.interact();if(rocketAction){timeline.changed();lastInteraction=rocketAction;toast(rocketAction.message);render();updateHud();return rocketAction;}
    if (ego.active) { exitEgo(); return {action: 'exit-ego'}; }
    const nearby = !home.active && !actor.vehicleKey && ego.nearby(actor.position);
    if (nearby) {
      if (!ego.ready) { toast(egoError ? `Hand rig failed to load: ${egoError}` : 'Hands and arms are still loading.'); return {action: 'loading'}; }
      ego.setTraveler(actor); ego.enter(nearby.id);
      document.body.classList.add('ego-active'); render(); updateHud();
      return {action: 'enter-ego', id: nearby.id};
    }
    lastInteraction = actor.interact(baseSnapshot());timeline.changed();
    const messages = {enter: 'Entered driver seat · W/S drive, A/D steer', exit: 'Exited vehicle', open: 'Door opened', close: 'Door closed', blocked: 'Not enough space here — try moving slightly', none: 'Approach a car door or room door and press E'};
    toast(messages[lastInteraction.action] ?? lastInteraction.action); render(); updateHud(); return lastInteraction;
  }
  function togglePhone(){
    if(!ego.ready){toast('Phone and hand rigs are still loading');return;}
    if(actor.vehicleKey){toast('Exit the vehicle before taking out the phone');return;}
    begin();if(overview)setOverview(false);
    recorder?.note('phone-toggle',{});
    if(ego.active==='phone-pickup')ego.releaseHands('Putting phone away');
    else {home.cancel();ego.setTraveler(actor);ego.enter('phone-pickup');document.body.classList.add('ego-active');}
    render();updateHud();
  }
  function exitEgo(immediate = false) {
    if (immediate) ego.exit(); else ego.releaseHands();
    render(); updateHud();
  }
  function goToStation(id) {
    const station = ego.stations.get(id); if (!station) throw new Error('Unknown interaction');
    if (actor.vehicleKey) { toast('Exit the vehicle before visiting a station.'); return false; }
    if (ego.active) exitEgo(true);home.leave();actor.inHome=false; begin(); setOverview(false);
    actor.environment(baseSnapshot());
    const candidate = [station.position[0], 0, station.position[2] + (['phone-pickup', 'hands-raise'].includes(id) ? .25 : .08)];
    candidate[1] = actor.support(candidate, Infinity);
    while (actor.blocked(candidate) && candidate[2] < station.position[2] + .8) candidate[2] += .025;
    if (!Number.isFinite(candidate[1]) || actor.blocked(candidate)) throw new Error('No clear standing spot in front of station');
    actor.position = candidate; actor.yaw = 0; actor.pitch = ({piano: -.85, 'bottle-pickup': -.8, 'steering-wheel': -.65, 'door-push': -.55, 'phone-pickup': -.15, 'hands-raise': -.4})[id]; actor.setPerspective('first');
    actor.jumpHeight = 0; actor.jumpVelocity = 0; actor.flying = false;
    home.resetTraveler(actor);pressed.clear(); jump = false; render(); updateHud(); return true;
  }
  function togglePerspective() { if (overview) setOverview(false); actor.setPerspective(actor.perspective === 'first' ? 'third' : 'first'); render(); updateHud(); }
  function openMap() {
    home.cancel();
    if (ego.active) exitEgo(true);
    if (document.pointerLockElement) document.exitPointerLock(); pressed.clear(); jump = false;
    if (!$('#map-dialog').open) $('#map-dialog').showModal(); updateHud();
  }
  function closeMap() { $('#map-dialog').close(); }
  function requestLook() {
    if (!entered || overview || $('#map-dialog').open) return;
    if (isSecureContext && renderer.domElement.requestPointerLock) {
      const request = renderer.domElement.requestPointerLock(); request?.catch(() => toast('Drag with the mouse to look around.'));
    }
  }
  $('#start').onclick = () => { begin(); requestLook(); toast('Ready to explore. Press M for map, E near doors or vehicles.'); };
  $('#map-open').onclick = openMap; $('#minimap-open').onclick = openMap;
  $('#map-close').onclick = closeMap;
  $('#map-dialog').addEventListener('close', () => { pressed.clear(); updateHud(); });
  $('#overview').onclick = () => { closeMap(); begin(); setOverview(true); };
  $('#return').onclick = () => setOverview(false);
  $('#material').onclick = () => {
    if(recorder?.active||recorder?.busy)return;
    theme = theme === 'white' ? 'semantic' : 'white';
    // Rebuild only on an explicit material switch, keeping one adapter in memory.
    adapter.rebuild(theme);home.linkAvatar(adapter);avatars?.rebind(adapter); ego.setTheme(theme);home.setTheme(theme);workshopPool.setTheme(theme);cupFill.setTheme(theme); $('#material').textContent = theme === 'white' ? 'White Clay' : 'Semantic'; render();
  };
  $('#districts').innerHTML = districts.map(district => `<button data-zone="${district.key}"><strong>${district.name}</strong><b>↗</b><small>${district.subtitle}</small></button>`).join('');
  for (const button of document.querySelectorAll('[data-zone]')) button.onclick = () => { closeMap(); teleport(button.dataset.zone); toast(`Arrived at ${districts.find(d => d.key === button.dataset.zone).name}`); };
  $('#ego-stations').innerHTML = EGO_STATIONS.map(station => `<button data-station="${station.id}">${station.title}<small>${station.description}</small></button>`).join('')+'<button id="workshop-pool-visit">Pool<small>Pool ladder · continuous fill</small></button><button id="cup-fill-visit">Clear Cup Fill<small>Rising level · auto-stop</small></button>';
  $('#workshop-pool-visit').onclick=()=>teleport('workshop-pool');
  function setPoolFlow(rate) {
    if(!Number.isFinite(rate)||rate<0||rate>4)throw Error('Flow rate must be between 0× and 4×');
    recorder?.checkpoint();timeline.branch();workshopPool.setFlowRate(rate,seconds);timeline.changed();
    recorder?.note('pool-flow',{rate,worldTime:seconds});render();updateHud();recorder?.checkpoint();
    return workshopPool.state();
  }
  $('#pool-flow').oninput=event=>setPoolFlow(Number(event.target.value));
  function configureCup(rate,{restart=false}={}) {
    if(!Number.isFinite(rate)||rate<0||rate>4)throw Error('Flow rate must be between 0× and 4×');
    recorder?.checkpoint();timeline.branch();cupFill.setFlowRate(rate,seconds);if(restart)cupFill.restart(seconds);timeline.changed();
    recorder?.note(restart?'cup-restart':'cup-flow',{rate:cupFill.flowRate,worldTime:seconds});render();updateHud();recorder?.checkpoint();return cupFill.state();
  }
  $('#cup-flow').oninput=event=>configureCup(Number(event.target.value));
  $('#cup-restart').onclick=()=>configureCup(cupFill.flowRate,{restart:true});
  $('#cup-fill-visit').onclick=()=>teleport('cup-fill');
  for (const button of document.querySelectorAll('[data-station]')) button.onclick = () => goToStation(button.dataset.station);
  $('#ego-exit').onclick = () => exitEgo();
  $('#ego-piano-mode').onchange = event => { ego.setPianoMode(event.target.value); render(); updateHud(); };
  $('#ego-audio').onclick = async () => { try { await ego.enableAudio(); updateHud(); } catch (error) { toast(`Audio failed to load: ${error.message}`); } };

  const launchRocket=()=>{if(home.active){toast('Head to B06 Rocket Launchpad first');return;}timeline.branch();const result=rocket.launch();timeline.changed();recorder?.note('rocket-launch',{source:'L',action:result.action});toast(result.message);render();updateHud();};
  $('#rocket-launch').onclick=launchRocket;

  addEventListener('keydown', event => {
    if(event.code==='KeyP'&&!event.ctrlKey&&!event.metaKey&&!event.altKey&&!['INPUT','TEXTAREA','SELECT'].includes(event.target.tagName)){event.preventDefault();if(!event.repeat)toggleRecording();return;}
    if (['INPUT','TEXTAREA','SELECT'].includes(event.target.tagName) || event.target.isContentEditable || event.target.closest?.('#world-time-panel')) return;
    if (['KeyW', 'KeyA', 'KeyS', 'KeyD', 'KeyJ', 'KeyK', 'KeyL', 'KeyE', 'KeyV', 'KeyM', 'KeyN', 'Space', 'ShiftLeft', 'ShiftRight'].includes(event.code)) event.preventDefault();
    if (event.code === 'KeyM' && !event.repeat) { $('#map-dialog').open ? closeMap() : openMap(); return; }
    if (event.code === 'KeyN' && !event.repeat) {if($('#map-dialog').open)closeMap();togglePhone();return;}
    if ($('#map-dialog').open || !entered || overview) return;
    pressed.add(event.code);if(!event.repeat)recorder?.note('keydown',{code:event.code});
    if (event.repeat) return;
    if(/^(Digit|Numpad)[1-9]$/.test(event.code)&&home.active){timeline.branch();home.setTraveler(actor);home.interactions.pianoPlay?.keyDown(event.code.at(-1));event.preventDefault();}
    if (event.code === 'KeyE') interact();
    if (event.code === 'KeyL') launchRocket();
    if (event.code === 'KeyV') togglePerspective();
    if (event.code === 'Space') jump = true;
  });
  addEventListener('keyup', event => {recorder?.note('keyup',{code:event.code});pressed.delete(event.code);if(/^(Digit|Numpad)[1-9]$/.test(event.code))home.interactions.pianoPlay?.keyUp(event.code.at(-1));});
  addEventListener('blur', () => { pressed.clear(); jump = false; dragging = null;home.cancel(); });
  document.addEventListener('visibilitychange', () => { pressed.clear(); jump = false; lastTime = null; if(document.hidden)home.cancel();if (document.hidden) ego.stopAudio(); else if (ego.active) ego.restartAudio(); });
  document.addEventListener('pointerlockchange', () => { pressed.clear(); dragging = null;if(!document.pointerLockElement)home.cancel(); });
  document.addEventListener('pointerlockerror', () => toast('Drag with the mouse to look around.'));
  renderer.domElement.addEventListener('pointerdown', event => {
    if (!entered || overview || $('#map-dialog').open) return;
    dragging = {id: event.pointerId, x: event.clientX, y: event.clientY};
    renderer.domElement.setPointerCapture(event.pointerId); requestLook();
  });
  const stopDrag = () => dragging = null;
  renderer.domElement.addEventListener('pointerup', stopDrag);
  renderer.domElement.addEventListener('pointercancel', stopDrag);
  document.addEventListener('pointermove', event => {
    if (!entered || overview || $('#map-dialog').open) return;
    if (document.pointerLockElement === renderer.domElement) actor.look(event.movementX, event.movementY);
    else if (dragging?.id === event.pointerId) { actor.look(event.clientX - dragging.x, event.clientY - dragging.y); dragging.x = event.clientX; dragging.y = event.clientY; }
  });

  // The atlas is drawn from actual entity footprints and zone coordinates.
  // It is a navigational overlay, never additional world geometry.
  function drawMap(canvas, full) {
    const ctx = canvas.getContext('2d'), width = canvas.width, height = canvas.height;
    const lunar=actor.position[0]>4600;
    const scale = Math.min(width / (full?540:480), height / 430), ox = width / 2-(lunar?5000:85)*scale, oz = height / 2+(lunar?0:8)*scale;
    const at = (x, z) => [ox + x * scale, oz + z * scale];
    ctx.fillStyle = lunar?'#394047':'#1b342e'; ctx.fillRect(0, 0, width, height);
    const rect = (x, z, w, h, color) => { const [u, v] = at(x, z); ctx.fillStyle = color; ctx.fillRect(u, v, w * scale, h * scale); };
    rect(-570, -700, 620, 1400, '#294238'); rect(235, -1100, 150, 2200, '#445246'); rect(385, -1500, 1300, 3000, '#25454a');
    ctx.strokeStyle = '#ffffff08'; ctx.lineWidth = 1;
    for (let x = -500; x <= 500; x += 50) { ctx.beginPath(); ctx.moveTo(...at(x, -600)); ctx.lineTo(...at(x, 600)); ctx.stroke(); }
    for (let z = -600; z <= 600; z += 50) { ctx.beginPath(); ctx.moveTo(...at(-600, z)); ctx.lineTo(...at(600, z)); ctx.stroke(); }
    const blockColors=['#53674c','#576558','#4d7159','#746851','#686759','#657770','#416547','#626e64','#68725d','#6b6350','#526e67','#57755f'];
    for(const [i,b] of world.blocks.entries()){
      const [l,n]=b.bounds.min,[r,s]=b.bounds.max;
      rect(l,n,r-l,s-n,blockColors[i]);
      const [u,v]=at(l,n);ctx.strokeStyle='#c0d0b560';ctx.lineWidth=1;ctx.strokeRect(u,v,(r-l)*scale,(s-n)*scale);
    }
    for(const street of world.streets){
      const h=street.width/2,w=street.width+2*street.sidewalk;
      if(street.axis==='z'){rect(street.at-w/2,street.from,w,street.to-street.from,'#718471');rect(street.at-h,street.from,street.width,street.to-street.from,'#a1ad94');}
      else{rect(street.from,street.at-w/2,street.to-street.from,w,'#718471');rect(street.from,street.at-h,street.to-street.from,street.width,'#a1ad94');}
    }
    rect(HOME_SITE.origin[0]-HOME_SITE.width/2,HOME_SITE.origin[2]-HOME_SITE.depth/2,HOME_SITE.width,HOME_SITE.depth,'#c5d9b0');
    rect(40, 25, 34, 23, '#68846a');
    for (const station of EGO_STATIONS) rect(station.position[0] - 1.5, station.position[2] - 1.5, 3, 3, '#c5d9b0');
    for (const entity of world.entities) {
      if (entity.type === 'tree') { ctx.fillStyle = '#59715a'; ctx.beginPath(); ctx.arc(...at(entity.position[0], entity.position[2]), 2.5 * scale, 0, Math.PI * 2); ctx.fill(); }
      if (['building', 'room', 'pool'].includes(entity.type)) {
        const p = at(entity.position[0], entity.position[2]); ctx.save(); ctx.translate(...p); ctx.rotate(-entity.yaw);
        ctx.fillStyle = '#a3b096'; const w = (entity.params.width ?? 8) * scale, h = (entity.params.depth ?? 6) * scale; ctx.fillRect(-w / 2, -h / 2, w, h); ctx.restore();
      }
    }
    if (full) {
      for(const b of world.blocks){
        const [u,v]=at(b.center[0],b.bounds.min[1]+5);ctx.textAlign='center';ctx.font='bold 14px system-ui';
        const label=b.bounds.max[0]-b.bounds.min[0]<40?b.code:`${b.code} ${b.name}`,width=ctx.measureText(label).width;
        ctx.fillStyle='#142a26de';ctx.fillRect(u-width/2-4,v-15,width+8,22);ctx.fillStyle='#e3ecd6';ctx.fillText(label,u,v+1);
      }
      ctx.font = '20px system-ui'; ctx.textAlign = 'center'; ctx.fillStyle = '#bed0b7';
      ctx.fillText('WEST MEADOW', ...at(-260, -175)); ctx.fillText('EAST BEACH', ...at(315, -175));
      ctx.fillStyle = '#9bc0c3'; ctx.fillText('SEA', ...at(430, 120));
      const labelOffsets = {interior: [-135, 78], ego: [105, 15]};
      for (const district of districts) {
        if(district.key.startsWith('block-'))continue;
        const [x, , z] = district.zone.spawn, p = at(x, z);
        ctx.fillStyle = visited.has(district.key) ? '#c5e3b6' : '#92aa96'; ctx.beginPath(); ctx.arc(...p, 5, 0, Math.PI * 2); ctx.fill();
        if (labelOffsets[district.key]) {
          const [dx, dy] = labelOffsets[district.key]; ctx.strokeStyle = '#9cb39880'; ctx.beginPath(); ctx.moveTo(...p); ctx.lineTo(p[0] + dx, p[1] + dy); ctx.stroke();
          ctx.fillStyle = '#d5e4d0'; ctx.font = '17px system-ui'; ctx.fillText(district.name, p[0] + dx, p[1] + dy - 10);
        }
      }
    }
    if(lunar){ctx.fillStyle='#d2d6ca';ctx.font='20px system-ui';ctx.textAlign='center';ctx.fillText('Lunar Surface · Ship Platform',...at(5000,-25));const q=at(rocket.data.position[0],rocket.data.position[2]);ctx.fillRect(q[0]-5,q[1]-5,10,10);}
    for(const other of actors.filter(a=>a!==actor)){const q=at(other.position[0],other.position[2]);ctx.fillStyle='#f3cc89';ctx.beginPath();ctx.arc(...q,full?7:5,0,Math.PI*2);ctx.fill();ctx.font=(full?'16':'10')+'px system-ui';ctx.fillText(other.name,q[0]+9,q[1]);}
    const p = at(actor.position[0], actor.position[2]);
    // Clamp the map marker at its edge when exploring beyond the atlas bounds.
    p[0] = Math.max(12, Math.min(width - 12, p[0])); p[1] = Math.max(12, Math.min(height - 12, p[1]));
    ctx.save(); ctx.translate(...p); ctx.rotate(-actor.yaw); const size = full ? 12 : 9;
    ctx.shadowBlur = 14; ctx.shadowColor = '#cbffbe'; ctx.fillStyle = '#d2f3bc'; ctx.beginPath(); ctx.moveTo(0, -size); ctx.lineTo(size * .7, size * .8); ctx.lineTo(0, size * .4); ctx.lineTo(-size * .7, size * .8); ctx.closePath(); ctx.fill(); ctx.restore();
    ctx.fillStyle = '#a6c1b1'; ctx.font = `${full ? 20 : 16}px system-ui`; ctx.textAlign = 'left'; ctx.fillText('N ↑', full ? 24 : 15, full ? 34 : 25);
  }
  window.mainworld = {ready: true, state,seekWorldTime,configureWorldTime,addTraveler,selectTraveler,getTravelers:travelerSamples,advanceAgents,getTimeline:()=>timeline.state(), setWhiteProfile, toggleRecording, getRecorder:()=>recorder, getRocket:()=>rocket, getWorld: () => ({...world,rules:adapter.world.rules}), teleport, interact, setOverview,
    getWorkshopPool:()=>workshopPool, setPoolFlow, getCupFill:()=>cupFill, configureCup, getCabinSteeringManifest:()=>steering.manifest(),getHomeManifest:()=>home.manifest(),getHomeScene:()=>home.home.source.toJSON(),getHomeBuilding:()=>home.buildingScene(),
    goToStation, exitEgo, getEgoManifest: () => ego.manifest(), getEgoColliders: () => ego.colliders,
    getEgoDiagnostics: () => ({nearby: ego.nearby(actor.position)?.id ?? null, seamError: ego.seamError(), blocked: actor.blocked(actor.position), pianoContacts: ego.pianoContacts()}),
    seekEgo: value => { ego.setTraveler(actor); ego.pause(); ego.seek(value); render(); updateHud(); return ego.getState(); },
    setPlaying: value => playing = Boolean(value), setPerspective: value => { actor.setPerspective(value); render(); updateHud(); },
    advance(input,duration){return advanceAgents({[actor.id]:input},duration)},
  };
  let savedProfile;try{savedProfile=localStorage.getItem('mainworld.whiteProfile');}catch{}
  const requestedProfile=new URL(location.href).searchParams.get('whiteProfile')??savedProfile;
  setWhiteProfile(WHITE_PROFILES[requestedProfile]?requestedProfile:WHITE_PROFILE.id,{persist:false});
  const steeringReady=steering.initialize().then(()=>{render();updateHud();}).catch(error=>toast('Cabin hand rig failed to load: '+error.message));
  const homeReady=home.initialize(renderer).then(()=>{render();updateHud();}).catch(error=>toast('Interior hand rig failed to load: '+error.message));
  const egoReady=ego.initialize().then(() => { render(); updateHud(); }).catch(error => { egoError = error.message; updateHud(); });
  const recordingControls=['#material','#ego-piano-mode'];
  recorder=new WorldRecorder({world,scene,home,ego,steering,rocket,workshopPool,cupFill,camera,adapter,getActor:()=>actor,actor,getTravelers:travelerSamples,restoreTravelers,describe:input=>({time:seconds,worldClock:timeline.state(),activeTravelerId:actor.id,travelers:travelerSamples(),pose:lastPose,input,overview,profile:whiteProfile})},{
    prepare:async()=>{
      await Promise.all([steeringReady,homeReady,egoReady]);if(!steering.ready||!ego.ready||!home.state().ready)throw Error('Hand assets have not finished loading');
      begin();
      if(theme!=='white'){theme='white';adapter.rebuild(theme);home.linkAvatar(adapter);avatars?.rebind(adapter);ego.setTheme(theme);home.setTheme(theme);workshopPool.setTheme(theme);cupFill.setTheme(theme);$('#material').textContent='White Clay';}
      document.body.classList.add('recording');for(const id of recordingControls)$(id).disabled=true;render();
    },
    restore:()=>{document.body.classList.remove('recording');for(const id of recordingControls)$(id).disabled=false;},
    change:s=>{
      $('#record-toggle').disabled=s.busy;$('#record-toggle').textContent=s.active?'■ P · Stop':s.busy?'Saving…':'● P · Record';
      $('#record-status').hidden=!s.id&&!s.error&&!s.busy;
      const elapsed=Math.floor(s.seconds),clock=String(Math.floor(elapsed/60)).padStart(2,'0')+':'+String(elapsed%60).padStart(2,'0');
      const automatic=s.result?.renders?.find(r=>r.id===s.result.autoRenderId);
      const autoLabel=automatic?({queued:'Trajectory saved · V4 video & depth queued',preparing:'Trajectory saved · exporting V4 video & depth',complete:'V4 video, depth & reprojection bundle ready',failed:'Trajectory saved · auto-export failed, open files to retry'}[automatic.state]??''):null;
      const label=s.error?'Save error: '+s.error:s.active?'Recording · '+clock+' · '+s.frames+' samples':s.busy?'Saving trajectory…':autoLabel??({saved:'Trajectory saved · open files to view or export',queued:'Trajectory saved · queued for export',preparing:'Trajectory saved · exporting V4 bundle',complete:'Recording saved · V4 bundle ready','prepare-failed':'Trajectory saved · export failed'}[s.result?.state]??'');
      $('#record-message').textContent=label;$('#record-recover').hidden=!s.error;
      if(s.result?.id){$('#record-files').hidden=false;$('#record-files').href=s.result.url??('./runs/recordings/'+s.result.id+'/');}
    }
  });
  async function toggleRecording(){try{if(recorder.busy){if(recorder.active)recorder.stopRequested=true;return;}if(recorder.active)await recorder.stop();else {await recorder.start();lastTime=null;if(recorder.active)toast('Recording started · Press P again to stop and export');}}catch(e){toast(e.message);}}
  $('#record-toggle').onclick=()=>toggleRecording();
  $('#record-recover').onclick=()=>recorder.recover().catch(e=>toast(e.message));
  recorder.pendingSessions().then(rows=>{if(rows.length){$('#record-status').hidden=false;$('#record-message').textContent='Unsaved recording pending recovery';$('#record-recover').hidden=false;}}).catch(()=>{});
  addEventListener('beforeunload',event=>{if(recorder.active||recorder.pending||recorder.busy){event.preventDefault();event.returnValue='';}});
  window.mainworld.offline={ready:false};
  Promise.all([steeringReady,homeReady,egoReady]).then(async()=>{
    if(!offline)return;playing=false;
    const {RecordingRegistry}=await import('./recording/registry.mjs');let compact,registry;
    window.mainworld.offline={ready:true,initialize(catalog,settings){
      if(ego.pianoMode!==catalog.pianoMode)ego.setPianoMode(catalog.pianoMode);
      compact=new CompactState(recorder.runtime);
      if(JSON.stringify(compact.catalog)!==JSON.stringify(catalog))throw Error('Trajectory catalog does not match frozen world');
      setWhiteProfile(settings.profile,{persist:false});
      whiteProfile={...whiteProfile,exposure:settings.exposure??whiteProfile.exposure,hemisphere:{...whiteProfile.hemisphere,intensity:settings.hemisphereIntensity??whiteProfile.hemisphere.intensity},sun:{...whiteProfile.sun,intensity:settings.sunIntensity??whiteProfile.sun.intensity}};renderer.toneMappingExposure=whiteProfile.exposure;scene.userData.whiteProfile=whiteProfile;scene.children.find(o=>o.isHemisphereLight).intensity=whiteProfile.hemisphere.intensity;sun.intensity=whiteProfile.sun.intensity;home.setWhiteProfile(whiteProfile);
      registry=new RecordingRegistry(recorder.runtime);
      return {geometry:registry.manifest,world:{...world,rules:{...world.rules,style:{...world.rules.style,whiteProfile,whiteAlbedo:whiteProfile.albedo}}}};
    },expand(sample){
      compact.apply(sample);seconds=sample.time;overview=sample.overview;render(sample.pose);
      const x=registry.sample({time:seconds,traveler:sample.actor,input:sample.input,events:sample.events,overview,first:actor.perspective==='first'&&!actor.vehicleKey});
      // Interactions are restored from parameters; do not call live playback state getters.
      x.record.compactSource={frame:sample.frame,seconds:sample.seconds};x.record.worldTime=sample.worldTime??sample.time;x.record.worldClock=sample.worldClock;x.record.activeTravelerId=sample.activeTravelerId;x.record.travelers=sample.travelers;x.record.interactionParameters={home:sample.home,ego:sample.ego,steering:sample.steering,...(sample.workshopPool?{workshopPool:sample.workshopPool}:{}),...(sample.cupFill?{cupFill:sample.cupFill}:{})};
      return {record:x.record,state:Array.from(x.state)};
    }};
  }).catch(error=>{window.mainworld.offlineError=error.stack;});
  render(); updateHud();
  function animate(now) {
    const due=recorder.due(now);
    const wallNow=performance.now(),elapsed=lastTime===null?0:Math.max(0,(wallNow-lastTime)/1000),dt=Math.min(.05,elapsed);lastTime=wallNow;
    let input={};
    if (playing) {
      input = !entered || overview || $('#map-dialog').open ? {} : {forward: Number(pressed.has('KeyW')) - Number(pressed.has('KeyS')), side: Number(pressed.has('KeyD')) - Number(pressed.has('KeyA')), vertical: Number(pressed.has('KeyJ')) - Number(pressed.has('KeyK')), run: pressed.has('ShiftLeft') || pressed.has('ShiftRight'), jump};
      stepAgents({[actor.id]:input},dt,elapsed);
    }
    jump = false; render();
    if(due)recorder.capture(input,now);
    if (now - uiTime > 120) { updateHud(); uiTime = now; }
    requestAnimationFrame(animate);
  }
  if(!offline)requestAnimationFrame(animate);
} catch (error) { window.mainworldError = error.stack ?? String(error); fail(error); }
