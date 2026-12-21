import {Euler, Quaternion, Vector3} from '../creator-world/vendor/three/build/three.core.js';

const ROOT = 'person/traveler', TAU = Math.PI * 2;
const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
const down = new Vector3(0, -1, 0);
const quaternion = (x = 0, y = 0, z = 0) => new Quaternion().setFromEuler(new Euler(x, y, z, 'XYZ'));

export function standingGait() {
  return {phase: 0, distance: 0, speed: 0, weight: 0, run: 0, direction: [0, 0, -1]};
}

export function advanceGait(gait, displacement, dt, yaw, grounded, walkSpeed) {
  if (dt <= 0) return;
  const distance = Math.hypot(displacement[0], displacement[2]);
  const speed = grounded ? distance / dt : 0;
  const blend = 1 - Math.exp(-dt / .13);
  gait.speed += (speed - gait.speed) * blend;
  gait.weight += (clamp(speed / .5, 0, 1) - gait.weight) * blend;
  gait.run += (clamp((speed - walkSpeed) / walkSpeed, 0, 1) - gait.run) * blend;
  if (gait.weight < .003 && speed < .01) gait.weight = 0;
  if (grounded && distance > 1e-7) {
    const c = Math.cos(yaw), s = Math.sin(yaw);
    gait.direction = [(c * displacement[0] - s * displacement[2]) / distance, 0,
      (s * displacement[0] + c * displacement[2]) / distance];
    gait.distance += distance;
    gait.phase = (gait.phase + distance / (4 * (.36 + .20 * gait.run)) * TAU) % TAU;
  }
}

// Two rigid leg links reach an ankle target; the knee bends toward the front of
// the body. The ankle counters the shin rotation so the supporting shoe is flat.
function legRotations(target, side, bodyDrop, toePitch) {
  const hip = new Vector3(side * .095, .925, 0);
  const delta = target.clone().sub(new Vector3(0, bodyDrop, 0)).sub(hip);
  const length = clamp(delta.length(), .02, .425 + .410 - 1e-8);
  const direction = delta.normalize();
  const along = (.425 ** 2 - .410 ** 2 + length ** 2) / (2 * length);
  const bend = new Vector3(0, 0, -1).addScaledVector(direction, direction.z);
  if (bend.lengthSq() < 1e-8) bend.set(1, 0, 0);
  bend.normalize();
  const knee = direction.clone().multiplyScalar(along).addScaledVector(bend, Math.sqrt(Math.max(0, .425 ** 2 - along ** 2)));
  const upper = new Quaternion().setFromUnitVectors(down, knee.clone().normalize());
  const lowerWorld = new Quaternion().setFromUnitVectors(down, direction.clone().multiplyScalar(length).sub(knee).normalize());
  return {upper, lower: upper.clone().invert().multiply(lowerWorld),
    foot: lowerWorld.clone().invert().multiply(quaternion(toePitch))};
}

export function poseTravelerRig(world, snapshot, actor) {
  const joints = world.entities.filter(entity => entity.rig?.rootKey === ROOT);
  if (!joints.length) return snapshot;
  const gait = actor.gait ?? standingGait(), weight = actor.vehicleKey ? 0 : gait.weight;
  const rotationByJoint = new Map();
  const feet = [];
  for (const [side, label] of [[-1, 'left'], [1, 'right']]) {
    const phase = (gait.phase + (side === 1 ? Math.PI : 0)) % TAU;
    const t = phase / TAU, swing = clamp((t - .5) * 2, 0, 1);
    const reach = (.36 + .20 * gait.run) * weight;
    const stride = t < .5 ? reach * (1 - 4 * t) : -reach * Math.cos(Math.PI * swing);
    const lift = (.10 + .09 * gait.run) * Math.sin(Math.PI * swing) * weight;
    const target = new Vector3(side * .095 + gait.direction[0] * stride, .09 + lift, gait.direction[2] * stride);
    if (weight > 0 && actor.jumpHeight === 0 && actor.support) {
      const c = Math.cos(actor.yaw), s = Math.sin(actor.yaw);
      const point = [actor.position[0] + c * target.x + s * target.z, actor.position[1], actor.position[2] - s * target.x + c * target.z];
      const ground = actor.support(point);
      if (Number.isFinite(ground)) target.y += clamp(ground - actor.position[1], -.32, .32);
    }
    feet.push({label, side, target, toePitch: .16 * Math.sin(Math.PI * swing) * weight});
    const arm = -.46 * Math.cos(phase) * weight * (1 + .35 * gait.run);
    rotationByJoint.set(`upper-arm-${label}`, quaternion(arm, 0, side * .065));
    rotationByJoint.set(`forearm-${label}`, quaternion(.07 + weight * (.12 + .50 * gait.run + .12 * Math.max(0, arm))));
    rotationByJoint.set(`hand-${label}`, quaternion(0, 0, -side * .025));
  }
  let bodyDrop = 0;
  if (weight > 0) for (const foot of feet) {
    const horizontalSq = (foot.target.x - foot.side * .095) ** 2 + foot.target.z ** 2;
    bodyDrop = Math.min(bodyDrop, foot.target.y + Math.sqrt(Math.max(.01, .833 ** 2 - horizontalSq)) - .925);
  }
  bodyDrop = clamp(bodyDrop - .008 * weight, -.30, 0);
  for (const foot of feet) {
    const rotations = legRotations(foot.target, foot.side, bodyDrop, foot.toePitch);
    rotationByJoint.set(`thigh-${foot.label}`, rotations.upper);
    rotationByJoint.set(`shin-${foot.label}`, rotations.lower);
    rotationByJoint.set(`foot-${foot.label}`, rotations.foot);
  }
  rotationByJoint.set('spine', quaternion(.08 * gait.run * weight, .025 * Math.sin(gait.phase) * weight, .014 * Math.sin(gait.phase) * weight));
  rotationByJoint.set('head', quaternion(-.04 * gait.run * weight));
  const transforms = new Map(), states = new Map(snapshot.entities.map(entity => [entity.key, entity]));
  for (const joint of joints) {
    const rig = joint.rig, state = states.get(joint.key);
    if (!state) throw new Error(`Missing traveler joint state: ${joint.key}`);
    let position, rotation;
    if (rig.joint === 'root') {
      position = new Vector3(...actor.position).add(new Vector3(0, bodyDrop, 0));
      rotation = quaternion(0, actor.yaw, 0);
    } else {
      const parent = transforms.get(rig.parentKey);
      if (!parent) throw new Error(`Traveler joints must be ordered by parent: ${joint.key}`);
      position = new Vector3(...rig.offset).applyQuaternion(parent.rotation).add(parent.position);
      rotation = parent.rotation.clone().multiply(rotationByJoint.get(rig.joint) ?? quaternion(...rig.restRotation));
    }
    transforms.set(joint.key, {position, rotation});
    const euler = new Euler().setFromQuaternion(rotation, 'XYZ');
    state.position = position.toArray(); state.rotation = [euler.x, euler.y, euler.z]; state.yaw = actor.yaw;
  }
  if (snapshot.hiddenEntities.includes(ROOT)) {
    snapshot.hiddenEntities = [...new Set([...snapshot.hiddenEntities, ...joints.map(joint => joint.key)])];
  }
  return snapshot;
}
