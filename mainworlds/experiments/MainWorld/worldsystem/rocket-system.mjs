import {windowShutterParts,windowTrackParts,windowYaw,windowColliders,WINDOW_OPEN_SECONDS,WINDOW_CLOSE_SECONDS,WINDOW_ARRIVAL_HOLD} from './rocket-window.mjs';
// MainWorld-local geometry and deterministic access/flight state. No donor mutations.
import {accessPose,STOW_SECONDS,GUIDE_SECTIONS,GUIDE_LENGTH} from './rocket-stow.mjs';
import {launchDisplayEntities,syncLaunchDisplay,COUNTDOWN_SECONDS} from './launch-display.mjs';
import {hatchParts,hatchColliders,hatchYaw,HATCH_SECONDS} from './rocket-hatch.mjs';
import {advanceGait} from '../../world-production/traveler-rig.mjs';
import {detailedRocketParts,rocketColliders} from './rocket-model.mjs';
export const ROCKET_KEY='urban/block-06/rocket';
export const ACCESS_VERSION='mainworld-v25-shutter-stars';
export const FLIGHT_TIMING=Object.freeze({countdown:COUNTDOWN_SECONDS,ascent:5,transfer:0,descent:6});
export const LANDING_ALTITUDE=160;
export function ascentHeight(seconds,acceleration=8){
 // Constant positive acceleration, calibrated once at liftoff: h = a t² / 2.
 return .5*acceleration*Math.max(0,seconds)**2;
}
export const EARTH=[164,.48,-43],MOON=[5000,.08,0];
export const CABIN_FLOOR=9.915,TOWER_TOP=EARTH[1]+CABIN_FLOOR,TOWER_BOTTOM=.25;
export const TOWER=[182,0,-43],SHIP_LIFT=[5.5,0,0];
const key=name=>'rocket-access/'+name;
const box=(key,size,position,material='metal',extra={})=>({key,size,position,rotation:[0,0,0],material,solid:false,walkable:false,bornAt:0,expiresAt:null,projectable:true,...extra});
const floor=(key,size,position,material='metal')=>box(key,size,position,material,{walkable:true});
export const accessibleRocketParts=detailedRocketParts;

function platform(w,d){
 const p=[floor('deck',[w,.16,d],[0,-.08,0])];
 for(const side of [-1,1]){
  p.push(box('rail-'+side,[w,1,.1],[0,.58,side*(d/2-.05)],'metal',{solid:true}));
  for(const x of [-w/2+.12,w/2-.12])p.push(box(`post-${side}-${x}`,[.1,1.2,.1],[x,.6,side*(d/2-.08)],'metal',{solid:true}));
 }
 p.push(box('button',[.2,.3,.12],[w/2-.3,1.05,-d/2+.15],'signal_green'));
 return p;
}
export function accessEntities(){
 const defs=[],add=(name,position,parts,params={})=>defs.push({key:key(name),type:'rocket_access',position,parts,params});
 const cage=[floor('deck',[3,.16,3],[0,-.08,0]),box('rail-east',[.1,1.2,3],[1.45,.6,0],'metal',{solid:true}),box('rail-north',[3,1.2,.1],[0,.6,-1.45],'metal',{solid:true}),box('button',[.16,.3,.2],[1.35,1,-.6],'signal_green')];
 add('tower-lift',[TOWER[0],TOWER_BOTTOM,TOWER[2]],cage);
 const tracks=[];
 for(const x of [-1.7,1.7])tracks.push(box('track-'+x,[.16,12,.18],[x,6,-1.7],'metal',{solid:true}));
 tracks.push(box('top-beam',[3.7,.3,.35],[0,12,-1.7],'metal'));
 tracks.push(box('ground-call',[.3,.4,.2],[2.1,1.1,2.9],'signal_green'));
 tracks.push(box('upper-call',[.2,.4,.3],[-2.3,TOWER_TOP+1,-.9],'signal_green'));
 add('tower-tracks',[TOWER[0],0,TOWER[2]],tracks);
 const bridge=[floor('bridge',[9.3,.2,2.3],[175.85,TOWER_TOP-.1,-43])];
 for(const z of [-44.1,-41.9])bridge.push(box('rail-'+z,[9.3,1,.1],[175.85,TOWER_TOP+.6,z],'metal',{solid:true}));
 add('bridge',[0,0,0],bridge);
 const ship=platform(3.4,2.3);
 add('ship-lift',[EARTH[0]+3.8,TOWER_TOP,EARTH[2]],ship.filter(p=>!p.key.startsWith('rail-')&&!p.key.startsWith('post-')).map(p=>({...p,position:[p.position[0]+1.7,p.key==='button'?.08:p.position[1],p.position[2]]})));
 for(const side of [-1,1])add('ship-rail-'+side,[EARTH[0]+3.8,TOWER_TOP,EARTH[2]+side*1.1],ship.filter(p=>p.key==='rail-'+side||p.key.startsWith('post-'+side+'-')).map(p=>({...p,size:p.key.startsWith('post-')?[.1,1.05,.1]:p.size,position:[p.position[0]+1.7,p.key.startsWith('post-')?.525:p.position[1],p.position[2]-side*1.1]})));
 for(let i=0;i<GUIDE_SECTIONS;i++){
  const guide=[];for(const z of [-1.3,1.3])guide.push(box('telescopic-rail-'+z,[.18-i*.018,GUIDE_LENGTH,.18-i*.018],[4.2,GUIDE_LENGTH/2,z],'metal',{solid:true}));
  add(i?'ship-guide-'+i:'ship-guide',EARTH,guide);
 }
 add('hatch',EARTH,hatchParts());
 add('window-shutter',EARTH,windowShutterParts());
 add('window-tracks',EARTH,windowTrackParts());
 add('bridge-gate',[171.2,TOWER_TOP,EARTH[2]],[box('panel',[.12,1.25,2.3],[0,.625,0],'metal',{solid:true})]);
 return [...defs,...launchDisplayEntities()];
}
export function lunarTerrain(){
 const width=600,depth=600,nx=48,nz=48,heights=[];
 for(let iz=0;iz<=nz;iz++)for(let ix=0;ix<=nx;ix++){
  const x=(ix/nx-.5)*width,z=(iz/nz-.5)*depth,r=Math.hypot(x,z);
  let h=.35*Math.sin(x/19)*Math.cos(z/24);
  for(const [cx,cz,cr] of [[-52,-55,23],[62,-48,31],[-80,80,28],[105,85,35]]){const q=Math.hypot(x-cx,z-cz)/cr;h+=-3.5*Math.exp(-q*q*3)+1.7*Math.exp(-(((q-1)/.16)**2));}
  h*=Math.max(0,Math.min(1,(r-24)/20));heights.push(.04+h);
 }
 return {key:'terrain/mainworld-moon',position:[MOON[0],0,MOON[2]],yaw:0,field:{width,depth,nx,nz,heights}};
}
const near=(a,b,r)=>Math.hypot(...a.map((v,i)=>v-b[i]))<r;
const smooth=t=>{t=Math.max(0,Math.min(1,t));return t*t*(3-2*t);};
const clamp=(x,a,b)=>Math.max(a,Math.min(b,x));
export class RocketAccess {
 constructor(actor){this.actor=actor;this.data={location:'earth',position:[...EARTH],phase:'landed',clock:0,from:'earth',to:'moon',towerHeight:TOWER_BOTTOM,towerTarget:TOWER_BOTTOM,shipHeight:CABIN_FLOOR,shipTarget:CABIN_FLOOR,hatchOpen:true,hatchAmount:1,windowAmount:0,windowTarget:0,hatchBlocked:false,accessStow:0,accessBlocked:false,passenger:false,rider:null};this.sync();}
 colliders(){const position=this.data.position,k=position.join(',');if(this.colliderKey!==k){this.colliderKey=k;this.colliderCache=rocketColliders(position);}return [...this.colliderCache,...hatchColliders(position,this.data.hatchAmount),...windowColliders(position,this.data.windowAmount??0)];}
 state(){return {...structuredClone(this.data),inside:this.inside(),towerMoving:this.towerMoving(),shipMoving:this.shipMoving(),hatchMoving:this.hatchMoving()};}
 restore(state){this.data=structuredClone(state);delete this.data.inside;delete this.data.towerMoving;delete this.data.shipMoving;delete this.data.hatchMoving;this.data.hatchAmount??=this.data.hatchOpen?1:0;this.data.passenger??=this.inside();this.data.accessStow??=this.data.phase==='landed'?0:1;this.data.accessBlocked??=false;this.data.windowAmount??=0;this.data.windowTarget??=0;this.sync();}
 inside(){const [x,y,z]=this.local();return x*x+z*z<3.55**2&&Math.abs(y-CABIN_FLOOR)<.6;}
 hatchMoving(){return Math.abs(this.data.hatchAmount-(this.data.hatchOpen?1:0))>.001;}
 occupants(){return this.ignoreTravelers?[this.actor]:(this.travelers?.()??[this.actor]);}
 local(){return this.actor.position.map((v,i)=>v-this.data.position[i]);}
 towerMoving(){return Math.abs(this.data.towerHeight-this.data.towerTarget)>.001;}
 shipMoving(){return Math.abs(this.data.shipHeight-this.data.shipTarget)>.001||this.data.accessStow>.001;}
 shipBottom(){return this.data.location==='earth'?.45-EARTH[1]:.04-MOON[1];}
 onPlatform(kind){const s=this.data,center=kind==='tower'?[TOWER[0],s.towerHeight,TOWER[2]]:[s.position[0]+5.5,s.position[1]+s.shipHeight,s.position[2]],p=this.actor.position;return Math.abs(p[0]-center[0])<(kind==='tower'?1.42:1.62)&&Math.abs(p[2]-center[2])<1.02&&Math.abs(p[1]-center[1])<.3;}
 override(name,position,enabled=true){this.actor.entityOverrides.set(key(name),{position:enabled?position:[position[0],-1000,position[2]]});}
 sync(){
  syncLaunchDisplay(this.actor,this.data);
  const s=this.data,landed=s.phase==='landed',p=s.position,upper=Math.abs(s.shipHeight-CABIN_FLOOR)<.001;
  this.actor.entityOverrides.set(ROCKET_KEY,{position:[...p]});
  this.override('tower-lift',[TOWER[0],s.towerHeight,TOWER[2]]);
  this.actor.entityOverrides.set(key('window-shutter'),{position:[...p],yaw:windowYaw(s.windowAmount??0)});
  this.override('window-tracks',[...p]);
  const access=accessPose(s.accessStow,s.shipHeight,CABIN_FLOOR),pose=(name,local,rotation)=>this.actor.entityOverrides.set(key(name),{position:local.map((v,i)=>v+p[i]),rotation});
  pose('ship-lift',access.deck.position,access.deck.rotation);
  for(const rail of access.rails)pose('ship-rail-'+rail.side,rail.position,rail.rotation);
  access.guides.forEach((y,i)=>pose(i?'ship-guide-'+i:'ship-guide',[0,y,0],[0,0,0]));
  this.actor.entityOverrides.set(key('hatch'),{position:[...p],yaw:hatchYaw(s.hatchAmount)});
  this.override('bridge-gate',[171.2,TOWER_TOP,EARTH[2]],!(landed&&s.location==='earth'&&upper&&!this.shipMoving()));
 }
 cancelRide(){this.data.rider=null;}
 prompt(){
  const s=this.data,a=this.actor,p=a.position;if(a.vehicleKey)return null;
  if(s.phase!=='landed')return this.inside()?{id:'flight',label:s.phase==='countdown'?(s.hatchBlocked?'Doorway occupied · waiting to clear hatch':this.hatchMoving()?'Hatch sliding shut · sealing':s.accessStow<1?(s.accessBlocked?'Waiting for access area to clear':'Stowing rails, platform, and guides'):'Countdown · walk freely inside cabin'):'In flight · walk inside cabin until landing'}:null;
  if(s.accessStow>0&&Math.hypot(p[0]-s.position[0],p[2]-s.position[2])<10)return {id:'flight',label:s.accessBlocked?'Waiting for access area to clear':'Deploying boarding platform, please wait'};
  if(this.onPlatform('tower'))return {id:'tower',label:this.towerMoving()?'Service lift moving':s.towerHeight<1?'Lift up · to boarding bridge':'Lift down · to ground'};
  if(this.onPlatform('ship'))return {id:'ship',label:this.shipMoving()?'Ship platform moving':Math.abs(s.shipHeight-CABIN_FLOOR)<.1?'Lower platform to ground':'Raise platform to cabin hatch'};
  if(near(p,[TOWER[0]+2.1,TOWER_BOTTOM,TOWER[2]+2.9],2.4))return {id:'tower-call-low',label:'Call service lift to ground'};
  if(near(p,[TOWER[0]-2.3,TOWER_TOP,TOWER[2]],1.9))return {id:'tower-call-high',label:'Call service lift to bridge'};
  if(this.inside()&&near(p,[s.position[0],s.position[1]+CABIN_FLOOR,s.position[2]-1.5],1.65))return {id:'launch',label:s.location==='earth'?'Launch Rocket · Fly to Moon':'Launch Rocket · Return to Earth'};
  if(near(p,[s.position[0]+3.2,s.position[1]+CABIN_FLOOR,s.position[2]],1.65))return {id:'hatch',label:this.hatchMoving()?(s.hatchOpen?'Hatch opening · E to reverse':'Hatch closing · E to reverse'):!s.hatchOpen?'Open hatch / call ship platform':Math.abs(s.shipHeight-CABIN_FLOOR)>.1?'Call ship platform to hatch':'Close hatch'};
  if(near(p,[s.position[0]+5.5,s.position[1]+this.shipBottom(),s.position[2]+2.1],2.5))return {id:'ship-call-low',label:'Call ship platform · board rocket'};
  return null;
 }
 interact(){
  const item=this.prompt();if(!item)return null;const s=this.data;
  if(item.id==='flight')return {action:'rocket-wait',message:item.label};
  if(item.id==='tower'){
   if(this.towerMoving())return {action:'rocket-wait',message:'Platform in motion — wait until it stops'};
   s.towerTarget=s.towerHeight<1?TOWER_TOP:TOWER_BOTTOM;s.rider='tower';this.actor.flying=false;
  }else if(item.id.startsWith('tower-call'))s.towerTarget=item.id.endsWith('low')?TOWER_BOTTOM:TOWER_TOP;
  else if(item.id==='ship'){
   if(this.shipMoving())return {action:'rocket-wait',message:'Platform in motion — wait until it stops'};
   s.shipTarget=Math.abs(s.shipHeight-CABIN_FLOOR)<.1?this.shipBottom():CABIN_FLOOR;s.rider='ship';this.actor.flying=false;
   s.hatchOpen=s.shipTarget===CABIN_FLOOR;
  }else if(item.id==='ship-call-low')s.shipTarget=this.shipBottom();
  else if(item.id==='hatch'){
   if(Math.abs(s.shipHeight-CABIN_FLOOR)>.1){s.shipTarget=CABIN_FLOOR;s.hatchOpen=true;}
   else {const [x,y,z]=this.local();if(s.hatchOpen&&Math.abs(x-3.84)<.55&&Math.abs(z)<1.25)return {action:'rocket-wait',message:'Step clear of the hatch doorway before closing'};s.hatchOpen=!s.hatchOpen;}
  }else if(item.id==='launch'){
   return this.launch();
  }
  this.sync();return {action:'rocket-'+item.id,message:item.id==='launch'?'Hatch sealing — liftoff after 5 to 0 countdown':item.label};
 }
 launch(){
  const s=this.data;
  if(s.phase!=='landed')return {action:'rocket-wait',message:'Rocket is already in flight'};
  if(this.shipMoving()||this.onPlatform('ship'))return {action:'rocket-wait',message:'Step off the ship platform and wait until it stops'};
  s.phase='countdown';s.clock=0;s.descentStartedAt=null;s.ascentAcceleration=null;s.from=s.location;s.to=s.location==='earth'?'moon':'earth';s.autoOpenHatch=false;s.hatchOpen=false;s.shipTarget=CABIN_FLOOR;s.passenger=this.inside();s.rider=null;this.onLaunch?.();
  if(s.passenger)this.actor.flying=false;
  this.sync();return {action:'rocket-launch',message:'Countdown 5→0 · Liftoff in 5s, sealing hatch & stowing access'};
 }
 animateHatch(dt){
  const s=this.data,[x,y,z]=this.local();
  s.hatchBlocked=['landed','countdown'].includes(s.phase)&&!s.hatchOpen&&this.occupants().some(a=>{const [x,y,z]=a.position.map((v,i)=>v-s.position[i]);return x>3.15&&x<4.6&&Math.abs(z)<1.45&&y<CABIN_FLOOR+2.7&&y+a.rules.height>CABIN_FLOOR;});
  const target=s.hatchBlocked?1:s.hatchOpen?1:0;
  s.hatchAmount+=clamp(target-s.hatchAmount,-dt/(s.phase==='countdown'?.8:HATCH_SECONDS),dt/(s.phase==='countdown'?.8:HATCH_SECONDS));
  if(Math.abs(s.hatchAmount-target)<1e-6)s.hatchAmount=target;
 }
 animateWindow(dt){
  const s=this.data,sealed=s.hatchAmount<=.001&&!s.hatchBlocked;
  const closingForJump=s.descentStartedAt==null&&s.clock>=FLIGHT_TIMING.countdown+FLIGHT_TIMING.ascent-WINDOW_CLOSE_SECONDS-1e-8&&s.phase==='ascent';
  const arriving=s.phase==='descent'&&s.clock-s.descentStartedAt<WINDOW_ARRIVAL_HOLD;
  s.windowTarget=sealed&&!closingForJump&&!arriving?1:0;
  const duration=s.windowTarget?WINDOW_OPEN_SECONDS:WINDOW_CLOSE_SECONDS;
  s.windowAmount=clamp((s.windowAmount??0)+clamp(s.windowTarget-(s.windowAmount??0),-dt/duration,dt/duration),0,1);
  if(Math.abs(s.windowAmount-s.windowTarget)<1e-6)s.windowAmount=s.windowTarget;
 }
 animateAccess(dt){
  const s=this.data,[x,y,z]=this.local(),moving=s.phase==='countdown'||s.phase==='landed'&&s.accessStow>0;
  s.accessBlocked=moving&&this.occupants().some(a=>{const [x,y,z]=a.position.map((v,i)=>v-s.position[i]);return x>3.55&&x<7.55&&Math.abs(z)<1.55&&y<CABIN_FLOOR+1.6&&y+a.rules.height>CABIN_FLOOR-3.6;});
  if(s.phase==='countdown'){
   if(s.hatchAmount>.001||s.hatchBlocked||s.accessBlocked)return;
   if(Math.abs(s.shipHeight-CABIN_FLOOR)>.001){s.shipHeight+=clamp(CABIN_FLOOR-s.shipHeight,-1.8*dt,1.8*dt);return;}
   s.accessStow=Math.min(1,s.accessStow+dt/1.2);
  }else if(s.phase==='landed'&&!s.accessBlocked)s.accessStow=Math.max(0,s.accessStow-dt/STOW_SECONDS);
 }
 walkCabin(input,dt,snapshot){
  const a=this.actor;
  a.flying=false;a.jumpHeight=0;a.jumpVelocity=0;a.position[1]=this.data.position[1]+CABIN_FLOOR;
  a.environment(snapshot??a.snapshot);const before=[...a.position];
  const f=clamp(input.forward??0,-1,1),side=clamp(input.side??0,-1,1),length=Math.max(1,Math.hypot(f,side)),speed=input.run?a.rules.runSpeed:a.rules.walkSpeed;
  a.move((Math.cos(a.yaw)*side-Math.sin(a.yaw)*f)*speed*dt/length,(-Math.sin(a.yaw)*side-Math.cos(a.yaw)*f)*speed*dt/length);
  advanceGait(a.gait,a.position.map((v,i)=>v-before[i]),dt,a.yaw,true,a.rules.walkSpeed);
 }
 // Returns true when access/flight owns movement. The normal traveler remains the camera.
 step(input,dt,snapshot,{moveTraveler=true}={}){
  const s=this.data,a=this.actor,previous=[...s.position];
  this.animateHatch(dt);this.animateAccess(dt);this.animateWindow(dt);
  if(s.phase==='landed'&&s.autoOpenHatch&&s.accessStow===0&&!s.accessBlocked&&!this.shipMoving()){
   s.hatchOpen=true;s.autoOpenHatch=false;
  }
  if(s.phase!=='landed'){
   if(s.phase==='countdown')s.passenger=this.inside();
   const waiting=s.phase==='countdown'&&(s.hatchAmount>.001||s.hatchBlocked||s.accessStow<1||s.accessBlocked);
   s.clock=waiting?Math.min(FLIGHT_TIMING.countdown,s.clock+dt):s.clock+dt;
   const start=s.from==='earth'?EARTH:MOON,end=s.to==='earth'?EARTH:MOON,t=s.clock;
   if(t<FLIGHT_TIMING.countdown-1e-8||waiting){s.phase='countdown';s.position=[...start];}
   else{
    if(s.descentStartedAt==null){
     if(s.ascentAcceleration==null){s.ascentClearance=Math.max(1,this.ascentClearance?.(start)??100);s.ascentAcceleration=2*s.ascentClearance/FLIGHT_TIMING.ascent**2;}
     s.phase='ascent';s.position=[start[0],start[1]+ascentHeight(t-FLIGHT_TIMING.countdown,s.ascentAcceleration),start[2]];
     if(t>=FLIGHT_TIMING.countdown+FLIGHT_TIMING.ascent-1e-8&&s.windowAmount===0&&!(this.isObserved?.(s)??false)){s.descentStartedAt=t;s.spaceJumps=(s.spaceJumps??0)+1;}
    }
    if(s.descentStartedAt!=null){
     const elapsed=t-s.descentStartedAt;
     if(elapsed<FLIGHT_TIMING.descent-1e-8){s.phase='descent';s.position=[end[0],end[1]+LANDING_ALTITUDE*(1-smooth(elapsed/FLIGHT_TIMING.descent)),end[2]];}
     else{s.phase='landed';s.location=s.to;s.position=[...end];s.shipHeight=CABIN_FLOOR;s.shipTarget=CABIN_FLOOR;s.hatchOpen=false;s.autoOpenHatch=true;}
    }
   }
   if(moveTraveler&&s.passenger)for(let i=0;i<3;i++)a.position[i]+=s.position[i]-previous[i];
   this.sync();if(moveTraveler&&s.passenger)this.walkCabin(input,dt,snapshot);return s.passenger;
  }
  if(s.accessStow>0){this.sync();return false;}
  let carrying=false;
  for(const kind of ['tower','ship']){
   const height=kind+'Height',target=kind+'Target',old=s[height];let delta=clamp(s[target]-old,-1.8*dt,1.8*dt);
   if(Math.abs(delta)<1e-8)continue;
   if(s.rider===kind&&!this.onPlatform(kind))s.rider=null;
   if(this.onPlatform(kind))s.rider=kind;
   const center=kind==='tower'?[TOWER[0],TOWER[2]]:[s.position[0]+5.5,s.position[2]],base=kind==='tower'?0:s.position[1],half=kind==='tower'?[1.5,1.5]:[1.7,1.15];
   const overlap=Math.abs(a.position[0]-center[0])<half[0]+a.rules.radius&&Math.abs(a.position[2]-center[1])<half[1]+a.rules.radius;
   if(delta<0&&s.rider!==kind&&overlap){const safe=a.position[1]+a.rules.height+.18-base;if(old>=safe-.001&&old+delta<safe)delta=Math.max(0,safe-old);}

   if(delta<0)for(const other of this.occupants()){const safe=other.position[1]+other.rules.height+.18-base,overlap=Math.abs(other.position[0]-center[0])<half[0]+other.rules.radius&&Math.abs(other.position[2]-center[1])<half[1]+other.rules.radius;if(overlap&&old>=safe-.001&&old+delta<safe)delta=Math.max(0,safe-old);}
   if(moveTraveler&&s.rider===kind){a.position[1]+=delta;a.jumpHeight=0;a.jumpVelocity=0;carrying=true;}
   s[height]+=delta;
   if(Math.abs(s[height]-s[target])<.001){s[height]=s[target];if(s.rider===kind)s.rider=null;if(kind==='ship'&&s[target]===CABIN_FLOOR)s.hatchOpen=true;}
  }
  this.sync();return carrying;
 }
 // Prevent the normal ground support search from snapping a walker off an elevated bridge.
 guardMove(point){
  const p=this.actor.position;
  if(this.data.phase!=='landed'&&this.inside()&&Math.hypot(point[0]-this.data.position[0],point[2]-this.data.position[2])>3.5)return true;
  if(p[1]<5||this.actor.flying||this.actor.vehicleKey||Math.hypot(p[0]-this.data.position[0],p[2]-this.data.position[2])>35)return false;
  const ground=this.actor.support(point);
  return ground<p[1]-.6;
 }
}
