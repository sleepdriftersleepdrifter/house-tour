// O8: precomputed visibility. Per 1 m walk cell (walkmap layers): which house clusters are visible, and which sweeps have a
// clear line of sight. Format: game/src/render/pvsFormat.js. usage: node build-pvs.mjs [--out ../game/public/data]
//
// Method (all fixed-order, integer-keyed; workers only split the rows, the result is assembled in row order, so a rerun
// is byte-identical whatever the worker count):
// 1. Walk cells: the connected walkable parts of each 1 m square per layer (pvsFormat.squareLabels). Visibility eye points:
//    the cell's centre-most walkable walkmap cell and its extremes along ±x±z at floor height + CONFIG.pvs.eyeHeights[0],
//    the centre-most one also at the other eye heights, plus the camera of every sweep standing in it (walkmap.json
//    sweeps[]). Line-of-sight eye points: those plus every walkmap cell of the cell on a losGridMm grid.
// 2. Cluster samples: the centroids of the cluster's `samplesPerCluster` largest triangles, then as many more spread evenly
//    (in index order) over the rest.
// 3. Visible: some ray eye → sample is clear of the BVH up to rayEpsM short of the sample, or a forward ray (forwardRays
//    directions on a Fibonacci sphere from every line-of-sight eye point) hits the cluster first. Then each row's set is OR-ed
//    with the rows of the walk cells it touches (dilation by one cell: covers sampling gaps and the eye crossing a border).
// 4. Candidates: sweep s is a candidate of a cell if the ray from the sweep's camera to some line-of-sight eye point is
//    clear up to selection.losEpsM short of it (the selector's old runtime test).
// 5. Horizon: per sweep, bin and elevation band, the nearest BVH hit over subAz × (band width / subElDeg) sub-rays spread
//    evenly across the bin and band (minimum, so the table is conservative), encoded by pvsFormat.encodeDistance.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { Worker, isMainThread, parentPort, workerData } from 'node:worker_threads';
import * as THREE from '../game/node_modules/three/build/three.module.js';
import { MeshBVH } from '../game/node_modules/three-mesh-bvh/src/index.js';
import { CONFIG } from '../game/src/config.js';
import { decodeHouse, mergeWorld } from '../game/src/render/houseFormat.js';
import { chunkClusters, squareLabels, encodeDistance, PVS_FORMAT, PVS_VERSION, NO_ROW } from '../game/src/render/pvsFormat.js';
import { parseWalkmap } from '../game/src/player/walkmap.js';
import { DATA_DIR } from './build-walkmap.mjs';

const here = path.dirname(fileURLToPath(import.meta.url));
const sha = (b) => crypto.createHash('sha256').update(b).digest('hex');
const align4 = (n) => (n + 3) & ~3;

export function loadInputs(dataDir = DATA_DIR) {
  const houseJson = JSON.parse(fs.readFileSync(path.join(dataDir, 'house.json'), 'utf8'));
  const houseBin = fs.readFileSync(path.join(dataDir, houseJson.bin));
  const house = decodeHouse(houseJson, houseBin);
  const wmJson = fs.readFileSync(path.join(dataDir, 'walkmap.json'), 'utf8');
  const wmBin = fs.readFileSync(path.join(dataDir, 'walkmap.bin'));
  const sweeps = JSON.parse(fs.readFileSync(path.join(dataDir, 'sweeps.json'), 'utf8')).sweeps;
  return { house, houseBin, wm: parseWalkmap(wmJson, wmBin), wmBin, sweeps };
}

/** Cluster ids per chunk, and each cluster's sample points (world, Float64Array xyz...). */
export function clusterSamples(house, cfg = CONFIG.pvs) {
  const counts = [], samples = [], triCluster = [];
  for (const c of house.chunks) {
    const { cluster, keys } = chunkClusters(c, house.posStep, cfg.clusterMm);
    const first = samples.length;
    for (const id of cluster) triCluster.push(first + id);
    counts.push(keys.length);
    const tris = keys.map(() => []);
    const P = (v, k) => (c.origin[k] + c.position[3 * v + k]) * house.posStep;
    for (let t = 0; t < c.triangles; t++) {
      const a = c.index[3 * t], b = c.index[3 * t + 1], d = c.index[3 * t + 2];
      const ab = [0, 1, 2].map((k) => P(b, k) - P(a, k)), ad = [0, 1, 2].map((k) => P(d, k) - P(a, k));
      const area = Math.hypot(ab[1] * ad[2] - ab[2] * ad[1], ab[2] * ad[0] - ab[0] * ad[2], ab[0] * ad[1] - ab[1] * ad[0]);
      tris[cluster[t]].push({ t, area, c: [0, 1, 2].map((k) => (P(a, k) + P(b, k) + P(d, k)) / 3) });
    }
    for (const list of tris) {
      const K = cfg.samplesPerCluster;
      const big = [...list].sort((x, y) => y.area - x.area || x.t - y.t).slice(0, K);
      const taken = new Set(big.map((x) => x.t));
      const rest = list.filter((x) => !taken.has(x.t));
      const spread = [];
      for (let k = 0; k < K && rest.length; k++) spread.push(rest[Math.floor((k + 0.5) * rest.length / K)]);
      const pts = [...big, ...new Set(spread)];
      samples.push(Float64Array.from(pts.flatMap((x) => x.c)));
    }
  }
  return { counts, samples, triCluster: Uint16Array.from(triCluster) };
}

/**
 * The walk cells in row order (layer, cz, cx, component): [{ l, cx, cz, k, eyes, losEyes (Float64Array xyz...) }],
 * the grid size, each square's first row (index) and the touching pairs [rowA, rowB] (for the dilation).
 */
export function pvsCells(wm, sweeps, cfg = CONFIG.pvs) {
  const { header } = wm;
  const r = cfg.cellMm / header.cellMm, g = cfg.losGridMm / header.cellMm;
  if (!Number.isInteger(r) || !Number.isInteger(g)) throw new Error('pvs: cellMm and losGridMm must be multiples of the walkmap cell');
  const nx = Math.ceil(wm.nx / r), nz = Math.ceil(wm.nz / r), L = header.layers;
  const cells = [], index = new Uint16Array(L * nx * nz).fill(NO_ROW);
  const rowOf = new Int32Array(L * wm.nx * wm.nz).fill(-1); // walkmap cell -> row
  const sweepAt = new Map(); // "l,ix,iz" -> camera position
  for (const s of header.sweeps) sweepAt.set(`${s.layer},${s.ix},${s.iz}`, sweeps[s.i].pos);
  const world = (ix, iz, hm, y) => [wm.x0 + (ix + 0.5) * wm.cellM, hm / 1000 + y, wm.z0 + (iz + 0.5) * wm.cellM];
  for (let l = 0; l < L; l++) {
    const h = wm.layers[l].h;
    for (let cz = 0; cz < nz; cz++) for (let cx = 0; cx < nx; cx++) {
      const { labels, count } = squareLabels(wm, l, cx, cz, r);
      if (!count) continue;
      if (cells.length + count >= NO_ROW) throw new Error('pvs: too many cells');
      index[l * nx * nz + cz * nx + cx] = cells.length;
      const parts = Array.from({ length: count }, () => []);
      for (let j = 0; j < r; j++) for (let i = 0; i < r; i++) {
        const k = labels[j * r + i];
        if (k < 0) continue;
        const ix = cx * r + i, iz = cz * r + j;
        parts[k].push([ix, iz, h[iz * wm.nx + ix]]);
        rowOf[l * wm.nx * wm.nz + iz * wm.nx + ix] = cells.length + k;
      }
      parts.forEach((pts, k) => {
        const mx = pts.reduce((a, p) => a + p[0], 0) / pts.length, mz = pts.reduce((a, p) => a + p[1], 0) / pts.length;
        const pick = (score) => pts.reduce((best, p) => (score(p) < score(best) ? p : best));
        const centre = pick((p) => (p[0] - mx) ** 2 + (p[1] - mz) ** 2);
        const ext = [pick((p) => p[0] + p[1]), pick((p) => -p[0] - p[1]), pick((p) => p[0] - p[1]), pick((p) => p[1] - p[0])];
        const eyes = [];
        for (const p of new Set([centre, ...ext])) eyes.push(...world(p[0], p[1], p[2], cfg.eyeHeights[0]));
        for (const y of cfg.eyeHeights.slice(1)) eyes.push(...world(centre[0], centre[1], centre[2], y));
        for (const p of pts) { const s = sweepAt.get(`${l},${p[0]},${p[1]}`); if (s) eyes.push(...s); }
        const losEyes = [...eyes];
        for (const p of pts) if (p[0] % g === g >> 1 && p[1] % g === g >> 1) losEyes.push(...world(p[0], p[1], p[2], cfg.eyeHeights[0]));
        cells.push({ l, cx, cz, k, eyes: Float64Array.from(eyes), losEyes: Float64Array.from(losEyes) });
      });
    }
  }
  // Touching walk cells: walkable 4-neighbours on one layer within the walkmap step, in different rows.
  const step = header.params.stepMm, W = wm.flags.WALKABLE, pairs = new Set();
  for (let l = 0; l < L; l++) {
    const { h, f } = wm.layers[l];
    for (let iz = 0; iz < wm.nz; iz++) for (let ix = 0; ix < wm.nx; ix++) {
      const c = iz * wm.nx + ix;
      if (!(f[c] & W)) continue;
      for (const n of [ix + 1 < wm.nx ? c + 1 : -1, iz + 1 < wm.nz ? c + wm.nx : -1]) {
        if (n < 0 || !(f[n] & W) || Math.abs(h[n] - h[c]) > step) continue;
        const a = rowOf[l * wm.nx * wm.nz + c], b = rowOf[l * wm.nx * wm.nz + n];
        if (a !== b) pairs.add(a < b ? a * 65536 + b : b * 65536 + a);
      }
    }
  }
  const touching = [...pairs].sort((a, b) => a - b).map((p) => [Math.floor(p / 65536), p % 65536]);
  return { nx, nz, cells, index, touching };
}

/** Visibility rows for the given cells: { vis: Uint8Array[] (undilated), los: Uint8Array[] }. */
export function computeRows(cells, horizonSweeps, samples, sweeps, positions, index, cfg, triCluster) {
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(positions, 3));
  geo.setIndex(new THREE.BufferAttribute(index, 1));
  const bvh = new MeshBVH(geo, { indirect: true }); // indirect: faceIndex stays the merged triangle order (triCluster)
  const ray = new THREE.Ray();
  const clear = (ox, oy, oz, tx, ty, tz, eps) => {
    const dx = tx - ox, dy = ty - oy, dz = tz - oz, d = Math.hypot(dx, dy, dz);
    if (d <= eps) return true;
    ray.origin.set(ox, oy, oz);
    ray.direction.set(dx / d, dy / d, dz / d);
    return !bvh.raycastFirst(ray, THREE.DoubleSide, 0, d - eps);
  };
  const C = samples.length, S = sweeps.length;
  const vis = [], los = [];
  for (const { eyes, losEyes } of cells) {
    const v = new Uint8Array((C + 7) >> 3), s = new Uint8Array((S + 7) >> 3);
    const E = eyes.length / 3;
    for (let c = 0; c < C; c++) {
      const p = samples[c];
      let hit = false;
      for (let k = 0; k < p.length && !hit; k += 3) {
        for (let e = 0; e < E && !hit; e++) hit = clear(eyes[3 * e], eyes[3 * e + 1], eyes[3 * e + 2], p[k], p[k + 1], p[k + 2], cfg.rayEpsM);
      }
      if (hit) v[c >> 3] |= 1 << (c & 7);
    }
    // Forward rays: a Fibonacci sphere from every line-of-sight eye point; every cluster they hit is visible.
    const F = cfg.forwardRays;
    for (let e = 0; e < losEyes.length; e += 3) {
      ray.origin.set(losEyes[e], losEyes[e + 1], losEyes[e + 2]);
      for (let k = 0; k < F; k++) {
        const y = 1 - 2 * (k + 0.5) / F, r = Math.sqrt(1 - y * y), a = k * Math.PI * (3 - Math.sqrt(5));
        ray.direction.set(Math.cos(a) * r, y, Math.sin(a) * r);
        const h = bvh.raycastFirst(ray, THREE.DoubleSide);
        if (h) { const c = triCluster[h.faceIndex]; v[c >> 3] |= 1 << (c & 7); }
      }
    }
    for (let i = 0; i < S; i++) {
      const [sx, sy, sz] = sweeps[i].pos;
      let ok = false;
      for (let e = 0; e < losEyes.length && !ok; e += 3) ok = clear(sx, sy, sz, losEyes[e], losEyes[e + 1], losEyes[e + 2], CONFIG.selection.losEpsM);
      if (ok) s[i >> 3] |= 1 << (i & 7);
    }
    vis.push(v); los.push(s);
  }
  const H = cfg.horizon, bands = H.elEdgesDeg.length - 1, hor = [];
  for (const i of horizonSweeps) {
    const t = new Uint8Array(bands * H.bins);
    ray.origin.fromArray(sweeps[i].pos);
    for (let band = 0; band < bands; band++) {
      const e0 = H.elEdgesDeg[band], e1 = H.elEdgesDeg[band + 1], se = Math.max(1, Math.round((e1 - e0) / H.subElDeg));
      for (let b = 0; b < H.bins; b++) {
        let m = H.maxM;
        for (let ia = 0; ia < H.subAz; ia++) for (let ie = 0; ie < se; ie++) {
          const az = (b + (ia + 0.5) / H.subAz) * 2 * Math.PI / H.bins, el = (e0 + (e1 - e0) * (ie + 0.5) / se) * Math.PI / 180;
          ray.direction.set(Math.cos(az) * Math.cos(el), Math.sin(el), Math.sin(az) * Math.cos(el));
          const hit = bvh.raycastFirst(ray, THREE.DoubleSide, 0, m);
          if (hit && hit.distance < m) m = hit.distance;
        }
        t[band * H.bins + b] = encodeDistance(m, H);
      }
    }
    hor.push(t);
  }
  return { vis, los, hor };
}

/** Build the PVS. Returns { json, bin, header }. */
export async function buildPvs({ dataDir = DATA_DIR, cfg = CONFIG.pvs, workers = Math.min(4, os.availableParallelism?.() ?? 4) } = {}) {
  const { house, houseBin, wm, wmBin, sweeps } = loadInputs(dataDir);
  const { counts, samples, triCluster } = clusterSamples(house, cfg);
  const { nx, nz, cells, index: idx, touching } = pvsCells(wm, sweeps, cfg);
  const { position, index } = mergeWorld(house);
  const jobs = Array.from({ length: Math.max(1, workers) }, (_, w) => cells.filter((_, k) => k % workers === w));
  const parts = await Promise.all(jobs.map((job, w) => new Promise((resolve, reject) => {
    const hs = sweeps.map((_, i) => i).filter((i) => i % workers === w);
    const wk = new Worker(fileURLToPath(import.meta.url), { workerData: { pvsJob: { cells: job, horizonSweeps: hs, samples, sweeps, position, index, cfg, triCluster } } });
    wk.once('message', resolve);
    wk.once('error', reject);
  })));
  const rowsVis = new Array(cells.length), rowsLos = new Array(cells.length);
  parts.forEach((p, w) => p.vis.forEach((v, k) => { rowsVis[k * workers + w] = v; rowsLos[k * workers + w] = p.los[k]; }));
  const H = cfg.horizon, hRow = align4((H.elEdgesDeg.length - 1) * H.bins), horizon = new Uint8Array(sweeps.length * hRow);
  parts.forEach((p, w) => p.hor.forEach((t, k) => horizon.set(t, (k * workers + w) * hRow)));

  // Dilation: each row OR the rows it touches.
  const L = wm.header.layers;
  const nb = cells.map((_, r) => [r]);
  for (const [a, b] of touching) { nb[a].push(b); nb[b].push(a); }
  const C = samples.length, visBytes = align4((C + 7) >> 3), losBytes = align4((sweeps.length + 7) >> 3);
  const vis = new Uint8Array(cells.length * visBytes), los = new Uint8Array(cells.length * losBytes);
  let rawBits = 0, dilBits = 0;
  const pop = (a) => a.reduce((n, b) => { for (; b; b &= b - 1) n++; return n; }, 0);
  cells.forEach((c, r) => {
    const out = vis.subarray(r * visBytes, r * visBytes + visBytes);
    for (const rr of nb[r]) { const src = rowsVis[rr]; for (let b = 0; b < src.length; b++) out[b] |= src[b]; }
    los.set(rowsLos[r], r * losBytes);
    rawBits += pop(rowsVis[r]); dilBits += pop(out);
  });

  const sections = [];
  const blobs = [];
  let off = 0;
  for (const [name, type, data, rowBytes] of [['index', 'uint16', new Uint8Array(idx.buffer), undefined], ['vis', 'bitset', vis, visBytes], ['los', 'bitset', los, losBytes], ['horizon', 'uint8', horizon, hRow]]) {
    sections.push({ name, type, offset: off, byteLength: data.byteLength, ...(rowBytes ? { rowBytes } : {}) });
    blobs.push(data);
    const pad = align4(data.byteLength) - data.byteLength;
    if (pad) blobs.push(new Uint8Array(pad));
    off += align4(data.byteLength);
  }
  const bin = Buffer.concat(blobs.map((b) => Buffer.from(b.buffer, b.byteOffset, b.byteLength)));
  const losClear = cells.reduce((n, _, r) => n + pop(rowsLos[r]), 0);
  const header = {
    format: PVS_FORMAT, version: PVS_VERSION, generator: 'tools/build-pvs.mjs',
    frame: 'three.js Y-up metres; cell (cx,cz) on layer l covers originMm + (cx,cz)*cellMm on X/Z; index = l*nx*nz + cz*nx + cx',
    bin: 'pvs.bin', cellMm: cfg.cellMm, snapMm: cfg.snapMm, originMm: wm.header.originMm, nx, nz, layers: L,
    clusterMm: cfg.clusterMm, clusters: C, chunkClusters: counts, sweeps: sweeps.length, rows: cells.length,
    params: { samplesPerCluster: cfg.samplesPerCluster, forwardRays: cfg.forwardRays, rayEpsM: cfg.rayEpsM, eyeHeights: cfg.eyeHeights, losGridMm: cfg.losGridMm, losEpsM: CONFIG.selection.losEpsM, dilateCells: 1 },
    horizon: { bins: H.bins, elEdgesDeg: H.elEdgesDeg, subAz: H.subAz, subElDeg: H.subElDeg, minM: H.minM, maxM: H.maxM },
    sections, binBytes: bin.length, binSha256: sha(bin),
    houseBinSha256: sha(houseBin), walkmapBinSha256: sha(wmBin),
    stats: {
      squares: idx.reduce((n, v) => n + (v !== NO_ROW), 0),
      eyes: cells.reduce((n, c) => n + c.eyes.length / 3, 0),
      losEyes: cells.reduce((n, c) => n + c.losEyes.length / 3, 0),
      touching: touching.length,
      samples: samples.reduce((n, s) => n + s.length / 3, 0),
      meanVisibleRaw: +(rawBits / cells.length / C).toFixed(4),
      meanVisible: +(dilBits / cells.length / C).toFixed(4),
      meanCandidates: +(losClear / cells.length).toFixed(2),
    },
  };
  return { bin, json: JSON.stringify(header, null, 1) + '\n', header };
}

if (!isMainThread && workerData?.pvsJob) {
  const { cells, horizonSweeps, samples, sweeps, position, index, cfg, triCluster } = workerData.pvsJob;
  parentPort.postMessage(computeRows(cells, horizonSweeps, samples, sweeps, position, index, cfg, triCluster));
} else if (isMainThread && process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const args = Object.fromEntries(process.argv.slice(2).reduce((a, x, i, v) => (x.startsWith('--') ? [...a, [x.slice(2), v[i + 1]]] : a), []));
  const outDir = path.resolve(here, args.out ?? DATA_DIR);
  const t0 = Date.now();
  const { bin, json, header } = await buildPvs({ workers: args.workers ? Number(args.workers) : undefined });
  fs.writeFileSync(path.join(outDir, 'pvs.bin'), bin);
  fs.writeFileSync(path.join(outDir, 'pvs.json'), json);
  console.log(`pvs ${header.rows} cells × ${header.clusters} clusters, ${bin.length} B, built in ${((Date.now() - t0) / 1000).toFixed(1)} s`);
  console.log(JSON.stringify(header.stats));
}
