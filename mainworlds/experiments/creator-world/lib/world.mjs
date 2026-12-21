// Pure, deterministic world rules. This module has no renderer or network dependency.
import {createHeightfield, sampleTerrain} from './terrain.mjs';
const RECIPES = new Set(['terrain.v2', 'road.v1', 'building.v1', 'vehicle.v1', 'person.v1', 'signal.v1', 'tree.v1', 'grassland.v2', 'shore.v1', 'water.v1', 'room.v1', 'camper.v2']);
const FACES = ['+x', '-x', '+y', '-y', '+z', '-z'];
const clone = value => structuredClone(value);
const assert = (condition, message) => { if (!condition) throw new Error(message); };
const finite = value => typeof value === 'number' && Number.isFinite(value);
const positiveModulo = (value, divisor) => ((value % divisor) + divisor) % divisor;

export function deepFreeze(value) {
  if (value && typeof value === 'object' && !Object.isFrozen(value)) {
    Object.values(value).forEach(deepFreeze);
    Object.freeze(value);
  }
  return value;
}

function keysOnly(value, allowed, label) {
  assert(value && typeof value === 'object' && !Array.isArray(value), `${label}: expected object`);
  for (const key of Object.keys(value)) assert(allowed.includes(key), `${label}: unknown field ${key}`);
}

export function hash32(text) {
  let hash = 2166136261;
  for (let index = 0; index < text.length; index++) hash = Math.imul(hash ^ text.charCodeAt(index), 16777619);
  return hash >>> 0;
}

// These are encoding addresses, not cryptographic signatures. Collisions fail compilation.
export function numericEntityId(key) { return hash32(`entity:${key}`) % 0xffffff + 1; }
function numericSurfaceBase(key) { return (hash32(`surface:${key}`) % Math.floor(0xffffff / 6)) * 6 + 1; }

export function validateRules(rules) {
  assert(rules?.schema === 'codeworld.world-rules.v1', 'Unsupported rules schema');
  assert(typeof rules.version === 'string' && typeof rules.worldId === 'string', 'Rules need version and worldId');
  assert(rules.style.default === 'white' && rules.style.allowed.includes('semantic'), 'Expected white default and semantic control');
  assert(/^#[0-9a-f]{6}$/i.test(rules.style.whiteAlbedo), 'Invalid white albedo');
  assert(rules.style.roughness >= 0 && rules.style.roughness <= 1 && rules.style.metalness === 0 && rules.style.transparent === false, 'v1 requires opaque nonmetallic materials');
  assert(rules.clock.fps === 24 && rules.capture.fps === 24, 'v1 clock is 24 fps');
  assert(rules.clock.constructionSecondsPerFloor > 0, 'Invalid construction interval');
  assert(rules.clock.signalGreenSeconds > 0 && rules.clock.signalAmberSeconds > 0 && rules.clock.signalGreenSeconds + rules.clock.signalAmberSeconds < rules.clock.signalCycleSeconds, 'Invalid signal cycle');
  assert(rules.capture.width === 1280 && rules.capture.height === 704 && rules.capture.frameCount === 124, 'Unexpected H3 capture dimensions');
  assert(rules.capture.near > 0 && rules.capture.far > rules.capture.near && rules.capture.fov > 0 && rules.capture.fov < 120, 'Invalid camera');
  assert(rules.traveler.maxSlopeDegrees > 0 && rules.traveler.maxSlopeDegrees < 75 && rules.traveler.driverFov > 0 && rules.traveler.driverFov < 120 && rules.traveler.driverEyeHeight > 0, 'Invalid traveler slope or camera');
  for (const value of Object.values(rules.budgets)) assert(Number.isInteger(value) && value > 0, 'Invalid budget');
  assert(Object.keys(rules.materials).length <= rules.budgets.maxMaterialVariants, 'Material budget exceeded');
  for (const material of Object.values(rules.materials)) assert(/^#[0-9a-f]{6}$/i.test(material.color), 'Invalid material color');
  for (const [kind, type] of Object.entries(rules.assetTypes)) {
    assert(RECIPES.has(type.recipe), `No implementation for recipe ${type.recipe}`);
    assert(type.materials.every(name => rules.materials[name]), `Unknown material in ${kind}`);
    for (const [name, range] of Object.entries(type.parameters)) {
      assert(Array.isArray(range) && range.length === 3 && range.every(finite) && range[0] <= range[2] && range[2] <= range[1], `Invalid parameter range ${kind}.${name}`);
    }
  }
  return rules;
}

export function validateEntity(input, rules) {
  keysOnly(input, ['key', 'type', 'position', 'yaw', 'params', 'material', 'behavior', 'groundOn'], 'entity');
  assert(typeof input.key === 'string' && /^[a-z][a-z0-9/-]{1,95}$/.test(input.key), 'Entity key must be a stable lowercase path');
  assert(Object.hasOwn(rules.assetTypes, input.type), `Unknown asset type ${input.type}`);
  const type = rules.assetTypes[input.type];
  const position = input.position;
  assert(Array.isArray(position) && position.length === 3 && position.every(finite), `${input.key}: invalid position`);
  assert(position.every(value => Math.abs(value) <= rules.coordinates.extentMeters), `${input.key}: position outside world extent`);
  const yaw = input.yaw ?? 0;
  assert(finite(yaw), `${input.key}: invalid yaw`);
  keysOnly(input.params ?? {}, Object.keys(type.parameters), `${input.key}.params`);
  const params = {};
  for (const [name, [min, max, fallback]] of Object.entries(type.parameters)) {
    const value = input.params?.[name] ?? fallback;
    assert(finite(value) && value >= min && value <= max, `${input.key}.${name}: expected ${min}..${max}`);
    if (type.integerParameters?.includes(name)) assert(Number.isInteger(value), `${name} must be integer`);
    params[name] = value;
  }
  const material = input.material ?? type.materials[0];
  assert(type.materials.includes(material), `${input.key}: material ${material} not allowed`);
  const behavior = clone(input.behavior ?? {kind: type.behaviors[0]});
  const fields = {static: ['kind'], construction: ['kind', 'startSeconds', 'initialFloors'], drive: ['kind', 'direction', 'signalKey'], signal: ['kind']};
  assert(type.behaviors.includes(behavior.kind), `${input.key}: behavior ${behavior.kind} not allowed`);
  keysOnly(behavior, fields[behavior.kind], `${input.key}.behavior`);
  if (behavior.kind === 'construction') {
    behavior.startSeconds ??= 0;
    behavior.initialFloors ??= 1;
    assert(finite(behavior.startSeconds) && behavior.startSeconds >= 0, 'Invalid construction start');
    assert(Number.isInteger(behavior.initialFloors) && behavior.initialFloors >= 0 && behavior.initialFloors <= params.floors, 'Invalid initial floor count');
  }
  if (behavior.kind === 'drive') {
    assert(behavior.direction === 1 || behavior.direction === -1, 'Drive direction must be 1 or -1');
    assert(typeof behavior.signalKey === 'string', 'Drive requires signalKey');
    assert(Math.abs(position[2]) <= 35, 'Driving route starts within -35..35');
  }
  if (input.groundOn !== undefined) assert(typeof input.groundOn === 'string' && ['tree', 'grassland'].includes(input.type), 'groundOn is a terrain reference for vegetation');
  return {key: input.key, type: input.type, position: [...position], yaw, params, material, behavior, ...(input.groundOn === undefined ? {} : {groundOn: input.groundOn})};
}

function floorBirth(entity, index, rules) {
  const b = entity.behavior;
  if (b.kind !== 'construction' || index < b.initialFloors) return 0;
  return b.startSeconds + (index - b.initialFloors + 1) * rules.clock.constructionSecondsPerFloor;
}

function buildParts(entity, rules, terrains) {
  const parts = [];
  const add = (key, size, position, material = entity.material, options = {}) => {
    const partKey = `${entity.key}/${key}`;
    parts.push({
      key: partKey, entityKey: entity.key, entityId: numericEntityId(entity.key),
      surfaceBase: numericSurfaceBase(partKey), size, position, rotation: [0, 0, 0],
      material, bornAt: 0, expiresAt: null, ...options, projectable: true,
    });
  };
  const p = entity.params;
  if (entity.type === 'terrain') {
    if (p.relief > 0) add('ground', [1, 1, 1], [0, 0, 0], entity.material, {heightfield: terrains.find(item => item.key === entity.key).field, walkable: true, solid: false});
    else add('ground', [p.width, p.height, p.depth], [0, p.height / 2, 0]);
  } else if (entity.type === 'road') {
    add('carriageway', [p.width, 0.08, p.length], [0, 0.04, 0]);
    for (const side of [-1, 1]) add(`sidewalk-${side}`, [p.sidewalk, 0.22, p.length], [side * (p.width + p.sidewalk) / 2, 0.11, 0], 'pavement');
    for (let z = -p.length / 2 + 4, index = 0; z < p.length / 2; z += 6, index++) {
      if (Math.abs(z) < 4) continue;
      add(`lane-${index}`, [0.13, 0.012, 2.8], [0, 0.086, z], 'marking');
    }
    for (let index = 0; index < 7; index++) add(`crosswalk-${index}`, [0.7, 0.014, 3.5], [(index - 3) * p.width / 8, 0.09, 0], 'marking');
  } else if (entity.type === 'building') {
    add('foundation', [p.width + 0.5, 0.3, p.depth + 0.5], [0, 0.15, 0], 'concrete');
    for (let floor = 0; floor < p.floors; floor++) {
      const bornAt = floorBirth(entity, floor, rules);
      const prefix = `floor-${String(floor).padStart(2, '0')}`;
      const y = 0.3 + floor * p.floorHeight;
      add(`${prefix}/shell`, [p.width, p.floorHeight - 0.13, p.depth], [0, y + (p.floorHeight - 0.13) / 2, 0], entity.material, {bornAt});
      add(`${prefix}/slab`, [p.width + 0.12, 0.13, p.depth + 0.12], [0, y + p.floorHeight - 0.065, 0], 'concrete', {bornAt});
      for (const side of [-1, 1]) {
        for (const axis of ['x', 'z']) {
          const span = axis === 'z' ? p.width : p.depth;
          const columns = Math.max(2, Math.floor(span / 2.6));
          for (let column = 0; column < columns; column++) {
            const offset = (column - (columns - 1) / 2) * span / columns;
            const win = `${prefix}/window-${axis}-${side}-${column}`;
            const pieces = [
              ['pane', [1.1, 1.35, 0.035], [0, 0, 0.015], 'glass'],
              ['left', [0.10, 1.55, 0.15], [-0.6, 0, 0.06], 'concrete'],
              ['right', [0.10, 1.55, 0.15], [0.6, 0, 0.06], 'concrete'],
              ['top', [1.1, 0.10, 0.15], [0, 0.725, 0.06], 'concrete'],
              ['bottom', [1.1, 0.10, 0.22], [0, -0.725, 0.095], 'concrete'],
            ];
            for (const [suffix, size, delta, material] of pieces) {
              const position = [offset + delta[0], y + p.floorHeight * 0.53 + delta[1], side * (p.depth / 2 + delta[2])];
              if (axis === 'x') {
                position[0] = side * (p.width / 2 + delta[2]);
                position[2] = offset + delta[0];
                [size[0], size[2]] = [size[2], size[0]];
              }
              add(`${win}/${suffix}`, size, position, material, {bornAt});
            }
          }
        }
      }
      if (bornAt > 0) {
        const previousBirth = floor === 0 ? entity.behavior.startSeconds : floorBirth(entity, floor - 1, rules);
        for (const x of [-1, 1]) for (const z of [-1, 1]) {
          add(`${prefix}/temporary-column-${x}-${z}`, [0.25, p.floorHeight - 0.2, 0.25], [x * (p.width / 2 - 0.4), y + p.floorHeight / 2, z * (p.depth / 2 - 0.4)], 'concrete', {bornAt: previousBirth, expiresAt: bornAt});
        }
      }
    }
    add('roof', [p.width + 0.25, 0.22, p.depth + 0.25], [0, 0.41 + p.floors * p.floorHeight, 0], 'roof', {bornAt: floorBirth(entity, p.floors - 1, rules)});
    add('entry', [1.4, 2.25, 0.12], [0, 1.425, p.depth / 2 + 0.065], 'glass', {bornAt: floorBirth(entity, 0, rules)});
    add('entry-canopy', [2.3, 0.16, 1.3], [0, 2.7, p.depth / 2 + 0.5], 'concrete', {bornAt: floorBirth(entity, 0, rules)});
  } else if (entity.type === 'vehicle') {
    add('chassis', [p.width, p.height * 0.34, p.length], [0, p.height * 0.37, 0]);
    add('cabin', [p.width * 0.83, p.height * 0.40, p.length * 0.47], [0, p.height * 0.74, 0.1], 'glass');
    for (const x of [-1, 1]) for (const z of [-1, 1]) add(`wheel-${x}-${z}`, [0.20, 0.58, 0.58], [x * p.width / 2, 0.37, z * p.length * 0.31], 'rubber');
    for (const x of [-1, 1]) add(`headlamp-${x}`, [0.35, 0.15, 0.07], [x * p.width * 0.32, p.height * 0.43, -p.length / 2 - 0.02], 'marking');
  } else if (entity.type === 'person') {
    const h = p.height;
    add('head', [h * 0.19, h * 0.19, h * 0.19], [0, h * 0.90, 0], 'skin');
    add('torso', [h * 0.29, h * 0.35, h * 0.16], [0, h * 0.62, 0]);
    for (const side of [-1, 1]) {
      add(`leg-${side}`, [h * 0.10, h * 0.43, h * 0.12], [side * h * 0.075, h * 0.23, 0]);
      add(`arm-${side}`, [h * 0.09, h * 0.34, h * 0.11], [side * h * 0.21, h * 0.61, 0]);
    }
  } else if (entity.type === 'signal') {
    add('pole', [0.14, p.height, 0.14], [0, p.height / 2, 0]);
    add('housing', [0.46, 1.25, 0.32], [0, p.height - 0.4, 0]);
    for (const [index, state] of ['red', 'amber', 'green'].entries()) add(`light-${state}`, [0.27, 0.27, 0.04], [0, p.height - index * 0.37, 0.19], `signal_${state}`, {signalState: state});
  } else if (entity.type === 'tree') {
    add('trunk', [0.35, p.height * 0.63, 0.35], [0, p.height * 0.315, 0], 'trunk');
    add('crown', [p.radius * 1.7, p.height * 0.50, p.radius * 1.7], [0, p.height * 0.72, 0], 'leaves', {rotation: [0, Math.PI / 4, 0]});
    add('crown-top', [p.radius * 1.25, p.height * 0.22, p.radius * 1.25], [0, p.height * 0.91, 0], 'leaves');
  } else if (entity.type === 'grassland') {
    for (let index = 0; index < p.patches; index++) {
      const x = ((hash32(`${entity.key}/x/${index}`) % 10000) / 10000 - 0.5) * p.width * 0.94;
      const z = ((hash32(`${entity.key}/z/${index}`) % 10000) / 10000 - 0.5) * p.depth * 0.94;
      for (let blade = 0; blade < 3; blade++) {
        const h = 0.3 + ((index + blade * 7) % 9) * 0.05;
        add(`patch-${index}/blade-${blade}`, [0.045, h, 0.13], [x + (blade - 1) * 0.14, h / 2, z + Math.sin(blade) * 0.16], 'grass', {solid: false, rotation: [0, index * 0.77 + blade, 0]});
      }
    }
    for (let index = 0; index < 5; index++) add(`rock-${index}`, [1.7, 0.8, 1.3], [-p.width * 0.27 + index * 5, 0.4, -p.depth * 0.2 - index * 2.7], 'stone', {solid: true, rotation: [0, index * 0.7, 0]});
  } else if (entity.type === 'shore') {
    for (let i = 0; i < 9; i++) add(`dune-${i}`, [4 + i % 3, 0.15 + i % 3 * 0.1, 2.4], [-p.width * 0.30 + (i % 3) * 4.5, 0.06, -p.depth * 0.40 + i * 8], 'sand', {walkable: true, solid: false, rotation: [0, i * 0.18, 0]});
    for (let i = 0; i < 6; i++) add(`coastal-rock-${i}`, [1.8, 0.9 + i % 2, 1.4], [p.width * 0.44, 0.25, -32 + i * 12], 'stone', {solid: true, rotation: [0, i, 0]});
    // A low boardwalk gives a strong coastal structure cue even in white mode.
    for (let i = 0; i < 20; i++) add(`boardwalk-${i}`, [2.2, 0.14, 0.65], [-p.width * 0.18, 0.07, -7 + i * 0.73], 'wood', {walkable: true, solid: false});
  } else if (entity.type === 'water') {
    add('sea', [p.width, 0.07, p.depth], [0, 0, 0], 'water', {solid: false});
    for (let i = 0; i < 16; i++) add(`wave-${i}`, [0.17, 0.06, p.depth * 0.92], [-p.width / 2 + 1.5 + i * p.width / 17, 0.035, 0], 'water', {solid: false});
  } else if (entity.type === 'room') {
    const w = p.width, d = p.depth, h = p.height, door = p.doorWidth;
    add('floor', [w, 0.18, d], [0, 0.09, 0], 'wood', {walkable: true, solid: false});
    add('ceiling', [w + 0.4, 0.18, d + 0.4], [0, h + 0.18, 0], 'roof', {solid: true});
    add('back-wall', [w, h, 0.2], [0, h / 2 + 0.18, -d / 2], 'plaster', {solid: true});
    for (const side of [-1, 1]) {
      add(`front-wall-${side}`, [(w - door) / 2, h, 0.2], [side * (w + door) / 4, h / 2 + 0.18, d / 2], 'plaster', {solid: true});
      add(`side-sill-${side}`, [0.2, 1.0, d], [side * w / 2, 0.68, 0], 'plaster', {solid: true});
      add(`side-top-${side}`, [0.2, h - 2.5, d], [side * w / 2, 2.68 + (h - 2.5) / 2, 0], 'plaster', {solid: true});
      for (const end of [-1, 1]) add(`window-pillar-${side}-${end}`, [0.2, 1.5, d * 0.27], [side * w / 2, 1.93, end * d * 0.365], 'plaster', {solid: true});
    }
    add('door-lintel', [door, h - 2.4, 0.2], [0, 2.58 + (h - 2.4) / 2, d / 2], 'plaster', {solid: true});
    add('table-top', [2.5, 0.13, 1.2], [-2.5, 1.0, -1.8], 'wood', {solid: true});
    for (const x of [-1, 1]) for (const z of [-1, 1]) add(`table-leg-${x}-${z}`, [0.12, 0.8, 0.12], [-2.5 + x, 0.58, -1.8 + z * 0.43], 'wood', {solid: true});
    add('sofa-base', [2.5, 0.42, 1.0], [2.9, 0.4, -2.6], 'clothing', {solid: true});
    add('sofa-back', [2.5, 0.65, 0.18], [2.9, 0.82, -3.06], 'clothing', {solid: true});
    add('shelf', [1.8, 2.0, 0.4], [-3.7, 1.18, -d / 2 + 0.35], 'wood', {solid: true});
  } else if (entity.type === 'camper') {
    const w = p.width, l = p.length, h = p.height;
    add('floor', [w, 0.18, l], [0, 0.21, 0], entity.material, {walkable: true, solid: false});
    add('roof', [w, 0.14, l], [0, h, 0], entity.material, {solid: true});
    add('rear-wall', [w, h - 0.3, 0.15], [0, (h + 0.3) / 2, l / 2], entity.material, {solid: true});
    add('hood', [w, 0.55, 0.6], [0, 0.7, -l / 2 + 0.3], entity.material, {solid: true});
    add('dashboard', [w * 0.86, 0.18, 0.4], [0, 1.15, -l / 2 + 0.85], 'metal', {solid: true});
    add('instrument-brow', [0.7, 0.14, 0.28], [-0.58, 1.29, -2.14], 'metal', {solid: false});
    add('center-console', [0.38, 0.67, 0.42], [0.12, 0.73, -1.93], 'metal', {solid: true});
    add('rear-view-mirror', [0.36, 0.16, 0.075], [0.2, 1.97, -2.22], 'metal', {solid: false});
    for (const side of [-1, 1]) {
      const segments = side < 0 ? [[l, 0]] : [[l / 2 - 0.8, -l / 4 - 0.4], [l / 2 - 0.8, l / 4 + 0.4]];
      for (const [index, [length, z]] of segments.entries()) add(`side-panel-${side}-${index}`, [0.14, 0.8, length], [side * w / 2, 0.7, z], entity.material, {solid: true});
      add(`windshield-pillar-${side}`, [0.16, h - 1, 0.16], [side * w / 2, (h + 1.0) / 2, -l / 2 + 0.45], entity.material, {rotation: [0.30, 0, 0], solid: false});
      add(`door-armrest-${side}`, [0.24, 0.12, 1.2], [side * (w / 2 - 0.12), 0.91, -1.65], 'metal', {solid: true});
      for (const z of [-0.85, 0.85, l / 2 - 0.08]) add(`pillar-${side}-${z}`, [0.12, h - 1.1, 0.12], [side * w / 2, (h + 1.1) / 2, z], entity.material, {solid: true});
      add(`seat-${side}`, [0.75, 0.3, 0.7], [side * 0.58, 0.62, -1.35], 'clothing', {solid: true});
      add(`seat-back-${side}`, [0.75, 0.8, 0.14], [side * 0.58, 1.0, -0.99], 'clothing', {solid: true});
      for (const z of [-1, 1]) add(`wheel-${side}-${z}`, [0.22, 0.58, 0.58], [side * w / 2, 0.32, z * l * 0.33], 'rubber', {solid: true});
    }
    // An actual open, round rim fills the lower foreground from the seated driver camera.
    for (let i = 0; i < 24; i++) {
      const angle = i * Math.PI / 12;
      add(`steering-rim-${i}`, [0.105, 0.068, 0.075], [-0.58 + Math.cos(angle) * 0.36, 1.1 + Math.sin(angle) * 0.36, -1.9], 'metal', {solid: false, rotation: [0, 0, angle + Math.PI / 2]});
    }
    add('steering-spoke', [0.66, 0.085, 0.09], [-0.58, 1.1, -1.9], 'metal', {solid: false});
    add('steering-stem', [0.09, 0.32, 0.09], [-0.58, 0.94, -1.9], 'metal', {solid: false});
    add('steering-hub', [0.20, 0.18, 0.11], [-0.58, 1.1, -1.88], 'metal', {solid: false});
    add('steering-column', [0.08, 0.08, 0.35], [-0.58, 1.1, -2.06], 'metal', {solid: false});
  }
  for (const part of parts) {
    if (entity.type === 'grassland' && entity.groundOn) {
      const terrain = terrains.find(item => item.key === entity.groundOn);
      const c = Math.cos(entity.yaw), s = Math.sin(entity.yaw);
      const ground = sampleTerrain(terrain, entity.position[0] + c * part.position[0] + s * part.position[2], entity.position[2] - s * part.position[0] + c * part.position[2]);
      assert(ground, `${part.key} lies outside its groundOn terrain`);
      part.position[1] += ground.height;
    }
    part.solid ??= /\/(shell|foundation|chassis|cabin|trunk|pole|housing|entry)$/.test(part.key);
    part.walkable ??= entity.type === 'terrain' || (entity.type === 'road' && !/lane-|crosswalk-/.test(part.key));
    part.geometryToken = `g-${hash32(JSON.stringify([rules.assetTypes[entity.type].recipe, part.key, part.size, part.position, part.rotation, part.heightfield ?? null])).toString(16)}`;
  }
  return parts;
}

export function compileWorld(inputRules, inputScene) {
  const rules = deepFreeze(clone(validateRules(inputRules)));
  keysOnly(inputScene, ['schema', 'rulesVersion', 'title', 'entities', 'zones'], 'scene');
  assert(inputScene.schema === 'codeworld.executor-scene.v1', 'Unsupported scene schema');
  assert(inputScene.rulesVersion === rules.version, 'Scene rules version mismatch');
  assert(Array.isArray(inputScene.entities) && inputScene.entities.length <= rules.budgets.maxEntities, 'Entity budget exceeded');
  const normalized = inputScene.entities.map(entity => validateEntity(entity, rules));
  const terrains = normalized.filter(entity => entity.type === 'terrain').map(entity => ({key: entity.key, position: [...entity.position], yaw: entity.yaw, field: createHeightfield(entity.params)}));
  const entities = clone(normalized);
  for (const entity of entities.filter(item => item.groundOn)) {
    const terrain = terrains.find(item => item.key === entity.groundOn);
    assert(terrain, `Unknown groundOn terrain ${entity.groundOn}`);
    if (entity.type === 'tree') {
      const ground = sampleTerrain(terrain, entity.position[0], entity.position[2]);
      assert(ground, `${entity.key} lies outside its groundOn terrain`);
      entity.position[1] += ground.height;
    }
  }
  if (inputScene.zones) for (const zone of inputScene.zones) {
    keysOnly(zone, ['key', 'label', 'spawn', 'yaw', 'overview', 'target'], 'zone');
    assert(typeof zone.key === 'string' && typeof zone.label === 'string', 'Invalid zone');
    for (const name of ['spawn', 'overview', 'target']) assert(Array.isArray(zone[name]) && zone[name].length === 3 && zone[name].every(finite), `Invalid zone ${name}`);
  }
  const entityKeys = new Set();
  const numericIds = new Set();
  for (const entity of entities) {
    assert(!entityKeys.has(entity.key), `Duplicate entity ${entity.key}`);
    assert(!numericIds.has(numericEntityId(entity.key)), `Entity ID collision at ${entity.key}`);
    entityKeys.add(entity.key); numericIds.add(numericEntityId(entity.key));
  }
  for (const entity of entities) if (entity.behavior.kind === 'drive') {
    const signal = entities.find(item => item.key === entity.behavior.signalKey);
    assert(signal?.type === 'signal', `Unknown signal ${entity.behavior.signalKey}`);
    assert(Math.abs(entity.position[0]) >= 1.5 && Math.abs(entity.position[0]) <= 4, 'Driving lane must be outside crosswalk centerline');
  }
  const parts = entities.flatMap(entity => buildParts(entity, rules, terrains));
  assert(parts.length <= rules.budgets.maxParts, 'Part budget exceeded');
  assert(parts.reduce((count, part) => count + (part.heightfield ? part.heightfield.nx * part.heightfield.nz * 2 : 12), 0) * 2 <= rules.budgets.maxTrianglesPerBeautyPass, 'Triangle budget exceeded (including shadow pass)');
  const bases = new Set();
  for (const part of parts) {
    assert(!bases.has(part.surfaceBase), `Surface ID collision at ${part.key}; choose another entity key`);
    bases.add(part.surfaceBase);
  }
  return deepFreeze({rules, scene: {...clone(inputScene), entities: normalized}, entities, parts, terrains});
}

export function signalAt(seconds, rules) {
  const phase = positiveModulo(seconds, rules.clock.signalCycleSeconds);
  return phase < rules.clock.signalGreenSeconds ? 'green' : phase < rules.clock.signalGreenSeconds + rules.clock.signalAmberSeconds ? 'amber' : 'red';
}

function drivePosition(entity, seconds, rules) {
  // Integrate only the traffic actor, at fixed simulation ticks, from its immutable initial state.
  // Rendering frequency and the presence of observers never enter this calculation.
  const direction = entity.behavior.direction;
  let z = entity.position[2];
  const ticks = Math.floor(seconds * rules.clock.fps);
  for (let tick = 0; tick < ticks; tick++) {
    const next = z + direction * entity.params.speed / rules.clock.fps;
    const stop = direction < 0 ? 4.5 : -4.5;
    const approaching = direction < 0 ? z >= stop : z <= stop;
    const crossingStop = direction < 0 ? next < stop : next > stop;
    z = approaching && crossingStop && signalAt(tick / rules.clock.fps, rules) !== 'green' ? stop : next;
    z = -35 + positiveModulo(z + 35, 70);
  }
  return [entity.position[0], entity.position[1], z];
}

export function snapshotAt(world, seconds) {
  assert(finite(seconds) && seconds >= 0 && seconds <= 86400, 'World time must be 0..86400 seconds');
  const frame = Math.floor(seconds * world.rules.clock.fps + 1e-7);
  const time = frame / world.rules.clock.fps;
  const states = world.entities.map(entity => ({
    key: entity.key, type: entity.type, position: entity.behavior.kind === 'drive' ? drivePosition(entity, time, world.rules) : [...entity.position], yaw: entity.yaw,
    floors: entity.type === 'building' ? Array.from({length: entity.params.floors}, (_, index) => floorBirth(entity, index, world.rules)).filter(birth => birth <= time).length : null,
    signal: entity.type === 'signal' ? signalAt(time, world.rules) : null,
  }));
  const visiblePartKeys = world.parts.filter(part => part.bornAt <= time && (part.expiresAt === null || time < part.expiresAt)).map(part => part.key);
  return {frame, seconds: time, entities: states, visiblePartKeys};
}

export function applyExecutorCommand(world, command) {
  keysOnly(command, ['role', 'rulesVersion', 'op', 'entity'], 'command');
  assert(command.role === 'executor', 'Only executor may spawn entities');
  assert(command.rulesVersion === world.rules.version, 'Command rules version mismatch');
  assert(command.op === 'spawn' && world.rules.authority.executor.includes('spawn'), 'Executor may only spawn registered asset types');
  // Compilation is atomic: any invalid entity, reference, ID collision or exceeded budget rejects the whole command.
  return compileWorld(world.rules, {...world.scene, entities: [...world.scene.entities, command.entity]});
}

export function surfaceManifest(world) {
  return world.parts.flatMap(part => FACES.map((face, index) => ({
    id: part.surfaceBase + index, entityKey: part.entityKey, partKey: part.key, face,
    geometryToken: part.geometryToken, appearanceSpace: part.heightfield ? 'heightfield_xz_uv' : 'part_local_face_uv',
    projectable: part.projectable, bornAt: part.bornAt, expiresAt: part.expiresAt,
  })).filter(surface => !part.heightfield || surface.face === '+y'));
}

export function validateObservation(world, observation, previous = null) {
  keysOnly(observation, ['role', 'worldId', 'rulesVersion', 'surfaceId', 'geometryToken', 'styleEpoch', 'worldTime', 'confidence', 'source'], 'observation');
  assert(observation.role === 'artist', 'Only artist may submit appearance observations');
  assert(observation.worldId === world.rules.worldId && observation.rulesVersion === world.rules.version, 'Observation targets a different world or rules version');
  assert(Number.isInteger(observation.surfaceId), 'Invalid surface ID');
  const part = world.parts.find(item => observation.surfaceId >= item.surfaceBase && observation.surfaceId < item.surfaceBase + 6);
  assert(part?.projectable, 'Unknown or excluded receiver');
  assert(!part.heightfield || observation.surfaceId === part.surfaceBase + 2, 'Heightfield has only its top surface');
  assert(observation.geometryToken === part.geometryToken, 'Stale geometry token');
  assert(finite(observation.worldTime) && observation.worldTime >= part.bornAt && (part.expiresAt === null || observation.worldTime < part.expiresAt), 'Surface does not exist at observation time');
  assert(finite(observation.confidence) && observation.confidence >= world.rules.registration.minimumConfidence && observation.confidence <= 1, 'Insufficient or invalid confidence');
  assert(typeof observation.styleEpoch === 'string' && observation.styleEpoch.length > 0, 'Missing style epoch');
  assert(typeof observation.source === 'string' && observation.source.length > 0, 'Missing observation source');
  if (previous) {
    validateObservation(world, previous);
    assert(previous.surfaceId === observation.surfaceId, 'Previous record addresses a different surface');
    assert(previous.styleEpoch === observation.styleEpoch, 'Style migration requires a separate version');
    assert(observation.confidence > previous.confidence, 'Existing higher-confidence observation is retained');
  }
  return deepFreeze(clone(observation));
}

export function artistPrompt(world) {
  return `${world.rules.style.artistDirection}\nWhite clay represents geometry only and does not require keeping white materials. Do not alter entity counts, geometry, or signal states. New visual details outside the executor world must not be registered as interactive geometry.\nOutput spec: ${world.rules.capture.width}×${world.rules.capture.height}, ${world.rules.capture.fps} fps, ${world.rules.capture.frameCount} frames.`;
}
