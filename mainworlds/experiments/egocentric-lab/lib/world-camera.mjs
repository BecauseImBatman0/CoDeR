import {Vector3, Quaternion, Euler} from '../../creator-world/vendor/three/build/three.core.js';
import {sampleTerrain} from '../../creator-world/lib/terrain.mjs';
import {seededRandom} from '../../world-production/world.mjs';

export const WORLD_CAMERA_PATHS = Object.freeze([
  {id: 'first-person-look', kind: 'egocentric', title: 'First-Person · Look & Crouch', description: 'Walk slowly across ground while looking left/right, tilting up/down, and crouching.'},
  {id: 'rising-orbit', kind: 'observer', title: 'Observer · Rising Orbit', description: 'Orbit more than 90° around the subject while varying altitude and pitch.'},
  {id: 'near-ground-push', kind: 'observer', title: 'Observer · High Push-In', description: 'Arc smoothly from a high distant vantage down to near-ground detail.'},
]);
const supported = ['city', 'grassland', 'beach'], PI = Math.PI, RAD = PI / 180;
const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
const smooth = t => t * t * (3 - 2 * t);
const mix = (a, b, t) => a.map((v, i) => v + (b[i] - v) * t);
const distance = (a, b) => Math.hypot(...a.map((v, i) => v - b[i]));
const cache = new WeakMap();
const rotation = v => new Quaternion().setFromEuler(new Euler(...v, 'XYZ'));

function makeBounds(entity, part) {
  const q = rotation(entity.rotation ?? [0, entity.yaw ?? 0, 0]);
  const center = new Vector3(...part.position).applyQuaternion(q).add(new Vector3(...entity.position));
  const full = q.clone().multiply(rotation(part.rotation ?? [0, 0, 0]));
  const axes = [[1, 0, 0], [0, 1, 0], [0, 0, 1]].map(v => new Vector3(...v).applyQuaternion(full).toArray());
  const half = part.size.map(v => Math.abs(v) * .5);
  const extent = [0, 1, 2].map(i => axes.reduce((n, a, j) => n + Math.abs(a[i]) * half[j], 0));
  return {key: part.key, entityKey: entity.key, center: center.toArray(), axes, half, extent,
    walkable: !!part.walkable, entity, dynamic: entity.behavior?.kind === 'traffic'};
}

function geometry(world) {
  if (cache.has(world)) return cache.get(world);
  const entities = new Map(world.entities.map(e => [e.key, e]));
  const staticBoxes = [], movingBoxes = [], walkable = [];
  const vehicles = new Set();
  for (const part of world.parts) {
    const e = entities.get(part.entityKey);
    if (!e || part.heightfield || e.category === 'person' || e.type === 'person' || e.type === 'person_joint' || part.space === 'cabin') continue;
    // Terrain is checked against its actual triangles, rather than a placeholder box.
    if (e.type === 'terrain') continue;
    if (e.collision?.kind === 'box' && e.type === 'vehicle') {
      if (vehicles.has(e.key)) continue;
      vehicles.add(e.key);
      const b = makeBounds(e, {key: `${e.key}/collision-envelope`, position: e.collision.center,
        size: e.collision.size, rotation: [0, 0, 0]});
      (b.dynamic ? movingBoxes : staticBoxes).push(b); continue;
    }
    const b = makeBounds(e, part);
    staticBoxes.push(b); if (b.walkable) walkable.push(b);
  }
  // Index small objects; retain long roads/sea as broad boxes without huge grids.
  const cells = new Map(), broad = [], cellSize = 8;
  for (const b of staticBoxes) {
    if (b.extent[0] > 80 || b.extent[2] > 80) {broad.push(b); continue;}
    const minX = Math.floor((b.center[0] - b.extent[0] - .6) / cellSize), maxX = Math.floor((b.center[0] + b.extent[0] + .6) / cellSize);
    const minZ = Math.floor((b.center[2] - b.extent[2] - .6) / cellSize), maxZ = Math.floor((b.center[2] + b.extent[2] + .6) / cellSize);
    for (let x = minX; x <= maxX; x++) for (let z = minZ; z <= maxZ; z++) {
      const key = `${x}:${z}`; if (!cells.has(key)) cells.set(key, []); cells.get(key).push(b);
    }
  }
  const result = {staticBoxes, movingBoxes, walkable, cells, broad, cellSize};
  cache.set(world, result); return result;
}

function currentCenter(box, seconds) {
  if (!box.dynamic) return box.center;
  const e = box.entity, b = e.behavior, span = b.maxZ - b.minZ;
  const z = b.minZ + ((e.position[2] + b.direction * e.params.speed * seconds - b.minZ) % span + span) % span;
  return [box.center[0], box.center[1], box.center[2] + z - e.position[2]];
}

function pointDistance(point, box, seconds) {
  const center = currentCenter(box, seconds), d = point.map((v, i) => v - center[i]);
  const delta = box.axes.map((a, j) => Math.max(0, Math.abs(a.reduce((n, v, i) => n + v * d[i], 0)) - box.half[j]));
  return Math.hypot(...delta);
}

function nearby(world, point) {
  const g = geometry(world), key = `${Math.floor(point[0] / g.cellSize)}:${Math.floor(point[2] / g.cellSize)}`;
  return [...(g.cells.get(key) ?? []), ...g.broad, ...g.movingBoxes];
}

function terrainSupport(world, x, z) {
  let result = null;
  for (const terrain of world.terrains) {
    const h = sampleTerrain(terrain, x, z);
    if (h && (!result || h.height > result.height)) result = {...h, key: terrain.key};
  }
  if (!result) throw new Error('Camera path leaves terrain support');
  return result;
}

function ground(world, x, z, walking = false) {
  const result = terrainSupport(world, x, z);
  if (!walking) return result;
  // Current accepted outdoor walkable surfaces are level roads/curbs/decks.
  for (const b of nearby(world, [x, result.height, z])) {
    if (!b.walkable || Math.abs(b.axes[1][1]) < .99999) continue;
    const delta = [x - b.center[0], 0, z - b.center[2]];
    const inside = [0, 2].every(j => Math.abs(b.axes[j].reduce((s, v, i) => s + v * delta[i], 0)) <= b.half[j]);
    const top = b.center[1] + b.half[1];
    if (inside && top >= result.height && top < result.height + .5) {result.height = top; result.normal = [0, 1, 0]; result.key = b.key;}
  }
  return result;
}

function obstruction(world, eye, seconds, radius) {
  for (const b of nearby(world, eye)) {
    const c = currentCenter(b, seconds);
    if ([0, 1, 2].some(i => Math.abs(eye[i] - c[i]) > b.extent[i] + radius)) continue;
    if (pointDistance(eye, b, seconds) < radius) return b.key;
  }
  return null;
}

/** Conservative exterior-camera check, including source-time moving traffic.
 * The avatar is a self body and is excluded; caller should hide it in first person.
 */
export function validateWorldCameraPath(world, path) {
  const errors = [], radius = .20, poses = path.poses, walking = path.id === 'first-person-look';
  let samples = 0, framesChecked = 0, focusChecks = 0, minGroundClearance = Infinity, minEyeHeight = Infinity, maxEyeHeight = -Infinity;
  const inspect = (eye, seconds, label) => {
    samples++;
    if (!eye.every(Number.isFinite)) {errors.push(`${label}: nonfinite eye`); return;}
    const h = ground(world, eye[0], eye[2], true), clearance = eye[1] - h.height;
    minGroundClearance = Math.min(minGroundClearance, clearance);
    minEyeHeight = Math.min(minEyeHeight, clearance); maxEyeHeight = Math.max(maxEyeHeight, clearance);
    if (clearance < radius) errors.push(`${label}: below ground clearance`);
    const object = obstruction(world, eye, seconds, radius);
    if (object) errors.push(`${label}: camera intersects ${object}`);
    if (walking) {
      if (h.normal[1] < Math.cos(40 * RAD)) errors.push(`${label}: walking slope exceeds 40 degrees`);
      if (clearance < .85 || clearance > 1.90) errors.push(`${label}: first-person eye height outside crouch/standing range`);
      for (const y of [.4, .8]) if (y < clearance) {
        const body = obstruction(world, [eye[0], h.height + y, eye[2]], seconds, .23);
        if (body) {errors.push(`${label}: walking body intersects ${body}`); break;}
      }
    }
  };
  for (let i = 0; i < poses.length; i++) {
    const p = poses[i];
    framesChecked++;
    const look = new Vector3(...p.target).sub(new Vector3(...p.eye));
    if (![...p.eye, ...p.target, ...p.up, p.fov, p.seconds].every(Number.isFinite) || distance(p.eye, p.target) < .1 || p.fov < 20 || p.fov > 100
      || p.seconds < 0 || (i && p.seconds <= poses[i - 1].seconds) || new Vector3(...p.up).cross(look).length() < 1e-8) {
      errors.push(`frame ${i}: invalid pose`); continue;
    }
    inspect(p.eye, p.seconds, `frame ${i}`);
    if (path.id === 'rising-orbit') {
      // The orbit's focus is above the actual local ground. Require a clear
      // sightline to it, so lifting the camera never hides the subject behind a hill.
      const steps = Math.ceil(distance(p.eye, p.target) / .4);
      for (let j = 1; j <= steps; j++) {
        const sample = mix(p.eye, p.target, j / steps); focusChecks++;
        if (sample[1] - ground(world, sample[0], sample[2]).height < .08 || obstruction(world, sample, p.seconds, .06)) {
          errors.push(`frame ${i}: orbit focus occluded`); break;
        }
      }
    }
    if (i) {
      const a = poses[i - 1], dt = p.seconds - a.seconds;
      // <=12cm spacing after allowing for the accepted world's moving cars.
      const steps = Math.max(1, Math.ceil((distance(a.eye, p.eye) + dt * 7) / .12));
      for (let j = 1; j < steps; j++) inspect(mix(a.eye, p.eye, j / steps), a.seconds + dt * j / steps, `between ${i - 1}/${i}`);
    }
    if (errors.length > 12) break;
  }
  return {passed: !errors.length, framesChecked, totalSamples: samples,
    interframeSamples: Math.max(0, samples - framesChecked), focusSightlineSamples: focusChecks, cameraRadiusMeters: radius,
    minGroundClearanceMeters: minGroundClearance, eyeHeightAboveSupport: [minEyeHeight, maxEyeHeight],
    dynamicTrafficChecked: true, avatarExcluded: true, obstaclePolicy: 'conservative exterior OBBs including decorative geometry', errors};
}

function metrics(poses) {
  const yaw = [], pitch = [], height = poses.map(p => p.eye[1]); let distanceMeters = 0;
  poses.forEach((p, i) => {
    const d = p.target.map((v, j) => v - p.eye[j]); let angle = Math.atan2(-d[0], -d[2]);
    if (i) {while (angle - yaw.at(-1) > PI) angle -= 2 * PI; while (angle - yaw.at(-1) < -PI) angle += 2 * PI; distanceMeters += distance(poses[i - 1].eye, p.eye);}
    yaw.push(angle); pitch.push(Math.atan2(d[1], Math.hypot(d[0], d[2])));
  });
  return {yawRangeDegrees: (Math.max(...yaw) - Math.min(...yaw)) / RAD,
    pitchRangeDegrees: (Math.max(...pitch) - Math.min(...pitch)) / RAD,
    heightRangeMeters: Math.max(...height) - Math.min(...height), distanceMeters};
}

function direction(yaw, pitch) {return [-Math.sin(yaw) * Math.cos(pitch), Math.sin(pitch), -Math.cos(yaw) * Math.cos(pitch)];}
function plus(point, vector, scale = 1) {return point.map((v, i) => v + scale * vector[i]);}

export function buildWorldCameraPath(world, scene, id, {frames = 124} = {}) {
  const key = typeof scene === 'string' ? scene : scene?.key;
  if (!supported.includes(key)) throw new TypeError('World camera lab supports city, grassland and beach');
  if (!WORLD_CAMERA_PATHS.some(p => p.id === id)) throw new TypeError(`Unknown camera path ${id}`);
  if (!Number.isInteger(frames) || frames < 2 || frames > 1000) throw new TypeError('frames must be an integer in 2..1000');
  const zone = (world.zones ?? world.scene.zones).find(z => z.key === key);
  if (!zone) throw new TypeError(`World has no ${key} zone`);
  const seed = world.metadata?.seed ?? world.rules?.seed ?? 0, random = seededRandom(`${seed}:${key}:${id}:camera-lab-v1`);
  const phase = random() * .6 - .3, handed = random() < .5 ? -1 : 1;
  const forward = [-Math.sin(zone.yaw), 0, -Math.cos(zone.yaw)], right = [Math.cos(zone.yaw), 0, -Math.sin(zone.yaw)];
  const offsets = [[0, 0], [0, 3], [0, -4], [1.0, 1], [-1.0, 1], [0, 7], [2, -3], [-2, -3], [0, -9], [3, 5], [-3, 5]];
  let last = null, attempt = 0;
  for (const lift of id === 'rising-orbit' ? [0, 3, 7] : [0]) for (const [sideways, along] of offsets) {
    attempt++;
    const anchor = plus(plus(zone.spawn, right, sideways), forward, along);
    const poses = [];
    for (let i = 0; i < frames; i++) {
      const t = i / (frames - 1), s = smooth(t); let eye, target, fov = 64;
      if (id === 'first-person-look') {
        eye = plus(plus(anchor, forward, 1.8 * s), right, .13 * Math.sin(2 * PI * t));
        eye[1] = ground(world, eye[0], eye[2], true).height + 1.62 - .55 * Math.sin(PI * t) ** 2;
        const yaw = zone.yaw + handed * 66 * RAD * Math.sin(2 * PI * t + phase);
        const pitch = (-12 + 35 * Math.sin(2 * PI * t - PI / 2)) * RAD;
        target = plus(eye, direction(yaw, pitch), 12);
      } else if (id === 'rising-orbit') {
        const center = key === 'city' ? [sideways * .25, 0, -20 - along] : plus(anchor, forward, 7);
        center[1] = ground(world, center[0], center[2]).height + (key === 'city' ? 2.0 : .8);
        const radius = (key === 'city' ? 6.5 : 12) + 1.0 * Math.sin(PI * s);
        const angle = zone.yaw + phase + handed * (s * 210 - 90) * RAD;
        eye = [center[0] + Math.sin(angle) * radius, 0, center[2] + Math.cos(angle) * radius];
        eye[1] = ground(world, eye[0], eye[2]).height + 4.5 + 16 * Math.sin(PI * .8 * s) ** 2 + lift;
        target = center; fov = 62;
      } else {
        eye = plus(plus(anchor, forward, -28 + 32 * s), right, handed * (key === 'city' ? 1.1 : 6) * Math.sin(PI * s));
        eye[1] = ground(world, eye[0], eye[2], true).height + .72 + 18 * (1 - s) ** 1.35;
        const yaw = zone.yaw + handed * (.58 * Math.sin(PI * s) + phase * .3);
        const pitch = -.70 * (1 - s) - .14 * s + .45 * Math.sin(PI * s);
        target = plus(eye, direction(yaw, pitch), 18); fov = 66;
      }
      poses.push({eye, target, fov, up: [0, 1, 0], seconds: i / 24, frame: i});
    }
    const path = {schema: 'codeworld.world-camera-lab.v1', id, scene: key, seed, frames, fps: 24,
      sourceWorldId: world.rules?.worldId, sourceGeometryDigest: world.metadata?.geometryDigest,
      poses, metrics: metrics(poses), adaptation: {candidate: attempt, anchorOffset: [sideways, along], liftMeters: lift},
      perspective: id === 'first-person-look' ? 'first' : 'independent', hiddenEntities: world.entities.filter(e => e.category === 'person').map(e => e.key)};
    const safety = validateWorldCameraPath(world, path); path.safety = safety;
    if (safety.passed) return path;
    last = safety;
  }
  throw new Error(`No safe ${key}/${id} path in ${attempt} deterministic candidates: ${last.errors.slice(0, 3).join('; ')}`);
}
