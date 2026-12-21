import * as THREE from 'three';
import {ThreeWorld} from '../creator-world/lib/three-world.mjs';

// Long, thin triangles crossing the near plane can lose their interpolants in
// software rasterization. Subdivide their geometry without changing world-part
// identities or the unit-box UV parameterization used by metric reconstruction.
const MAX_BOX_SEGMENT_METERS = 50;
function boxSegments(part) {
  const sorted = [...part.size].sort((a, b) => a - b);
  const maximum = sorted[1] <= 3 ? 5 : MAX_BOX_SEGMENT_METERS;
  return part.size.map(size => Math.max(1, Math.ceil(size / maximum)));
}
function needsCustomGeometry(part) {
  return Boolean(part.windowProfile || part.shape) || (!part.heightfield && boxSegments(part).some(count => count > 1));
}
function tagBoxFaces(geometry) {
  const faces = new Float32Array(geometry.attributes.position.count).fill(-1);
  for (const group of geometry.groups) {
    if (!Number.isInteger(group.materialIndex) || group.materialIndex < 0 || group.materialIndex > 5) throw new Error('Unexpected box face group');
    for (let offset = group.start; offset < group.start + group.count; offset++) {
      const index = geometry.index ? geometry.index.getX(offset) : offset;
      if (faces[index] !== -1 && faces[index] !== group.materialIndex) throw new Error('Box faces share an addressed vertex');
      faces[index] = group.materialIndex;
    }
  }
  if (faces.some(face => face < 0)) throw new Error('Box vertex has no surface ID');
  geometry.setAttribute('faceIndex', new THREE.BufferAttribute(faces, 1));
  return geometry;
}

// Keep the standard box's six surface IDs, corner UVs and triangle diagonal.
// Only the side window's four corner positions change to follow its frame.
// Memory reconstruction uses these same warped corners and triangle weights.
function windowGeometry(profile) {
  for (const edge of [profile.lower, profile.upper]) {
    if (!Array.isArray(edge) || edge.length !== 2 || !edge.every(Number.isFinite) || edge[0] >= edge[1] || edge[0] < -.5 || edge[1] > .5) {
      throw new Error('Invalid side-window profile');
    }
  }
  const geometry = new THREE.BoxGeometry(1, 1, 1);
  const positions = geometry.attributes.position;
  for (let index = 0; index < positions.count; index++) {
    const height = positions.getY(index) + .5;
    const low = THREE.MathUtils.lerp(profile.lower[0], profile.upper[0], height);
    const high = THREE.MathUtils.lerp(profile.lower[1], profile.upper[1], height);
    positions.setZ(index, THREE.MathUtils.lerp(low, high, positions.getZ(index) + .5));
  }
  positions.needsUpdate = true;
  geometry.computeVertexNormals();
  geometry.computeBoundingBox(); geometry.computeBoundingSphere();
  return tagBoxFaces(geometry);
}

function bodyGeometry(shape) {
  if (!['ellipsoid', 'tapered_ellipsoid'].includes(shape.kind)) throw new Error(`Unsupported body shape: ${shape.kind}`);
  const segments = shape.segments;
  if (!Number.isInteger(segments) || segments < 1 || segments > 32) throw new Error('Invalid body grid resolution');
  const exponent = shape.exponent ?? 2;
  if (!Number.isFinite(exponent) || exponent < 1 || exponent > 8) throw new Error('Invalid body shape exponent');
  const lower = shape.kind === 'tapered_ellipsoid' ? shape.lowerScale : [1, 1];
  const upper = shape.kind === 'tapered_ellipsoid' ? shape.upperScale : [1, 1];
  if (![lower, upper].every(edge => Array.isArray(edge) && edge.length === 2 && edge.every(value => Number.isFinite(value) && value > 0))) {
    throw new Error('Invalid body taper scales');
  }
  const indexed = tagBoxFaces(new THREE.BoxGeometry(1, 1, 1, segments, segments, segments));
  const positions = indexed.attributes.position, normals = indexed.attributes.normal;
  const q = new THREE.Vector3(), normal = new THREE.Vector3();
  for (let index = 0; index < positions.count; index++) {
    q.fromBufferAttribute(positions, index);
    // Preserve the original sphere warp exactly when exponent is omitted.
    if (exponent === 2) q.normalize().multiplyScalar(.5);
    else q.multiplyScalar(.5 / (Math.abs(q.x) ** exponent + Math.abs(q.y) ** exponent + Math.abs(q.z) ** exponent) ** (1 / exponent));
    const sx = THREE.MathUtils.lerp(lower[0], upper[0], q.y + .5);
    const sz = THREE.MathUtils.lerp(lower[1], upper[1], q.y + .5);
    positions.setXYZ(index, q.x * sx, q.y, q.z * sz);
    // Smooth normal for appearance only: inverse transpose of the taper's
    // Jacobian, applied to the Lp surface gradient. Instance scale is applied later.
    const nx = exponent === 2 ? q.x : Math.sign(q.x) * Math.abs(q.x) ** (exponent - 1);
    const ny = exponent === 2 ? q.y : Math.sign(q.y) * Math.abs(q.y) ** (exponent - 1);
    const nz = exponent === 2 ? q.z : Math.sign(q.z) * Math.abs(q.z) ** (exponent - 1);
    normal.set(nx / sx,
      ny - (upper[0] - lower[0]) * q.x * nx / sx - (upper[1] - lower[1]) * q.z * nz / sz,
      nz / sz).normalize();
    normals.setXYZ(index, normal.x, normal.y, normal.z);
  }
  const geometry = indexed.toNonIndexed(); indexed.dispose();
  const p = geometry.attributes.position, dataNormals = new Float32Array(p.count * 3);
  const a = new THREE.Vector3(), b = new THREE.Vector3(), c = new THREE.Vector3();
  for (let index = 0; index < p.count; index += 3) {
    a.fromBufferAttribute(p, index); b.fromBufferAttribute(p, index + 1); c.fromBufferAttribute(p, index + 2);
    normal.crossVectors(b.sub(a), c.sub(a)).normalize();
    if (!Number.isFinite(normal.x) || normal.lengthSq() < .99) throw new Error('Degenerate body triangle');
    for (let corner = 0; corner < 3; corner++) normal.toArray(dataNormals, (index + corner) * 3);
  }
  geometry.setAttribute('dataNormal', new THREE.BufferAttribute(dataNormals, 3));
  geometry.computeBoundingBox(); geometry.computeBoundingSphere();
  return geometry;
}


// Data attributes use flat, camera-space triangle corners. The rasterizer's
// clipped perspective interpolants are never used to reconstruct metric data.
function triangleData(geometry, clampEdges = false) {
  const instanced = {};
  for (const key of ['entityCode', 'surfaceCode', 'receiver']) {
    instanced[key] = geometry.attributes[key]; geometry.deleteAttribute(key);
  }
  if (geometry.index) {
    const old = geometry; geometry = old.toNonIndexed(); old.dispose();
  }
  for (const [key, attribute] of Object.entries(instanced)) geometry.setAttribute(key, attribute);
  const positions = geometry.attributes.position, uv = geometry.attributes.uv;
  const attributes = Array.from({length:4}, () => new Float32Array(positions.count * 4));
  for (let i=0; i<positions.count; i+=3) {
    const packed = [
      [positions.getX(i), positions.getY(i), positions.getZ(i), uv.getX(i)],
      [positions.getX(i+1), positions.getY(i+1), positions.getZ(i+1), uv.getY(i)],
      [positions.getX(i+2), positions.getY(i+2), positions.getZ(i+2), uv.getX(i+1)],
      [uv.getY(i+1), uv.getX(i+2), uv.getY(i+2), Number(clampEdges)],
    ];
    for(let corner=0;corner<3;corner++)for(let k=0;k<4;k++)attributes[k].set(packed[k],(i+corner)*4);
  }
  attributes.forEach((a,i)=>geometry.setAttribute('tri'+i,new THREE.BufferAttribute(a,4)));
  return geometry;
}
const triangleVertex = `
attribute vec4 tri0; attribute vec4 tri1; attribute vec4 tri2; attribute vec4 tri3;
flat varying vec3 triangleA; flat varying vec3 triangleB; flat varying vec3 triangleC;
flat varying vec2 triangleUvA; flat varying vec2 triangleUvB; flat varying vec2 triangleUvC;
flat varying float triangleClamp;
`;
const triangleFragment = `
uniform vec4 pixelRay;
flat varying vec3 triangleA; flat varying vec3 triangleB; flat varying vec3 triangleC;
flat varying vec2 triangleUvA; flat varying vec2 triangleUvB; flat varying vec2 triangleUvC;
flat varying float triangleClamp;
`;


function analyticMemory(shader, pixelRay) {
  if (!shader.fragmentShader.includes('vMemoryUv')) throw new Error('Unexpected memory UV shader');
  shader.uniforms.pixelRay = pixelRay;
  shader.vertexShader = triangleVertex + shader.vertexShader.replace('#include <project_vertex>', `
    #include <project_vertex>
    mat4 triangleTransform = viewMatrix * modelMatrix * instanceMatrix;
    triangleA = (triangleTransform * vec4(tri0.xyz,1.0)).xyz;
    triangleB = (triangleTransform * vec4(tri1.xyz,1.0)).xyz;
    triangleC = (triangleTransform * vec4(tri2.xyz,1.0)).xyz;
    triangleUvA = vec2(tri0.w,tri1.w);
    triangleUvB = vec2(tri2.w,tri3.x);
    triangleUvC = tri3.yz; triangleClamp = tri3.w;
  `);
  shader.fragmentShader = triangleFragment + shader.fragmentShader
    .replace('varying vec2 vMemoryUv;', '')
    .replace(/vMemoryUv/g, 'exactUv')
    .replace('void main() {', `void main() {
        vec3 direction = vec3((gl_FragCoord.xy - pixelRay.zw) * pixelRay.xy,-1.0);
        vec3 edgeB = triangleB-triangleA, edgeC = triangleC-triangleA;
        vec3 triangleNormal = cross(edgeB,edgeC);
        float denominator = dot(triangleNormal,direction);
        float exactDepth = dot(triangleNormal,triangleA)/denominator;
        vec3 offset = direction*exactDepth-triangleA;
        float area2 = dot(triangleNormal,triangleNormal);
        float weightB = dot(cross(offset,edgeC),triangleNormal)/area2;
        float weightC = dot(cross(edgeB,offset),triangleNormal)/area2;
        // Fixed-point raster coverage may include pixel centers just beyond a
        // triangle edge. Keep its address on the actual rasterized primitive;
        // adjacent grid normals then remain valid under 16-bit UV quantization.
        vec3 weights = vec3(1.0-weightB-weightC,weightB,weightC);
        if (triangleClamp > .5) {
          weights = max(weights,vec3(0.0));
          weights /= max(weights.x+weights.y+weights.z,1e-20);
          exactDepth = -dot(vec3(triangleA.z,triangleB.z,triangleC.z),weights);
        }
        vec2 exactUv = triangleUvA*weights.x+triangleUvB*weights.y+triangleUvC*weights.z;
    `);
}

export class ProductionThreeWorld extends ThreeWorld {
  constructor(world, scene) {
    super(world, scene);
    // Sloped prism faces need an inverse-transpose normal transform under the
    // instanced dimensions; the old axis-aligned box shortcut is insufficient.
    const original = 'normalize(mat3(modelMatrix) * mat3(local) * normal)';
    if (!this.dataMaterial.vertexShader.includes(original)) throw new Error('Unexpected geometry normal shader');
    this.dataMaterial.vertexShader = 'attribute vec3 dataNormal;\n' + this.dataMaterial.vertexShader.replace(original,
      `normalize(mat3(modelMatrix) * mat3(local) * (dataNormal / max(vec3(
        dot(local[0].xyz, local[0].xyz), dot(local[1].xyz, local[1].xyz),
        dot(local[2].xyz, local[2].xyz)), vec3(1e-20))))`);
    this.dataMaterial.uniforms.pixelRay = {value:new THREE.Vector4()};
    this.dataMaterial.vertexShader = triangleVertex + this.dataMaterial.vertexShader.replace('gl_Position = projectionMatrix * view;', `
      mat4 transform = viewMatrix * modelMatrix * local;
      triangleA = (transform * vec4(tri0.xyz,1.0)).xyz;
      triangleB = (transform * vec4(tri1.xyz,1.0)).xyz;
      triangleC = (transform * vec4(tri2.xyz,1.0)).xyz;
      triangleUvA = vec2(tri0.w,tri1.w);
      triangleUvB = vec2(tri2.w,tri3.x);
      triangleUvC = tri3.yz; triangleClamp = tri3.w;
      gl_Position = projectionMatrix * view;`)
      .replace('varying vec3 vNormal;', 'flat varying vec3 vNormal;');
    this.dataMaterial.fragmentShader = triangleFragment + this.dataMaterial.fragmentShader
      .replace('varying vec3 vNormal;', 'flat varying vec3 vNormal;')
      .replace('void main() {', `void main() {
        vec3 direction = vec3((gl_FragCoord.xy - pixelRay.zw) * pixelRay.xy,-1.0);
        vec3 edgeB = triangleB-triangleA, edgeC = triangleC-triangleA;
        vec3 triangleNormal = cross(edgeB,edgeC);
        float denominator = dot(triangleNormal,direction);
        float exactDepth = dot(triangleNormal,triangleA)/denominator;
        vec3 offset = direction*exactDepth-triangleA;
        float area2 = dot(triangleNormal,triangleNormal);
        float weightB = dot(cross(offset,edgeC),triangleNormal)/area2;
        float weightC = dot(cross(edgeB,offset),triangleNormal)/area2;
        // Fixed-point raster coverage may include pixel centers just beyond a
        // triangle edge. Keep its address on the actual rasterized primitive;
        // adjacent grid normals then remain valid under 16-bit UV quantization.
        vec3 weights = vec3(1.0-weightB-weightC,weightB,weightC);
        if (triangleClamp > .5) {
          weights = max(weights,vec3(0.0));
          weights /= max(weights.x+weights.y+weights.z,1e-20);
          exactDepth = -dot(vec3(triangleA.z,triangleB.z,triangleC.z),weights);
        }
        vec2 exactUv = triangleUvA*weights.x+triangleUvB*weights.y+triangleUvC*weights.z;
      `)
      .replace('(vDepth - nearMeters)', '(exactDepth - nearMeters)')
      .replace('vec3(vUv, vReceiver)', 'vec3(exactUv, vReceiver)')
      .replace('encode16(vUv.x)', 'encode16(exactUv.x)')
      .replace('encode16(vUv.y)', 'encode16(exactUv.y)');
  }

  render(renderer,camera,pass='rgb') {
    const size=renderer.getDrawingBufferSize(new THREE.Vector2()), projection=camera.projectionMatrix.elements;
    this.dataMaterial.uniforms.pixelRay.value.set(2/(size.x*projection[0]),2/(size.y*projection[5]),size.x*.5*(1-projection[8]),size.y*.5*(1-projection[9]));
    this.memoryHooks ??= new WeakMap();
    let memoryCompileNeeded = false;
    for (const {material} of this.batches) {
      if (!material.customProgramCacheKey().includes('memory') || this.memoryHooks.get(material)?.compile === material.onBeforeCompile) continue;
      const compile = material.onBeforeCompile, cacheKey = material.customProgramCacheKey;
      const generation = (this.memoryHooks.get(material)?.generation ?? 0) + 1;
      const wrapped = shader => { compile(shader); analyticMemory(shader,this.dataMaterial.uniforms.pixelRay); this.memoryModeUniform = shader.uniforms.memoryMode; };
      material.onBeforeCompile = wrapped;
      material.customProgramCacheKey = () => cacheKey.call(material) + '-analytic-triangle-v1-' + generation;
      material.needsUpdate = true;
      this.memoryHooks.set(material,{compile:wrapped,generation});
      memoryCompileNeeded = true;
    }
    if (memoryCompileNeeded) renderer.compile(this.scene,camera);
    const background = this.scene.background;
    if (pass === 'rgb' && this.memoryModeUniform?.value === 3) this.scene.background = new THREE.Color(0);
    try { return super.render(renderer,camera,pass); }
    finally { this.scene.background = background; }
  }

  rebuild(theme) {
    const world = this.world;
    // Reuse the existing renderer for ordinary boxes and terrain. Profiled
    // windows and long boxes have separate geometry batches, with the same
    // six surface IDs and globally continuous 0..1 UVs on each original part.
    this.world = {...world, parts: world.parts.filter(part => !needsCustomGeometry(part))};
    try { super.rebuild(theme); } finally { this.world = world; }
    const groups = new Map();
    for (const part of world.parts.filter(needsCustomGeometry)) {
      if (part.windowProfile && part.shape) throw new Error('A part cannot be both a body shape and a window profile');
      const materialKey = theme === 'white' && !part.signalState ? 'white' : part.material;
      const segments = part.windowProfile || part.shape ? [1, 1, 1] : boxSegments(part);
      const key = JSON.stringify([materialKey, part.windowProfile ?? null, part.shape ?? null, segments, Boolean(part.signalState)]);
      if (!groups.has(key)) groups.set(key, {materialKey, profile: part.windowProfile, shape: part.shape, segments, parts: []});
      groups.get(key).parts.push(part);
    }
    for (const {materialKey, profile, shape, segments, parts} of groups.values()) {
      const geometry = shape ? bodyGeometry(shape) : profile ? windowGeometry(profile) : tagBoxFaces(new THREE.BoxGeometry(1, 1, 1, ...segments));
      geometry.setAttribute('entityCode', new THREE.InstancedBufferAttribute(Float32Array.from(parts.map(part => part.entityId)), 1));
      geometry.setAttribute('surfaceCode', new THREE.InstancedBufferAttribute(Float32Array.from(parts.map(part => part.surfaceBase)), 1));
      geometry.setAttribute('receiver', new THREE.InstancedBufferAttribute(Float32Array.from(parts.map(part => Number(part.projectable))), 1));
      const color = materialKey === 'white' ? world.rules.style.whiteAlbedo : world.rules.materials[materialKey].color;
      const material = new THREE.MeshStandardMaterial({
        color,
        roughness: world.rules.style.roughness, metalness: 0,
        emissive: parts[0].signalState ? color : 0x000000,
        emissiveIntensity: parts[0].signalState ? 0.6 : 0,
      });
      const mesh = new THREE.InstancedMesh(geometry, material, parts.length);
      mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
      mesh.frustumCulled = false; mesh.castShadow = !parts[0].signalState; mesh.receiveShadow = true;
      mesh.userData.parts = parts;
      this.root.add(mesh); this.batches.push({mesh, material, parts});
    }
    for (const batch of this.batches) {
      const geometry = triangleData(batch.mesh.geometry, Boolean(batch.parts[0].shape));
      batch.mesh.geometry = geometry;
      if (!geometry.attributes.dataNormal) geometry.setAttribute('dataNormal', geometry.attributes.normal.clone());
    }
    if (this.snapshot) this.update(this.snapshot);
  }

  update(snapshot) {
    this.snapshot = snapshot;
    const entities = new Map(snapshot.entities.map(entity => [entity.key, entity]));
    const visible = new Set(snapshot.visiblePartKeys), hidden = new Set(snapshot.hiddenEntities ?? []);
    const root = new THREE.Matrix4(), local = new THREE.Matrix4(), result = new THREE.Matrix4();
    const quaternion = new THREE.Quaternion(), position = new THREE.Vector3(), scale = new THREE.Vector3();
    const euler = new THREE.Euler();
    for (const batch of this.batches) {
      for (const [index, part] of batch.parts.entries()) {
        const entity = entities.get(part.entityKey);
        if (!entity) throw new Error(`Missing entity pose: ${part.entityKey}`);
        const rotation = entity.rotation ?? [0, entity.yaw, 0];
        if (!Array.isArray(rotation) || rotation.length !== 3 || !rotation.every(Number.isFinite)) throw new Error(`Invalid entity Euler pose: ${part.entityKey}`);
        root.compose(position.fromArray(entity.position), quaternion.setFromEuler(euler.set(...rotation, 'XYZ')), scale.set(1, 1, 1));
        const isVisible = visible.has(part.key) && !hidden.has(part.entityKey) && (!part.signalState || entity.signal === part.signalState);
        local.compose(position.fromArray(part.position), quaternion.setFromEuler(euler.set(...part.rotation, 'XYZ')), isVisible ? scale.fromArray(part.size) : scale.set(0, 0, 0));
        result.multiplyMatrices(root, local);
        batch.mesh.setMatrixAt(index, result);
      }
      batch.mesh.instanceMatrix.needsUpdate = true;
      batch.mesh.boundingSphere = null; batch.mesh.boundingBox = null;
    }
    this.root.updateMatrixWorld(true);
  }
}
