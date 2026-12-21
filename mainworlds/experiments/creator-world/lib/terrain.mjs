// Shared triangulated heightfield contract: rendering, placement and walking sample the same grid.
const clamp = (value, low, high) => Math.max(low, Math.min(high, value));
const smooth = value => { const t = clamp(value, 0, 1); return t * t * (3 - 2 * t); };

export function createHeightfield(params) {
  const {width, depth, height, relief = 0, hillScale = 24, segments = 40} = params;
  const longest = Math.max(width, depth);
  const nx = relief ? Math.max(1, Math.round(segments * width / longest)) : 1;
  const nz = relief ? Math.max(1, Math.round(segments * depth / longest)) : 1;
  const heights = [];
  for (let iz = 0; iz <= nz; iz++) for (let ix = 0; ix <= nx; ix++) {
    const x = (ix / nx - 0.5) * width, z = (iz / nz - 0.5) * depth;
    const hill = (cx, cz, radius) => Math.exp(-((x - cx) ** 2 + (z - cz) ** 2) / radius ** 2);
    const edge = smooth(Math.min(width / 2 - Math.abs(x), depth / 2 - Math.abs(z)) / Math.min(12, width / 4, depth / 4));
    const rolling = 0.82 * hill(-width * 0.20, -depth * 0.20, hillScale * 0.85)
      + 0.66 * hill(width * 0.21, depth * 0.05, hillScale * 0.78)
      + 0.43 * hill(-width * 0.15, depth * 0.32, hillScale * 0.64)
      + 0.055 * (Math.sin(x / hillScale * 3) * Math.cos(z / hillScale * 2) + 1);
    heights.push(height + relief * edge * rolling);
  }
  return {width, depth, nx, nz, heights};
}

export function sampleHeightfield(field, x, z) {
  if (Math.abs(x) > field.width / 2 + 1e-8 || Math.abs(z) > field.depth / 2 + 1e-8) return null;
  const gx = clamp((x / field.width + 0.5) * field.nx, 0, field.nx);
  const gz = clamp((z / field.depth + 0.5) * field.nz, 0, field.nz);
  const ix = Math.min(Math.floor(gx), field.nx - 1), iz = Math.min(Math.floor(gz), field.nz - 1);
  const u = gx - ix, v = gz - iz, stride = field.nx + 1;
  const h00 = field.heights[iz * stride + ix], h10 = field.heights[iz * stride + ix + 1];
  const h01 = field.heights[(iz + 1) * stride + ix], h11 = field.heights[(iz + 1) * stride + ix + 1];
  const first = u + v <= 1;
  const height = first ? h00 + u * (h10 - h00) + v * (h01 - h00) : h11 + (1 - u) * (h01 - h11) + (1 - v) * (h10 - h11);
  const dx = (first ? h10 - h00 : h11 - h01) * field.nx / field.width;
  const dz = (first ? h01 - h00 : h11 - h10) * field.nz / field.depth;
  const length = Math.hypot(dx, 1, dz);
  return {height, normal: [-dx / length, 1 / length, -dz / length]};
}

export function sampleTerrain(terrain, x, z) {
  const dx = x - terrain.position[0], dz = z - terrain.position[2];
  const c = Math.cos(terrain.yaw), s = Math.sin(terrain.yaw);
  const result = sampleHeightfield(terrain.field, c * dx - s * dz, s * dx + c * dz);
  if (!result) return null;
  const [nx, ny, nz] = result.normal;
  return {height: terrain.position[1] + result.height, normal: [c * nx + s * nz, ny, -s * nx + c * nz]};
}

// CCW triangles with upward normals; UV covers the entire field, independent of tessellation.
export function heightfieldTriangles(field) {
  const triangles = [];
  const point = (ix, iz) => [(ix / field.nx - 0.5) * field.width, field.heights[iz * (field.nx + 1) + ix], (iz / field.nz - 0.5) * field.depth];
  for (let iz = 0; iz < field.nz; iz++) for (let ix = 0; ix < field.nx; ix++) {
    const a = point(ix, iz), b = point(ix + 1, iz), c = point(ix, iz + 1), d = point(ix + 1, iz + 1);
    triangles.push([a, c, b], [d, b, c]);
  }
  return triangles;
}
