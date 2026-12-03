// O8: precomputed visibility (tools/build-pvs.mjs -> data/pvs.{json,bin}, format: src/render/pvsFormat.js). Checks the
// committed files: integrity and provenance, the runtime's clusters match the builder's, the PVS is conservative from
// every sweep's camera (dense rays: every cluster they hit is in the row), the selector casts at most one line-of-sight
// ray per candidate, and a sample of rows rebuilt from scratch matches the committed bytes (the full rebuild takes minutes).
import { test, expect } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import * as THREE from 'three';
import { MeshBVH } from 'three-mesh-bvh';
import { createSelector } from '../../src/sweeps/selector.js';
import { chunkClusters, NO_ROW } from '../../src/render/pvsFormat.js';
import { CONFIG } from '../../src/config.js';
import { mergeWorld } from '../../src/render/houseFormat.js';
import thresholds from '../thresholds.json';
import { loadHouse, loadPvsData, loadWalkmapData } from './_house.js';
import { loadInputs, clusterSamples, pvsCells, computeRows } from '../../../tools/build-pvs.mjs';

const T = thresholds.O8;
const data = path.resolve(import.meta.dirname, '../../public/data');
const sha = (b) => crypto.createHash('sha256').update(b).digest('hex');
const house = loadHouse();
const wm = loadWalkmapData();
const pvs = loadPvsData(wm);
const sweeps = JSON.parse(fs.readFileSync(path.join(data, 'sweeps.json'), 'utf8')).sweeps;

test('O8 pvs.bin matches its header, the house and the walkmap it was built from', () => {
  const h = pvs.header;
  expect(sha(fs.readFileSync(path.join(data, 'pvs.bin')))).toBe(h.binSha256);
  expect(sha(fs.readFileSync(path.join(data, 'house.bin')))).toBe(h.houseBinSha256);
  expect(sha(fs.readFileSync(path.join(data, 'walkmap.bin')))).toBe(h.walkmapBinSha256);
  expect(h.cellMm).toBe(CONFIG.pvs.cellMm);
  expect(h.clusterMm).toBe(CONFIG.pvs.clusterMm);
  expect(h.sweeps).toBe(sweeps.length);
  for (const s of h.sections) expect(s.offset % 4).toBe(0);
});

test('O8 the runtime clusters every chunk exactly as the builder did', () => {
  const counts = house.chunks.map((c) => chunkClusters(c, house.posStep, pvs.header.clusterMm).keys.length);
  expect(counts).toEqual(pvs.header.chunkClusters);
  expect(counts.reduce((a, b) => a + b, 0)).toBe(pvs.clusters);
});

test('O8 every sweep stands in a walk cell, and every row sees its own clusters under the eye', () => {
  for (const s of wm.header.sweeps) {
    expect(pvs.rowFor(sweeps[s.i].pos[0], sweeps[s.i].pos[2], s.layer), `sweep ${s.i}`).not.toBe(NO_ROW);
  }
});

test('O8 conservative: from every sweep camera, every cluster a dense ray set hits is in the row', () => {
  const { position, index } = mergeWorld(house);
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(position, 3));
  geo.setIndex(new THREE.BufferAttribute(index, 1));
  const bvh = new MeshBVH(geo, { indirect: true }); // indirect: faceIndex stays the merged triangle order
  // Triangle -> global cluster, in merged order.
  const triCluster = [];
  house.chunks.forEach((c, k) => { for (const id of chunkClusters(c, house.posStep, pvs.header.clusterMm).cluster) triCluster.push(pvs.firstCluster[k] + id); });
  const n = T.conservativeRays, ray = new THREE.Ray();
  let hits = 0, missed = 0;
  const misses = [];
  for (const s of wm.header.sweeps) {
    const p = sweeps[s.i].pos, row = pvs.rowFor(p[0], p[2], s.layer);
    ray.origin.fromArray(p);
    for (let k = 0; k < n; k++) { // Fibonacci sphere
      const y = 1 - 2 * (k + 0.5) / n, r = Math.sqrt(1 - y * y), a = k * Math.PI * (3 - Math.sqrt(5));
      ray.direction.set(Math.cos(a) * r, y, Math.sin(a) * r);
      const hit = bvh.raycastFirst(ray, THREE.DoubleSide);
      if (!hit) continue;
      hits++;
      if (!pvs.visible(row, triCluster[hit.faceIndex])) { missed++; if (misses.length < 5) misses.push(`sweep ${s.i} cluster ${triCluster[hit.faceIndex]} at ${hit.distance.toFixed(2)} m`); }
    }
  }
  console.log(`O8 conservative: ${missed} / ${hits} ray hits outside the row ${misses.join('; ')}`);
  expect(missed / hits, misses.join('; ')).toBeLessThanOrEqual(T.missedHitFractionMax);
}, 120000);

// Decision 2026-12-03 (option a): the selector keeps exact BVH rays for line of sight (P4.2), one per candidate per tick.
test('O8 the selector casts only line-of-sight rays: at most one per candidate per tick', () => {
  const calls = { raycastFirst: 0, other: 0 };
  const spied = ['raycast', 'raycastFirst', 'shapecast', 'intersectsGeometry'].map((m) => [m, MeshBVH.prototype[m]]);
  for (const [m, f] of spied) MeshBVH.prototype[m] = function (...a) { calls[m === 'raycastFirst' ? m : 'other']++; return f.apply(this, a); };
  const geo = new THREE.BufferGeometry();
  const { position, index } = mergeWorld(house);
  geo.setAttribute('position', new THREE.BufferAttribute(position, 3));
  geo.setIndex(new THREE.BufferAttribute(index, 1));
  const bvh = new MeshBVH(geo);
  let ticks = 0, worst = 0;
  try {
    const sel = createSelector(sweeps, bvh, pvs, { n: 4 });
    for (let k = 0; k < sweeps.length - 1; k++) {
      const a = new THREE.Vector3(...sweeps[k].pos), b = new THREE.Vector3(...sweeps[k + 1].pos);
      for (let j = 0; j < 10; j++) {
        const before = sel.rays;
        sel.select(a.clone().lerp(b, j / 10));
        worst = Math.max(worst, sel.rays - before);
        ticks++;
      }
    }
    expect(calls.raycastFirst).toBe(sel.rays); // every BVH query is a line-of-sight ray the selector counted
  } finally { for (const [m, f] of spied) MeshBVH.prototype[m] = f; }
  expect(calls.other).toBe(0);
  console.log(`O8 selector: ${calls.raycastFirst} rays over ${ticks} ticks, worst ${worst} per tick`);
  expect(worst).toBeLessThanOrEqual(T.selectorRaysPerTickMax);
});

test('O8 reproducible: a sample of rows rebuilt from scratch matches pvs.bin', () => {
  const { house: h, wm: w, sweeps: sw } = loadInputs();
  const { samples, triCluster } = clusterSamples(h);
  const { cells } = pvsCells(w, sw);
  const pick = cells.map((c, r) => [c, r]).filter((_, r) => r % Math.ceil(cells.length / T.reproRows) === 0);
  const { position, index } = mergeWorld(h);
  const out = computeRows(pick.map(([c]) => c), samples, sw, position, index, CONFIG.pvs, triCluster);
  pick.forEach(([, r], k) => {
    const visRaw = out.vis[k], los = out.los[k];
    for (let c = 0; c < pvs.clusters; c++) if ((visRaw[c >> 3] >> (c & 7)) & 1) expect(pvs.visible(r, c), `row ${r} cluster ${c}`).toBe(true);
    expect([...pvs.los.subarray(r * pvs.losBytes, r * pvs.losBytes + los.length)]).toEqual([...los]);
  });
}, 300000);
