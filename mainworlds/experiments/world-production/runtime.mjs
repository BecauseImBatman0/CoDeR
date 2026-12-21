import {buildWorldCameraPath} from '../egocentric-lab/lib/world-camera.mjs';
import {Traveler} from '../creator-world/lib/traveler.mjs';
import {sampleTerrain} from '../creator-world/lib/terrain.mjs';
import {snapshotAt} from './world.mjs';
import {environmentAt, flightState} from './flight.mjs';
import {standingGait, advanceGait, poseTravelerRig} from './traveler-rig.mjs';

const turn = (v, yaw) => [Math.cos(yaw) * v[0] + Math.sin(yaw) * v[2], v[1], -Math.sin(yaw) * v[0] + Math.cos(yaw) * v[2]];
const plus = (a, b) => a.map((x, i) => x + b[i]);
const clamp = (x, lo, hi) => Math.max(lo, Math.min(hi, x));
const invariant = (value, message) => { if (!value) throw new Error(message); };

// The outside shell and the linked interior are two views of one car. Closing
// its windows must not put opaque panels in front of its own cabin camera.
// Use this same visibility rule for preview, semantic, depth and replay passes.
export function snapshotForView(snapshot, partsByKey, pose) {
  const cabinKey = pose.space?.vehicleKey ?? null;
  return {...snapshot, visiblePartKeys: snapshot.visiblePartKeys.filter(key => {
    const part = partsByKey.get(key);
    invariant(part, `Unknown visible part: ${key}`);
    if (part.space === 'cabin') return part.entityKey === cabinKey;
    return !(part.hideFromOwnCabin && part.entityKey === cabinKey);
  })};
}

export function viewFov(world, pose) {
  const cabinKey = pose.space?.vehicleKey;
  if (!cabinKey) return world.rules.capture.fov;
  const vehicle = world.entities.find(entity => entity.key === cabinKey);
  invariant(vehicle?.cabin, `Unknown camera cabin: ${cabinKey}`);
  return vehicle.cabin.fov ?? 65;
}

// A cabin is an independent logical scene. Its surfaces retain the linked car's
// local addresses. Rendering in world coordinates is the exact change of basis
// T_world_camera = T_world_car * T_car_head, not a second video pasted in a window.
export class CabinSpaces {
  constructor(world) { this.world = world; this.spaces = new Map(); this.active = null; }
  enter(key) {
    const car = this.world.entities.find(e => e.key === key);
    invariant(car?.cabin, `No cabin for ${key}`);
    if (!this.spaces.has(key)) this.spaces.set(key, {id: car.cabin.spaceId, vehicleKey: key,
      eye: [...car.cabin.eye], yaw: 0, pitch: key === this.world.demo?.rocketKey ? -0.28 : -0.055,
      partKeys: this.world.parts.filter(p => p.entityKey === key && p.space === 'cabin').map(p => p.key)});
    this.active = key;
    return this.spaces.get(key);
  }
  exit() { this.active = null; }
  camera(state) {
    const space = this.spaces.get(this.active);
    invariant(space && state.key === space.vehicleKey, 'Cabin link refers to a different vehicle');
    const direction = [-Math.sin(space.yaw) * Math.cos(space.pitch), Math.sin(space.pitch), -Math.cos(space.yaw) * Math.cos(space.pitch)];
    const position = plus(state.position, turn(space.eye, state.yaw));
    const target = plus(position, turn(direction, state.yaw));
    return {position, target, space: {id: space.id, vehicleKey: state.key,
      localPosition: [...space.eye], localDirection: direction, worldPosition: [...state.position], worldYaw: state.yaw}};
  }
}

export class ProductionTraveler extends Traveler {
  constructor(world) {
    super(world);
    this.cabins = new CabinSpaces(world);
    this.entityOverrides = new Map();
    this.jumpHeight = 0; this.jumpVelocity = 0;
    this.events = [];
    this.flightStartSeconds = null; this.latestFlight = null;
    this.gait = standingGait();
  }
  export() { return {...super.export(), cabinSpace: this.cabins?.active ?? null, jumpHeight: this.jumpHeight ?? 0,
    environment: environmentAt(this.world, this.position), flight: this.latestFlight ?? null, gait: structuredClone(this.gait ?? standingGait()),
    entityOverrides: [...(this.entityOverrides?.entries() ?? [])].map(([key, value]) => ({key, ...structuredClone(value)}))}; }
  teleport(zone, snapshot) {
    this.gait = standingGait();
    const result = super.teleport(zone, snapshot);
    this.cabins?.exit(); this.jumpHeight = 0; this.jumpVelocity = 0;
    return result;
  }
  decorate(snapshot, hidePlayer = true) {
    const result = super.decorate(snapshot, hidePlayer);
    for (const entity of result.entities) if (this.entityOverrides?.has(entity.key)) Object.assign(entity, structuredClone(this.entityOverrides.get(entity.key)));
    return poseTravelerRig(this.world, result, this);
  }
  environment(snapshot) {
    if (this.flightStartSeconds !== null && this.flightStartSeconds !== undefined && this.world.demo) {
      this.latestFlight = flightState(this.world, this.flightStartSeconds, snapshot.seconds);
      const original = snapshot.entities.find(e => e.key === this.world.demo.rocketKey);
      this.vehicleOverrides.set(original.key, {...original, position: [...this.latestFlight.position], yaw: this.latestFlight.yaw});
      if (this.vehicleKey === original.key) {
        const rocket = this.world.entities.find(e => e.key === original.key);
        this.position = plus(this.latestFlight.position, turn([rocket.cabin.eye[0], rocket.cabin.eye[1] - this.rules.eyeHeight, rocket.cabin.eye[2]], this.latestFlight.yaw));
        this.yaw = this.latestFlight.yaw;
      }
    }
    super.environment(snapshot);
  }
  nearbyVehicle() {
    if (this.vehicleKey) return this.vehicleKey;
    let key = null, distance = 2.1;
    for (const car of this.world.entities.filter(e => e.cabin)) {
      const state = this.vehicleOverrides.get(car.key) ?? this.snapshot?.entities.find(e => e.key === car.key) ?? car;
      const door = plus(state.position, turn(car.cabin.entry, state.yaw));
      const d = Math.hypot(...door.map((x, i) => x - this.position[i]));
      if (d < distance) { distance = d; key = car.key; }
    }
    return key;
  }
  enterVehicle(key, snapshot) {
    this.environment(snapshot);
    invariant(key === this.nearbyVehicle(), 'Traveler must approach the linked car door');
    const state = this.snapshot.entities.find(e => e.key === key);
    this.vehicleOverrides.set(key, structuredClone(state));
    this.vehicleKey = key;
    this.cabins.enter(key);
    if (key === this.world.demo?.rocketKey && this.flightStartSeconds === null) this.flightStartSeconds = snapshot.seconds;
    this.perspective = 'first'; this.jumpHeight = 0; this.jumpVelocity = 0;
    this.gait = standingGait();
    this.step({}, 0, snapshot);
    return {action: 'enter', vehicleKey: key, spaceId: this.cabins.spaces.get(key).id};
  }
  interact(snapshot, target = null) {
    this.environment(snapshot);
    if (this.vehicleKey) {
      const key = this.vehicleKey, state = this.vehicleOverrides.get(key), car = this.world.entities.find(e => e.key === key);
      if (key === this.world.demo?.rocketKey && this.latestFlight && !this.latestFlight.landed && this.latestFlight.phase !== 'boarding') {
        return {action: 'blocked', vehicleKey: key, reason: 'Wait for the rocket to land before exiting the cabin'};
      }
      for (const side of [-1, 1]) for (const z of [0.15, 1.4, -1.4]) {
        const candidate = plus(state.position, turn([side * (car.params.width / 2 + 0.65), 0, z], state.yaw));
        const ground = this.support(candidate, Infinity);
        if (!Number.isFinite(ground)) continue;
        candidate[1] = ground;
        if (!this.blocked(candidate)) {
          this.vehicleKey = null; this.cabins.exit(); this.position = candidate;
          this.yaw = state.yaw; this.pitch = -0.06;
          return {action: 'exit', vehicleKey: key, position: [...candidate]};
        }
      }
      return {action: 'blocked', vehicleKey: key};
    }
    const car = this.nearbyVehicle();
    if (car && (!target || target === car)) return this.enterVehicle(car, snapshot);
    const door = this.world.entities.find(e => e.key === (target ?? 'door/room-entry'));
    if (door && Math.hypot(door.position[0] - this.position[0], door.position[2] - this.position[2]) <= 3) {
      const current = this.entityOverrides.get(door.key)?.yaw ?? door.yaw;
      const closed = door.params.closedYaw ?? door.yaw, open = door.params.openYaw ?? (closed + Math.PI / 2);
      const next = Math.abs(current - closed) < 0.01 ? open : closed;
      const prior = this.entityOverrides.get(door.key);
      this.entityOverrides.set(door.key, {yaw: next}); this.environment(snapshot);
      if (this.blocked(this.position)) {
        if (prior) this.entityOverrides.set(door.key, prior); else this.entityOverrides.delete(door.key);
        this.environment(snapshot); return {action: 'blocked', entityKey: door.key};
      }
      return {action: next === open ? 'open' : 'close', entityKey: door.key, yaw: next};
    }
    return {action: 'none'};
  }
  look(dx, dy) {
    if (this.vehicleKey && this.cabins.active) {
      const cabin = this.cabins.spaces.get(this.vehicleKey);
      cabin.yaw = clamp(cabin.yaw - dx * 0.003, -1.3, 1.3);
      cabin.pitch = clamp(cabin.pitch - dy * 0.0025, -0.65, 0.55);
    } else super.look(dx, dy);
  }
  step(input, dt, snapshot) {
    invariant(Number.isFinite(dt) && dt >= 0 && dt <= 0.11, 'Invalid movement timestep');
    if (this.vehicleKey) {
      if (this.vehicleKey === this.world.demo?.rocketKey) {
        this.environment(snapshot);
        const state = this.vehicleOverrides.get(this.vehicleKey), rocket = this.world.entities.find(e => e.key === this.vehicleKey);
        this.position = plus(state.position, turn([rocket.cabin.eye[0], rocket.cabin.eye[1] - this.rules.eyeHeight, rocket.cabin.eye[2]], state.yaw));
        this.yaw = state.yaw; return;
      }
      super.step(input, dt, snapshot);
      const state = this.vehicleOverrides.get(this.vehicleKey), car = this.world.entities.find(e => e.key === this.vehicleKey);
      this.position = plus(state.position, turn([car.cabin.eye[0], 0.2, car.cabin.eye[2]], state.yaw));
      this.yaw = state.yaw;
      return;
    }
    const previousPosition = [...this.position];
    this.position[1] -= this.jumpHeight;
    super.step(input, dt, snapshot);
    if (input.jump && this.jumpHeight === 0) this.jumpVelocity = this.rules.jumpSpeed ?? 4.4;
    if (this.jumpVelocity !== 0 || this.jumpHeight > 0) {
      this.jumpVelocity -= environmentAt(this.world, this.position).gravity * dt;
      const height = Math.max(0, this.jumpHeight + this.jumpVelocity * dt);
      const candidate = [...this.position]; candidate[1] += height;
      if (height > this.jumpHeight && this.blocked(candidate)) this.jumpVelocity = Math.min(0, this.jumpVelocity);
      else this.jumpHeight = height;
      if (this.jumpHeight === 0) this.jumpVelocity = 0;
    }
    this.position[1] += this.jumpHeight;
    advanceGait(this.gait, this.position.map((value, i) => value - previousPosition[i]), dt, this.yaw, this.jumpHeight === 0, this.rules.walkSpeed);
  }
  camera() {
    if (this.vehicleKey && this.perspective === 'first') return this.cabins.camera(this.vehicleOverrides.get(this.vehicleKey));
    return {...super.camera(), space: {id: 'world', vehicleKey: null}};
  }
}

export function validateFrame(world, actor, pose, frame) {
  invariant([...pose.position, ...pose.target].every(Number.isFinite), `Nonfinite camera at ${frame}`);
  for (const box of actor.boxes) {
    if (!box.solid) continue;
    const [x, z] = actor.localXZ(pose.position, box);
    invariant(!(Math.abs(x) < box.half[0] - 0.002 && Math.abs(z) < box.half[2] - 0.002 && Math.abs(pose.position[1] - box.center[1]) < box.half[1] - 0.002), `Camera inside ${box.key} at ${frame}`);
  }
  for (const terrain of world.terrains) {
    const sample = sampleTerrain(terrain, pose.position[0], pose.position[2]);
    invariant(!sample || pose.position[1] >= sample.height, `Camera below terrain at ${frame}`);
  }
  if (actor.vehicleKey) {
    const state = actor.vehicleOverrides.get(actor.vehicleKey), car = world.entities.find(e => e.key === actor.vehicleKey);
    invariant(!actor.vehicleBlocked(state.position, state.yaw, car.params, actor.vehicleKey), `Vehicle collision at ${frame}`);
  } else invariant(!actor.blocked(actor.position), `Traveler collision at ${frame}`);
}

export function buildTimeline(world, job) {
  if (job.trajectory?.world_camera) {
    const request=job.trajectory, path=buildWorldCameraPath(world, job.scene, request.world_camera.path, {frames:job.video.frames});
    if ((request.start_seconds??0)!==0) throw Error('World-camera validation uses the source clock beginning at zero');
    const records=path.poses.map(p=>{
      const state=snapshotAt(world,p.seconds);
      const hiddenEntities=path.hiddenEntities;
      return {frame:p.frame,time:p.seconds,world_tick:state.frame,input:{},look:{},
        pose:{position:p.eye,target:p.target,space:{id:'world',vehicleKey:null}},fov:p.fov,
        snapshot:{...state,hiddenEntities,visiblePartKeys:state.visiblePartKeys.filter(key=>!hiddenEntities.some(e=>key===e||key.startsWith(e+'/')))},
        traveler:{cabinSpace:null,perspective:job.perspective}};
    });
    return {schema:'codeworld.production.timeline.v1',jobId:job.id,worldSeed:job.world.seed,video:job.video,trajectory:request,records,events:[],world_camera_validation:path.safety,world_camera_metrics:path.metrics,world_camera_adaptation:path.adaptation};
  }
  if (job.trajectory?.large_turn) return buildQualifiedLargeTurnTimeline(world, job);
  const partsByKey = new Map(world.parts.map(part => [part.key, part]));
  const video = job.video ?? {width: 1280, height: 704, frames: 124, fps: 24};
  const request = job.trajectory ?? {}, kind = request.kind ?? 'explore';
  const start = request.start_seconds ?? 8;
  const zoneKey = job.scene === 'cockpit' ? 'vehicle' : job.scene;
  const actor = new ProductionTraveler(world);
  const initial = snapshotAt(world, start);
  actor.teleport(zoneKey, initial);
  actor.setPerspective(job.perspective === 'third' ? 'third' : 'first');
  if(request.diversity&&job.scene!=='cockpit'){actor.yaw+=request.diversity.yaw;actor.pitch=request.diversity.pitch;}
  if (kind === 'door') {
    const door = world.entities.find(e => e.key === 'door/room-entry');
    invariant(door, 'Door capability missing from world');
    actor.position = [door.position[0] + .7, door.position[1], door.position[2] + 1.15];
    actor.yaw = 0; actor.environment(initial);
    const ground = actor.support(actor.position, Infinity);
    if (Number.isFinite(ground)) actor.position[1] = ground;
  }
  if (job.scene === 'cockpit' && kind !== 'enter_drive_exit') {
    const car = world.entities.find(e => e.key === (request.vehicle_key ?? 'car/C1'));
    invariant(car?.cabin, 'Missing ordinary car');
    actor.position = plus(car.position, turn(car.cabin.entry, car.yaw));
    actor.environment(initial);
    actor.enterVehicle(car.key, initial);
    actor.setPerspective(job.perspective === 'third' ? 'third' : 'first');
  }
  const zone = world.scene.zones.find(z => z.key === zoneKey);
  invariant(zone, `Missing scene ${zoneKey}`);
  const records = [], events = [];
  const direction = (request.seed ?? job.world?.seed ?? 0) % 2 ? -1 : 1;
  for (let frame = 0; frame < video.frames; frame++) {
    const state = snapshotAt(world, start + frame / video.fps), input = {forward: 0, side: 0, run: false, jump: false};
    const look = [0, 0], actions = [];
    const u = frame / Math.max(1, video.frames - 1);
    if (kind === 'enter_drive_exit') {
      if (frame === Math.round(video.frames * .18)) actions.push('enter');
      if (frame === Math.round(video.frames * .78)) actions.push('exit');
      if (u > .25 && u < .68) input.forward = .12;
      if (u > .86) input.side = -.1;
    } else if (kind === 'drive' || (job.scene === 'cockpit' && !['fixed', 'orbit'].includes(kind))) {
      input.forward = u < .8 ? .18 : 0;
      input.side = u > .3 && u < .5 ? .012 * direction : u >= .5 && u < .7 ? -.012 * direction : 0;
      look[0] = u > .8 ? direction : 0;
    } else if (kind === 'door') {
      input.forward = u > .3 && u < .78 ? .45 : 0;
      if (frame === Math.round(video.frames * .2) || frame === Math.round(video.frames * .9)) actions.push('door');
    } else if (!['fixed', 'orbit', 'water_observe'].includes(kind)) {
      input.forward = u < .3 ? .2 : u > .75 ? -.1 : u > .5 ? .08 : 0;
      input.side = u > .5 && u < .75 ? .12 * direction : 0;
      look[0] = u > .3 && u < .5 ? direction * (kind === 'turn_return' ? 12 : 3) : u > .8 ? -direction : 0;
      input.jump = kind === 'jump' && frame === Math.round(video.frames * .3);
    }
    actor.environment(state);
    for (const action of actions) {
      const result = actor.interact(state, action === 'door' ? 'door/room-entry' : null);
      invariant(action === 'door' ? ['open', 'close'].includes(result.action) : result.action === action, `Failed ${action} at ${frame}: ${result.action}`);
      events.push({frame, action, result});
    }
    if(request.diversity){input.forward*=request.diversity.speed;input.side*=request.diversity.speed;look[0]*=request.diversity.look;}
    actor.look(...look);
    actor.step(input, frame ? 1 / video.fps : 0, state);
    actor.environment(state);
    let pose = actor.camera();
    if (['fixed', 'water_observe'].includes(kind)) pose = {position: [...zone.overview], target: [...zone.target], space: {id: 'world', vehicleKey: null}};
    if (kind === 'orbit') {
      const radius = Math.hypot(zone.overview[0] - zone.target[0], zone.overview[2] - zone.target[2]);
      const angle = Math.atan2(zone.overview[0] - zone.target[0], zone.overview[2] - zone.target[2]) + .25 * u;
      pose = {position: [zone.target[0] + radius * Math.sin(angle), zone.overview[1], zone.target[2] + radius * Math.cos(angle)], target: [...zone.target], space: {id: 'world', vehicleKey: null}};
    }
    validateFrame(world, actor, pose, frame);
    const snapshot = snapshotForView(actor.decorate(state, Boolean(actor.vehicleKey) || !['fixed', 'orbit', 'water_observe'].includes(kind)), partsByKey, pose);
    records.push({frame, time: state.seconds, world_tick: state.frame, input, look, pose,
      fov: viewFov(world, pose),
      snapshot, traveler: actor.export()});
  }
  return {schema: 'codeworld.production.timeline.v1', jobId: job.id, worldSeed: job.world?.seed ?? 0,
    video, trajectory: request, records, events};
}

// Appended to an isolated copy of the accepted production runtime. Units radians/meters.
export function largeTurnMetrics(records) {
  const directions = records.map(r => {const d=r.pose.target.map((v,i)=>v-r.pose.position[i]); const n=Math.hypot(...d); invariant(n>1e-8,'Zero camera direction'); return d.map(v=>v/n);});
  let maximum=0,total=0,translation=0;
  for(let i=0;i<directions.length;i++) {
    for(let j=0;j<i;j++) maximum=Math.max(maximum,Math.acos(clamp(directions[i].reduce((s,v,k)=>s+v*directions[j][k],0),-1,1)));
    if(i) {total+=Math.acos(clamp(directions[i].reduce((s,v,k)=>s+v*directions[i-1][k],0),-1,1)); translation+=Math.hypot(...records[i].pose.position.map((v,k)=>v-records[i-1].pose.position[k]));}
  }
  return {max_direction_angle_degrees:maximum*180/Math.PI,total_direction_travel_degrees:total*180/Math.PI,camera_translation_meters:translation,frames:records.length,all_frame_pose_collision_validation:'passed'};
}
export function buildLargeTurnTimeline(world,job) {
  const request=job.trajectory, video=job.video, options=request.large_turn;
  const actor=new ProductionTraveler(world), start=request.start_seconds, initial=snapshotAt(world,start);
  const zoneKey=job.scene==='cockpit'?'vehicle':job.scene;
  const zone=actor.teleport(zoneKey,initial);
  const detached=['independent','detached'].includes(job.perspective), third=job.perspective==='third';
  actor.setPerspective(third?'third':'first');
  if(job.scene==='cockpit'&&!detached) {
    const car=world.entities.find(e=>e.key==='car/C1');
    actor.position=plus(car.position,turn(car.cabin.entry,car.yaw)); actor.environment(initial);
    actor.enterVehicle(car.key,initial); actor.setPerspective(third?'third':'first');
  }
  const partsByKey=new Map(world.parts.map(p=>[p.key,p]));
  const baseYaw=actor.yaw+(request.diversity&&job.scene!=='cockpit'?request.diversity.yaw:0), sign=options.direction??1, angle=options.degrees*Math.PI/180;
  const records=[], events=[];
  const overviewDirection=zone.target.map((v,i)=>v-zone.overview[i]);
  const overviewYaw=Math.atan2(-overviewDirection[0],-overviewDirection[2]);
  const overviewPitch=Math.atan2(overviewDirection[1],Math.hypot(overviewDirection[0],overviewDirection[2]));
  const radius=options.radius??(job.scene==='cockpit'?4:2.4);
  for(let frame=0;frame<video.frames;frame++) {
    const u=frame/(video.frames-1), timed=request.diversity?u+request.diversity.timing*Math.sin(2*Math.PI*u)/(2*Math.PI):u, eased=timed*timed*(3-2*timed), yawOffset=sign*angle*(eased-.5);
    const state=snapshotAt(world,start+frame/video.fps), input={forward:0,side:0,run:false,jump:false};
    actor.environment(state);
    if(options.mode==='walk-look-back'&&frame) input.forward=.035;
    if(options.mode==='drive-head-sweep'&&frame) input.forward=.06;
    actor.step(input,frame?1/video.fps:0,state);
    if(actor.vehicleKey&&!third) {
      const cabin=actor.cabins.spaces.get(actor.vehicleKey);
      invariant(Math.abs(yawOffset)<=1.3,'Head exceeds ordinary cabin yaw limits');
      cabin.yaw=yawOffset; cabin.pitch=request.diversity?.pitch??-.055;
    } else if(!actor.vehicleKey) {actor.yaw=baseYaw+yawOffset;actor.pitch=request.diversity?.pitch??-.04;}
    actor.environment(state);
    let pose=actor.camera();
    if(detached) {
      if(options.mode==='observer-orbit') {
        const center=[...zone.target], originalRadius=Math.hypot(zone.overview[0]-center[0],zone.overview[2]-center[2]);
        const a=Math.atan2(zone.overview[0]-center[0],zone.overview[2]-center[2])+yawOffset;
        pose={position:[center[0]+Math.sin(a)*originalRadius,zone.overview[1],center[2]+Math.cos(a)*originalRadius],target:center,space:{id:'world',vehicleKey:null}};
      } else {
        const a=overviewYaw+yawOffset,p=overviewPitch;
        pose={position:[...zone.overview],target:plus(zone.overview,[-Math.sin(a)*Math.cos(p),Math.sin(p),-Math.cos(a)*Math.cos(p)]),space:{id:'world',vehicleKey:null}};
      }
    } else if(third) {
      // Vehicle actor.look only turns the cabin head: explicitly orbit the actual
      // linked external car transform rather than calling actor.look for this view.
      const state=actor.vehicleKey?actor.vehicleOverrides.get(actor.vehicleKey):null;
      const center=[...(state?.position??actor.position)]; center[1]+=state?1.05:1.25;
      const a=(state?.yaw??baseYaw)+yawOffset;
      pose={position:[center[0]+Math.sin(a)*radius,center[1]+(options.elevation??.4),center[2]+Math.cos(a)*radius],target:center,space:{id:'world',vehicleKey:null}};
    }
    validateFrame(world,actor,pose,frame);
    const snapshot=snapshotForView(actor.decorate(state,!detached),partsByKey,pose);
    records.push({frame,time:state.seconds,world_tick:state.frame,input,look:[yawOffset,0],pose,fov:viewFov(world,pose),snapshot,traveler:actor.export()});
  }
  const metrics=largeTurnMetrics(records);
  invariant(metrics.max_direction_angle_degrees>90,`Actual camera angle ${metrics.max_direction_angle_degrees} must exceed 90 degrees`);
  return {schema:'codeworld.production.timeline.v1',jobId:job.id,worldSeed:job.world.seed,video,trajectory:request,records,events,large_turn_validation:metrics};
}

export function buildQualifiedLargeTurnTimeline(world, job) {
 const wanted=job.trajectory.large_turn;
 const safeMode=job.perspective==='detached'?'observer-pan':job.perspective==='third'?'third-orbit':'head-sweep';
 const candidates=[wanted,{...wanted,mode:safeMode,degrees:130,radius:job.scene==='cockpit'?3.2:1.4,elevation:.2},{...wanted,mode:safeMode,degrees:120,radius:job.scene==='cockpit'?2.7:1.05,elevation:.12,direction:-wanted.direction}];
 const rejected=[];
 for(let profile=0;profile<candidates.length;profile++) {
  try {
   const trial={...job,trajectory:{...job.trajectory,large_turn:{...candidates[profile],profile}}};
   const timeline=buildLargeTurnTimeline(world,trial);
   return {...timeline,trajectory:job.trajectory,large_turn_validation:{...timeline.large_turn_validation,selected_profile:profile,rejected_profiles:rejected}};
  } catch(error) {rejected.push({profile,error:error.message});}
 }
 throw new Error('All large-turn profiles failed pose/rotation qualification: '+JSON.stringify(rejected));
}
