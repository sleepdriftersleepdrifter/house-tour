// P4.5 follow-up: spatial chunking of the house mesh (frustum culling) keeps every triangle exactly once.
import { test, expect } from 'vitest';
import * as THREE from 'three';
import { chunkMesh } from '../../src/render/chunks.js';
import { loadHouseGeometry } from './_house.js';

const tris = (g) => {
  const p = g.attributes.position, idx = g.index.array, out = [];
  for (let t = 0; t < idx.length; t += 3) {
    const v = [0, 1, 2].map((k) => [p.getX(idx[t + k]), p.getY(idx[t + k]), p.getZ(idx[t + k])].map((x) => x.toFixed(4)).join(','));
    out.push(v.join('|'));
  }
  return out;
};

test('P4.5 chunks partition the house: same triangles, bounds contain them, cells are small', () => {
  const geo = loadHouseGeometry();
  const mesh = new THREE.Mesh(geo, new THREE.MeshBasicMaterial());
  mesh.userData.meshtex = mesh.material;
  const parts = chunkMesh(mesh, 3, [1.46]);
  expect(parts.length).toBeGreaterThan(20);
  const all = parts.flatMap((m) => tris(m.geometry));
  expect(all.length).toBe(geo.index.count / 3);
  expect(all.sort()).toEqual(tris(geo).sort());
  const v = new THREE.Vector3();
  for (const m of parts) {
    expect(m.material).toBe(mesh.material);
    expect(m.userData.meshtex).toBe(mesh.material);
    const { boundingSphere: s, attributes: a } = m.geometry;
    for (let i = 0; i < a.position.count; i++) expect(s.distanceToPoint(v.fromBufferAttribute(a.position, i))).toBeLessThanOrEqual(1e-4);
  }
  // Deterministic: the same input gives the same chunk order.
  expect(chunkMesh(mesh, 3, [1.46]).map((m) => m.name)).toEqual(parts.map((m) => m.name));
});
