import * as T from 'three';
import {buildWorld,SPAWN,ROUTES,WORLD_ID} from './world.mjs';
import {Arsenal,Spring,WEAPONS} from './combat.mjs';
import {loadBody,createBody,ViewArms} from './actors.mjs';
import {loadEnemyLayout} from './enemy-layout.mjs';
import {PLAYER_NAMES,initialPlayer,createPlayerAvatar} from './players.mjs';
import {WeaponSwitch} from './weapon-switch.mjs';
import {FIXED_STEP,damp,dampAngle,interpolateMotion} from './motion.mjs';
import {loadPoseLibrary} from './pose-library.mjs';
import {WHITE_PROFILE} from '../MainWorld/worldsystem/white-profile.mjs';
import {CombatCompactState,CombatRecorder,CombatRegistry} from './recording.mjs';

const $=s=>document.querySelector(s),v=a=>new T.Vector3(...a),clamp=T.MathUtils.clamp;
const params=new URLSearchParams(location.search),offlineMode=params.has('offline'),testMode=params.has('test');
function fail(e){window.mainworld4Error=e?.message??String(e);$('#fatal').textContent='Failed to load scene\n'+window.mainworld4Error;$('#fatal').hidden=false;}
addEventListener('error',e=>fail(e.error??e.message));addEventListener('unhandledrejection',e=>fail(e.reason));

try {
  const sceneId='courtyard';
  const renderer=new T.WebGLRenderer({canvas:$('#world'),antialias:true,powerPreference:'high-performance'});
  renderer.setPixelRatio(Math.min(devicePixelRatio,1.75));renderer.setSize(innerWidth,innerHeight,false);
  renderer.toneMapping=T.ACESFilmicToneMapping;renderer.toneMappingExposure=WHITE_PROFILE.exposure;
  const scene=new T.Scene();scene.background=new T.Color(WHITE_PROFILE.background);scene.fog=new T.Fog(WHITE_PROFILE.background,38,100);
  const hemi=new T.HemisphereLight(0xffffff,0x999999,2),sun=new T.DirectionalLight(0xffffff,2.1);sun.position.set(-3,7,4);scene.add(hemi,sun);
  const camera=new T.PerspectiveCamera(68,innerWidth/innerHeight,.025,160);camera.rotation.order='YXZ';scene.add(camera);
  const world=buildWorld(scene),arms=new ViewArms(camera),arsenal=new Arsenal(),weaponSwitch=new WeaponSwitch(),kick=new Spring(20,.72),cameraKick=new Spring(14,.8),sideKick=new Spring(18,.8);
  const [bodyModel,,poseLibrary,enemyLayout]=await Promise.all([loadBody(),arms.initialize(),loadPoseLibrary(),loadEnemyLayout()]);arms.setPoseLibrary(poseLibrary);
  const playerBody=createBody(bodyModel,'body',scene,true),playerAvatars=PLAYER_NAMES.map((_,id)=>createPlayerAvatar(bodyModel,id,scene,poseLibrary)),players=PLAYER_NAMES.map((_,id)=>initialPlayer(id,SPAWN));
  let activePlayerId=0,controlledSeconds=0,switchingPlayer=false,secondaryFireQueued=false;
  const enemyRecoilSpring=new Spring(20,.72);
  const secondaryArsenal=new Arsenal(),secondarySwitch=new WeaponSwitch(),secondarySprings=[new Spring(20,.72),new Spring(14,.8),new Spring(18,.8)];
  const enemies=ROUTES.map((route,i)=>{
    const placement=enemyLayout.enemies.find(e=>e.id===i),body=createBody(bodyModel,i,scene,false,'rifle');body.setAuthored(poseLibrary.enemyPose??poseLibrary.slots[placement.poseSlot]??poseLibrary.slots['rifle-hip']??poseLibrary.slots['rifle-aim']);
    body.mesh.userData.enemyId=i;
    return {id:i,body,placement,position:[...placement.position],hp:100,phase:0,moving:false,gait:0,vx:0,vz:0,yaw:T.MathUtils.degToRad(placement.rotation[1]),waypoint:1,path:[],think:0,shotDelay:2+i*.3,alert:false,fall:0,hit:0,flash:0,recoil:0,recoilVelocity:0};
  });
  const ray=new T.Raycaster(),player={position:[...SPAWN],yaw:0,pitch:-.022,vy:0,vx:0,vz:0,grounded:true};
  let time=0,health=100,kills=0,started=false,paused=true,playing=!testMode,aim=false,aimBlend=0,scope=false,damageFlash=0,hitTime=0,flashTime=0,bob=0,noticeTime=0,randomState=20260914;
  let lastTime=null,accumulator=0,hudTime=0,recordView=null,audioContext=null,muted=false,playerMoving=false,playerGait=0,previousMotion=null,presentedMotion=null,lastHitEnemyId=null;
  let whiteCapture=false;const displayColors=new Map();
  function setWhiteCapture(enabled){
    whiteCapture=enabled;
    scene.traverse(o=>{if(!o.isMesh)return;for(const material of Array.isArray(o.material)?o.material:[o.material]){
      if(!material.isMeshStandardMaterial)continue;if(!displayColors.has(material))displayColors.set(material,material.color.clone());
      material.color.copy(enabled?new T.Color(WHITE_PROFILE.albedo):displayColors.get(material));
    }});
  }
  const pressed=new Set(),effects=[];
  // Fixed pool: no changing topology while recording, and bounded live allocations.
  for(let i=0;i<24;i++){
    const mesh=new T.Mesh(new T.SphereGeometry(.025,6,4),new T.MeshBasicMaterial({color:'#a7774f'}));mesh.name='impact/'+i;mesh.visible=false;scene.add(mesh);effects.push({mesh,life:0});
  }
  let effectCursor=0;
  function random(){randomState=(Math.imul(randomState,1664525)+1013904223)>>>0;return randomState/4294967296;}
  function notify(text){$('#notice').textContent=text;$('#notice').hidden=false;noticeTime=2.4;}
  function sound(id='pistol'){
    if(muted||offlineMode)return;
    try{
      audioContext??=new (window.AudioContext||window.webkitAudioContext)();void audioContext.resume();
      const ctx=audioContext,duration=id==='sniper'?.3:.13,buffer=ctx.createBuffer(1,Math.ceil(ctx.sampleRate*duration),ctx.sampleRate),data=buffer.getChannelData(0);
      for(let i=0;i<data.length;i++)data[i]=(Math.random()*2-1)*Math.exp(-i/(data.length*.19));
      const src=ctx.createBufferSource(),filter=ctx.createBiquadFilter(),gain=ctx.createGain();src.buffer=buffer;filter.type='lowpass';filter.frequency.value=id==='sniper'?1900:3200;gain.gain.value=.12;src.connect(filter).connect(gain).connect(ctx.destination);src.start();
    }catch{}
  }
  function firstWorldHit(origin,direction,maxDistance=150){ray.set(origin,direction);ray.near=.002;ray.far=maxDistance;return ray.intersectObjects(world.rayObjects,false)[0]??null;}
  function lineClear(a,b){const delta=b.clone().sub(a),distance=delta.length();return !firstWorldHit(a,delta.normalize(),Math.max(.002,distance-.06));}
  // Navigation occupancy uses the same body capsule and solids as movement.
  const nodes=new Map();
  for(let x=-17;x<=17;x++)for(let z=-32;z<=24;z++){const y=world.groundHeight(x,z);if(!world.blocked([x,y,z],.4))nodes.set(x+','+z,[x,y,z]);}
  function nearest(point){let best=null,distance=Infinity;for(const [key,p] of nodes){const d=(p[0]-point[0])**2+(p[2]-point[2])**2;if(d<distance){best=key;distance=d;}}return best;}
  function pathTo(from,to){
    const start=nearest(from),end=nearest(to);if(start===end)return [nodes.get(end)];
    const queue=[start],previous=new Map([[start,null]]);let found=false;
    for(let i=0;i<queue.length&&!found;i++){
      const key=queue[i],[x,,z]=nodes.get(key);
      for(const [dx,dz] of [[1,0],[-1,0],[0,1],[0,-1]]){
        const next=(x+dx)+','+(z+dz);if(!nodes.has(next)||previous.has(next)||Math.abs(nodes.get(next)[1]-nodes.get(key)[1])>.28)continue;
        const midpoint=[(x+nodes.get(next)[0])/2,0,(z+nodes.get(next)[2])/2];midpoint[1]=world.groundHeight(midpoint[0],midpoint[2]);if(world.blocked(midpoint,.4))continue;
        previous.set(next,key);queue.push(next);if(next===end){found=true;break;}
      }
    }
    if(!found)return [];
    const path=[];for(let key=end;key!==start;key=previous.get(key))path.unshift(nodes.get(key));return path;
  }
  function move(position,dx,dz,radius=.32,avoid=null,controlledId=activePlayerId){
    const n=Math.max(1,Math.ceil(Math.hypot(dx,dz)/.1)),startX=position[0],startZ=position[2];
    for(let i=0;i<n;i++)for(const [axis,amount] of [[0,dx/n],[2,dz/n]]){
      if(amount===0)continue;
      const p=[...position];p[axis]+=amount;
      const oldFloor=world.groundHeight(position[0],position[2]),floor=world.groundHeight(p[0],p[2]),grounded=avoid||(controlledId===activePlayerId?player:players[controlledId].player).grounded;
      if(floor>position[1]+.28||avoid&&Math.abs(floor-oldFloor)>.28)continue;
      if(grounded&&Math.abs(floor-oldFloor)<=.28)p[1]=floor;
      const collision=enemies.some(e=>e!==avoid&&e.hp>0&&Math.abs(e.position[1]-p[1])<1.75&&Math.hypot(e.position[0]-p[0],e.position[2]-p[2])<radius+.3);
      if(world.blocked(p,radius)||collision)continue;
      if(combatants().some(a=>(avoid||a.id!==controlledId)&&a.health>0&&Math.abs(a.player.position[1]-p[1])<1.75&&Math.hypot(a.player.position[0]-p[0],a.player.position[2]-p[2])<radius+.32))continue;
      position[axis]=p[axis];position[1]=p[1];
    }
    return Math.hypot(position[0]-startX,position[2]-startZ);
  }
  function secondaryInput(){return {forward:Number(pressed.has('KeyI'))-Number(pressed.has('KeyK')),side:Number(pressed.has('KeyL'))-Number(pressed.has('KeyJ')),fire:pressed.has('Digit0')||pressed.has('Numpad0')};}
  function input(){return {secondary:secondaryInput(),forward:Number(pressed.has('KeyW'))-Number(pressed.has('KeyS')),side:Number(pressed.has('KeyD'))-Number(pressed.has('KeyA')),run:pressed.has('ShiftLeft')||pressed.has('ShiftRight'),jump:pressed.has('Space')};}
  function motionState(){return {position:[...player.position],bob,gait:playerGait,switchAmount:weaponSwitch.amount,players:combatants().map(p=>({position:[...p.player.position],yaw:p.player.yaw,bob:p.id===activePlayerId?bob:p.bob,gait:p.id===activePlayerId?playerGait:p.playerGait,switchAmount:p.id===activePlayerId?weaponSwitch.amount:(p.weaponSwitch?.amount??0),recoil:p.id===activePlayerId?kick.x:p.springs[0][0],roll:(p.id===activePlayerId?sideKick.x:p.springs[2][0])*.8})),enemies:enemies.map(e=>({position:[...e.position],yaw:e.yaw,phase:e.phase,gait:e.gait,fall:e.fall,recoil:e.recoil}))};}
  function syncMotion(){previousMotion=motionState();presentedMotion=previousMotion;accumulator=0;}
  function poseCamera(position=player.position){
    camera.position.set(position[0],position[1]+1.64,position[2]);
    camera.rotation.set(clamp(player.pitch+cameraKick.x,-1.48,1.48),player.yaw+sideKick.x,0,'YXZ');
    const targetFov=arsenal.selected==='sniper'?2*T.MathUtils.radToDeg(Math.atan(Math.tan(T.MathUtils.degToRad(68/2))/6)):arsenal.selected==='pistol'?53:49;
    camera.fov=T.MathUtils.lerp(68,targetFov,aimBlend);camera.updateProjectionMatrix();camera.updateMatrixWorld(true);
  }
  function poseVisuals(alpha=1){
    presentedMotion=interpolateMotion(previousMotion,motionState(),alpha);poseCamera(presentedMotion.position);
    poseBodies(presentedMotion);
    recordView={id:arsenal.selected,kick:kick.x,roll:sideKick.x*.8,bob:0,reload:arsenal.reloading?1-arsenal.reloading/arsenal.spec.reload:0,aim:aimBlend,flash:flashTime>0};
    if(weaponSwitch.phase==='exit'&&weaponSwitch.outgoingView)recordView={...weaponSwitch.outgoingView,flash:false};
    else if(weaponSwitch.active)recordView={...recordView,kick:0,roll:0,reload:0,aim:0,flash:false};
    recordView.switchAmount=presentedMotion.switchAmount;
    arms.pose(recordView);scene.updateMatrixWorld(true);
  }
  function poseBodies(motion){
    const roster=playerStates();for(const [id,avatar] of playerAvatars.entries()){const m=motion.players?.[id],state=roster[id];if(m){state.player.position=[...m.position];state.player.yaw=m.yaw;state.bob=m.bob;state.playerGait=m.gait;state.bodyRecoil=m.recoil??0;state.bodyRoll=m.roll??0;}avatar.pose(state,id===activePlayerId);}
    playerBody.root.visible=health>0;
    playerBody.setAuthored(poseLibrary.enemyPose??poseLibrary.slots[arsenal.selected+'-'+(aimBlend>.5?'aim':'hip')]??poseLibrary.slots[arsenal.selected+'-hip']);playerBody.root.position.fromArray(motion.position);playerBody.root.rotation.y=player.yaw+Math.PI;playerBody.pose(motion.bob,motion.gait);
    for(const [i,e] of enemies.entries()){const m=motion.enemies[i];e.body.root.position.fromArray(m.position);e.body.root.rotation.set(T.MathUtils.degToRad(e.placement.rotation[0])+m.fall*Math.PI/2,m.yaw,T.MathUtils.degToRad(e.placement.rotation[2]),'YXZ');e.body.root.position.y+=m.fall*.16;e.body.pose(m.phase,m.gait,e.hp>0?(m.recoil??0):0);e.body.material.color.set(whiteCapture?WHITE_PROFILE.albedo:e.hit>0?'#eee4cf':'#c8cebf');e.body.gun.flash.visible=e.flash>0&&e.hp>0;}
  }
  function shoot(){
    // Resolve shot direction before adding the new recoil impulse. Subsequent
    // shots use the already recoiled camera; the reticle and ray share one axis.
    poseVisuals();
    const origin=camera.position.clone(),direction=camera.getWorldDirection(new T.Vector3());
    const moving=pressed.has('KeyW')||pressed.has('KeyA')||pressed.has('KeyS')||pressed.has('KeyD');
    const spread=arsenal.spec.spread*(aimBlend>.95?(arsenal.selected==='sniper'?.025:.25):1)*(moving?2:1);
    direction.add(v([(random()-.5)*spread,(random()-.5)*spread,0]).applyQuaternion(camera.quaternion)).normalize();
    const impact=resolveBullet(origin,direction,arms.muzzle(),activePlayerId,arsenal.selected);
    const multiplier=aimBlend>.95?.72:1;
    kick.impulse(arsenal.spec.kick*multiplier);cameraKick.impulse(arsenal.spec.rise*14*multiplier);sideKick.impulse((random()-.5)*arsenal.spec.rise*5);
    flashTime=.045;sound(arsenal.selected);recorder?.note('shot',{playerId:activePlayerId,weapon:arsenal.selected,enemy:impact?.object.userData.enemyId??null,point:impact?.point.toArray()??null});
  }
  function resolveBullet(origin,direction,muzzle,shooterId,weaponId){
    ray.set(origin,direction);ray.near=.025;ray.far=150;
    const candidates=[...world.rayObjects,...enemies.filter(e=>e.hp>0).flatMap(e=>e.body.hitMeshes),...playerAvatars.flatMap((a,id)=>id!==shooterId&&(id===activePlayerId?health:players[id].health)>0?a.body.hitMeshes:[])],hit=ray.intersectObjects(candidates,false)[0];
    let impact=hit;
    // Muzzle obstruction also blocks shots when the camera looks over cover.
    const point=hit?.point??origin.clone().addScaledVector(direction,150),travel=point.clone().sub(muzzle);
    const barrel=muzzle.clone().sub(origin),nearCover=firstWorldHit(origin,barrel.clone().normalize(),barrel.length());
    const cover=firstWorldHit(muzzle,travel.clone().normalize(),travel.length());
    if(nearCover)impact=nearCover;else if(cover&&cover.distance<travel.length()-.025)impact=cover;
    if(impact){
      const effect=effects[effectCursor++%effects.length];effect.mesh.position.copy(impact.point).addScaledVector(direction,-.02);effect.life=.26;effect.mesh.visible=true;
      const id=impact.object.userData.enemyId;
      if(id!==undefined){const enemy=enemies[id],headshot=impact.point.y-enemy.position[1]>1.5,damage=WEAPONS[weaponId].damage*(headshot?2:1);enemy.hp=Math.max(0,enemy.hp-damage);enemy.hit=.14;enemy.alert=true;enemy.think=0;if(shooterId===activePlayerId){hitTime=.16;lastHitEnemyId=id;updateTargetHealth();}else{players[shooterId].hitTime=.16;players[shooterId].lastHitEnemyId=id;}
        if(!enemy.hp){enemy.moving=false;kills++;notify(headshot?'Headshot · Target down':'Target down');if(kills===enemies.length)endRound(true);}else notify(`${headshot?'Headshot':'Hit'} −${damage}`);
      }
    }
    return impact;
  }
  function endRound(won){
    paused=true;clearControls();$('#pause').hidden=false;$('#pause-title').textContent=won?'Sector Cleared':'Operation Ended';$('#pause-copy').textContent=won?`All ${enemies.length} targets defeated. Restart anytime or save this recording.`:`Defeated ${kills} / ${enemies.length} opponents. Use cover and reload before engaging.`;$('#resume').hidden=true;document.exitPointerLock?.();
  }
  function advancePlayerMotion(player,controls,dt,aiming,id){
    const len=Math.max(1,Math.hypot(controls.side,controls.forward)),speed=(controls.run&&!aiming?6.4:aiming?2.1:4.2),x=controls.side/len*speed,z=-controls.forward/len*speed,c=Math.cos(player.yaw),s=Math.sin(player.yaw),rate=controls.side||controls.forward?18:28;
    player.vx=damp(player.vx,c*x+s*z,rate,dt);player.vz=damp(player.vz,-s*x+c*z,rate,dt);
    if(Math.hypot(player.vx,player.vz)<.005)player.vx=player.vz=0;
    const before=[...player.position],distance=move(player.position,player.vx*dt,player.vz*dt,.32,null,id);
    // Contact cancels the blocked velocity component, preventing pressure and
    // residual sliding from building up while holding a key against a wall.
    if(Math.abs(player.position[0]-before[0]-player.vx*dt)>1e-7)player.vx=0;
    if(Math.abs(player.position[2]-before[2]-player.vz*dt)>1e-7)player.vz=0;
    if(controls.jump&&player.grounded){player.vy=4.6;player.grounded=false;}
    const floor=world.groundHeight(player.position[0],player.position[2]);
    player.vy-=9.81*dt;const nextY=Math.max(floor,player.position[1]+player.vy*dt);
    if(!world.blocked([player.position[0],nextY,player.position[2]])){player.position[1]=nextY;}else player.vy=0;
    player.grounded=player.position[1]<=floor+1e-6;if(player.grounded){player.vy=0;player.position[1]=floor;}
    return distance;
  }
  function stopSecondaryControls(){
    secondaryFireQueued=false;secondaryArsenal.cancel();
    const p=players[1-activePlayerId];p.arsenal.trigger=p.arsenal.edge=false;p.player.vx=p.player.vz=0;p.playerMoving=false;p.playerGait=0;
  }
  function stepSecondary(dt,controls){
    const id=1-activePlayerId,p=players[id];
    if(p.health<=0){stopSecondaryControls();p.flashTime=0;return;}
    Object.assign(secondaryArsenal,structuredClone(p.arsenal));secondarySwitch.restore(p.weaponSwitch);
    secondarySprings.forEach((s,i)=>{[s.x,s.v]=p.springs[i];s.step(dt);});
    secondaryArsenal.step(dt);secondarySwitch.step(dt,weapon=>{secondaryArsenal.select(weapon);secondarySprings.forEach(s=>s.reset());});
    p.aimBlend+=(Number(p.aim&&!secondaryArsenal.reloading&&!secondarySwitch.active)-p.aimBlend)*(1-Math.exp(-14*dt));p.scope=secondaryArsenal.selected==='sniper'&&p.aimBlend>.97&&!secondarySwitch.active;
    const distance=advancePlayerMotion(p.player,controls,dt,p.aim,id);p.bob+=distance*7;p.playerMoving=distance>1e-6&&p.player.grounded;p.playerGait=damp(p.playerGait,p.playerMoving?Math.min(1,distance/dt/4.2):0,14,dt);
    if(controls.forward||controls.side||controls.fire||secondaryFireQueued||p.playerMoving)p.controlledSeconds+=dt;
    p.flashTime=Math.max(0,p.flashTime-dt);p.hitTime=Math.max(0,p.hitTime-dt);p.damageFlash=Math.max(0,p.damageFlash-dt);
    if(secondaryFireQueued){secondaryArsenal.cancel();secondaryArsenal.press();secondaryFireQueued=false;}
    if(controls.fire)secondaryArsenal.press();else secondaryArsenal.release();
    p.arsenal={...secondaryArsenal,ammo:{...secondaryArsenal.ammo}};p.weaponSwitch=secondarySwitch.snapshot();
    if(!secondarySwitch.active&&secondaryArsenal.fire()){
      poseVisuals();
      const weapon=secondaryArsenal.selected,q=new T.Quaternion().setFromEuler(new T.Euler(clamp(p.player.pitch+secondarySprings[1].x,-1.48,1.48),p.player.yaw+secondarySprings[2].x,0,'YXZ')),origin=v(p.player.position).add(v([0,1.64,0])),direction=v([0,0,-1]).applyQuaternion(q);
      const spread=secondaryArsenal.spec.spread*(p.aimBlend>.95?(weapon==='sniper'?.025:.25):1)*(p.playerMoving?2:1);direction.add(v([(random()-.5)*spread,(random()-.5)*spread,0]).applyQuaternion(q)).normalize();
      const gun=playerAvatars[id].guns[weapon],muzzle=gun.root.localToWorld(gun.muzzle.clone()),impact=resolveBullet(origin,direction,muzzle,id,weapon),multiplier=p.aimBlend>.95?.72:1;
      secondarySprings[0].impulse(secondaryArsenal.spec.kick*multiplier);secondarySprings[1].impulse(secondaryArsenal.spec.rise*14*multiplier);secondarySprings[2].impulse((random()-.5)*secondaryArsenal.spec.rise*5);p.flashTime=.045;sound(weapon);
      recorder?.note('shot',{playerId:id,weapon,enemy:impact?.object.userData.enemyId??null,point:impact?.point.toArray()??null});
    }
    p.arsenal={...secondaryArsenal,ammo:{...secondaryArsenal.ammo}};p.springs=secondarySprings.map(s=>[s.x,s.v]);
    p.view={id:p.arsenal.selected,kick:p.springs[0][0],roll:p.springs[2][0]*.8,bob:0,reload:p.arsenal.reloading?1-p.arsenal.reloading/WEAPONS[p.arsenal.selected].reload:0,aim:p.aimBlend,flash:p.flashTime>0,switchAmount:secondarySwitch.amount};
  }
  function step(dt,controls=input()){
    previousMotion=motionState();
    time+=dt;controlledSeconds+=dt;arsenal.step(dt);weaponSwitch.step(dt,id=>{arsenal.select(id);kick.reset();cameraKick.reset();sideKick.reset();});kick.step(dt);cameraKick.step(dt);sideKick.step(dt);
    aimBlend+=(Number(aim&&!arsenal.reloading&&!weaponSwitch.active)-aimBlend)*(1-Math.exp(-14*dt));scope=arsenal.selected==='sniper'&&aimBlend>.97&&!weaponSwitch.active;
    const distance=advancePlayerMotion(player,controls,dt,aim,activePlayerId);bob+=distance*7;
    playerMoving=distance>1e-6&&player.grounded;playerGait=damp(playerGait,playerMoving?Math.min(1,distance/dt/4.2):0,14,dt);
    stepSecondary(dt,controls.secondary??secondaryInput());
    for(const e of enemies){
      enemyRecoilSpring.x=e.recoil??0;enemyRecoilSpring.v=e.recoilVelocity??0;enemyRecoilSpring.step(dt);e.recoil=enemyRecoilSpring.x;e.recoilVelocity=enemyRecoilSpring.v;
      e.hit=Math.max(0,e.hit-dt);e.flash=Math.max(0,e.flash-dt);
      if(e.hp<=0){e.vx=e.vz=0;e.gait=damp(e.gait,0,14,dt);e.fall=Math.min(1,e.fall+dt*2.7);continue;}
      e.think-=dt;e.shotDelay-=dt;
      let victim=combatants().find(p=>p.id===e.targetPlayerId&&p.health>0)??combatants().find(p=>p.health>0);
      if(e.think<=0){
        const eye=v(e.position).add(v([0,1.55,0])),visible=combatants().filter(p=>p.health>0&&Math.hypot(p.player.position[0]-e.position[0],p.player.position[2]-e.position[2])<30&&lineClear(eye,v(p.player.position).add(v([0,1.3,0]))));
        visible.sort((a,b)=>eye.distanceToSquared(v(a.player.position))-eye.distanceToSquared(v(b.player.position)));victim=visible[0]??victim;e.targetPlayerId=victim?.id??null;
        e.sees=visible.length>0;e.alert=e.alert||e.sees;e.think=.35+e.id*.017;
        const distance=victim?Math.hypot(victim.player.position[0]-e.position[0],victim.player.position[2]-e.position[2]):Infinity;
        if(e.sees){
          const angle=Math.atan2(victim.player.position[0]-e.position[0],victim.player.position[2]-e.position[2]);
          const strafe=(e.id%2?1:-1)*Math.sin(time*.7+e.id)*2.5;
          const target=distance>12?[victim.player.position[0]-Math.sin(angle)*9,victim.player.position[1],victim.player.position[2]-Math.cos(angle)*9]:[e.position[0]+Math.cos(angle)*strafe,0,e.position[2]-Math.sin(angle)*strafe];
          e.path=pathTo(e.position,target);
        }else if(!e.path.length){e.path=pathTo(e.position,e.waypoint===0?e.placement.position:ROUTES[e.id][e.waypoint]);e.waypoint=(e.waypoint+1)%ROUTES[e.id].length;}
      }
      if(!victim||victim.health<=0)e.sees=false;
      if(!e.placement.patrol)e.path=[];
      while(e.path.length&&Math.hypot(e.path[0][0]-e.position[0],e.path[0][2]-e.position[2])<.15)e.path.shift();
      const next=e.path[0],speed=e.sees?1.65:1.1,dx=next?next[0]-e.position[0]:0,dz=next?next[2]-e.position[2]:0,d=Math.hypot(dx,dz);
      e.vx=damp(e.vx,d?dx/d*speed:0,12,dt);e.vz=damp(e.vz,d?dz/d*speed:0,12,dt);
      if(Math.hypot(e.vx,e.vz)<.003)e.vx=e.vz=0;
      const before=[...e.position],m=move(e.position,e.vx*dt,e.vz*dt,.32,e);
      if(Math.abs(e.position[0]-before[0]-e.vx*dt)>1e-7)e.vx=0;
      if(Math.abs(e.position[2]-before[2]-e.vz*dt)>1e-7)e.vz=0;
      e.moving=m>1e-6;e.phase+=m*5.5;e.gait=damp(e.gait,Math.min(1,m/dt/speed),14,dt);
      const targetYaw=e.sees?Math.atan2(victim.player.position[0]-e.position[0],victim.player.position[2]-e.position[2]):d?Math.atan2(dx,dz):e.yaw;
      e.yaw=dampAngle(e.yaw,targetYaw,10,dt);
      if(e.sees&&e.shotDelay<=0){e.shotDelay=1.2+random()*.9;e.flash=.075;e.recoilVelocity+=WEAPONS.rifle.kick;
        if(lineClear(v(e.position).add(v([0,1.5,0])),v(victim.player.position).add(v([0,1.3,0])))&&random()<.48)damagePlayer(victim.id,6);
      }
    }
    for(const effect of effects){effect.life=Math.max(0,effect.life-dt);effect.mesh.visible=effect.life>0;}
    flashTime=Math.max(0,flashTime-dt);hitTime=Math.max(0,hitTime-dt);damageFlash=Math.max(0,damageFlash-dt);noticeTime=Math.max(0,noticeTime-dt);
    if(!paused&&!weaponSwitch.active&&arsenal.fire())shoot();
  }
  function hud(){
    $('#player-name').textContent=PLAYER_NAMES[activePlayerId];const other=players[1-activePlayerId];$('#secondary-controls').textContent='Partner: '+other.name+' · '+WEAPONS[other.arsenal.selected].name+' · '+other.arsenal.ammo[other.arsenal.selected]+' rds · IJKL Move / 0 Fire';$('#session').textContent='Controlling · '+PLAYER_NAMES[activePlayerId];
    if(!recorder.active&&!recorder.busy)$('#record').textContent='P · Record Both Players';
    for(const button of document.querySelectorAll('[data-player]')){const id=Number(button.dataset.player),hp=id===activePlayerId?health:players[id].health;button.classList.toggle('selected',id===activePlayerId);button.setAttribute('aria-pressed',String(id===activePlayerId));button.disabled=switchingPlayer||hp<=0;button.textContent=PLAYER_NAMES[id]+' · '+(hp>0?hp+' HP':'Down');}
    $('#player-switch').hidden=!started;
    $('#health').textContent=health;$('#health-fill').style.width=health+'%';$('#kills').textContent=kills;
    $('#weapon-name').textContent=arsenal.spec.name;$('#weapon-mode').textContent=arsenal.spec.mode;$('#ammo').textContent=String(arsenal.ammo[arsenal.selected]).padStart(2,'0');$('#capacity').textContent=arsenal.spec.capacity;
    $('#weapon-state').textContent=weaponSwitch.active?(weaponSwitch.phase==='exit'?'Stowing weapon…':'Equipping weapon…'):arsenal.reloading?'Reloading magazine…':arsenal.selected==='sniper'&&arsenal.cooldown>.1?'Cycling bolt…':arsenal.ammo[arsenal.selected]?'Mag Ready · R Reload':'Mag Empty · R Reload';
    $('#reload-track').hidden=!arsenal.reloading;$('#reload-track i').style.width=((1-arsenal.reloading/arsenal.spec.reload)*100)+'%';
    for(const button of document.querySelectorAll('[data-weapon]')){button.classList.toggle('selected',button.dataset.weapon===arsenal.selected);button.classList.toggle('pending',weaponSwitch.active&&button.dataset.weapon===weaponSwitch.target);}
    $('#hud').hidden=!started;$('#crosshair').hidden=!started||paused||scope;$('#scope').hidden=!scope||paused;document.body.classList.toggle('scoped',scope&&!paused);$('#hitmarker').hidden=hitTime<=0||paused;
    $('#damage-flash').style.opacity=damageFlash*.8;$('#notice').hidden=noticeTime<=0;
    updateTargetHealth();
  }
  function updateTargetHealth(){
    const enemy=lastHitEnemyId===null?null:enemies[lastHitEnemyId],panel=$('#target-health');
    panel.hidden=!started||!enemy;if(!enemy)return;
    panel.dataset.enemyId=String(enemy.id);panel.dataset.defeated=String(enemy.hp<=0);
    $('#target-name').textContent='Target Hit · '+String(enemy.id+1).padStart(2,'0');
    $('#target-hp').textContent=enemy.hp+' / 100';$('#target-result').textContent=enemy.hp<=0?'Defeated':'Remaining HP';
    $('#target-health-fill').style.width=enemy.hp+'%';$('#target-health-track').setAttribute('aria-valuenow',String(enemy.hp));
  }
  function capturePlayer(){return {id:activePlayerId,name:PLAYER_NAMES[activePlayerId],player:structuredClone(player),health,controlledSeconds,playerMoving,playerGait,bob,aim,aimBlend,scope,weaponSwitch:weaponSwitch.snapshot(),arsenal:{...arsenal,ammo:{...arsenal.ammo},trigger:false,edge:false},springs:[kick,cameraKick,sideKick].map(s=>[s.x,s.v]),lastHitEnemyId,hitTime,damageFlash,flashTime,view:structuredClone(recordView)};}
  function playerStates(){return players.map((p,id)=>id===activePlayerId?capturePlayer():structuredClone(p));}
  function combatants(){return players.map((p,id)=>id===activePlayerId?{id,player,health}:p);}
  function loadPlayer(p){
    Object.assign(player,structuredClone(p.player));health=p.health;controlledSeconds=p.controlledSeconds;playerMoving=p.playerMoving;playerGait=p.playerGait;bob=p.bob;aim=p.aim;aimBlend=p.aimBlend;scope=p.scope;
    Object.assign(arsenal,structuredClone(p.arsenal));arsenal.cancel();weaponSwitch.restore(p.weaponSwitch);
    [kick,cameraKick,sideKick].forEach((s,i)=>{[s.x,s.v]=p.springs[i];});lastHitEnemyId=p.lastHitEnemyId;hitTime=p.hitTime;damageFlash=p.damageFlash;flashTime=p.flashTime;
  }
  async function switchPlayer(id){
    if(!Number.isInteger(id)||!players[id]||id===activePlayerId||switchingPlayer)return false;
    if(players[id].health<=0){notify(PLAYER_NAMES[id]+' is down; restart to recover.');return false;}
    if(recorder.busy){notify('Saving recording; wait until saving finishes before switching players.');return false;}
    const wasPaused=paused;switchingPlayer=true;paused=true;pressed.clear();arsenal.cancel();stopSecondaryControls();hud();
    try{
      recorder.note('control-switch',{playerId:activePlayerId,nextPlayerId:id});
      player.vx=player.vz=0;playerMoving=false;playerGait=0;Object.assign(players[activePlayerId],capturePlayer());activePlayerId=id;loadPlayer(players[id]);
      for(const e of enemies)e.think=0;
      syncMotion();poseVisuals();paused=wasPaused;
      if(health>0&&kills<enemies.length){$('#resume').hidden=false;if(paused){$('#pause-title').textContent=PLAYER_NAMES[id]+' · Ready';$('#pause-copy').textContent='Resume to control this player. Use IJKL to move your partner and 0 to fire.';}}
      recorder.change(recorder.state());notify('Switched to '+PLAYER_NAMES[id]+(recorder.active?' · Dual-view recording active':' · P Record Both'));return true;
    }catch(e){paused=wasPaused;notify('Failed to switch player: '+e.message);return false;}finally{switchingPlayer=false;hud();}
  }
  function damagePlayer(id,amount){
    if(id===activePlayerId){health=Math.max(0,health-amount);damageFlash=.45;}else players[id].health=Math.max(0,players[id].health-amount);
    if(combatants().every(p=>p.health<=0)){endRound(false);return;}
    if(id===activePlayerId&&health<=0){paused=true;clearControls();if(document.pointerLockElement)document.exitPointerLock();$('#pause').hidden=false;$('#pause-title').textContent=PLAYER_NAMES[id]+' Down';$('#pause-copy').textContent='Press Tab or click a player button to switch to your partner and continue.';$('#resume').hidden=true;}
  }
  function clearControls(){pressed.clear();arsenal.cancel();stopSecondaryControls();aim=false;player.vx=player.vz=0;syncMotion();}
  function pause(){if(!started||health<=0||kills===enemies.length)return;paused=true;clearControls();if(document.pointerLockElement)document.exitPointerLock();$('#pause-title').textContent='Standing By';$('#pause-copy').textContent='Field paused. Resume when ready.';$('#resume').hidden=false;$('#pause').hidden=false;hud();}
  async function lock(){
    if(testMode){paused=false;$('#pause').hidden=true;return;}
    try{await $('#world').requestPointerLock();}catch{pause();notify('Pointer lock failed; click Resume Action to retry');}
  }
  function start(){started=true;$('#welcome').hidden=true;$('#hud').hidden=false;void lock();}
  function reset(){
    player.position=[...SPAWN];player.yaw=0;player.pitch=-.022;player.vy=player.vx=player.vz=0;player.grounded=true;health=100;kills=0;time=0;randomState=20260914;
    activePlayerId=0;controlledSeconds=0;players.forEach((p,id)=>Object.assign(p,initialPlayer(id,SPAWN)));
    arsenal.reset();weaponSwitch.reset();kick.reset();cameraKick.reset();sideKick.reset();aimBlend=0;scope=false;damageFlash=hitTime=flashTime=bob=noticeTime=0;clearControls();
    playerMoving=false;playerGait=0;lastHitEnemyId=null;
    for(const e of enemies)Object.assign(e,{position:[...e.placement.position],hp:100,phase:0,moving:false,gait:0,vx:0,vz:0,yaw:T.MathUtils.degToRad(e.placement.rotation[1]),waypoint:1,path:[],think:0,shotDelay:2+e.id*.3,targetPlayerId:null,alert:false,sees:false,fall:0,hit:0,flash:0,recoil:0,recoilVelocity:0});
    for(const effect of effects){effect.life=0;effect.mesh.visible=false;}$('#resume').hidden=false;syncMotion();poseVisuals();hud();
  }
  function select(id){if(switchingPlayer)return;if(weaponSwitch.request(id,arsenal.selected,recordView)){aim=false;scope=false;arsenal.cancel();arsenal.reloading=0;flashTime=0;recorder?.note('weapon-switch',{weapon:id});poseVisuals();hud();}}
  function selectImmediateForTest(id){weaponSwitch.reset();arsenal.select(id);aim=false;aimBlend=0;scope=false;syncMotion();poseVisuals();hud();}
  function capturePerspectives(roster){
    return roster.map((p,id)=>{
      const m=presentedMotion?.players?.[id],selected=p.arsenal.selected,sw=p.weaponSwitch,blend=p.aimBlend;
      let view={id:selected,kick:p.springs[0][0],roll:p.springs[2][0]*.8,bob:0,reload:p.arsenal.reloading?1-p.arsenal.reloading/WEAPONS[selected].reload:0,aim:blend,flash:p.flashTime>0};
      if(sw?.phase==='exit'&&sw.outgoingView)view={...sw.outgoingView,flash:false};
      else if(sw&&sw.phase!=='idle')view={...view,kick:0,roll:0,reload:0,aim:0,flash:false};
      view.switchAmount=m?.switchAmount??sw?.amount??0;
      const position=[...(m?.position??p.player.position)];position[1]+=1.64;
      const quaternion=new T.Quaternion().setFromEuler(new T.Euler(clamp(p.player.pitch+p.springs[1][0],-1.48,1.48),p.player.yaw+p.springs[2][0],0,'YXZ')).toArray();
      const targetFov=selected==='sniper'?2*T.MathUtils.radToDeg(Math.atan(Math.tan(T.MathUtils.degToRad(34))/6)):selected==='pistol'?53:49;
      const pose={position,quaternion,fov:T.MathUtils.lerp(68,targetFov,blend),near:camera.near,far:camera.far,sourceAspect:camera.aspect};
      // Preserve the displayed camera exactly; derive the other view from the
      // same simulation snapshot without changing live control or posing meshes.
      if(id===activePlayerId)return {pose:{...pose,position:camera.position.toArray(),quaternion:camera.quaternion.toArray(),fov:camera.fov},view:structuredClone(recordView)};
      return {pose,view};
    });
  }
  function capture(){const roster=playerStates();return {activePlayerId,players:roster,perspectives:capturePerspectives(roster),player:structuredClone(player),playerMoving,playerGait,bob,presentation:structuredClone(presentedMotion),health,kills,lastHitEnemyId,time,randomState,weaponSwitch:weaponSwitch.snapshot(),arsenal:{selected:arsenal.selected,ammo:{...arsenal.ammo},cooldown:arsenal.cooldown,reloading:arsenal.reloading,shots:arsenal.shots},aim,aimBlend,scope,view:structuredClone(recordView),enemies:enemies.map(({id,position,hp,phase,moving,gait,vx,vz,yaw,fall,hit,flash,recoil,recoilVelocity,targetPlayerId})=>({id,targetPlayerId,position:[...position],hp,phase,moving,gait,vx,vz,yaw,fall,hit,flash,recoil,recoilVelocity})),effects:effects.map(e=>({position:e.mesh.position.toArray(),visible:e.mesh.visible,life:e.life}))};}
  function restore(sample){
    const state=sample.actor;activePlayerId=state.activePlayerId??0;if(state.players)state.players.forEach((p,id)=>Object.assign(players[id],structuredClone(p)));controlledSeconds=players[activePlayerId].controlledSeconds;Object.assign(player,structuredClone(state.player));health=state.health;kills=state.kills;time=state.time;randomState=state.randomState;Object.assign(arsenal,structuredClone(state.arsenal));aim=state.aim;aimBlend=state.aimBlend;scope=state.scope;bob=state.bob;playerMoving=state.playerMoving;weaponSwitch.restore(state.weaponSwitch);lastHitEnemyId=state.lastHitEnemyId??null;
    playerGait=state.playerGait??Number(playerMoving);player.vx=state.player.vx??0;player.vz=state.player.vz??0;
    state.enemies.forEach((s,i)=>Object.assign(enemies[i],structuredClone(s),{gait:s.gait??Number(s.moving),vx:s.vx??0,vz:s.vz??0}));state.effects.forEach((s,i)=>{effects[i].mesh.position.fromArray(s.position);effects[i].mesh.visible=s.visible;effects[i].life=s.life;});
    previousMotion=motionState();presentedMotion=structuredClone(state.presentation??previousMotion);poseBodies(presentedMotion);
    arms.pose(state.view);camera.position.fromArray(sample.pose.position);camera.quaternion.fromArray(sample.pose.quaternion);camera.fov=sample.pose.fov;camera.near=sample.pose.near;camera.far=sample.pose.far;camera.aspect=1280/704;camera.updateProjectionMatrix();scene.updateMatrixWorld(true);
  }
  const runtime={world,sceneId,scene,camera,poseLibrary,enemyLayout,CompactState:CombatCompactState,time:()=>time,capture,restore,describe:(input={})=>({input,time,profile:WHITE_PROFILE,worldClock:{time,revision:0},activeTravelerId:'player-'+(activePlayerId+1),travelers:playerStates().map(p=>({id:'player-'+(p.id+1),name:p.name,position:p.player.position,health:p.health,controlledSeconds:p.controlledSeconds}))})};
  const defaultWhite=params.get('theme')!=='semantic';
  const recorder=new CombatRecorder(runtime,{prepare:async()=>{if(switchingPlayer)throw Error('Switching player, please wait');setWhiteCapture(true);poseVisuals();},restore:()=>setWhiteCapture(defaultWhite),change:s=>{
    const results=s.recordings??[];
    for(const [id,result] of results.entries())if(result?.id&&result.state==='saved'){const link=$('#player-recording-'+id);link.hidden=false;link.href=new URL(result.url,new URL('../MainWorld/worldsystem/',import.meta.url)).href;}
    const rows=results.map(r=>r?.renders?.find(row=>row.id===r.autoRenderId)),complete=rows.filter(r=>r?.state==='complete').length,expected=s.pairId?2:Math.max(1,results.length);
    $('#record-status').hidden=!s.active&&!s.busy&&!s.result&&!s.error;
    $('#record').textContent=s.active?'P · Stop Dual Recording':s.busy?'Saving…':'P · Record Both Players';
    $('#record-text').textContent=s.error?'Dual recording save failed: '+s.error:s.active?`● Dual-view recording ${s.seconds.toFixed(1)} s`:s.busy?'Saving both trajectories…':rows.some(r=>r?.state==='failed')?'Trajectories saved · Some view exports failed':complete===expected?(expected===2?'Video, depth & reprojection ready for both views':'Video, depth & reprojection ready for archived recording'):rows.some(Boolean)?`Exporting views · ${complete} / ${expected} complete`:'Both trajectories saved';
    $('#recover').hidden=!s.error;$('#record-files').hidden=!s.result?.id;if(s.result?.id)$('#record-files').href=new URL(s.result.sessionUrl??s.result.url,new URL('../MainWorld/worldsystem/',import.meta.url)).href;
  }});
  async function toggleRecording(){try{if(switchingPlayer)return;if(recorder.busy){if(recorder.active)recorder.stopRequested=true;return;}if(recorder.active)await recorder.stop();else{if(!started)start();await recorder.start();}}catch(e){notify('Recording: '+e.message);}}
  $('#start').disabled=false;$('#start').textContent='Enter White City ↗';$('#record').disabled=false;
  $('#start').onclick=start;$('#resume').onclick=()=>void lock();$('#restart').onclick=async()=>{if(switchingPlayer||recorder.busy)return;try{if(recorder.active)await recorder.stop();reset();start();}catch(e){notify('Save failed: '+e.message);}};$('#record').onclick=toggleRecording;$('#recover').onclick=()=>recorder.recover().catch(e=>notify(e.message));
  $('#sound').onclick=()=>{muted=!muted;$('#sound').textContent='Sound · '+(muted?'Off':'On');$('#sound').setAttribute('aria-pressed',String(!muted));};
  for(const button of document.querySelectorAll('[data-player]'))button.onclick=()=>void switchPlayer(Number(button.dataset.player));
  for(const button of document.querySelectorAll('[data-weapon]'))button.onclick=()=>select(button.dataset.weapon);
  addEventListener('keydown',e=>{if(e.target.matches('input,textarea,select'))return;if(['Tab','Space','KeyW','KeyA','KeyS','KeyD','KeyI','KeyJ','KeyK','KeyL','Digit0','Numpad0'].includes(e.code))e.preventDefault();if(e.repeat)return;if(e.code==='Tab'){if(started)void switchPlayer(1-activePlayerId);return;}if(e.code==='KeyP'){void toggleRecording();return;}if(e.code==='Escape'){pause();return;}if(!started||paused||switchingPlayer)return;if(['Digit0','Numpad0'].includes(e.code)&&!secondaryInput().fire)secondaryFireQueued=true;pressed.add(e.code);if(e.code==='KeyR'&&!weaponSwitch.active){arsenal.reload();aim=false;}const id={Digit1:'pistol',Digit2:'rifle',Digit3:'sniper'}[e.code];if(id)select(id);});
  addEventListener('keyup',e=>pressed.delete(e.code));
  $('#world').addEventListener('pointerdown',e=>{if(switchingPlayer)return;if(!started){start();return;}if(paused){void lock();return;}if(e.button===0&&!weaponSwitch.active)arsenal.press();if(e.button===2)aim=!aim;});
  addEventListener('pointerup',e=>{if(e.button===0)arsenal.release();});
  $('#world').addEventListener('contextmenu',e=>e.preventDefault());
  addEventListener('mousemove',e=>{if(document.pointerLockElement!==$('#world')||paused)return;const sensitivity=.0022*(camera.fov/68);player.yaw-=e.movementX*sensitivity;player.pitch=clamp(player.pitch-e.movementY*sensitivity,-1.4,1.4);});
  document.addEventListener('pointerlockchange',()=>{clearControls();if(document.pointerLockElement===$('#world')){paused=false;$('#pause').hidden=true;}else pause();});
  addEventListener('blur',pause);document.addEventListener('visibilitychange',()=>{if(document.hidden)pause();});
  addEventListener('resize',()=>{camera.aspect=innerWidth/innerHeight;camera.updateProjectionMatrix();renderer.setSize(innerWidth,innerHeight,false);});
  function render(alpha=1){poseVisuals(alpha);renderer.render(scene,camera);}
  const offline={ready:true,initialize(catalog,settings){
    if(catalog.worldId!==WORLD_ID||catalog.adapter!=='mainworld4.state.v1')throw Error('Incompatible frozen combat world');
    setWhiteCapture(true);
    renderer.toneMappingExposure=settings.exposure;hemi.intensity=settings.hemisphereIntensity;sun.intensity=settings.sunIntensity;
    const profile={...WHITE_PROFILE,exposure:settings.exposure,hemisphere:{...WHITE_PROFILE.hemisphere,intensity:settings.hemisphereIntensity},sun:{...WHITE_PROFILE.sun,intensity:settings.sunIntensity}};
    this.compact=new CombatCompactState(runtime);this.registry=new CombatRegistry({scene,camera,world,worldBuilder:world,profile});return {geometry:this.registry.manifest,world:world.manifest()};
  },expand(s){this.compact.apply(s);return this.registry.sample(s);}};
  reset();
  setWhiteCapture(defaultWhite);
  window.mainworld4={sceneId,playerAvatars,switchPlayer,world,camera,scene,arms,arsenal,enemies,recorder,offline,render,state:()=>({...capture(),started,paused,bodyModel:{model:bodyModel.meta.model,vertices:bodyModel.meta.vertices,joints:52},drawCalls:renderer.info.render.calls,triangles:renderer.info.render.triangles}),manifest:()=>world.manifest()};
  if(testMode)window.mainworld4.test={start,reset,switchPlayer,damagePlayer,players,select:selectImmediateForTest,requestWeapon:select,player,kick,cameraKick,sideKick,setPlaying:value=>playing=value,frame(elapsed,controls){accumulator+=elapsed;while(accumulator+1e-10>=FIXED_STEP&&!paused){step(FIXED_STEP,controls);accumulator=Math.max(0,accumulator-FIXED_STEP);}render(accumulator/FIXED_STEP);return {simulation:motionState(),presentation:structuredClone(presentedMotion),alpha:accumulator/FIXED_STEP};},syncMotion,setPaused:value=>paused=value,setAim:value=>aim=value,press:()=>arsenal.press(),release:()=>arsenal.release(),advance(seconds,controls={forward:0,side:0}){const n=Math.ceil(seconds*120);for(let i=0;i<n;i++)if(!paused)step(Math.min(1/120,seconds-i/120),controls);render();hud();},aimAt(point){const d=v(point).sub(v(player.position).add(v([0,1.64,0])));player.yaw=Math.atan2(-d.x,-d.z);player.pitch=Math.atan2(d.y,Math.hypot(d.x,d.z));cameraKick.reset();sideKick.reset();render();},lineClear,world,pathTo,nodes,restore,runtime,hud};
  function tick(now){
    const elapsed=Math.min(.1,lastTime===null?0:(now-lastTime)/1000);lastTime=now;
    if(playing&&!paused){accumulator+=elapsed;while(accumulator+1e-10>=FIXED_STEP&&!paused){step(FIXED_STEP);accumulator=Math.max(0,accumulator-FIXED_STEP);}}else accumulator=0;
    render(playing&&!paused?accumulator/FIXED_STEP:1);if(recorder.due(now))recorder.capture(input(),now);if(now-hudTime>80){hud();hudTime=now;}requestAnimationFrame(tick);
  }
  if(!offlineMode){requestAnimationFrame(tick);recorder.pendingSessions().then(s=>{if(s.length){$('#recover').hidden=false;$('#record-status').hidden=false;$('#record-text').textContent='Unsaved trajectory found; ready to recover.';}}).catch(e=>notify('Recording cache: '+e.message));}
}catch(e){fail(e);}
