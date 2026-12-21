import * as T from 'three';
import {PLANETS,SUN,WALK_SPEED,RUN_MULTIPLIER,JUMP_SPEED,EYE_HEIGHT} from './config.mjs';
import {surfaceRadius} from './terrain.mjs';
const UP=new T.Vector3(0,1,0),FORWARD=new T.Vector3(0,0,-1),v=a=>new T.Vector3(...a),clamp=T.MathUtils.clamp;
const bodyRadius=2.32;
export function frame(up,forward){const right=new T.Vector3().crossVectors(forward,up).normalize(),back=new T.Vector3().crossVectors(right,up).normalize();return new T.Quaternion().setFromRotationMatrix(new T.Matrix4().makeBasis(right,up,back));}
export class SpaceTraveler {
  constructor(ship,colliders,walkables=[],satelliteBodies=()=>[]){this.ship=ship;this.satelliteBodies=satelliteBodies;this.colliders=colliders;this.walkables=walkables;this.mode='walk';this.planet=PLANETS[0];this.normal=new T.Vector3(0,1,0);this.forward=FORWARD.clone();this.pitch=0;this.jumpHeight=0;this.jumpVelocity=0;this.jumpHeld=false;this.distance=0;this.perspective='first';this.velocity=new T.Vector3();this.landed=this.planet.id;this.autopilot=null;this.target=PLANETS[1].id;this.lookYaw=0;this.lookPitch=0;this.viewBasis=new T.Quaternion();this.touchdownRotation=null;this.visited=new Set(['timber']);this.setSurface('timber',new T.Vector3(0,1,.22));const n=new T.Vector3(.24,1,-.13).normalize();this.ship.position.copy(v(this.planet.center)).addScaledVector(n,surfaceRadius(this.planet,n)+bodyRadius);this.ship.quaternion.copy(frame(n,new T.Vector3(0,0,-1).projectOnPlane(n).normalize()));}
  groundRadius(p,n){let radius=surfaceRadius(p,n);for(const deck of this.walkables){if(deck.planet!==p.id)continue;const up=v(deck.normal),denom=n.dot(up);if(denom<.75)continue;const r=v(deck.point).sub(v(p.center)).dot(up)/denom;if(r<radius)continue;const delta=v(p.center).addScaledVector(n,r).sub(v(deck.point));if(Math.abs(delta.dot(v(deck.right)))<=deck.width/2&&Math.abs(delta.dot(v(deck.forward)))<=deck.depth/2)radius=r;}return radius;}
  feet(){return v(this.planet.center).addScaledVector(this.normal,this.groundRadius(this.planet,this.normal)+this.jumpHeight);}
  setSurface(id,normal=UP,forward=FORWARD){const p=PLANETS.find(p=>p.id===id);if(!p)throw Error('Unknown planet '+id);this.planet=p;this.normal.copy(normal).normalize();this.forward.copy(forward).projectOnPlane(this.normal);if(this.forward.lengthSq()<1e-6)this.forward.set(1,0,0).projectOnPlane(this.normal);this.forward.normalize();this.jumpHeight=this.jumpVelocity=0;this.jumpHeld=false;this.pitch=0;this.mode='walk';this.visited.add(id);}
  nearShip(){return this.mode==='walk'&&this.landed===this.planet.id&&this.feet().distanceTo(this.ship.position)<5.8;}
  interact(){
    if(this.mode==='walk'){if(!this.nearShip())return 'Approach the ship and press E to board';this.mode='ship';this.viewBasis.identity();this.lookYaw=this.lookPitch=0;this.pitch=0;return 'Boarded cockpit · J Lift off, W Thrust, F Autopilot';}
    if(!this.landed)return 'Ship is airborne; land before disembarking';
    const p=PLANETS.find(p=>p.id===this.landed),up=this.ship.position.clone().sub(v(p.center)).normalize(),right=new T.Vector3(1,0,0).applyQuaternion(this.ship.quaternion);
    let safe=null;for(const side of [1,-1])for(const d of [3.8,5,6.5]){const n=this.ship.position.clone().addScaledVector(right,d*side).sub(v(p.center)).normalize();if(!this.blocked(p,n,0)){safe=n;break;}}
    if(!safe)return 'Hatch obstructed; choose another landing spot';
    this.setSurface(p.id,safe,FORWARD.clone().applyQuaternion(this.ship.quaternion));this.autopilot=null;return 'Landed on '+p.name+' · Your ship will wait here';
  }
  blocked(p,n,height){const point=v(p.center).addScaledVector(n,surfaceRadius(p,n)+height+.8);for(const c of this.colliders){if(c.planet!==p.id)continue;const center=v(c.center),d=point.clone().sub(center),vertical=d.dot(n),horizontal=d.clone().addScaledVector(n,-vertical).length();if(horizontal<c.radius+.27&&Math.abs(vertical)<c.height/2+.6)return true;}return false;}
  look(dx,dy,free=false){
    if(this.mode==='walk'){this.forward.applyAxisAngle(this.normal,-dx*.0025).normalize();this.pitch=clamp(this.pitch-dy*.0025,-1.45,1.45);return;}
    if(free||this.landed||this.autopilot){
      if(!dx&&!dy)return;
      // Rotate in the viewer's current frame: no yaw/pitch stops or Euler poles.
      // Absorb legacy/B offsets exactly before applying the new head movement.
      this.viewBasis.multiply(new T.Quaternion().setFromEuler(new T.Euler(this.lookPitch,this.lookYaw,0,'YXZ')))
        .multiply(new T.Quaternion().setFromEuler(new T.Euler(-dy*.0025,-dx*.0025,0,'YXZ'))).normalize();
      this.lookYaw=this.lookPitch=0;return;
    }
    // Steering changes the craft attitude, not the pilot's chosen viewing offset.
    this.ship.quaternion.multiply(new T.Quaternion().setFromEuler(new T.Euler(-dy*.0022,-dx*.0022,0,'YXZ'))).normalize();
  }
  // Compensate only the automatic hull rotation. Keep the pilot's world-space
  // gaze (including roll) intact without converting it into clamped Euler angles.
  orientShip(target,amount=1,preserveView=false){
    const before=this.ship.quaternion.clone();this.ship.quaternion.slerp(target,amount).normalize();
    if(preserveView)this.viewBasis.premultiply(this.ship.quaternion.clone().invert().multiply(before)).normalize();
  }
  walk(input,dt){
    if(input.jump&&!this.jumpHeld&&this.jumpHeight===0)this.jumpVelocity=JUMP_SPEED;this.jumpHeld=Boolean(input.jump);
    if(this.jumpVelocity||this.jumpHeight){this.jumpHeight=Math.max(0,this.jumpHeight+this.jumpVelocity*dt-.5*this.planet.gravity*dt*dt);this.jumpVelocity-=this.planet.gravity*dt;if(!this.jumpHeight)this.jumpVelocity=0;}
    const right=new T.Vector3().crossVectors(this.forward,this.normal),dir=this.forward.clone().multiplyScalar(input.forward??0).addScaledVector(right,input.side??0),length=dir.length();
    if(length<1e-8)return;dir.divideScalar(Math.max(1,length));const ds=WALK_SPEED*(input.run?RUN_MULTIPLIER:1)*dt*dir.length(),axis=new T.Vector3().crossVectors(this.normal,dir.clone().normalize()).normalize(),q=new T.Quaternion().setFromAxisAngle(axis,ds/this.planet.radius),next=this.normal.clone().applyQuaternion(q);
    if(!this.blocked(this.planet,next,this.jumpHeight)){this.normal.copy(next);this.forward.applyQuaternion(q).projectOnPlane(next).normalize();this.distance+=ds;}
  }
  select(id){if(!PLANETS.some(p=>p.id===id))throw Error('Unknown target');this.target=id;this.autopilot=null;}
  toggleAutopilot(){if(this.mode!=='ship')return 'Board the ship first to engage autopilot';if(this.autopilot){this.autopilot=null;return 'Autopilot disengaged';}const target=PLANETS.find(p=>p.id===this.target);this.autopilot={target:target.id,stage:'lift',points:[]};return 'Autopilot → '+target.name+' · Press F again to cancel';}
  // Visibility graph routes cruise segments outside every planet and the sun.
  route(start,end){const bodies=[...PLANETS,SUN,...this.satelliteBodies().filter(p=>start.distanceTo(v(p.center))>p.radius+8&&end.distanceTo(v(p.center))>p.radius+8)],nodes=[start,end];for(const p of bodies)for(const a of [[1,0,0],[-1,0,0],[0,1,0],[0,-1,0],[0,0,1],[0,0,-1]])nodes.push(v(p.center).addScaledVector(v(a),p.radius+24));
    const clear=(a,b)=>{const d=b.clone().sub(a),l=d.lengthSq();return bodies.every(p=>{const t=clamp(v(p.center).sub(a).dot(d)/l,0,1);return a.clone().addScaledVector(d,t).distanceTo(v(p.center))>p.radius+7;});};
    const dist=nodes.map(()=>Infinity),prev=[],done=new Set();dist[0]=0;for(let k=0;k<nodes.length;k++){let i=-1;for(let j=0;j<nodes.length;j++)if(!done.has(j)&&(i<0||dist[j]<dist[i]))i=j;if(i<0||!Number.isFinite(dist[i]))break;if(i===1)break;done.add(i);for(let j=0;j<nodes.length;j++)if(j!==i&&!done.has(j)&&clear(nodes[i],nodes[j])){const d=dist[i]+nodes[i].distanceTo(nodes[j]);if(d<dist[j]){dist[j]=d;prev[j]=i;}}}if(!Number.isFinite(dist[1]))throw Error('No clear flight route');const path=[];for(let i=1;i!==0;i=prev[i])path.unshift(nodes[i].toArray());return path;
  }
  autoStep(dt){
    const a=this.autopilot,p=PLANETS.find(p=>p.id===a.target),arrivalNormal=new T.Vector3(.22,1,.13).normalize();
    const landing=v(p.center).addScaledVector(arrivalNormal,surfaceRadius(p,arrivalNormal)+bodyRadius);
    const approach=v(p.center).addScaledVector(arrivalNormal,p.radius+68);
    if(a.stage==='lift'&&!a.initialized){
      a.initialized=true;this.touchdownRotation=null;
      const nearest=this.nearest(this.ship.position),n=this.ship.position.clone().sub(v(nearest.planet.center)).normalize();
      if(nearest.altitude>=25){a.stage='cruise';a.points=this.route(this.ship.position.clone(),approach);}
      else a.points=[v(nearest.planet.center).addScaledVector(n,nearest.planet.radius+28).toArray()];
      this.landed=null;
    }
    // Passing a waypoint changes guidance, never the craft's actual velocity.
    if(!a.points.length){
      if(a.stage==='lift'){a.stage='cruise';a.points=this.route(this.ship.position.clone(),approach);}
      else if(a.stage==='cruise'){a.stage='land';a.points=[landing.toArray()];}
      else if(this.velocity.length()<.03){
        this.landed=p.id;this.velocity.set(0,0,0);this.autopilot=null;
        this.touchdownRotation=frame(arrivalNormal,FORWARD.clone().projectOnPlane(arrivalNormal).normalize());this.visited.add(p.id);return;
      }else a.points=[landing.toArray()];
    }
    let delta=v(a.points[0]).sub(this.ship.position),distance=delta.length();
    const passRadius=a.stage==='lift'?1:a.stage==='cruise'?6:.035;
    if(distance<passRadius&&(a.stage!=='land'||this.velocity.length()<.03)){
      a.points.shift();
      // Continue integrating momentum even on the transition frame.
      if(a.points.length){delta=v(a.points[0]).sub(this.ship.position);distance=delta.length();}
    }
    const direction=distance>1e-8?delta.clone().divideScalar(distance):new T.Vector3();
    let speed,accelerationLimit,jerkLimit;
    if(a.stage==='lift'){
      speed=Math.min(6,Math.sqrt(9+2*2*Math.max(0,distance-1)));accelerationLimit=3;jerkLimit=8;
    }else if(a.stage==='land'){
      // The final metres use a position servo, so descent slows continuously.
      speed=Math.min(5,distance*.65);accelerationLimit=3;jerkLimit=8;
    }else{
      let exitSpeed=5;
      if(a.points.length>1){
        const outgoing=v(a.points[1]).sub(v(a.points[0])).normalize();
        exitSpeed=5+10*Math.max(0,direction.dot(outgoing));
        const blend=(1-T.MathUtils.smoothstep(distance,5,15))*.65;
        direction.lerp(outgoing,blend).normalize();
      }
      const nearby=this.nearest(this.ship.position).altitude;
      speed=Math.min(28,Math.sqrt(exitSpeed**2+2*2.2*Math.max(0,distance-6)),Math.sqrt(25+2*2.2*Math.max(0,nearby-18)));
      accelerationLimit=4;jerkLimit=6;
    }
    const desiredVelocity=direction.multiplyScalar(speed);
    const desiredAcceleration=desiredVelocity.sub(this.velocity).multiplyScalar(a.stage==='land'?3.2:1.4).clampLength(0,accelerationLimit);
    const acceleration=v(a.acceleration??[0,0,0]),change=desiredAcceleration.sub(acceleration).clampLength(0,jerkLimit*dt);
    acceleration.add(change);a.acceleration=acceleration.toArray();
    this.velocity.addScaledVector(acceleration,dt);
    if(a.stage!=='lift'){
      const up=this.ship.position.clone().sub(v(this.nearest(this.ship.position).planet.center)).normalize();
      const forward=this.velocity.lengthSq()>.01?this.velocity.clone().normalize():FORWARD.clone().applyQuaternion(this.ship.quaternion);
      if(Math.abs(up.dot(forward))>.96)up.copy(UP).applyQuaternion(this.ship.quaternion);
      up.projectOnPlane(forward);if(up.lengthSq()<1e-6)up.set(0,0,1).projectOnPlane(forward);if(up.lengthSq()<1e-6)up.set(1,0,0).projectOnPlane(forward);up.normalize();
      const level=frame(arrivalNormal,FORWARD.clone().projectOnPlane(arrivalNormal).normalize());
      const blend=a.stage==='land'?1:1-T.MathUtils.smoothstep(this.ship.position.distanceTo(v(p.center))-p.radius,38,100);
      const attitude=frame(up,forward).slerp(level,blend),angle=this.ship.quaternion.angleTo(attitude);
      const wantedRate=Math.min(.36,angle*.9),rate=a.angularRate??0;
      a.angularRate=rate+clamp(wantedRate-rate,-.32*dt,.32*dt);
      if(angle>1e-8)this.orientShip(attitude,Math.min(1,a.angularRate*dt/angle),true);
    }
    this.moveShip(dt);
  }
  nearest(position){return PLANETS.map(planet=>({planet,altitude:position.distanceTo(v(planet.center))-surfaceRadius(planet,position.clone().sub(v(planet.center)).normalize())-bodyRadius})).sort((a,b)=>a.altitude-b.altitude)[0];}
  moveShip(dt){const distance=this.velocity.length()*dt,steps=Math.max(1,Math.ceil(distance/.45));for(let i=0;i<steps;i++){
    this.ship.position.addScaledVector(this.velocity,dt/steps);
    for(const p of [...PLANETS,SUN,...this.satelliteBodies()]){const delta=this.ship.position.clone().sub(v(p.center)),r=(p.id?surfaceRadius(p,delta.clone().normalize()):p.radius)+bodyRadius;if(delta.length()<r){const up=delta.normalize();this.ship.position.copy(v(p.center)).addScaledVector(up,r);const inward=this.velocity.dot(up);if(inward<0)this.velocity.addScaledVector(up,-inward);this.velocity.multiplyScalar(.75);if(p.id&&!this.autopilot&&this.velocity.length()<5){this.landed=p.id;this.velocity.set(0,0,0);let f=FORWARD.clone().applyQuaternion(this.ship.quaternion).projectOnPlane(up);if(f.lengthSq()<.001)f.set(1,0,0).projectOnPlane(up);this.touchdownRotation=frame(up,f.normalize());this.visited.add(p.id);}}}
    if(this.ship.position.length()>1800){this.ship.position.setLength(1800);this.velocity.set(0,0,0);}
  }}
  fly(input,dt){
    if(this.autopilot){this.autoStep(dt);return;}
    if(this.landed){if((input.vertical??0)<=0){if(this.touchdownRotation){this.orientShip(this.touchdownRotation,1-Math.exp(-2*dt),true);if(this.ship.quaternion.angleTo(this.touchdownRotation)<1e-5){this.orientShip(this.touchdownRotation,1,true);this.touchdownRotation=null;}}return;}this.landed=null;this.touchdownRotation=null;}
    if(input.roll)this.ship.quaternion.multiply(new T.Quaternion().setFromAxisAngle(new T.Vector3(0,0,1),-input.roll*dt));
    const thrust=new T.Vector3(input.side??0,input.vertical??0,-(input.forward??0));if(thrust.length()>1)thrust.normalize();
    // Gentle normal lift near the surface; Shift retains the explicit boost.
    if(!input.run&&thrust.y>0){const height=Math.max(0,this.nearest(this.ship.position).altitude);thrust.y*=1/3+2/3*T.MathUtils.smoothstep(height,0,12);}
    thrust.applyQuaternion(this.ship.quaternion).multiplyScalar(input.run?32:18);this.velocity.addScaledVector(thrust,dt).multiplyScalar(Math.exp(-(input.brake?5:thrust.lengthSq()===0?.8:.22)*dt));this.velocity.clampLength(0,input.run?85:45);this.moveShip(dt);
  }
  step(input,dt){if(this.mode==='walk')this.walk(input,dt);else this.fly(input,dt);}
  cameraPose(camera){
    let position,q;if(this.mode==='walk'){position=this.feet().addScaledVector(this.normal,EYE_HEIGHT);q=frame(this.normal,this.forward).multiply(new T.Quaternion().setFromAxisAngle(new T.Vector3(1,0,0),this.pitch));if(this.perspective==='third'){position.addScaledVector(this.forward,-5).addScaledVector(this.normal,1.8);}}
    else {q=this.ship.quaternion.clone().multiply(this.viewBasis).multiply(new T.Quaternion().setFromEuler(new T.Euler(this.lookPitch,this.lookYaw,0,'YXZ')));position=new T.Vector3(0,.94,.15).applyQuaternion(this.ship.quaternion).add(this.ship.position);if(this.perspective==='third'){position=new T.Vector3(0,5,11).applyQuaternion(q).add(this.ship.position);q=new T.Quaternion().setFromRotationMatrix(new T.Matrix4().lookAt(position,this.ship.position,new T.Vector3(0,1,0).applyQuaternion(q)));}}
    camera.position.copy(position);camera.quaternion.copy(q);camera.updateMatrixWorld(true);
  }
  export(){return {mode:this.mode,planet:this.planet.id,position:this.feet().toArray(),normal:this.normal.toArray(),forward:this.forward.toArray(),pitch:this.pitch,jumpHeight:this.jumpHeight,jumpVelocity:this.jumpVelocity,jumpHeld:this.jumpHeld,distance:this.distance,perspective:this.perspective,ship:{position:this.ship.position.toArray(),quaternion:this.ship.quaternion.toArray(),velocity:this.velocity.toArray(),landed:this.landed,autopilot:structuredClone(this.autopilot),target:this.target,lookYaw:this.lookYaw,lookPitch:this.lookPitch,viewBasis:this.viewBasis.toArray(),touchdownRotation:this.touchdownRotation?.toArray()??null},visited:[...this.visited]};}
  restore(s){this.planet=PLANETS.find(p=>p.id===s.planet);this.normal.fromArray(s.normal);this.forward.fromArray(s.forward);for(const k of ['mode','pitch','jumpHeight','jumpVelocity','jumpHeld','distance','perspective'])this[k]=s[k];this.ship.position.fromArray(s.ship.position);this.ship.quaternion.fromArray(s.ship.quaternion);this.velocity.fromArray(s.ship.velocity);for(const k of ['landed','autopilot','target','lookYaw','lookPitch'])this[k]=structuredClone(s.ship[k]);this.viewBasis.fromArray(s.ship.viewBasis??[0,0,0,1]);this.touchdownRotation=s.ship.touchdownRotation?new T.Quaternion().fromArray(s.ship.touchdownRotation):null;this.visited=new Set(s.visited);}
}
