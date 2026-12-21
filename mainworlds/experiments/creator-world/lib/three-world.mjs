import * as THREE from 'three';
import {heightfieldTriangles} from './terrain.mjs';

function fieldGeometry(field) {
  const positions = [], normals = [], uvs = [];
  for (const triangle of heightfieldTriangles(field)) {
    const [a, b, c] = triangle.map(point => new THREE.Vector3().fromArray(point));
    const normal = b.clone().sub(a).cross(c.clone().sub(a)).normalize().toArray();
    for (const point of triangle) {
      positions.push(...point); normals.push(...normal);
      uvs.push(point[0] / field.width + 0.5, 0.5 - point[2] / field.depth);
    }
  }
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geometry.setAttribute('normal', new THREE.Float32BufferAttribute(normals, 3));
  geometry.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  return geometry;
}

const vertex = `
attribute float entityCode;
attribute float surfaceCode;
attribute float receiver;
attribute float faceIndex;
flat varying float vEntity;
flat varying float vSurface;
flat varying float vReceiver;
varying float vDepth;
varying vec2 vUv;
varying vec3 vNormal;
void main() {
  mat4 local = mat4(1.0);
  #ifdef USE_INSTANCING
    local = instanceMatrix;
  #endif
  vec4 world = modelMatrix * local * vec4(position, 1.0);
  vec4 view = viewMatrix * world;
  vEntity = entityCode;
  vSurface = surfaceCode + faceIndex;
  vReceiver = receiver;
  vDepth = -view.z;
  vUv = uv;
  // Boxes have axis-aligned face normals; positive instance scales preserve their directions.
  vNormal = normalize(mat3(modelMatrix) * mat3(local) * normal);
  gl_Position = projectionMatrix * view;
}`;

const fragment = `
uniform int pass;
uniform float nearMeters;
uniform float farMeters;
flat varying float vEntity;
flat varying float vSurface;
flat varying float vReceiver;
varying float vDepth;
varying vec2 vUv;
varying vec3 vNormal;
vec3 encode24(float value) {
  float r = floor(value / 65536.0);
  float g = floor(mod(value, 65536.0) / 256.0);
  float b = mod(value, 256.0);
  return vec3(r, g, b) / 255.0;
}
vec3 encode16(float value) {
  float packedValue = floor(clamp(value, 0.0, 1.0) * 65535.0 + 0.5);
  return vec3(floor(packedValue / 256.0) / 255.0, mod(packedValue, 256.0) / 255.0, vReceiver);
}
void main() {
  vec3 color;
  if (pass == 0) color = encode16((vDepth - nearMeters) / (farMeters - nearMeters));
  else if (pass == 1) color = encode24(vEntity);
  else if (pass == 2) color = encode24(vSurface);
  else if (pass == 3) color = vec3(vUv, vReceiver);
  else if (pass == 4) color = normalize(vNormal) * 0.5 + 0.5;
  else if (pass == 5) color = encode16(vUv.x);
  else color = encode16(vUv.y);
  gl_FragColor = vec4(color, 1.0);
}`;

export class ThreeWorld {
  constructor(world, scene) {
    this.world = world;
    this.scene = scene;
    this.batches = [];
    this.theme = 'white';
    this.dataMaterial = new THREE.ShaderMaterial({
      uniforms: {pass: {value: 0}, nearMeters: {value: world.rules.capture.near}, farMeters: {value: world.rules.capture.far}},
      vertexShader: vertex, fragmentShader: fragment, toneMapped: false,
    });
    this.root = new THREE.Group();
    scene.add(this.root);
    this.rebuild('white');
  }

  rebuild(theme) {
    if (!this.world.rules.style.allowed.includes(theme)) throw new Error('Unknown material theme');
    this.theme = theme;
    for (const batch of this.batches) { batch.mesh.geometry.dispose(); batch.material.dispose(); this.root.remove(batch.mesh); }
    this.batches = [];
    const groups = new Map();
    for (const part of this.world.parts) {
      const materialKey = theme === 'white' && !part.signalState ? 'white' : part.material;
      const key = part.heightfield ? `${materialKey}:${part.key}` : materialKey;
      if (!groups.has(key)) groups.set(key, {materialKey, parts: []});
      groups.get(key).parts.push(part);
    }
    for (const {materialKey: key, parts} of groups.values()) {
      const field = parts[0].heightfield;
      const geometry = field ? fieldGeometry(field) : new THREE.BoxGeometry(1, 1, 1);
      const faces = new Float32Array(geometry.attributes.position.count);
      if (field) faces.fill(2);
      else for (let face = 0; face < 6; face++) faces.fill(face, face * 4, face * 4 + 4);
      geometry.setAttribute('faceIndex', new THREE.BufferAttribute(faces, 1));
      geometry.setAttribute('entityCode', new THREE.InstancedBufferAttribute(Float32Array.from(parts.map(part => part.entityId)), 1));
      geometry.setAttribute('surfaceCode', new THREE.InstancedBufferAttribute(Float32Array.from(parts.map(part => part.surfaceBase)), 1));
      geometry.setAttribute('receiver', new THREE.InstancedBufferAttribute(Float32Array.from(parts.map(part => Number(part.projectable))), 1));
      const color = key === 'white' ? this.world.rules.style.whiteAlbedo : this.world.rules.materials[key].color;
      const material = new THREE.MeshStandardMaterial({
        color, roughness: this.world.rules.style.roughness, metalness: 0,
        emissive: parts[0].signalState ? color : 0x000000,
        emissiveIntensity: parts[0].signalState ? 0.6 : 0,
      });
      const mesh = new THREE.InstancedMesh(geometry, material, parts.length);
      mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
      mesh.frustumCulled = false;
      mesh.castShadow = !parts[0].signalState;
      mesh.receiveShadow = true;
      mesh.userData.parts = parts;
      this.root.add(mesh);
      this.batches.push({mesh, material, parts});
    }
    if (this.snapshot) this.update(this.snapshot);
  }

  update(snapshot) {
    this.snapshot = snapshot;
    const entities = new Map(snapshot.entities.map(entity => [entity.key, entity]));
    const visible = new Set(snapshot.visiblePartKeys);
    const hidden = new Set(snapshot.hiddenEntities ?? []);
    const root = new THREE.Matrix4(), local = new THREE.Matrix4(), result = new THREE.Matrix4();
    const quaternion = new THREE.Quaternion(), position = new THREE.Vector3(), scale = new THREE.Vector3();
    const euler = new THREE.Euler();
    for (const batch of this.batches) {
      for (const [index, part] of batch.parts.entries()) {
        const entity = entities.get(part.entityKey);
        root.compose(position.fromArray(entity.position), quaternion.setFromEuler(euler.set(0, entity.yaw, 0)), scale.set(1, 1, 1));
        const isVisible = visible.has(part.key) && !hidden.has(part.entityKey) && (!part.signalState || entity.signal === part.signalState);
        local.compose(position.fromArray(part.position), quaternion.setFromEuler(euler.fromArray(part.rotation)), isVisible ? scale.fromArray(part.size) : scale.set(0, 0, 0));
        result.multiplyMatrices(root, local);
        batch.mesh.setMatrixAt(index, result);
      }
      batch.mesh.instanceMatrix.needsUpdate = true;
      batch.mesh.boundingSphere = null;
      batch.mesh.boundingBox = null;
    }
    this.root.updateMatrixWorld(true);
  }

  render(renderer, camera, pass = 'rgb') {
    const passes = ['depth', 'entity', 'surface', 'uv', 'normal', 'uv-u', 'uv-v'];
    if (pass !== 'rgb' && !passes.includes(pass)) throw new Error(`Unknown capture pass ${pass}`);
    const background = this.scene.background;
    const fog = this.scene.fog;
    const shadowEnabled = renderer.shadowMap.enabled;
    try {
      if (pass !== 'rgb') {
        this.dataMaterial.uniforms.pass.value = passes.indexOf(pass);
        this.scene.background = new THREE.Color(0);
        this.scene.fog = null;
        renderer.shadowMap.enabled = false;
        this.batches.forEach(batch => { batch.mesh.material = this.dataMaterial; });
      }
      // This Three.js version caches instance uploads by renderer frame. A
      // shadow pass updates that cache after the frame counter advances, so
      // the first subsequent render without shadows can reuse old transforms.
      // Settle that transition at the SAME time and pose before exporting it.
      const settleInstances = this.lastRenderHadShadows && !renderer.shadowMap.enabled;
      this.lastRenderHadShadows = renderer.shadowMap.enabled;
      renderer.render(this.scene, camera);
      if (settleInstances) renderer.render(this.scene, camera);
    } finally {
      this.scene.background = background;
      this.scene.fog = fog;
      renderer.shadowMap.enabled = shadowEnabled;
      this.batches.forEach(batch => { batch.mesh.material = batch.material; });
    }
  }

  pick(raycaster) {
    const hit = raycaster.intersectObjects(this.batches.map(batch => batch.mesh), false)[0];
    return hit ? hit.object.userData.parts[hit.instanceId] : null;
  }
}
