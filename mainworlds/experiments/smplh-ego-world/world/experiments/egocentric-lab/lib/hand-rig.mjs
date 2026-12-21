import * as THREE from 'three';

export const FINGER_NAMES = Object.freeze(['thumb', 'index', 'middle', 'ring', 'pinky']);
const LIMITS = [[.45, 1.05, 1.15], [1.18, 1.48, .84], [1.18, 1.48, .84], [1.18, 1.48, .84], [1.18, 1.48, .84]];
const SPECS = [
  {base: [-.034, -.004, -.030], lengths: [.027, .023, .019], width: .0110, depth: .0092, yaw: .92},
  {base: [-.0268, 0, -.082], lengths: [.040, .024, .018], width: .0096, depth: .0081, yaw: .035},
  {base: [-.0060, 0, -.087], lengths: [.043, .027, .020], width: .0098, depth: .0085, yaw: 0},
  {base: [.0150, -.0005, -.084], lengths: [.040, .025, .018], width: .0091, depth: .0078, yaw: -.025},
  {base: [.0330, -.0015, -.075], lengths: [.031, .020, .016], width: .0078, depth: .0068, yaw: -.07},
];
const clamp = (x, low, high) => Math.max(low, Math.min(high, x));
const finite = (x, label) => { if (!Number.isFinite(x)) throw new TypeError(`${label} must be finite`); return x; };

function values(input, count, label) {
  if ((!Array.isArray(input) && !ArrayBuffer.isView(input)) || input.length !== count) throw new TypeError(`${label} must contain ${count} numbers`);
  return Array.from(input, (v, i) => finite(v, `${label}[${i}]`));
}

// Rounded rectangular cross-sections, with caps and smoothly shared normals.
// Rings proceed from the wrist toward -Z; no negative mesh scales are used.
function loft(rings, radial = 16, power = .78) {
  const positions = [], index = [];
  for (const ring of rings) for (let j = 0; j < radial; j++) {
    const a = j / radial * Math.PI * 2, c = Math.cos(a), s = Math.sin(a);
    positions.push((ring.cx ?? 0) + ring.rx * Math.sign(c) * Math.abs(c) ** power,
      (ring.cy ?? 0) + ring.ry * Math.sign(s) * Math.abs(s) ** power, ring.z);
  }
  for (let i = 0; i < rings.length - 1; i++) for (let j = 0; j < radial; j++) {
    const a = i * radial + j, b = i * radial + (j + 1) % radial, c = a + radial, d = b + radial;
    index.push(a, c, b, b, c, d);
  }
  const back = positions.length / 3, first = rings[0], last = rings.at(-1);
  positions.push(first.cx ?? 0, first.cy ?? 0, first.z, last.cx ?? 0, last.cy ?? 0, last.z);
  for (let j = 0; j < radial; j++) {
    const n = (j + 1) % radial, end = (rings.length - 1) * radial;
    index.push(back, j, n, back + 1, end + n, end + j);
  }
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geometry.setIndex(index); geometry.computeVertexNormals(); geometry.computeBoundingSphere();
  return geometry;
}

function fingerGeometry(spec) {
  const [a, b, c] = spec.lengths, total = a + b + c;
  const profile = [
    [-.010, 1.10], [-.004, 1.055], [0, 1.025], [.18 * a, 1.0], [.65 * a, .96],
    [a - .004, .91], [a, .93], [a + .004, .91],
    [a + .55 * b, .87], [a + b - .003, .82], [a + b, .84],
    [a + b + .003, .82], [total - .008, .77], [total - .004, .64],
    [total - .0014, .36], [total, .065],
  ];
  const geometry = loft(profile.map(([s, scale]) => ({z: -s, rx: spec.width * scale,
    ry: spec.depth * scale, cy: -.0004 * s / total})), 12, .84);
  const skinIndices = [], skinWeights = [], position = geometry.getAttribute('position');
  for (let i = 0; i < position.count; i++) {
    const s = -position.getZ(i); let bone = s < a ? 0 : s < a + b ? 1 : 2;
    let other = bone, weight = 1;
    for (const [joint, before] of [[a, 0], [a + b, 1]]) if (Math.abs(s - joint) <= .0041) {
      bone = before; other = before + 1; weight = clamp((joint + .0041 - s) / .0082, 0, 1); break;
    }
    skinIndices.push(bone, other, 0, 0); skinWeights.push(weight, 1 - weight, 0, 0);
  }
  geometry.setAttribute('skinIndex', new THREE.Uint16BufferAttribute(skinIndices, 4));
  geometry.setAttribute('skinWeight', new THREE.Float32BufferAttribute(skinWeights, 4));
  return geometry;
}

function palmGeometry(mirror) {
  const geometry = loft([
    {z: .023, rx: .025, ry: .010}, {z: .012, rx: .028, ry: .0105},
    {z: 0, rx: .030, ry: .0108}, {z: -.020, rx: .037, ry: .012},
    {z: -.044, rx: .042, ry: .012, cy: -.0005}, {z: -.064, rx: .043, ry: .0115},
    {z: -.078, rx: .042, ry: .0100}, {z: -.088, rx: .039, ry: .0068},
  ], 20, .74);
  // An uneven knuckle arc follows the four metacarpals. The palm no longer
  // ends in one narrow, flat plate with the digits attached beyond its edge.
  const arc = [[-.045, -.070], [-.0268, -.085], [-.006, -.090], [.015, -.087], [.033, -.078], [.045, -.066]];
  const position = geometry.getAttribute('position');
  for (let i = 0; i < position.count; i++) {
    const z = position.getZ(i); if (z >= -.064) continue;
    const x = position.getX(i) * mirror;
    let end = arc.at(-1)[1];
    for (let j = 1; j < arc.length; j++) if (x <= arc[j][0]) {
      const t = clamp((x - arc[j - 1][0]) / (arc[j][0] - arc[j - 1][0]), 0, 1);
      end = arc[j - 1][1] + (arc[j][1] - arc[j - 1][1]) * t; break;
    }
    position.setZ(i, -.064 + ((-z - .064) / .024) * (end + .064));
  }
  geometry.computeVertexNormals(); geometry.computeBoundingSphere(); return geometry;
}

const WEB_COLS = 8, WEB_ROWS = 4, WEB_PLANE = (WEB_COLS + 1) * (WEB_ROWS + 1);
function webGeometry() {
  const geometry = new THREE.BufferGeometry(), indices = [];
  geometry.setAttribute('position', new THREE.BufferAttribute(new Float32Array(3 * WEB_PLANE * 2 * 3), 3).setUsage(THREE.DynamicDrawUsage));
  for (let web = 0; web < 3; web++) {
    const base = web * WEB_PLANE * 2;
    for (let row = 0; row < WEB_ROWS; row++) for (let col = 0; col < WEB_COLS; col++) {
      const a = base + row * (WEB_COLS + 1) + col, b = a + 1, c = a + WEB_COLS + 1, d = c + 1;
      indices.push(a, b, c, b, d, c, a + WEB_PLANE, c + WEB_PLANE, b + WEB_PLANE,
        b + WEB_PLANE, c + WEB_PLANE, d + WEB_PLANE);
    }
    const boundary = [];
    for (let c = 0; c <= WEB_COLS; c++) boundary.push(c);
    for (let r = 1; r <= WEB_ROWS; r++) boundary.push(r * (WEB_COLS + 1) + WEB_COLS);
    for (let c = WEB_COLS - 1; c >= 0; c--) boundary.push(WEB_ROWS * (WEB_COLS + 1) + c);
    for (let r = WEB_ROWS - 1; r > 0; r--) boundary.push(r * (WEB_COLS + 1));
    for (let j = 0; j < boundary.length; j++) {
      const a = base + boundary[j], b = base + boundary[(j + 1) % boundary.length];
      indices.push(a, a + WEB_PLANE, b, b, a + WEB_PLANE, b + WEB_PLANE);
    }
  }
  geometry.setIndex(indices); return geometry;
}

function updateWebs(geometry, fingers, root, mirror) {
  const attribute = geometry.getAttribute('position'), inverse = root.matrixWorld.clone().invert();
  for (let web = 0; web < 3; web++) {
    const i = web + 1, left = fingers[i], right = fingers[i + 1];
    const a = inverse.clone().multiply(left.bones[0].matrixWorld), b = inverse.clone().multiply(right.bones[0].matrixWorld);
    for (let layer = 0; layer < 2; layer++) {
      const sign = layer ? -1 : 1;
      const edgeA = new THREE.Vector3(mirror * SPECS[i].width * .68, sign * SPECS[i].depth * .62, -.006).applyMatrix4(a);
      const edgeB = new THREE.Vector3(-mirror * SPECS[i + 1].width * .68, sign * SPECS[i + 1].depth * .62, -.006).applyMatrix4(b);
      for (let row = 0; row <= WEB_ROWS; row++) for (let col = 0; col <= WEB_COLS; col++) {
        // Reverse the columns for a mirrored hand to retain outward winding.
        const u = mirror > 0 ? col / WEB_COLS : 1 - col / WEB_COLS, v = row / WEB_ROWS;
        const anchor = new THREE.Vector3(
          mirror * ((SPECS[i].base[0] + SPECS[i].width * .45) * (1 - u) + (SPECS[i + 1].base[0] - SPECS[i + 1].width * .45) * u),
          sign * .0062, SPECS[i].base[2] * (1 - u) + SPECS[i + 1].base[2] * u + .014);
        const edge = edgeA.clone().lerp(edgeB, u);
        // A concave rounded arch between adjacent digits, not a straight seam.
        edge.z += .011 * Math.sin(Math.PI * u);
        const p = anchor.lerp(edge, v); p.y += sign * .0003 * Math.sin(Math.PI * v);
        const index = web * WEB_PLANE * 2 + layer * WEB_PLANE + row * (WEB_COLS + 1) + col;
        attribute.setXYZ(index, p.x, p.y, p.z);
      }
    }
  }
  attribute.needsUpdate = true; geometry.computeVertexNormals(); geometry.computeBoundingSphere();
}

/** Wrist origin; fingers -Z; dorsum +Y; palm -Y. Dimensions are metres.
 * curl/spread arrays use thumb,index,middle,ring,pinky order. Spread is radians
 * in a right-hand anatomical basis and is mirrored automatically for the left.
 */
export function createHandRig({side = 'right', material, identity = `hand/${side}`} = {}) {
  if (!['left', 'right'].includes(side)) throw new TypeError('side must be left or right');
  const mirror = side === 'right' ? 1 : -1, ownsMaterial = !material;
  material ??= new THREE.MeshStandardMaterial({color: 0xe9e8e4, roughness: .82, metalness: 0});
  const root = new THREE.Group(); root.name = identity;
  root.userData = {entityKey: identity, side, projectable: true, semantic: 'hand'};
  const meshes = [], fingers = [], state = {curl: [0, 0, 0, 0, 0], spread: [0, 0, 0, 0, 0], thumbOpposition: 0, angles: [null, null, null, null, null]};
  function tag(mesh, part) {
    mesh.name = `${identity}/${part}`;
    mesh.userData = {entityKey: identity, partKey: mesh.name, semantic: 'skin', semanticClass: 'hand',
      semanticId: side === 'left' ? 201 : 202, projectable: true, side};
    mesh.castShadow = true; mesh.receiveShadow = true; meshes.push(mesh); return mesh;
  }
  const palm = tag(new THREE.Mesh(palmGeometry(mirror), material), 'palm');
  root.add(palm);
  // A broad thenar pad merges into the palm and thumb base, not a joint sphere.
  const thenar = tag(new THREE.Mesh(loft([
    {z: -.010, rx: .007, ry: .006, cx: mirror * -.024, cy: -.004},
    {z: -.023, rx: .016, ry: .011, cx: mirror * -.028, cy: -.004},
    {z: -.041, rx: .014, ry: .010, cx: mirror * -.028, cy: -.005},
    {z: -.055, rx: .006, ry: .005, cx: mirror * -.023, cy: -.005},
  ], 16, .88), material), 'thenar');
  root.add(thenar);

  for (let i = 0; i < 5; i++) {
    const spec = SPECS[i], name = FINGER_NAMES[i], base = new THREE.Group();
    base.name = `${identity}/${name}/base`; base.position.set(spec.base[0] * mirror, spec.base[1], spec.base[2]);
    root.add(base);
    const names = i === 0 ? ['cmc', 'mcp', 'ip'] : ['mcp', 'pip', 'dip'];
    const bones = names.map((label, j) => { const bone = new THREE.Bone(); bone.name = `${identity}/${name}/${label}`;
      bone.userData = {jointKey: bone.name, projectable: true}; if (j > 0) bone.position.z = -spec.lengths[j - 1]; return bone; });
    bones[0].add(bones[1]); bones[1].add(bones[2]);
    const mesh = tag(new THREE.SkinnedMesh(fingerGeometry(spec), material), `finger/${name}`);
    mesh.add(bones[0]); base.add(mesh); mesh.bind(new THREE.Skeleton(bones));
    // Poses change the bounds; a hand has only five small skinned meshes.
    mesh.frustumCulled = false;
    const tip = new THREE.Object3D(); tip.name = `${identity}/${name}/tip`; tip.position.z = -spec.lengths[2]; bones[2].add(tip);
    const finger = {name, index: i, root: base, mesh, bones, joints: Object.fromEntries(names.map((n, j) => [n, bones[j]])),
      tip, lengths: [...spec.lengths], flexion: [0, 0, 0]};
    fingers.push(finger);
  }
  const webs = tag(new THREE.Mesh(webGeometry(), material), 'metacarpal-webs');
  webs.frustumCulled = false; root.add(webs);

  function applyPose() {
    fingers.forEach((finger, i) => {
      const angles = state.angles[i] ?? LIMITS[i].map(a => a * state.curl[i]);
      const yaw = i === 0 ? SPECS[i].yaw - 1.57 * state.thumbOpposition : SPECS[i].yaw;
      finger.root.rotation.set(i === 0 ? -.24 * state.thumbOpposition : 0,
        mirror * (yaw + state.spread[i]), i === 0 ? mirror * .55 * state.thumbOpposition : 0, 'YXZ');
      finger.bones.forEach((bone, j) => { bone.rotation.x = -angles[j]; });
      finger.flexion = [...angles];
    });
    root.updateWorldMatrix(true, true);
    for (const finger of fingers) finger.mesh.skeleton.update();
    updateWebs(webs.geometry, fingers, root, mirror);
  }

  const api = {
    root, palm, thenar, webs, fingers, meshes, side,
    dimensions: Object.freeze({palmWidth: .086, palmLength: .10, palmThickness: .024}),
    setPose(pose = {}) {
      // Validate before mutation so rejected poses cannot leave a partial state.
      const curl = pose.curl === undefined ? null : values(pose.curl, 5, 'curl').map(v => clamp(v, 0, 1));
      const spread = pose.spread === undefined ? null : values(pose.spread, 5, 'spread').map(v => clamp(v, -.65, .65));
      const opposition = pose.thumbOpposition === undefined ? null : clamp(finite(pose.thumbOpposition, 'thumbOpposition'), 0, 1);
      if (curl) {state.curl = curl; state.angles.fill(null);}
      if (spread) state.spread = spread;
      if (opposition !== null) state.thumbOpposition = opposition;
      applyPose(); return api;
    },
    setFingerPose(finger, pose = {}) {
      const index = typeof finger === 'string' ? FINGER_NAMES.indexOf(finger) : finger;
      if (!Number.isInteger(index) || index < 0 || index > 4) throw new TypeError('Unknown finger');
      const curl = pose.curl === undefined ? null : clamp(finite(pose.curl, 'curl'), 0, 1);
      const spread = pose.spread === undefined ? null : clamp(finite(pose.spread, 'spread'), -.65, .65);
      const angles = pose.joints === undefined ? null : values(pose.joints, 3, 'joints').map((v, j) => clamp(v, 0, LIMITS[index][j]));
      if (curl !== null) {state.curl[index] = curl; state.angles[index] = null;}
      if (spread !== null) state.spread[index] = spread;
      if (angles) state.angles[index] = angles;
      applyPose(); return api;
    },
    getPose() {return {curl: [...state.curl], spread: [...state.spread], thumbOpposition: state.thumbOpposition,
      joints: fingers.map(f => [...f.flexion])};},
    getTipPositions({space = 'world'} = {}) {
      if (!['world', 'local'].includes(space)) throw new TypeError('space must be world or local');
      root.updateWorldMatrix(true, true);
      return fingers.map(f => {const p = f.tip.getWorldPosition(new THREE.Vector3()); return space === 'local' ? root.worldToLocal(p) : p;});
    },
    dispose() {
      for (const mesh of meshes) mesh.geometry.dispose();
      for (const finger of fingers) finger.mesh.skeleton.dispose();
      if (ownsMaterial) material.dispose();
    },
  };
  applyPose(); return api;
}

// Pose values can be linearly interpolated by the scene's own action timeline.
export const HAND_POSES = Object.freeze({
  open: {curl: [0, 0, 0, 0, 0], spread: [0, .09, .015, -.055, -.14], thumbOpposition: 0},
  relaxed: {curl: [.12, .18, .22, .27, .32], spread: [0, .025, 0, -.02, -.055], thumbOpposition: .15},
  grasp: {curl: [.48, .72, .76, .79, .82], spread: [0, .015, 0, -.015, -.03], thumbOpposition: .78},
  fist: {curl: [.72, 1, 1, 1, 1], spread: [0, 0, 0, 0, 0], thumbOpposition: .94},
  victory: {curl: [.68, .02, .02, 1, 1], spread: [0, .19, -.12, 0, 0], thumbOpposition: .84},
  point: {curl: [.60, 0, .95, 1, 1], spread: [0, .015, 0, 0, 0], thumbOpposition: .75},
  piano: {curl: [.18, .30, .32, .35, .38], spread: [0, .02, 0, -.02, -.045], thumbOpposition: .25},
});
