// O3: cleaned walkmap + SDF (tools/build-walkmap.mjs -> data/walkmap.{bin,json}). Checks the committed files:
// every sweep stands on walkable floor with room for the player, cleanup never closes a raw-map route, known walls stay
// walls in the SDF, the SDF section is consistent, and the stairs join the two layers. (Reproducibility: O2 test.)
import { test, expect } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import * as THREE from 'three';
import { buildWalkmap, readWalkmap, neighbourPairs, loadShippedSweeps, FLAGS, NO_HEIGHT, DATA_DIR } from '../../../tools/build-walkmap.mjs';
import { createBVH, floorIndexAt } from '../../src/player/collision.js';
import { CONFIG } from '../../src/config.js';
import thresholds from '../thresholds.json';
import { loadHouseGeometry, loadSweeps } from './_house.js';

const T = thresholds.O3, T22 = thresholds['P2.2'];
const { header, get } = readWalkmap(fs.readFileSync(path.join(DATA_DIR, 'walkmap.json'), 'utf8'), fs.readFileSync(path.join(DATA_DIR, 'walkmap.bin')));
const { nx, nz, cellMm, originMm: [x0, z0] } = header;
const N = nx * nz, L = header.layers, stepMm = header.params.stepMm;
const lay = Array.from({ length: L }, (_, l) => ({ h: get('height', l), f: get('flags', l), sdf: get('sdf', l) }));
const rMm = Math.round(CONFIG.player.radius * 1000);
const cellAt = (x, z) => [Math.floor((Math.round(x * 1000) - x0) / cellMm), Math.floor((Math.round(z * 1000) - z0) / cellMm)];
/** Bilinear SDF (mm) at world (x, z) on layer l, between cell centres. */
function sdfAt(l, x, z) {
  const u = (x * 1000 - x0) / cellMm - 0.5, v = (z * 1000 - z0) / cellMm - 0.5;
  const i = Math.floor(u), k = Math.floor(v), fu = u - i, fv = v - k, s = lay[l].sdf, c = k * nx + i;
  return (s[c] * (1 - fu) + s[c + 1] * fu) * (1 - fv) + (s[c + nx] * (1 - fu) + s[c + nx + 1] * fu) * fv;
}
/** Components of the layered output (independent of the builder's own check): nodes (layer, cell) WALKABLE with
 *  SDF ≥ minSdf; 4-neighbour edges with |Δh| ≤ stepM; layer edges where a cell has the same height on two layers. */
function components(minSdf = -Infinity) {
  const lab = new Int32Array(N * L).fill(-1), q = new Int32Array(N * L);
  const ok = (l, c) => (lay[l].f[c] & FLAGS.WALKABLE) && lay[l].sdf[c] >= minSdf;
  let n = 0;
  for (let s = 0; s < N * L; s++) {
    if (lab[s] >= 0 || !ok(Math.floor(s / N), s % N)) continue;
    let qh = 0, qt = 0;
    lab[s] = n; q[qt++] = s;
    while (qh < qt) {
      const u = q[qh++], l = Math.floor(u / N), c = u % N, ix = c % nx, iz = (c - ix) / nx, h = lay[l].h[c];
      const nb = [];
      if (ix > 0) nb.push(u - 1); if (ix < nx - 1) nb.push(u + 1); if (iz > 0) nb.push(u - nx); if (iz < nz - 1) nb.push(u + nx);
      for (const v of nb) if (lab[v] < 0 && ok(l, v % N) && Math.abs(lay[l].h[v % N] - h) <= stepMm) { lab[v] = n; q[qt++] = v; }
      for (let m = 0; m < L; m++) { const v = m * N + c; if (lab[v] < 0 && ok(m, c) && lay[m].h[c] === h) { lab[v] = n; q[qt++] = v; } }
    }
    n++;
  }
  return lab;
}
const shipped = loadShippedSweeps();
const node = (s) => { const [ix, iz] = cellAt(s.floor[0], s.floor[2]); return floorIndexAt(s.floor[1]) * N + iz * nx + ix; };

test('O3 every aligned sweep is walkable on its layer with SDF ≥ r + margin', () => {
  const tol = Math.round(CONFIG.walk.seedTolM * 1000), need = rMm + T.sdfMarginM * 1000, bad = [];
  let minSdf = Infinity;
  for (const s of shipped) {
    const l = floorIndexAt(s.floor[1]), [ix, iz] = cellAt(s.floor[0], s.floor[2]), c = iz * nx + ix;
    const d = sdfAt(l, s.floor[0], s.floor[2]);
    minSdf = Math.min(minSdf, d);
    const ok = (lay[l].f[c] & FLAGS.WALKABLE) && Math.abs(lay[l].h[c] - s.floor[1] * 1000) <= tol && d >= need;
    if (!ok) bad.push(`${s.i} (sdf ${Math.round(d)})`);
  }
  console.log(`[O3] sweeps with SDF >= ${need} mm: ${shipped.length - bad.length}/${shipped.length}, min ${Math.round(minSdf)} mm; not: ${bad.join(', ') || 'none'}`);
  expect(shipped.length - bad.length).toBeGreaterThanOrEqual(T.sweepsSdfOkMin);
  expect(header.stats.sweepsWalkable).toBe(shipped.length - bad.length);
});

test('O3 cleanup never closes a raw-map route between same-floor neighbours < 8 m', () => {
  const { raw } = buildWalkmap(); // raw = the O2-rules map, rebuilt from the mesh
  const idx = new Map(shipped.map((s, k) => [s.i, k]));
  const lab = components(), labR = components(rMm);
  let rawConnected = 0, keptR = 0;
  const closed = [];
  for (const [a, b] of neighbourPairs(shipped)) {
    const ka = idx.get(a), kb = idx.get(b);
    if (raw.sweepComp[ka] < 0 || raw.sweepComp[ka] !== raw.sweepComp[kb]) continue;
    rawConnected++;
    const la = lab[node(shipped[ka])], lb = lab[node(shipped[kb])];
    if (la < 0 || la !== lb) closed.push(`${a}-${b}`);
    const ra = labR[node(shipped[ka])], rb = labR[node(shipped[kb])];
    if (ra >= 0 && ra === rb) keptR++;
  }
  console.log(`[O3] raw-connected pairs ${rawConnected}, closed by cleanup: ${closed.join(', ') || 'none'}; connected with SDF >= r: ${keptR}`);
  expect(rawConnected).toBeGreaterThan(400);
  expect(closed.length).toBeLessThanOrEqual(T.routesClosedMax);
  expect(keptR).toBeGreaterThanOrEqual(T.routesKeptAtRadiusMin);
}, 120000);

// Known walls, chosen exactly like P2.2 (a): scanning sweeps in index order, up to 5 that have a face-on, near-vertical
// surface at the same distance (±5 cm) at 5 heights and 3 lateral offsets, 1–4 m away over level floor.
test('O3 P2.2(a) wall check on the SDF: a walker stops 0.2–0.3 m short of a known wall', () => {
  const bvh = createBVH(loadHouseGeometry());
  const ray = new THREE.Ray();
  const walls = [];
  for (const s of loadSweeps()) {
    let best = null;
    for (let a = 0; a < 32; a++) {
      const d = new THREE.Vector3(Math.cos(a * Math.PI / 16), 0, Math.sin(a * Math.PI / 16));
      const hits = [];
      for (const lat of [0, -0.25, 0.25]) for (const hy of [1.32, 0.1, 0.3, 0.8, 1.8]) {
        ray.origin.set(s.p.x - d.z * lat, s.f.y + hy, s.p.z + d.x * lat); ray.direction.copy(d);
        hits.push(bvh.raycastFirst(ray, THREE.DoubleSide));
      }
      if (hits.some((h) => !h || Math.abs(h.face.normal.y) > 0.2 || Math.abs(h.face.normal.dot(d)) < 0.97)) continue;
      const dist = hits[0].distance;
      if (dist < 1 || dist > 4 || hits.some((h) => Math.abs(h.distance - dist) > 0.05)) continue;
      let level = true;
      for (let k = 0; k * 0.25 < dist - 0.4 && level; k++) {
        ray.origin.set(s.p.x + d.x * k * 0.25, s.f.y + 1.0, s.p.z + d.z * k * 0.25); ray.direction.set(0, -1, 0);
        const fl = bvh.raycastFirst(ray, THREE.DoubleSide);
        level = !!fl && Math.abs(fl.point.y - s.f.y) < 0.1;
      }
      if (level && (!best || dist < best.distance)) best = { d, distance: dist };
    }
    if (best) walls.push({ s, ...best });
    if (walls.length === 5) break;
  }
  expect(walls.length).toBeGreaterThanOrEqual(3);
  for (const w of walls) {
    // March from the sweep's floor point toward the wall: the walker (a circle of radius r) stops where SDF < r.
    const l = floorIndexAt(w.s.f.y);
    let stop = null;
    for (let t = 0; t <= w.distance; t += 0.01) {
      if (sdfAt(l, w.s.f.x + w.d.x * t, w.s.f.z + w.d.z * t) < rMm) { stop = t; break; }
    }
    // Literal form: some cell within wallNearM of the wall point has SDF < r.
    const px = w.s.f.x + w.d.x * w.distance, pz = w.s.f.z + w.d.z * w.distance, [ix, iz] = cellAt(px, pz);
    const R = Math.ceil((T.wallNearM * 1000) / cellMm);
    let near = false;
    for (let dz = -R; dz <= R && !near; dz++) for (let dx = -R; dx <= R && !near; dx++) {
      if ((dx * dx + dz * dz) * cellMm * cellMm > (T.wallNearM * 1000) ** 2) continue;
      near = lay[l].sdf[(iz + dz) * nx + ix + dx] < rMm;
    }
    const gap = stop === null ? null : w.distance - stop;
    console.log(`[O3] wall: sweep ${w.s.index} wall at ${w.distance.toFixed(2)} m, SDF stop ${gap === null ? 'none' : gap.toFixed(3)} m short, cell with SDF < r within ${T.wallNearM} m: ${near}`);
    expect(near).toBe(true);
    expect(gap).not.toBeNull();
    expect(gap).toBeLessThanOrEqual(T22.wallGapMaxM);
    expect(gap).toBeGreaterThanOrEqual(T22.wallGapMinM);
  }
}, 120000);

test('O3 SDF section: present per layer, clamped, positive ≥ r only on walkable non-ledge cells', () => {
  const clamp = header.params.sdfClampMm;
  for (let l = 0; l < L; l++) {
    const s = header.sections.find((x) => x.name === 'sdf' && x.layer === l);
    expect(s.type).toBe('int16');
    expect(lay[l].sdf.length).toBe(N);
    let bad = 0, inside = 0, ledges = 0;
    for (let c = 0; c < N; c++) {
      const d = lay[l].sdf[c], f = lay[l].f[c];
      if (Math.abs(d) > clamp) bad++;
      if (d >= rMm && (!(f & FLAGS.WALKABLE) || (f & FLAGS.LEDGE))) bad++;
      if (!(f & FLAGS.FLOOR) && d > 0) bad++; // no floor is always outside
      if ((f & FLAGS.LEDGE) && !(f & FLAGS.WALKABLE)) bad++;
      if ((f & FLAGS.WALKABLE) && lay[l].h[c] === NO_HEIGHT) bad++;
      if (d >= rMm) inside++;
      if (f & FLAGS.LEDGE) ledges++;
    }
    console.log(`[O3] L${l}: ${inside} cells with SDF >= r, ${ledges} ledge cells`);
    expect(bad).toBe(0);
    expect(inside).toBeGreaterThan(10000);
  }
});

test('O3 stairs: tagged on both layers, same span on both, stair path and the steep stair (sweep 122) connected', () => {
  let overlap = 0;
  const stairs = new Array(L).fill(0);
  for (let c = 0; c < N; c++) {
    for (let l = 0; l < L; l++) if (lay[l].f[c] & FLAGS.STAIRS) stairs[l]++;
    if ((lay[0].f[c] & lay[1].f[c] & (FLAGS.STAIRS | FLAGS.WALKABLE)) === (FLAGS.STAIRS | FLAGS.WALKABLE) && lay[0].h[c] === lay[1].h[c]) overlap++;
  }
  console.log(`[O3] STAIRS cells per layer ${stairs.join('/')}, walkable on both layers at the same height: ${overlap}`);
  expect(Math.min(...stairs)).toBeGreaterThan(1000);
  expect(overlap).toBeGreaterThan(1000);
  // Non-stair cells sit in their own layer's height band.
  for (let l = 0; l < L; l++) {
    let out = 0;
    for (let c = 0; c < N; c++) if ((lay[l].f[c] & FLAGS.WALKABLE) && !(lay[l].f[c] & FLAGS.STAIRS) && floorIndexAt(lay[l].h[c] / 1000) !== l) out++;
    expect(out).toBe(0);
  }
  const by = new Map(shipped.map((s) => [s.i, s]));
  const lab = components(rMm);
  const path = [...T22.stairPath, 121, 122, 123]; // P2.2 stair path 16→19, and 121→122→123 (the ~54° stair)
  for (const [a, b] of [[16, 17], [17, 18], [18, 19], [121, 122], [122, 123]]) {
    expect(path).toContain(a);
    const la = lab[node(by.get(a))], lb = lab[node(by.get(b))];
    expect(la, `${a}->${b} connected with SDF >= r`).toBeGreaterThanOrEqual(0);
    expect(la, `${a}->${b} connected with SDF >= r`).toBe(lb);
  }
  const s122 = header.sweeps.find((s) => s.i === 122);
  expect(s122.ok).toBe(true);
  expect(s122.stairs).toBe(true);
}, 60000);
