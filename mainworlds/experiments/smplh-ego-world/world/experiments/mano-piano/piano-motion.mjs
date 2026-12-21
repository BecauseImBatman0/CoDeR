import * as THREE from 'three';
import {pianoWristYaw, pianoRoll} from '../smplh-piano/piano-arm-posture.mjs';

// Angles are radians. PIP/DIP remain rounded even when a finger is hovering.
export const EGG_POSE = Object.freeze({joints: [[.06, .16, .14], [.16, .62, .34], [.16, .68, .36], [.18, .64, .34], [.19, .60, .30]], spread: [0, 0, 0, 0, 0], thumbOpposition: .05});
const copy = pose => ({joints: pose.joints.map(v => [...v]), spread: [...pose.spread], thumbOpposition: pose.thumbOpposition});
const clamp = THREE.MathUtils.clamp, mix = THREE.MathUtils.lerp;
const smooth = (a, b, t) => {const x = clamp((t - a) / (b - a || 1), 0, 1); return x * x * x * (10 + x * (-15 + 6 * x));};
export const wristRoll = pianoRoll;
const orient = (hand, tip, palm) => tip.applyAxisAngle(new THREE.Vector3(0,0,1), wristRoll(hand.side)).applyAxisAngle(new THREE.Vector3(0,1,0), pianoWristYaw(hand,palm));
const bounds = finger => finger === 0 ? [[.03, .45], [.12, .85], [.10, .75], [-.55, .55]] : [[.10, .94], [.42, 1.20], [.22, .80], [-.55, .55]];
export const keyHeight = (geometry, z, press = 0) => geometry.baseY + geometry.halfThickness / Math.cos(geometry.maxKeyAngle * press) - Math.tan(geometry.maxKeyAngle * press) * (z - geometry.hingeZ);

/** Small constrained fingertip IK. Only the scored finger is optimized.
 * X aligns with the key; Y follows its actual hinged plane. Z stays near the
 * relaxed finger's own reach, so the thumb need not reach the long-finger row.
 */
export function solveFinger(hand, geometry, finger, keyX, palm, press, clearance = 0, initial = EGG_POSE) {
  const pose = copy(initial), range = bounds(finger), preferred = [...pose.joints[finger], pose.spread[finger]];
  if (geometry.liftMcpMin !== undefined) range[0][0] = geometry.liftMcpMin;
  if (finger === 0 && geometry.thumbMcpMax !== undefined) range[0][1] = geometry.thumbMcpMax;
  if (finger > 0 && geometry.maxFingerSpread !== undefined) range[3]=[-geometry.maxFingerSpread,geometry.maxFingerSpread];
  let q = geometry.maxFingerSpread===undefined?[...preferred]:preferred.map((v,k)=>clamp(v,...range[k]));
  const neutralZ = orient(hand, hand.sampleTips(pose)[finger], palm).z;
  const put = values => {pose.joints[finger] = values.slice(0, 3); pose.spread[finger] = values[3];};
  const residual = values => {
    put(values); const tip = orient(hand, hand.sampleTips(pose)[finger], palm);
    const z = palm[2] + tip.z;
    return [tip.x + palm[0] - keyX, tip.y + palm[1] - keyHeight(geometry, z, press) - clearance,
      .015 * (tip.z - neutralZ) + Math.min(0, z - (geometry.hingeZ + geometry.keyLength - .115)) + Math.max(0, z - (geometry.hingeZ + geometry.keyLength - .012))];
  };
  for (let iteration = 0; iteration < (geometry.ikIterations ?? 36); iteration++) {
    const r = residual(q), jac = [];
    for (let k = 0; k < 4; k++) {const next = [...q]; next[k] += .002; const dr = residual(next); jac.push(dr.map((v, j) => (v - r[j]) / .002));}
    // Damped least squares, 3x3 dual system avoids unstable joint inversions.
    const a = Array.from({length: 3}, (_, j) => Array.from({length: 3}, (_, k) => jac.reduce((sum, col) => sum + col[j] * col[k], 0) + (j === k ? 1e-6 : 0)));
    const matrix = new THREE.Matrix3().set(...a.flat()).invert();
    const step = new THREE.Vector3(...r).applyMatrix3(matrix).toArray();
    const delta = jac.map(col => clamp(col.reduce((sum, value, j) => sum + value * step[j], 0), -.14, .14));
    const cost = r.reduce((sum, v) => sum + v * v, 0);
    for (const rate of [1, .5, .2, .08]) {
      const candidate = q.map((v, k) => clamp(v - rate * delta[k], ...range[k]));
      if (residual(candidate).reduce((sum, v) => sum + v * v, 0) < cost) {q = candidate; break;}
    }
    if (Math.hypot(r[0], r[1]) < .00008 && iteration > 5) break;
  }
  const r = residual(q); put(q);
  return {pose, error: Math.hypot(r[0], r[1]), tip: orient(hand, hand.sampleTips(pose)[finger], palm), q};
}

const workspaceCache=new Map();
export function pianoKeyWorkspace(hand, geometry, keyX, finger) {
  const cacheKey=JSON.stringify([hand.side,hand.mesh.userData.sourceSha256,geometry,keyX,finger]);
  if(workspaceCache.has(cacheKey))return workspaceCache.get(cacheKey);
  const y=geometry.palmHeight??.958,z=geometry.palmZ??-.175,grid=.003,tip=hand.sampleTips(EGG_POSE)[finger];
  let center=keyX;
  for(let i=0;i<4;i++)center=keyX-orient(hand,tip.clone(),[center,y,z]).x;
  const feasible=[];
  for(let n=Math.floor((center-.065)/grid);n<=Math.ceil((center+.065)/grid);n++){
    const palm=[n*grid,y,z];
    if(solveFinger(hand,geometry,finger,keyX,palm,1).error>.0015)continue;
    if(solveFinger(hand,geometry,finger,keyX,palm,0,(finger===0?geometry.thumbHoverClearance:undefined)??geometry.hoverClearance??.008).error<.0015)feasible.push(n);
  }
  if(!feasible.length)throw Error(`No rounded piano workspace for ${hand.side} finger ${finger} at ${keyX}`);
  workspaceCache.set(cacheKey,feasible);return feasible;
}

const targetCache=new Map();
export function pianoKeyTarget(hand,geometry,keyX,finger=1){
  const cacheKey=JSON.stringify([hand.side,hand.mesh.userData.sourceSha256,geometry,keyX,finger]);
  if(targetCache.has(cacheKey))return targetCache.get(cacheKey);
  const candidates=pianoKeyWorkspace(hand,geometry,keyX,finger);
  const palm=[candidates[Math.floor(candidates.length/2)]*.003,geometry.palmHeight??.958,geometry.palmZ??-.175];
  const rest=copy(EGG_POSE);if(geometry.restMcpLift)for(const joints of rest.joints)joints[0]-=geometry.restMcpLift;
  const pose=solveFinger(hand,geometry,finger,keyX,palm,1,0,rest).pose;
  const target={palm,pose,yaw:pianoWristYaw(hand,palm)};targetCache.set(cacheKey,target);return target;
}

const planCache = new Map();
const component = (pose, finger) => [...pose.joints[finger], pose.spread[finger]];
const interpolate = (a, b, t) => a.map((v, i) => mix(v, b[i], t));

/** Deterministic score planning: constant wrist anchors for maximal reachable
 * phrases, smooth repositioning only when their workspace intersection ends.
 * A finger's contact depth is solved without using palm height as an actuator.
 */
export function buildPianoHandPlan(hand, score, geometry, keys, anchorPlan = null) {
  const track = score.tracks.find(t => t.side === hand.side);
  const cacheKey = JSON.stringify([hand.side, hand.mesh.userData.sourceSha256, score.bpm, track.events, geometry, ...(anchorPlan?[anchorPlan.groups.map(g=>g.x),...(anchorPlan.spatialAnchors?[anchorPlan.groups.map(g=>[g.y,g.z,g.moveDuration,g.moveEndLead,g.moveLift])]:[])]:[])]);
  if (planCache.has(cacheKey)) return planCache.get(cacheKey);
  const second = 60 / score.bpm, duration = score.durationSeconds, grid = .003;
  const attack = geometry.attackDuration ?? .075, prepare = geometry.prepareDuration ?? .085, release = geometry.releaseDuration ?? .10;
  const palmY = geometry.palmHeight ?? .959, palmZ = geometry.palmZ??-.175;
  const restPose=copy(EGG_POSE);
  if(geometry.restMcpLift)for(const joints of restPose.joints)joints[0]-=geometry.restMcpLift;
  const initialPose=(pose,finger)=>{
    if(!geometry.restMcpLift)return pose;
    const result=copy(restPose);result.joints[finger]=[...pose.joints[finger]];result.spread[finger]=pose.spread[finger];return result;
  };
  const workspace = new Map();
  const events = track.events.map((e, index) => {
    const keyX=keys[e.keyIndex].x, key=[e.finger,keyX].join(',');
    if(anchorPlan){const anchor=anchorPlan.groups[anchorPlan.events[index].group];return {...e,start:e.startBeat*second,keyX,feasible:[Math.round(anchor.x/grid)],...(anchorPlan.spatialAnchors?{anchor}:{} )};}
    if(!workspace.has(key))workspace.set(key, pianoKeyWorkspace(hand,geometry,keyX,e.finger));
    return {...e,start:e.startBeat*second,keyX,feasible:workspace.get(key)};
  });
  const groups = [];
  let group;
  for (const event of events) {
    const y=event.anchor?.y??palmY,z=event.anchor?.z??palmZ;
    const shared = group?.y===y&&group?.z===z?group.feasible.filter(n => event.feasible.includes(n)):null;
    if (!shared?.length) {group = {events: [], feasible: event.feasible, index: groups.length,y,z,anchor:event.anchor}; groups.push(group);}
    else group.feasible = shared;
    group.events.push(event); event.group = group.index;
  }
  for (const group of groups) {
    group.x = group.feasible[Math.floor(group.feasible.length / 2)] * grid;
    group.start = group.events[0].start;
    if (group.index) {
      const previous = groups[group.index - 1], lastNote = previous.events.at(-1);
      group.moveEnd = group.start - (group.anchor?.moveEndLead ?? geometry.moveEndLead ?? .065);
      const distance=group.y===previous.y&&group.z===previous.z?Math.abs(group.x-previous.x):Math.hypot(group.x-previous.x,group.y-previous.y,group.z-previous.z);
      const travelTime = clamp(distance / .32, .34, 1.4);
      group.moveStart = Math.max(lastNote.start + (geometry.moveReleaseGuard ?? .14), group.moveEnd - (group.anchor?.moveDuration ?? geometry.moveDuration ?? travelTime));
      group.fromX = previous.x;group.fromY=previous.y;group.fromZ=previous.z;
    }
  }
  const fingerFrames = Array.from({length: 5}, (_, f) => [{time: 0, q: component(restPose, f)}]);
  for (const [i, event] of events.entries()) {
    const group = groups[event.group], next = events[i + 1], palm = [group.x, group.y, group.z];
    event.hover = solveFinger(hand, geometry, event.finger, event.keyX, palm, 0, (event.finger===0?geometry.thumbHoverClearance:undefined) ?? geometry.hoverClearance ?? .008, initialPose(anchorPlan?.events[i].hover.pose ?? restPose,event.finger));
    event.touch = solveFinger(hand, geometry, event.finger, event.keyX, palm, 0, 0, event.hover.pose);
    event.down = solveFinger(hand, geometry, event.finger, event.keyX, palm, 1, 0, initialPose(anchorPlan?.events[i].down.pose ?? event.touch.pose,event.finger));
    event.maxIKError = Math.max(event.hover.error, event.touch.error, event.down.error);
    if (event.maxIKError > .003) throw Error(`Unreachable piano pose ${hand.side}/${event.note}: ${event.maxIKError}`);
    event.releaseStart = !next ? duration - .17 : next.group !== event.group ? groups[next.group].moveStart - .10 : next.finger === event.finger ? next.start - .25 : next.start + .035;
    event.releaseStart = Math.max(event.start + Math.max(.09, attack + .015), event.releaseStart);
    event.releaseEnd = event.releaseStart + release;
    const frames = fingerFrames[event.finger], rest = component(restPose, event.finger);
    const append = (time, q) => {
      if (time < frames.at(-1).time - 1e-8) throw Error('Overlapping finger phases');
      if (Math.abs(time - frames.at(-1).time) < 1e-8) frames.pop();
      frames.push({time, q});
    };
    const last = frames.at(-1);
    if (event.start === 0) append(0, component(event.touch.pose, event.finger));
    else {
      if (last.time + .14 < event.start - .22) {append(last.time + .14, rest); append(event.start - .22, rest);}
      // The previous hover links directly to the next target if time is tight.
      append(Math.max(frames.at(-1).time, event.start - prepare), component(event.hover.pose, event.finger));
      append(event.start, component(event.touch.pose, event.finger));
    }
    append(event.start + attack, component(event.down.pose, event.finger));
    append(event.releaseStart, component(event.down.pose, event.finger));
    append(event.releaseEnd, component(event.hover.pose, event.finger));
  }
  for (const [finger, frames] of fingerFrames.entries()) if (frames.at(-1).time < duration) {
    frames.push({time: Math.min(duration, frames.at(-1).time + .14), q: component(restPose, finger)});
  }
  const plan = {
    side: hand.side, groups, events, fingerFrames, wristRoll: wristRoll(hand.side),
    sample(time) {
      const pose = copy(restPose);
      for (const [finger, frames] of fingerFrames.entries()) {
        const index = frames.findIndex(f => f.time > time);
        const a = index <= 0 ? (index < 0 ? frames.at(-1) : frames[0]) : frames[index - 1];
        const b = index < 0 ? a : frames[index];
        const q = interpolate(a.q, b.q, a === b ? 0 : smooth(a.time, b.time, time));
        pose.joints[finger] = q.slice(0, 3); pose.spread[finger] = q[3];
      }
      let x = groups[0].x,y=groups[0].y,z=groups[0].z,lift = 0, moving = false, region = 0;
      for (const group of groups.slice(1)) {
        if (time < group.moveStart) break;
        const s = smooth(group.moveStart, group.moveEnd, time);
        x = mix(group.fromX, group.x, s);y=group.fromY===group.y?group.y:mix(group.fromY,group.y,s);z=group.fromZ===group.z?group.z:mix(group.fromZ,group.z,s); region = group.index;
        if (time < group.moveEnd) {lift = (group.anchor?.moveLift ?? geometry.moveLift ?? .008) * 16 * s * s * (1 - s) * (1 - s); moving = true; break;}
      }
      const palm=[x,y+lift,z];
      return {pose, palm, yaw:pianoWristYaw(hand,palm), moving, region};
    },
  };
  planCache.set(cacheKey, plan);
  return plan;
}

export function applyPianoHandPlan(hand, plan, geometry, keys, time) {
  const state = plan.sample(time);
  hand.root.position.set(...state.palm); hand.root.rotation.set(0, state.yaw, plan.wristRoll);
  hand.setJointPose(state.pose);
  const tips = hand.getTipPositions().map(p => hand.root.parent.worldToLocal(p));
  const contacts = [];
  for (const event of plan.events) {
    if (time < event.start - (geometry.prepareDuration ?? .085) || time > event.releaseEnd) continue;
    const tip = tips[event.finger], key = keys[event.keyIndex];
    if (Math.abs(tip.x - key.x) > geometry.keyWidth / 2 - .001 || tip.y > keyHeight(geometry, tip.z) + .0003) continue;
    let low = 0, high = 1;
    for (let i = 0; i < 18; i++) {const mid = (low + high) / 2; if (keyHeight(geometry, tip.z, mid) > tip.y) low = mid; else high = mid;}
    const press = (low + high) / 2;
    key.pivot.rotation.x = Math.max(key.pivot.rotation.x, geometry.maxKeyAngle * press);
    contacts.push({side: hand.side, keyIndex: event.keyIndex, finger: event.finger, note: event.note, press,
      phase: time < event.start + (geometry.attackDuration ?? .075) ? 'attack' : time < event.releaseStart ? 'hold' : 'release'});
  }
  return {contacts, moving: state.moving, region: state.region,...(state.barLift?{barLift:state.barLift}:{})};
}
