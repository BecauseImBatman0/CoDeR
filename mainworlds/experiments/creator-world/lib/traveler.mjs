// Renderer-independent walking, occupancy, driving and camera collision.
import {sampleTerrain} from './terrain.mjs';
const rotate = (x, z, yaw) => [Math.cos(yaw) * x + Math.sin(yaw) * z, -Math.sin(yaw) * x + Math.cos(yaw) * z];
const clamp = (x, a, b) => Math.max(a, Math.min(b, x));

export class Traveler {
  constructor(world) {
    this.world = world;
    this.rules = world.rules.traveler;
    this.position = [...world.scene.zones[0].spawn];
    this.yaw = world.scene.zones[0].yaw;
    this.pitch = -0.05;
    this.perspective = this.rules.defaultPerspective;
    this.vehicleKey = null;
    this.vehicleOverrides = new Map();
    this.boxes = [];
    this.distance = 0;
    this.message = '';
  }

  export() {
    return {position: [...this.position], yaw: this.yaw, pitch: this.pitch, perspective: this.perspective, vehicleKey: this.vehicleKey, distance: this.distance, vehicles: [...this.vehicleOverrides.values()].map(value => structuredClone(value))};
  }

  decorate(snapshot, hidePlayer = true) {
    const copy = structuredClone(snapshot);
    for (const state of copy.entities) {
      if (this.vehicleOverrides.has(state.key)) Object.assign(state, structuredClone(this.vehicleOverrides.get(state.key)));
      if (state.key === 'person/traveler') { state.position = [...this.position]; state.yaw = this.yaw; }
    }
    copy.hiddenEntities = hidePlayer && (this.perspective === 'first' || this.vehicleKey) ? ['person/traveler'] : [];
    copy.travelDistance = this.distance;
    return copy;
  }

  environment(snapshot) {
    this.snapshot = this.decorate(snapshot, false);
    const states = new Map(this.snapshot.entities.map(state => [state.key, state]));
    const visible = new Set(snapshot.visiblePartKeys);
    this.boxes = this.world.parts.filter(part => !part.heightfield && (part.solid || part.walkable) && visible.has(part.key)).map(part => {
      const state = states.get(part.entityKey);
      const [dx, dz] = rotate(part.position[0], part.position[2], state.yaw);
      return {key: part.key, entityKey: part.entityKey, center: [state.position[0] + dx, state.position[1] + part.position[1], state.position[2] + dz], half: part.size.map(n => n / 2), yaw: state.yaw + part.rotation[1], solid: part.solid, walkable: part.walkable};
    });
  }

  localXZ(point, box) { return rotate(point[0] - box.center[0], point[2] - box.center[2], -box.yaw); }

  support(point, maxRise = this.rules.stepHeight) {
    let highest = -Infinity;
    for (const terrain of this.world.terrains) {
      const ground = sampleTerrain(terrain, point[0], point[2]);
      if (ground && ground.height <= point[1] + maxRise + 1e-6 && ground.normal[1] >= Math.cos(this.rules.maxSlopeDegrees * Math.PI / 180)) highest = Math.max(highest, ground.height);
    }
    for (const box of this.boxes) {
      if (!box.walkable || box.entityKey === this.vehicleKey) continue;
      const [x, z] = this.localXZ(point, box);
      const top = box.center[1] + box.half[1];
      if (Math.abs(x) <= box.half[0] && Math.abs(z) <= box.half[2] && top <= point[1] + maxRise + 1e-6) highest = Math.max(highest, top);
    }
    return highest;
  }

  blocked(point, radius = this.rules.radius, height = this.rules.height, ignoredEntity = null) {
    for (const box of this.boxes) {
      if (!box.solid || box.entityKey === ignoredEntity) continue;
      if (box.center[1] + box.half[1] <= point[1] + this.rules.stepHeight || box.center[1] - box.half[1] >= point[1] + height) continue;
      const [x, z] = this.localXZ(point, box);
      const dx = Math.max(0, Math.abs(x) - box.half[0]), dz = Math.max(0, Math.abs(z) - box.half[2]);
      if (dx * dx + dz * dz < radius * radius) return true;
    }
    return false;
  }

  vehicleBlocked(point, yaw, params, ignoredEntity) {
    // Test the entire footprint: five point probes miss narrow obstacles
    // between the center and corners, including another vehicle's bumper.
    const axes = angle => [[Math.cos(angle), -Math.sin(angle)], [Math.sin(angle), Math.cos(angle)]];
    const ownAxes = axes(yaw), ownHalf = [params.width / 2 + 0.08, params.length / 2 + 0.08];
    const dot = (a, b) => a[0] * b[0] + a[1] * b[1];
    for (const box of this.boxes) {
      if (!box.solid || box.entityKey === ignoredEntity) continue;
      if (box.center[1] + box.half[1] <= point[1] + this.rules.stepHeight || box.center[1] - box.half[1] >= point[1] + params.height) continue;
      const otherAxes = axes(box.yaw), otherHalf = [box.half[0], box.half[2]];
      const delta = [box.center[0] - point[0], box.center[2] - point[2]];
      const separated = [...ownAxes, ...otherAxes].some(axis => {
        const a = ownHalf.reduce((sum, half, i) => sum + half * Math.abs(dot(axis, ownAxes[i])), 0);
        const b = otherHalf.reduce((sum, half, i) => sum + half * Math.abs(dot(axis, otherAxes[i])), 0);
        return Math.abs(dot(delta, axis)) >= a + b;
      });
      if (!separated) return true;
    }
    return false;
  }

  move(dx, dz) {
    const steps = Math.max(1, Math.ceil(Math.hypot(dx, dz) / 0.12));
    for (let step = 0; step < steps; step++) {
      for (const [axis, amount] of [[0, dx / steps], [2, dz / steps]]) {
        const candidate = [...this.position]; candidate[axis] += amount;
        const ground = this.support(candidate);
        if (!Number.isFinite(ground)) continue; // Ocean and outside the world have no walking support.
        candidate[1] = ground;
        if (!this.blocked(candidate)) {
          this.distance += Math.abs(candidate[axis] - this.position[axis]);
          this.position = candidate;
        }
      }
    }
  }

  step(input, dt, snapshot) {
    if (!Number.isFinite(dt) || dt < 0 || dt > 0.11) throw new Error('Movement dt must be 0..0.11 seconds');
    this.environment(snapshot);
    if (this.vehicleKey) {
      const state = this.vehicleOverrides.get(this.vehicleKey);
      const throttle = clamp(input.forward ?? 0, -1, 1), steering = clamp(input.side ?? 0, -1, 1);
      const vehicle = this.world.entities.find(entity => entity.key === this.vehicleKey);
      const nextYaw = state.yaw - steering * this.rules.vehicleTurnRate * dt * throttle;
      if (!this.vehicleBlocked(state.position, nextYaw, vehicle.params, this.vehicleKey)) state.yaw = nextYaw;
      const [dx, dz] = rotate(0, -throttle * this.rules.vehicleSpeed * dt, state.yaw);
      const steps = Math.max(1, Math.ceil(Math.hypot(dx, dz) / 0.12));
      for (let i = 0; i < steps; i++) {
        const candidate = [...state.position]; candidate[0] += dx / steps; candidate[2] += dz / steps;
        const probes = [[0, 0], [-vehicle.params.width / 2, -vehicle.params.length / 2], [vehicle.params.width / 2, -vehicle.params.length / 2], [-vehicle.params.width / 2, vehicle.params.length / 2], [vehicle.params.width / 2, vehicle.params.length / 2]];
        const heights = [];
        const safe = probes.every(([x, z]) => {
          const [rx, rz] = rotate(x, z, state.yaw), point = [candidate[0] + rx, candidate[1], candidate[2] + rz];
          const ground = this.support(point);
          heights.push(ground);
          return Number.isFinite(ground);
        });
        if (!safe) break;
        candidate[1] = Math.max(...heights);
        if (this.vehicleBlocked(candidate, state.yaw, vehicle.params, this.vehicleKey)) break;
        state.position = candidate;
      }
      const [sx, sz] = rotate(-0.58, -1.35, state.yaw);
      this.position = [state.position[0] + sx, state.position[1] + 0.3, state.position[2] + sz];
      this.yaw = state.yaw;
    } else {
      const forward = clamp(input.forward ?? 0, -1, 1), side = clamp(input.side ?? 0, -1, 1);
      const length = Math.max(1, Math.hypot(forward, side));
      const speed = input.run ? this.rules.runSpeed : this.rules.walkSpeed;
      const [dx, dz] = rotate(side / length * speed * dt, -forward / length * speed * dt, this.yaw);
      this.move(dx, dz);
    }
  }

  look(dx, dy) {
    this.yaw -= dx * 0.003;
    this.pitch = clamp(this.pitch - dy * 0.0025, -1.25, 1.1);
  }

  setPerspective(mode) {
    if (!['first', 'third'].includes(mode)) throw new Error('Perspective must be first or third');
    this.perspective = mode;
  }

  teleport(zoneKey, snapshot) {
    const zone = this.world.scene.zones.find(item => item.key === zoneKey);
    if (!zone) throw new Error(`Unknown zone ${zoneKey}`);
    this.vehicleKey = null;
    this.position = [...zone.spawn]; this.yaw = zone.yaw; this.pitch = -0.05;
    this.environment(snapshot);
    const ground = this.support(this.position, Infinity);
    if (Number.isFinite(ground)) this.position[1] = ground;
    return zone;
  }

  nearbyVehicle() {
    if (this.vehicleKey) return this.vehicleKey;
    let nearest = null, distance = this.rules.interactionDistance;
    for (const entity of this.world.entities.filter(item => item.type === 'camper')) {
      const state = this.vehicleOverrides.get(entity.key) ?? entity;
      const [x, z] = rotate(entity.params.width / 2, 0, state.yaw);
      const d = Math.hypot(this.position[0] - state.position[0] - x, this.position[2] - state.position[2] - z);
      if (d < distance) { nearest = entity.key; distance = d; }
    }
    return nearest;
  }

  interact(snapshot) {
    this.environment(snapshot);
    if (this.vehicleKey) {
      const state = this.vehicleOverrides.get(this.vehicleKey);
      const entity = this.world.entities.find(item => item.key === this.vehicleKey);
      for (const side of [1, -1]) for (const z of [0, 2, -2]) {
        const [x, rz] = rotate(side * (entity.params.width / 2 + 0.75), z, state.yaw);
        const candidate = [state.position[0] + x, state.position[1], state.position[2] + rz];
        const ground = this.support(candidate);
        if (!Number.isFinite(ground)) continue;
        candidate[1] = ground;
        if (!this.blocked(candidate)) {
          this.vehicleKey = null; this.position = candidate;
          return {action: 'exit', position: [...candidate]};
        }
      }
      return {action: 'blocked', message: 'No clear space beside the vehicle door to exit'};
    }
    const key = this.nearbyVehicle();
    if (!key) return {action: 'none', message: 'Approach the camper side door and press E'};
    const entity = this.snapshot.entities.find(item => item.key === key);
    this.vehicleOverrides.set(key, structuredClone(entity));
    this.vehicleKey = key;
    this.pitch = -0.06;
    this.perspective = 'first';
    this.step({}, 0, snapshot);
    return {action: 'enter', vehicleKey: key};
  }

  camera() {
    const heading = this.vehicleKey ? this.vehicleOverrides.get(this.vehicleKey).yaw : this.yaw;
    const target = [...this.position]; target[1] += this.vehicleKey ? this.rules.driverEyeHeight : this.rules.eyeHeight;
    const direction = [-Math.sin(heading) * Math.cos(this.pitch), Math.sin(this.pitch), -Math.cos(heading) * Math.cos(this.pitch)];
    if (this.perspective === 'first') return {position: target, target: target.map((value, i) => value + direction[i])};
    const distance = this.vehicleKey ? 8 : this.rules.thirdPersonDistance;
    const anchor = this.vehicleKey ? [...this.vehicleOverrides.get(this.vehicleKey).position] : [...this.position];
    anchor[1] += this.vehicleKey ? 1.6 : 1.3;
    const desired = anchor.map((value, i) => value - direction[i] * distance + (i === 1 ? 1.3 : 0));
    let nearest = 1;
    for (const box of this.boxes) {
      if (!box.solid || box.entityKey === this.vehicleKey) continue;
      const [ox, oz] = this.localXZ(anchor, box);
      const [ex, ez] = this.localXZ(desired, box);
      const origin = [ox, anchor[1] - box.center[1], oz], delta = [ex - ox, desired[1] - anchor[1], ez - oz];
      let low = 0, high = 1;
      for (let i = 0; i < 3; i++) {
        const half = box.half[i] + 0.12;
        if (Math.abs(delta[i]) < 1e-8) { if (Math.abs(origin[i]) > half) high = -1; continue; }
        let t0 = (-half - origin[i]) / delta[i], t1 = (half - origin[i]) / delta[i];
        if (t0 > t1) [t0, t1] = [t1, t0];
        low = Math.max(low, t0); high = Math.min(high, t1);
      }
      if (low <= high && high >= 0 && low < nearest) nearest = Math.max(0.03, low - 0.03);
    }
    // The boom can meet an uphill surface even when the traveler is above the ground.
    const steps = Math.ceil(Math.hypot(...desired.map((value, i) => value - anchor[i])) / 0.1);
    for (let step = 1; step <= steps && step / steps < nearest; step++) {
      const t = step / steps, point = anchor.map((value, i) => value + (desired[i] - value) * t);
      if (this.world.terrains.some(terrain => {
        const ground = sampleTerrain(terrain, point[0], point[2]);
        return ground && point[1] < ground.height + 0.16;
      })) { nearest = Math.max(0.03, (step - 1) / steps); break; }
    }
    return {position: anchor.map((value, i) => value + (desired[i] - value) * nearest), target: anchor};
  }
}
