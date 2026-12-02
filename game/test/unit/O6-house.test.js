// O6: the pre-chunked, quantized house mesh (house.json + house.bin, format in src/render/houseFormat.js).
// (Replaces P4.5's runtime-chunking test: the chunks are built offline now. tools/test/P1.1-dam.test.mjs checks that they
// hold exactly the DAM's triangles.)
import { test, expect } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import * as THREE from 'three';
import { CONFIG } from '../../src/config.js';
import { buildHouseMeshes } from '../../src/render/house.js';
import thresholds from '../thresholds.json';
import { loadHouse } from './_house.js';

const T = thresholds.O6;
const data = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../public/data');
const manifest = JSON.parse(fs.readFileSync(path.join(data, 'house.json'), 'utf8'));
const house = loadHouse();

test('O6 house.bin is small: quantized, no normals', () => {
  const bytes = fs.statSync(path.join(data, 'house.bin')).size;
  console.log(`O6 house.bin ${bytes} bytes, ${manifest.vertices} vertices, ${manifest.triangles} triangles, ${house.chunks.length} chunks`);
  expect(bytes).toBeLessThanOrEqual(T.houseBinBytesMax);
  expect(Object.keys(manifest.sections)).toEqual(['position', 'uv', 'index']);
});

test('O6 chunks were built with the current CONFIG.render and are big enough to be worth a draw call', () => {
  expect(manifest.chunking.cellM).toBe(CONFIG.render.chunkM);
  expect(manifest.chunking.minTris).toBe(CONFIG.render.chunkMinTris);
  expect(house.chunks.length).toBeLessThanOrEqual(T.chunksMax);
  for (const floor of new Set(house.chunks.map((c) => c.floor))) {
    const on = house.chunks.filter((c) => c.floor === floor);
    if (on.length > 1) for (const c of on) expect(c.triangles, c.key).toBeGreaterThanOrEqual(CONFIG.render.chunkMinTris);
  }
  expect(house.chunks.map((c) => c.key)).toEqual(house.chunks.map((c) => c.key).sort()); // deterministic order
});

test('O6 every chunk is a valid uint16-indexed mesh with one atlas layer per triangle', () => {
  let tris = 0;
  for (const c of house.chunks) {
    tris += c.triangles;
    expect(c.vertexCount).toBeLessThanOrEqual(65536);
    for (const i of c.index) expect(i).toBeLessThan(c.vertexCount);
    for (const l of c.layer) expect(l).toBeLessThan(house.layers.length);
    for (let t = 0; t < c.index.length; t += 3) {
      const l = c.layer[c.index[t]];
      if (c.layer[c.index[t + 1]] !== l || c.layer[c.index[t + 2]] !== l) throw new Error(`chunk ${c.key}: triangle ${t / 3} spans layers`);
    }
  }
  expect(tris).toBe(manifest.triangles);
  const P = thresholds['P1.1'].triangles;
  expect(tris).toBeGreaterThanOrEqual(P.min);
  expect(tris).toBeLessThanOrEqual(P.max);
});

test('O6 runtime meshes: one shared material, bounds contain every vertex in world space', () => {
  const material = new THREE.MeshBasicMaterial();
  const meshes = buildHouseMeshes(house, material);
  expect(meshes).toHaveLength(house.chunks.length);
  const v = new THREE.Vector3(), s = new THREE.Sphere();
  meshes.forEach((m, k) => {
    expect(m.material).toBe(material);
    m.updateMatrixWorld(true);
    s.copy(m.geometry.boundingSphere).applyMatrix4(m.matrixWorld);
    const a = m.geometry.attributes.position, c = house.chunks[k];
    for (let i = 0; i < a.count; i += 7) {
      v.fromBufferAttribute(a, i).applyMatrix4(m.matrixWorld);
      expect(s.distanceToPoint(v)).toBeLessThanOrEqual(1e-4);
      // The GPU's dequantization (modelMatrix) gives the stored grid position exactly.
      expect(v.x).toBeCloseTo((c.origin[0] + c.position[3 * i]) * house.posStep, 9);
    }
  });
});
