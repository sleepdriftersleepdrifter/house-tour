// Test helper: load house.gltf geometry (merged, world-space) and the aligned sweeps (three.js Y-up via coords.mjs).
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import * as THREE from 'three';
import { mpToThreePos } from '../../../tools/lib/coords.mjs';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../..');

export function loadHouseGeometry() {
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
  const parts = prims.map((p) => view(p.indices));
  const index = new Uint32Array(parts.reduce((s, a) => s + a.length, 0));
  let o = 0;
  for (const a of parts) { index.set(a, o); o += a.length; }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  geo.setIndex(new THREE.BufferAttribute(index, 1));
  return geo;
}

export function loadSweeps() {
  const raw = JSON.parse(fs.readFileSync(path.join(root, 'my.matterport.com/api/v2/models/BGMifUnvLxQ/sweeps'), 'utf8'));
  return raw.filter((s) => s.alignment_type === 'aligned').map((s) => ({
    index: s.index,
    floorIndex: s.floor_index,
    neighbors: s.neighbors,
    p: new THREE.Vector3(...mpToThreePos([s.position.x, s.position.y, s.position.z])),
    f: new THREE.Vector3(...mpToThreePos([s.floor_position.x, s.floor_position.y, s.floor_position.z])),
  }));
}
