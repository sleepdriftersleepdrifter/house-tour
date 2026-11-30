// P1.2: mesh and sweep poses share one coordinate frame. Conversion only via tools/lib/coords.mjs.
import { test, expect } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import * as THREE from 'three';
import { MeshBVH } from 'three-mesh-bvh';
import { mpToThreePos } from '../../../tools/lib/coords.mjs';
import thresholds from '../thresholds.json';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../..');
const T = thresholds['P1.2'];

const gltf = JSON.parse(fs.readFileSync(path.join(root, 'game/public/data/house.gltf'), 'utf8'));
const bin = fs.readFileSync(path.join(root, 'game/public/data', gltf.buffers[0].uri));
const ab = bin.buffer.slice(bin.byteOffset, bin.byteOffset + bin.byteLength);
const view = (i) => {
  const a = gltf.accessors[i], bv = gltf.bufferViews[a.bufferView];
  const off = (bv.byteOffset || 0) + (a.byteOffset || 0);
  const n = a.count * (a.type === 'VEC3' ? 3 : 1);
  return a.componentType === 5126 ? new Float32Array(ab, off, n) : new Uint32Array(ab, off, n);
};
const prims = gltf.meshes[0].primitives;
const pos = view(prims[0].attributes.POSITION);
const idxParts = prims.map((p) => view(p.indices));
const index = new Uint32Array(idxParts.reduce((s, a) => s + a.length, 0));
let o = 0;
for (const a of idxParts) { index.set(a, o); o += a.length; }
const geo = new THREE.BufferGeometry();
geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
geo.setIndex(new THREE.BufferAttribute(index, 1));
geo.computeBoundingBox();
const bvh = new MeshBVH(geo);
const box = geo.boundingBox;

const raw = JSON.parse(fs.readFileSync(path.join(root, 'my.matterport.com/api/v2/models/BGMifUnvLxQ/sweeps'), 'utf8'));
const sweeps = raw
  .filter((s) => s.alignment_type === 'aligned')
  .map((s) => ({
    p: new THREE.Vector3(...mpToThreePos([s.position.x, s.position.y, s.position.z])),
    f: new THREE.Vector3(...mpToThreePos([s.floor_position.x, s.floor_position.y, s.floor_position.z])),
  }));

const ray = new THREE.Ray();
const cast = (origin, dir) => {
  ray.origin.copy(origin); ray.direction.copy(dir);
  return bvh.raycastFirst(ray, THREE.DoubleSide);
};

test('P1.2 aligned sweep count', () => expect(sweeps.length).toBe(T.sweeps));

test('P1.2 every aligned sweep lies inside the mesh bounding box', () => {
  const outside = sweeps.filter((s) => !box.containsPoint(s.p));
  expect(outside.length).toBe(0);
});

test('P1.2 downward ray hits the floor within tolerance of floor_position', () => {
  let ok = 0;
  const down = new THREE.Vector3(0, -1, 0);
  const errs = [];
  for (const s of sweeps) {
    const h = cast(s.p, down);
    if (h) { const e = Math.abs(h.point.y - s.f.y); errs.push(e); if (e <= T.floorTolM) ok++; }
  }
  const frac = ok / sweeps.length;
  errs.sort((a, b) => a - b);
  console.log(`P1.2 floor: ${ok}/${sweeps.length} within ${T.floorTolM} m, median err ${errs[errs.length >> 1]?.toFixed(3)}`);
  expect(frac).toBeGreaterThanOrEqual(T.floorFracMin);
});

test('P1.2 26-direction rays hit within range', () => {
  const dirs = [];
  for (let x = -1; x <= 1; x++) for (let y = -1; y <= 1; y++) for (let z = -1; z <= 1; z++)
    if (x || y || z) dirs.push(new THREE.Vector3(x, y, z).normalize());
  expect(dirs.length).toBe(26);
  let hit = 0, total = 0;
  for (const s of sweeps) for (const d of dirs) {
    total++;
    const h = cast(s.p, d);
    if (h && h.distance <= T.rayRangeM) hit++;
  }
  console.log(`P1.2 rays: ${hit}/${total} (${(100 * hit / total).toFixed(2)}%)`);
  expect(hit / total).toBeGreaterThanOrEqual(T.rayFracMin);
});
