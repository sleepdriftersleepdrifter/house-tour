// O2 + O3: walkmap builder. Turns the scan mesh into a cleaned, layered 2.5D height field with a signed distance field
// for collision (OPTIMIZATION §3.1).
// usage: node build-walkmap.mjs [--out ../game/public/data] [--png out] [--sweep-clear 0.25,0.3,0.35,0.45]
//   --png: review images per layer (not committed). --sweep-clear: rebuild with each clearM, print the effect, write nothing.
//
// Output: game/public/data/walkmap.json (header) + walkmap.bin (data). Reproducible: integer grid maths, fixed traversal
// order, integer outputs, so a rerun gives byte-identical files.
//
// ── Format (version 2; v1 = O2 raw, no sdf, no STAIRS/LEDGE/CARVED) ────────────────────────────────────────────────────────────────────────────────────────────────
// Frame: three.js Y-up, the same world as the house mesh (house.json). The grid lies in the XZ plane: column ix along +X,
// row iz along +Z.
// Cell (ix, iz) covers x ∈ [originMm[0] + ix·cellMm, +cellMm) and z ∈ [originMm[1] + iz·cellMm, +cellMm), in mm.
// Cell index = iz·nx + ix (row-major). `layers` = number of floors. Layer k holds the walkable spans whose height is in
// floor k's band (split at the midpoints of `layerFloorY`, like player/collision.js floorIndexAt) and, where layer k has no
// walkable span of its own band in that column, the STAIRS spans of the other bands. So a staircase is on both layers (the
// two layers' cells are the same span there: same height) and the upper floor overlaps the ground floor. A walker switches
// layer on a STAIRS cell, to floorIndexAt(feet y).
// walkmap.bin is a concatenation of named sections, each little-endian, starting on a 4-byte boundary. walkmap.json
// lists them in `sections` as { name, layer, type, offset, byteLength }; a reader looks a section up by (name, layer),
// never by position, so later tasks can add sections (O8 can add its own) without breaking O4.
// Sections (per layer k):
//   "height" int16: the floor height of the cell on layer k, in mm (y·1000 rounded); `noHeight` (-32768) = no floor.
//   "flags"  uint8: bit set from `flags`: FLOOR (a floor surface exists, height is valid), BLOCKED (geometry fills the body
//            band [clearM, headM] above it, after cleanup), WALKABLE (reached by the flood fill from the sweeps across FLOOR,
//            not BLOCKED neighbours with |Δh| ≤ stepM, after cleanup), STAIRS (a staircase/ramp between levels; only these
//            may be steeper than maxSlopeDeg, up to stairMaxSlopeDeg), LEDGE (walkable, but a 4-neighbour on this layer is
//            walkable with |Δh| > stepM: a drop edge, treated as an obstacle by the SDF), CARVED (made free by cleanup:
//            tripod disc or doorway corridor).
//   "sdf"    int16 (O3): signed distance in mm from the cell centre to the nearest obstacle on layer k (obstacle = not
//            WALKABLE, or LEDGE), measured to the obstacle cell's edge; negative inside obstacles. Exact Euclidean distance
//            transform, then a 3×3 [1 6 1]²/64 smoothing pass, clamped to ±sdfClampMm.
// walkmap.json also holds the build parameters, every aligned sweep's cell and result ({ i, layer (height band),
// floorIndex (Matterport's, only where it differs), ix, iz, sdfMm (bilinear at the floor point), stairs, ok, reason }), and
// summary stats (stats.raw: the raw map; stats.cleanup: what each step changed; stats.routes: route preservation).
// binSha256 is the SHA-256 of walkmap.bin, so a reader can check the pair belongs together.
//
// ── Method ────────────────────────────────────────────────────────────────────────────────────────────────────────────
// 1. One down-ray per cell centre from above the whole house collects every surface in the column (the BVH returns all
//    hits, so this is the same as casting from above each floor and again from just under each walkable span).
//    Upward-facing hits with normal·up ≥ cos(stairMaxSlopeDeg) are spans; of two spans closer than mergeM, the upper wins.
// 2. Each span gets a BVH box test over the cell footprint × [h + clearM, h + headM]: any triangle in it = BLOCKED.
// 3. Raw map (the O2 rules: spans ≤ maxSlopeDeg, no cleanup): flood fill from the sweeps. Used only as the reference for
//    "cleanup never closes a route" and for the doorway rule.
// 4. Cleanup, in this order (every step is a fixed-order pass over integer data):
//    a. Cracks: runs of ≤ crackMaxCells columns with no floor between two free spans (|Δh| ≤ stepM) get an interpolated
//       span with its own box test (seams where the down-ray slips through the mesh).
//    b. Specks: blocked components (4-neighbour, |Δh| ≤ stepM) smaller than minBlockCells become free.
//    c. Stairs: components (joined only where downhill directions are < 90° apart) of free spans sloped between
//       stairMinSlopeDeg and stairMaxSlopeDeg whose height range is
//       ≥ stairMinRiseM, about stairMinWidthM wide, and whose downhill directions agree (|Σn| ≥ stairDirMin·Σ|n|, n =
//       horizontal normal) are STAIRS; a stair-shaped piece rising > stepM within stairGrowM of a staircase joins it.
//       Spans steeper than maxSlopeDeg that are not STAIRS are dropped. Other sloped components rising more than stepM
//       are piles (junk, furniture): not walkable (decision 1: nothing is climbable except stairs and real steps), unless
//       a raw-connected same-floor neighbour pair needs one (a ramp people walked, step 5).
//    d. Tripod discs: within tripodFreeM of every aligned sweep, the spans connected to the sweep's floor (|Δh| ≤ stepM)
//       are forced free; a column with no such span gets one at its neighbour's height (the tripod hole in the scan).
//    e. Doorways: for neighbour sweeps whose straight line crosses only walkable cells of the raw map, blocked cells within
//       r + doorMarginM of the line are freed where they are the inner face of an obstacle that continues at least two
//       cells past the corridor (noise that narrowed a real opening). Obstacles: blocked or pile spans, walls/jambs (no
//       floor, geometry in the body band) and low clutter; a column without any of these is a void, filled only if an
//       obstacle closes it off (a floor gap along a wall), never if it stays open (a stairwell). Columns without floor get
//       a span at the line's height. Thin obstacles inside the corridor stay.
//    f. STAIRS grows by stairGrowM across free spans (|Δh| ≤ stepM), so both layers hold the staircase well past the
//       band split and a walker always has room to switch layer.
// 5. Flood fill (4-neighbour BFS, fixed order) from every aligned sweep's floor position across free spans with
//    |Δh| ≤ stepM, over all spans of every column (so it can pass under or over other floors' spans). If excluding piles
//    broke a raw-connected same-floor neighbour pair (< 8 m), the piles on the pair's shortest free path are re-admitted.
// 6. Layers: per cell, layer k keeps one span: a reached span of its band (if several — `layerConflicts`, two reached
//    surfaces in one band, under stairs and on split levels — the tripod disc's, else the STAIRS one, else the lowest:
//    clutter below the body band is ignored), else a reached STAIRS span of another band (nearest to the layer's floor
//    height), else an unblocked, else any span of its band (lowest). Sweeps are placed by height band, not by Matterport's
//    floorIndex (they disagree for sweeps on stairs and landings: 59, 60, 71, 122); `sweeps[].floorIndex` records it there.
// 7. Pinholes: groups of ≤ pinholeMaxCells non-walkable, non-blocked cells ringed by walkable cells of one height (±stepM)
//    become floor if the body band is empty. Holes: walkable components of a layer (4-neighbour, |Δh| ≤ stepM) without a sweep and smaller than minHoleCells
//    are dropped. Then LEDGE flags and the SDF.
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';
import * as THREE from '../game/node_modules/three/build/three.module.js';
import { createBVH, floorIndexAt } from '../game/src/player/collision.js';
import { CONFIG } from '../game/src/config.js';
import { loadHouseGeometry } from '../game/test/unit/_house.js';

const here = path.dirname(fileURLToPath(import.meta.url));
export const DATA_DIR = path.resolve(here, '../game/public/data');
export const FLAGS = { FLOOR: 1, BLOCKED: 2, WALKABLE: 4, STAIRS: 8, LEDGE: 16, CARVED: 32 };
export const NO_HEIGHT = -32768;
const VERSION = 2;
const CARVED_DOOR = 1, CARVED_TRIPOD = 2; // span.carved
const MAX_NEIGHBOUR_M = 8; // same-floor neighbour pairs closer than this must stay connected (O1 probe, OPTIMIZATION §5 O3)

/** Shipped sweeps (game/public/data/sweeps.json): already three.js Y-up, aligned sweeps only. */
export function loadShippedSweeps() {
  return JSON.parse(fs.readFileSync(path.join(DATA_DIR, 'sweeps.json'), 'utf8')).sweeps
    .map((s) => ({ i: s.i, floorIndex: s.floorIndex, floor: s.floor, neighbors: s.neighbors }));
}

const mm = (m) => Math.round(m * 1000);
const D4 = [[-1, 0], [1, 0], [0, -1], [0, 1]];

/** Same-floor (Matterport floorIndex) neighbour pairs closer than 8 m, unordered, a < b (the O1 probe's walks). */
export function neighbourPairs(sweeps) {
  const by = new Map(sweeps.map((s) => [s.i, s]));
  const pairs = [];
  for (const a of sweeps) for (const n of a.neighbors ?? []) {
    const b = by.get(n);
    if (!b || n <= a.i || b.floorIndex !== a.floorIndex) continue;
    if (Math.hypot(a.floor[0] - b.floor[0], a.floor[2] - b.floor[2]) >= MAX_NEIGHBOUR_M) continue;
    pairs.push([a.i, b.i]);
  }
  return pairs;
}

/** Spans in CSR layout: column c owns spans start[c] .. start[c+1]-1, ascending height. */
function makeSpans(N, cols) {
  // cols: array of N arrays of span records { h, ny, nx, nz, blocked, stairs, carved }
  const start = new Int32Array(N + 1);
  let S = 0;
  for (let c = 0; c < N; c++) { start[c] = S; S += cols[c].length; }
  start[N] = S;
  const sp = {
    N, S, start, h: new Int32Array(S), walk: new Uint8Array(S), ramp: new Uint8Array(S), ny: new Int16Array(S), nx: new Int16Array(S), nz: new Int16Array(S),
    blocked: new Uint8Array(S), stairs: new Uint8Array(S), pile: new Uint8Array(S), pileId: new Int32Array(S).fill(-1), carved: new Uint8Array(S), col: new Int32Array(S),
  };
  for (let c = 0, j = 0; c < N; c++) for (const r of cols[c]) {
    sp.h[j] = r.h; sp.walk[j] = r.walk; sp.ramp[j] = r.ramp; sp.ny[j] = r.ny; sp.nx[j] = r.nx; sp.nz[j] = r.nz;
    sp.blocked[j] = r.blocked; sp.stairs[j] = r.stairs; sp.pile[j] = r.pile ?? 0; sp.pileId[j] = r.pileId ?? -1; sp.carved[j] = r.carved; sp.col[j] = c; j++;
  }
  return sp;
}
const spanRec = (sp, j) => ({ h: sp.h[j], walk: sp.walk[j], ramp: sp.ramp[j], ny: sp.ny[j], nx: sp.nx[j], nz: sp.nz[j], blocked: sp.blocked[j], stairs: sp.stairs[j], pile: sp.pile[j], pileId: sp.pileId[j], carved: sp.carved[j] });
/** Rebuild with spans kept by keep(j) plus extra records (per column, merged by height). */
function rebuildSpans(sp, keep, extra = new Map()) {
  const cols = new Array(sp.N);
  for (let c = 0; c < sp.N; c++) {
    const a = [];
    for (let j = sp.start[c]; j < sp.start[c + 1]; j++) if (keep(j)) a.push(spanRec(sp, j));
    const e = extra.get(c);
    if (e) { a.push(...e); a.sort((x, y) => x.h - y.h); }
    cols[c] = a;
  }
  return makeSpans(sp.N, cols);
}

/** Components over spans selected by sel(j), 4-neighbour with |Δh| ≤ stepMm. Returns Int32Array labels (-1 = not selected). */
function components(sp, nx, nz, stepMm, sel, edge = () => true) {
  const lab = new Int32Array(sp.S).fill(-1), queue = new Int32Array(sp.S);
  let n = 0;
  for (let s = 0; s < sp.S; s++) {
    if (lab[s] >= 0 || !sel(s)) continue;
    let qh = 0, qt = 0;
    lab[s] = n; queue[qt++] = s;
    while (qh < qt) {
      const j = queue[qh++], c = sp.col[j], ix = c % nx, iz = (c - ix) / nx;
      for (const [dx, dz] of D4) {
        const jx = ix + dx, jz = iz + dz;
        if (jx < 0 || jz < 0 || jx >= nx || jz >= nz) continue;
        const nc = jz * nx + jx;
        for (let k = sp.start[nc]; k < sp.start[nc + 1]; k++) {
          if (lab[k] >= 0 || !sel(k) || Math.abs(sp.h[k] - sp.h[j]) > stepMm || !edge(j, k)) continue;
          lab[k] = n; queue[qt++] = k;
        }
      }
    }
    n++;
  }
  return { lab, n };
}

/** Flood fill from seed spans across spans with pass(k), |Δh| ≤ stepMm. Returns Uint8Array reached. */
function flood(sp, nx, nz, stepMm, seeds, pass) {
  const reached = new Uint8Array(sp.S), queue = new Int32Array(sp.S);
  let qh = 0, qt = 0;
  for (const s of seeds) if (s >= 0 && !reached[s] && pass(s)) { reached[s] = 1; queue[qt++] = s; }
  while (qh < qt) {
    const j = queue[qh++], c = sp.col[j], ix = c % nx, iz = (c - ix) / nx;
    for (const [dx, dz] of D4) {
      const jx = ix + dx, jz = iz + dz;
      if (jx < 0 || jz < 0 || jx >= nx || jz >= nz) continue;
      const nc = jz * nx + jx;
      for (let k = sp.start[nc]; k < sp.start[nc + 1]; k++) {
        if (reached[k] || !pass(k) || Math.abs(sp.h[k] - sp.h[j]) > stepMm) continue;
        reached[k] = 1; queue[qt++] = k;
      }
    }
  }
  return reached;
}

/** Shortest 4-neighbour path (BFS, fixed order) from span a to span b across spans with pass(k), |Δh| ≤ stepMm. [] if none. */
function spanPath(sp, nx, nz, stepMm, a, b, pass) {
  const prev = new Int32Array(sp.S).fill(-1), queue = new Int32Array(sp.S);
  let qh = 0, qt = 0;
  prev[a] = a; queue[qt++] = a;
  while (qh < qt && prev[b] < 0) {
    const j = queue[qh++], c = sp.col[j], ix = c % nx, iz = (c - ix) / nx;
    for (const [dx, dz] of D4) {
      const jx = ix + dx, jz = iz + dz;
      if (jx < 0 || jz < 0 || jx >= nx || jz >= nz) continue;
      const nc = jz * nx + jx;
      for (let k = sp.start[nc]; k < sp.start[nc + 1]; k++) {
        if (prev[k] >= 0 || !pass(k) || Math.abs(sp.h[k] - sp.h[j]) > stepMm) continue;
        prev[k] = j; queue[qt++] = k;
      }
    }
  }
  if (prev[b] < 0) return [];
  const path = [];
  for (let j = b; j !== a; j = prev[j]) path.push(j);
  path.push(a);
  return path;
}

/** Span of column c closest to height h within tol (and sel), or -1. Lowest wins ties. */
function spanNear(sp, c, h, tol, sel = () => true) {
  let best = -1;
  for (let j = sp.start[c]; j < sp.start[c + 1]; j++) {
    const d = Math.abs(sp.h[j] - h);
    if (d <= tol && sel(j) && (best < 0 || d < Math.abs(sp.h[best] - h))) best = j;
  }
  return best;
}

/** 1-D squared Euclidean distance transform (Felzenszwalb & Huttenlocher), f: Float64Array with 0 / Infinity. In place. */
function edt1d(f, n, d, v, z) {
  let k = 0;
  v[0] = 0; z[0] = -Infinity; z[1] = Infinity;
  for (let q = 1; q < n; q++) {
    if (f[q] === Infinity) continue;
    if (f[v[k]] === Infinity) { v[k] = q; continue; }
    let s;
    for (;;) {
      s = ((f[q] + q * q) - (f[v[k]] + v[k] * v[k])) / (2 * q - 2 * v[k]);
      if (s <= z[k] && k > 0) k--; else break;
    }
    if (s <= z[k]) { v[k] = q; continue; } // k === 0 and the new parabola dominates
    k++; v[k] = q; z[k] = s; z[k + 1] = Infinity;
  }
  if (f[v[0]] === Infinity) { for (let q = 0; q < n; q++) d[q] = Infinity; return; }
  k = 0;
  for (let q = 0; q < n; q++) {
    while (z[k + 1] < q) k++;
    d[q] = (q - v[k]) * (q - v[k]) + f[v[k]];
  }
}
/** Squared distance (in cells²) from every cell to the nearest cell with target[c] = 1. Exact integers. */
function edt2d(target, nx, nz) {
  const n = Math.max(nx, nz), f = new Float64Array(n), d = new Float64Array(n), v = new Int32Array(n), z = new Float64Array(n + 1);
  const g = new Float64Array(nx * nz);
  for (let ix = 0; ix < nx; ix++) {
    for (let iz = 0; iz < nz; iz++) f[iz] = target[iz * nx + ix] ? 0 : Infinity;
    edt1d(f, nz, d, v, z);
    for (let iz = 0; iz < nz; iz++) g[iz * nx + ix] = d[iz];
  }
  for (let iz = 0; iz < nz; iz++) {
    for (let ix = 0; ix < nx; ix++) f[ix] = g[iz * nx + ix];
    edt1d(f, nx, d, v, z);
    for (let ix = 0; ix < nx; ix++) g[iz * nx + ix] = d[ix];
  }
  return g;
}

/** Signed distance field in mm for an obstacle mask: + in free cells, − in obstacle cells, to the boundary between them. */
export function signedDistanceMm(obstacle, nx, nz, cellMm, clampMm) {
  const N = nx * nz, free = new Uint8Array(N);
  for (let c = 0; c < N; c++) free[c] = obstacle[c] ? 0 : 1;
  const dObs = edt2d(obstacle, nx, nz), dFree = edt2d(free, nx, nz);
  const raw = new Int32Array(N);
  for (let c = 0; c < N; c++) {
    const v = obstacle[c] ? -(Math.sqrt(dFree[c]) - 0.5) * cellMm : (Math.sqrt(dObs[c]) - 0.5) * cellMm;
    raw[c] = Number.isFinite(v) ? Math.max(-clampMm, Math.min(clampMm, Math.round(v))) : (v > 0 ? clampMm : -clampMm);
  }
  // Light smoothing: separable [1 6 1]/8 in x then z, integer (round half up), edges clamped. (It rounds corners and costs
  // ~12 mm on the ridge of a corridor; [1 2 1]/4 would cost 25 mm, a tenth of the player's radius.)
  const tmp = new Int32Array(N), out = new Int16Array(N);
  for (let iz = 0; iz < nz; iz++) for (let ix = 0; ix < nx; ix++) {
    const c = iz * nx + ix, a = raw[ix > 0 ? c - 1 : c], b = raw[ix < nx - 1 ? c + 1 : c];
    tmp[c] = Math.floor((a + 6 * raw[c] + b + 4) / 8);
  }
  for (let iz = 0; iz < nz; iz++) for (let ix = 0; ix < nx; ix++) {
    const c = iz * nx + ix, a = tmp[iz > 0 ? c - nx : c], b = tmp[iz < nz - 1 ? c + nx : c];
    out[c] = Math.max(-clampMm, Math.min(clampMm, Math.floor((a + 6 * tmp[c] + b + 4) / 8)));
  }
  return out;
}

/** Ray-cast every column once (the slow part): sorted upward hits per column. Reused by --sweep-clear. */
export function castColumns({ geo = loadHouseGeometry(), cfg = CONFIG.walk } = {}) {
  const cellMm = mm(cfg.cellM);
  const cos = (deg) => Math.cos((deg * Math.PI) / 180);
  const cosMax = cos(cfg.stairMaxSlopeDeg), cosWalk = cos(cfg.maxSlopeDeg), cosStairMin = cos(cfg.stairMinSlopeDeg);
  const p = geo.attributes.position.array;
  let minX = Infinity, maxX = -Infinity, maxY = -Infinity, minZ = Infinity, maxZ = -Infinity;
  for (let i = 0; i < p.length; i += 3) {
    if (p[i] < minX) minX = p[i]; if (p[i] > maxX) maxX = p[i];
    if (p[i + 1] > maxY) maxY = p[i + 1];
    if (p[i + 2] < minZ) minZ = p[i + 2]; if (p[i + 2] > maxZ) maxZ = p[i + 2];
  }
  const x0 = Math.floor(mm(minX) / cellMm) * cellMm, z0 = Math.floor(mm(minZ) / cellMm) * cellMm;
  const nx = Math.ceil((mm(maxX) - x0) / cellMm), nz = Math.ceil((mm(maxZ) - z0) / cellMm);
  const topY = Math.ceil(maxY) + 1;
  const bvh = createBVH(geo);
  const ray = new THREE.Ray(new THREE.Vector3(), new THREE.Vector3(0, -1, 0));
  const hits = new Array(nx * nz);
  for (let iz = 0; iz < nz; iz++) for (let ix = 0; ix < nx; ix++) {
    ray.origin.set((x0 + ix * cellMm + cellMm / 2) / 1000, topY, (z0 + iz * cellMm + cellMm / 2) / 1000);
    hits[iz * nx + ix] = bvh.raycast(ray, THREE.DoubleSide)
      .filter((h) => h.face.normal.y >= cosMax)
      .map((h) => ({ h: mm(h.point.y), walk: h.face.normal.y >= cosWalk ? 1 : 0, ramp: h.face.normal.y <= cosStairMin ? 1 : 0,
        ny: Math.round(h.face.normal.y * 1000), nx: Math.round(h.face.normal.x * 1000), nz: Math.round(h.face.normal.z * 1000) }))
      .sort((a, b) => a.h - b.h || a.ny - b.ny || a.nx - b.nx || a.nz - b.nz);
  }
  return { bvh, cellMm, x0, z0, nx, nz, hits };
}

/**
 * Build the walkmap. Returns { bin: Buffer, json: string, header, layers: [{ height, flags, sdf }], raw }.
 * raw.sweepComp: the raw (O2-rules) flood-fill component of each sweep's seed (-1 = not walkable in the raw map).
 * @param {object} o  geo (BufferGeometry, Y-up), sweeps ([{ i, floorIndex, floor: [x,y,z], neighbors }]), cfg (CONFIG.walk),
 *                    floorHeights, radius (player radius), cast (castColumns result to reuse)
 */
export function buildWalkmap({ geo, sweeps = loadShippedSweeps(), cfg = CONFIG.walk,
  floorHeights = CONFIG.player.floorHeights, radius = CONFIG.player.radius, cast } = {}) {
  const C = cast ?? castColumns({ geo, cfg });
  const { bvh, cellMm, x0, z0, nx, nz } = C;
  const N = nx * nz, L = floorHeights.length;
  const stepMm = mm(cfg.stepM), clearMm = mm(cfg.clearM), headMm = mm(cfg.headM), mergeMm = mm(cfg.mergeM), seedTolMm = mm(cfg.seedTolM);
  const radiusMm = mm(radius), hwMm = radiusMm + mm(cfg.doorMarginM), tripodMm = mm(cfg.tripodFreeM);
  const band = (h) => floorIndexAt(h / 1000, floorHeights);
  const cellOf = (x, z) => [Math.floor((mm(x) - x0) / cellMm), Math.floor((mm(z) - z0) / cellMm)];
  const inGrid = (ix, iz) => ix >= 0 && iz >= 0 && ix < nx && iz < nz;

  // 1 + 2: spans and box tests. Full spans (≤ stairMaxSlopeDeg) and raw spans (≤ maxSlopeDeg, O2) share box tests.
  const box = new THREE.Box3(), ident = new THREE.Matrix4();
  const boxBlocked = (c, h) => {
    const ix = c % nx, iz = (c - ix) / nx, xa = x0 + ix * cellMm, za = z0 + iz * cellMm;
    box.min.set(xa / 1000, (h + clearMm) / 1000, za / 1000);
    box.max.set((xa + cellMm) / 1000, (h + headMm) / 1000, (za + cellMm) / 1000);
    return bvh.intersectsBox(box, ident) ? 1 : 0;
  };
  const colsFull = new Array(N), colsRaw = new Array(N);
  for (let c = 0; c < N; c++) {
    const memo = new Map();
    const blockedAt = (h) => {
      if (!memo.has(h)) memo.set(h, boxBlocked(c, h));
      return memo.get(h);
    };
    const merge = (hs) => {
      const out = [];
      for (let k = 0; k < hs.length; k++) {
        if (k + 1 < hs.length && hs[k + 1].h - hs[k].h < mergeMm) continue; // the upper of two close surfaces wins
        out.push({ ...hs[k], blocked: blockedAt(hs[k].h), stairs: 0, carved: 0 });
      }
      return out;
    };
    colsFull[c] = merge(C.hits[c]);
    colsRaw[c] = merge(C.hits[c].filter((x) => x.walk));
  }
  let sp = makeSpans(N, colsFull);
  const raw = makeSpans(N, colsRaw);

  // Seed span of each sweep: the span of its cell nearest to its floor height, within seedTolM.
  const seedOf = (spans, s, sel) => {
    const [ix, iz] = cellOf(s.floor[0], s.floor[2]);
    return inGrid(ix, iz) ? spanNear(spans, iz * nx + ix, mm(s.floor[1]), seedTolMm, sel) : -1;
  };

  // 3: raw map (O2 rules).
  const rawSeeds = sweeps.map((s) => seedOf(raw, s));
  const rawReached = flood(raw, nx, nz, stepMm, rawSeeds, (k) => !raw.blocked[k]);
  const rawComp = components(raw, nx, nz, stepMm, (k) => rawReached[k] === 1).lab;
  const rawSweepComp = rawSeeds.map((j) => (j >= 0 && rawReached[j] ? rawComp[j] : -1));
  let rawConflicts = 0;
  for (let c = 0; c < N; c++) {
    const n = new Array(L).fill(0);
    for (let j = raw.start[c]; j < raw.start[c + 1]; j++) if (rawReached[j]) n[band(raw.h[j])]++;
    for (let l = 0; l < L; l++) if (n[l] > 1) rawConflicts++;
  }
  const stats = { raw: { spans: raw.S, spansBlocked: raw.blocked.reduce((a, b) => a + b, 0), spansReached: rawReached.reduce((a, b) => a + b, 0), layerConflicts: rawConflicts, sweepsWalkable: rawSweepComp.filter((x) => x >= 0).length } };
  const clean = {};

  // 4a: cracks. A run of 1..crackMaxCells columns (along x or z) with no floor near h, between two free spans whose
  // heights differ by ≤ stepM, gets a span at the interpolated height (seams in the mesh where the down-ray misses).
  // Each filled span gets its own body-band box test, so a thin wall standing in the gap still blocks.
  {
    const extra = new Map();
    let filled = 0;
    for (let j = 0; j < sp.S; j++) {
      if (sp.blocked[j]) continue;
      const c = sp.col[j], ix = c % nx, iz = (c - ix) / nx, h = sp.h[j];
      for (const [dx, dz] of [[1, 0], [0, 1]]) {
        let g = -1, t = -1;
        for (let d = 1; d <= cfg.crackMaxCells + 1; d++) {
          if (!inGrid(ix + dx * d, iz + dz * d)) break;
          const k = spanNear(sp, (iz + dz * d) * nx + ix + dx * d, h, stepMm);
          if (k >= 0) { t = k; g = d - 1; break; }
        }
        if (t < 0 || g < 1 || sp.blocked[t]) continue;
        for (let d = 1; d <= g; d++) {
          const cc = (iz + dz * d) * nx + ix + dx * d, hh = Math.round(h + ((sp.h[t] - h) * d) / (g + 1));
          if (spanNear(sp, cc, hh, mergeMm) >= 0) continue;
          const e = extra.get(cc) ?? [];
          if (e.some((r) => Math.abs(r.h - hh) <= mergeMm)) continue;
          e.push({ h: hh, walk: sp.walk[j] & sp.walk[t], ramp: sp.ramp[j] & sp.ramp[t], ny: (sp.ny[j] + sp.ny[t]) >> 1,
            nx: (sp.nx[j] + sp.nx[t]) >> 1, nz: (sp.nz[j] + sp.nz[t]) >> 1, blocked: boxBlocked(cc, hh), stairs: 0, carved: 0 });
          extra.set(cc, e);
          filled++;
        }
      }
    }
    sp = rebuildSpans(sp, () => true, extra);
    clean.crackCells = filled;
  }

  // 4b: specks.
  {
    const { lab, n } = components(sp, nx, nz, stepMm, (k) => sp.blocked[k] === 1);
    const size = new Int32Array(n);
    for (let j = 0; j < sp.S; j++) if (lab[j] >= 0) size[lab[j]]++;
    let freed = 0;
    for (let j = 0; j < sp.S; j++) if (lab[j] >= 0 && size[lab[j]] < cfg.minBlockCells) { sp.blocked[j] = 0; freed++; }
    clean.specksFreedCells = freed;
  }

  // 4c: stairs (ramp components), then drop the steep spans that are not stairs.
  {
    const ramp = (k) => !sp.blocked[k] && sp.ramp[k] === 1;
    // neighbouring ramp spans join only if their downhill directions are less than 90° apart
    const { lab, n } = components(sp, nx, nz, stepMm, ramp, (j, k) => sp.nx[j] * sp.nx[k] + sp.nz[j] * sp.nz[k] > 0);
    const lo = new Int32Array(n).fill(2 ** 30), hi = new Int32Array(n).fill(-(2 ** 30));
    const sx = new Float64Array(n), sz = new Float64Array(n), sa = new Float64Array(n), st = new Float64Array(n), cnt = new Int32Array(n);
    const cx = new Float64Array(n), cz = new Float64Array(n);
    for (let j = 0; j < sp.S; j++) {
      const k = lab[j];
      if (k < 0) continue;
      lo[k] = Math.min(lo[k], sp.h[j]); hi[k] = Math.max(hi[k], sp.h[j]);
      sx[k] += sp.nx[j]; sz[k] += sp.nz[j]; sa[k] += Math.hypot(sp.nx[j], sp.nz[j]); st[k] += Math.hypot(sp.nx[j], sp.nz[j]) / sp.ny[j]; cnt[k]++;
      cx[k] += sp.col[j] % nx; cz[k] += Math.floor(sp.col[j] / nx);
    }
    const isStair = new Uint8Array(n), isPile = new Uint8Array(n), shape = new Uint8Array(n);
    for (let k = 0; k < n; k++) {
      const rise = hi[k] - lo[k];
      if (rise > stepMm) isPile[k] = 1; // cleared below if it is part of a staircase
      if (rise <= stepMm) continue;
      // width ≈ area / run, run ≈ rise / mean gradient
      const widthMm = Math.round((cnt[k] * cellMm * cellMm * (st[k] / cnt[k])) / rise), dir = Math.hypot(sx[k], sz[k]) / sa[k];
      shape[k] = dir >= cfg.stairDirMin && widthMm >= mm(cfg.stairMinWidthM) ? 1 : 0;
      if (shape[k] && rise >= mm(cfg.stairMinRiseM)) isStair[k] = 1;
    }
    // A stair-shaped ramp piece rising less than stairMinRiseM joins a staircase within stairGrowM of it (a flight split by
    // a short landing or a flatter tread). Grow over free spans from the stairs, tag touched pieces, repeat.
    for (let iter = 0; iter < 8; iter++) {
      const near = new Uint8Array(sp.S);
      let front = [];
      for (let j = 0; j < sp.S; j++) if (lab[j] >= 0 && isStair[lab[j]]) { near[j] = 1; front.push(j); }
      for (let g = 0; g < Math.round(mm(cfg.stairGrowM) / cellMm); g++) {
        const next = [];
        for (const j of front) {
          const c = sp.col[j], ix = c % nx, iz = (c - ix) / nx;
          for (const [dx, dz] of D4) {
            if (!inGrid(ix + dx, iz + dz)) continue;
            const nc = (iz + dz) * nx + ix + dx;
            for (let k = sp.start[nc]; k < sp.start[nc + 1]; k++) {
              if (near[k] || sp.blocked[k] || Math.abs(sp.h[k] - sp.h[j]) > stepMm) continue;
              near[k] = 1; next.push(k);
            }
          }
        }
        front = next;
      }
      let changed = false;
      for (let j = 0; j < sp.S; j++) {
        const k = lab[j];
        if (k >= 0 && near[j] && shape[k] && !isStair[k]) { isStair[k] = 1; changed = true; }
      }
      if (!changed) break;
    }
    clean.stairs = [];
    for (let k = 0; k < n; k++) {
      if (process.env.WALKMAP_DEBUG && hi[k] - lo[k] > stepMm) console.log(`ramp comp ${cnt[k]}c rise ${lo[k]}..${hi[k]} shape ${shape[k]} at x=${((x0 + (cx[k] / cnt[k]) * cellMm) / 1000).toFixed(1)} z=${((z0 + (cz[k] / cnt[k]) * cellMm) / 1000).toFixed(1)} ${isStair[k] ? 'STAIRS' : ''}`);
      if (!isStair[k]) continue;
      isPile[k] = 0;
      clean.stairs.push({ cells: cnt[k], loMm: lo[k], hiMm: hi[k] });
    }
    let piles = 0;
    for (let j = 0; j < sp.S; j++) {
      if (lab[j] >= 0 && isStair[lab[j]]) sp.stairs[j] = 1;
      if (lab[j] >= 0 && isPile[lab[j]]) { sp.pile[j] = 1; sp.pileId[j] = lab[j]; piles++; }
    }
    clean.pileCells = piles;
    let dropped = 0;
    sp = rebuildSpans(sp, (j) => (sp.walk[j] || sp.stairs[j] ? true : (dropped++, false)));
    clean.steepDropped = dropped;
  }

  // 4d: tripod discs.
  {
    let freed = 0, synth = 0;
    const extra = new Map();
    const r2 = ((tripodMm + cellMm / 2) / cellMm) ** 2; // every cell whose centre is within tripodFreeM + half a cell: the obstacle edge stays >= tripodFreeM away
    for (const s of sweeps) {
      const [sx, sz] = cellOf(s.floor[0], s.floor[2]);
      if (!inGrid(sx, sz)) continue;
      const fx = (mm(s.floor[0]) - x0) / cellMm - 0.5, fz = (mm(s.floor[2]) - z0) / cellMm - 0.5; // in cell-centre units
      const inDisc = (ix, iz) => inGrid(ix, iz) && (ix - fx) ** 2 + (iz - fz) ** 2 <= r2;
      // BFS over the disc's columns from the seed cell, carrying a height: the connected span, or a synthesized one.
      const seen = new Map(); // column -> height
      const q = [[sx, sz, seedOf(sp, s) >= 0 ? sp.h[seedOf(sp, s)] : mm(s.floor[1])]];
      seen.set(sz * nx + sx, -1);
      while (q.length) {
        const [ix, iz, h] = q.shift();
        const c = iz * nx + ix;
        const j = spanNear(sp, c, h, stepMm);
        let hc = h;
        if (j >= 0) { if (sp.blocked[j] || sp.pile[j]) freed++; sp.blocked[j] = 0; sp.pile[j] = 0; sp.carved[j] = CARVED_TRIPOD; hc = sp.h[j]; }
        else {
          const e = extra.get(c) ?? [];
          if (!e.some((r) => Math.abs(r.h - h) <= stepMm)) { e.push({ h, walk: 1, ramp: 0, ny: 1000, nx: 0, nz: 0, blocked: 0, stairs: 0, carved: CARVED_TRIPOD }); synth++; }
          extra.set(c, e);
        }
        for (const [dx, dz] of D4) {
          const jx = ix + dx, jz = iz + dz;
          if (!inDisc(jx, jz) || seen.has(jz * nx + jx)) continue;
          seen.set(jz * nx + jx, hc);
          q.push([jx, jz, hc]);
        }
      }
    }
    sp = rebuildSpans(sp, () => true, extra);
    clean.tripodFreedCells = freed; clean.tripodSynthCells = synth;
  }

  const openLines = new Set();
  // 4e: doorways. A neighbour line is open if it crosses only reached raw spans with |Δh| ≤ stepM, cell by cell.
  {
    const by = new Map(sweeps.map((s, k) => [s.i, k]));
    const snapBlocked = sp.blocked.slice();
    let lines = 0, open = 0, shaved = 0;
    const toShave = new Set(), synthAt = new Map(), wallMemo = new Map();
    const wallAt = (c, h) => { const key = c * 65536 + h; if (!wallMemo.has(key)) wallMemo.set(key, boxBlocked(c, h)); return wallMemo.get(key); };
    for (const [ka, s] of sweeps.entries()) for (const n of s.neighbors ?? []) {
      const kb = by.get(n);
      if (kb === undefined || n <= s.i) continue;
      lines++;
      const t = sweeps[kb], ja = rawSeeds[ka], jb = rawSeeds[kb];
      if (ja < 0 || jb < 0 || !rawReached[ja] || !rawReached[jb]) continue;
      const ax = s.floor[0], az = s.floor[2], bx = t.floor[0], bz = t.floor[2];
      const len = Math.hypot(bx - ax, bz - az);
      const steps = Math.max(1, Math.ceil(len / (cfg.cellM / 4)));
      // Trace in raw span space; diagonal cell moves go through one of the two side cells.
      const path = []; // [x, z, h]
      let [cx, cz] = cellOf(ax, az), h = raw.h[ja], ok = true;
      path.push([ax, az, h]);
      const stepTo = (ix, iz) => { const j = spanNear(raw, iz * nx + ix, h, stepMm, (k) => rawReached[k] === 1); return j; };
      for (let k = 1; k <= steps && ok; k++) {
        const x = ax + ((bx - ax) * k) / steps, z = az + ((bz - az) * k) / steps;
        const [ix, iz] = cellOf(x, z);
        if (ix === cx && iz === cz) continue;
        if (ix !== cx && iz !== cz) {
          let j = stepTo(ix, cz);
          if (j < 0) j = stepTo(cx, iz);
          if (j < 0) { ok = false; break; }
          h = raw.h[j];
        }
        const j = stepTo(ix, iz);
        if (j < 0) { ok = false; break; }
        h = raw.h[j]; cx = ix; cz = iz;
        path.push([x, z, h]);
      }
      if (!ok || Math.abs(h - raw.h[jb]) > stepMm) continue;
      open++;
      openLines.add(`${s.i}-${n}`);
      const px = -(bz - az) / len, pz = (bx - ax) / len;
      // Lateral samples every half cell: carve out to hw (+ a quarter cell, so the cell row at hw is included); an obstacle
      // is only shaved if it continues at least two cells past that (so a wall keeps two cells and is never punched through).
      const half = cellMm / 2, kIn = Math.floor((hwMm + cellMm / 4) / half), kOut = kIn + 4;
      for (const [x, z, hl] of path) for (const side of [1, -1]) {
        // lateral sample k (index k-1) at k·cell/2. state 0 free; 1 obstacle: a blocked or pile span near hl, a wall (no
        // floor near hl, geometry in the body band) or clutter (a surface up to clearM above hl, nothing in the band);
        // 2 void: no floor near hl and nothing above it in the band.
        const cls = [];
        for (let k = 1; k <= kOut; k++) {
          const [ix, iz] = cellOf(x + (side * px * k * half) / 1000, z + (side * pz * k * half) / 1000);
          if (!inGrid(ix, iz)) { cls.push({ j: -1, state: 2 }); continue; }
          const cc = iz * nx + ix, j = spanNear(sp, cc, hl, stepMm);
          if (j >= 0) { cls.push({ j, state: snapBlocked[j] || sp.pile[j] ? 1 : 0 }); continue; }
          const clutter = spanNear(sp, cc, hl + (stepMm + clearMm) / 2, (clearMm - stepMm) / 2) >= 0;
          cls.push({ j: -1, c: cc, h: hl, state: clutter || wallAt(cc, hl) ? 1 : 2 });
        }
        const k1 = cls.findIndex((e) => e.state !== 0);
        if (k1 < 0 || k1 >= kIn) continue; // the corridor is already clear on this side
        let k2 = k1;
        while (k2 + 1 < kOut && cls[k2 + 1].state !== 0) k2++;
        if (k2 < kOut - 1) continue; // a thin obstacle inside the corridor (or one that ends just past its edge): keep it
        // A void counts as a floor gap (filled) only if an obstacle closes it off before kOut; an open void (a stairwell,
        // a floor edge) stops the carve.
        let kEnd = kIn;
        for (let k = k1; k < kIn; k++) {
          if (cls[k].state !== 2) continue;
          let closed = false;
          for (let m = k + 1; m < kOut; m++) if (cls[m].state === 1) { closed = true; break; }
          if (!closed) { kEnd = k; break; }
        }
        for (let k = k1; k < kEnd; k++) {
          if (cls[k].j >= 0) { if (cls[k].state === 1) toShave.add(cls[k].j); }
          else if (!synthAt.has(cls[k].c)) synthAt.set(cls[k].c, cls[k].h);
        }
      }
    }
    for (const j of [...toShave].sort((a, b) => a - b)) if (sp.blocked[j] || sp.pile[j]) { sp.blocked[j] = 0; sp.pile[j] = 0; sp.carved[j] = CARVED_DOOR; shaved++; }
    const extra = new Map();
    for (const c of [...synthAt.keys()].sort((a, b) => a - b)) {
      extra.set(c, [{ h: synthAt.get(c), walk: 1, ramp: 0, ny: 1000, nx: 0, nz: 0, blocked: 0, stairs: 0, carved: CARVED_DOOR }]);
    }
    sp = rebuildSpans(sp, () => true, extra);
    clean.doorSynthCells = extra.size;
    clean.doorLines = lines; clean.doorLinesOpen = open; clean.doorShavedCells = shaved;
  }

  // 4f: grow STAIRS across free spans.
  {
    const grow = Math.round(mm(cfg.stairGrowM) / cellMm);
    let front = [];
    for (let j = 0; j < sp.S; j++) if (sp.stairs[j] && !sp.blocked[j]) front.push(j);
    let grown = 0;
    for (let g = 0; g < grow; g++) {
      const next = [];
      for (const j of front) {
        const c = sp.col[j], ix = c % nx, iz = (c - ix) / nx;
        for (const [dx, dz] of D4) {
          const jx = ix + dx, jz = iz + dz;
          if (!inGrid(jx, jz)) continue;
          const nc = jz * nx + jx;
          for (let k = sp.start[nc]; k < sp.start[nc + 1]; k++) {
            if (sp.stairs[k] || sp.blocked[k] || sp.pile[k] || Math.abs(sp.h[k] - sp.h[j]) > stepMm) continue;
            sp.stairs[k] = 1; next.push(k); grown++;
          }
        }
      }
      front = next;
    }
    clean.stairGrownCells = grown;
  }

  // 5: flood fill.
  const seeds = sweeps.map((s) => seedOf(sp, s));
  let reached = flood(sp, nx, nz, stepMm, seeds, (k) => !sp.blocked[k] && !sp.pile[k]);
  // A pile that a raw-connected same-floor neighbour pair needs (people walked it: a ramp to a platform) is re-admitted:
  // the piles on the shortest free path between the pair's seeds become walkable. Repeat until no pair is broken.
  {
    const idx = new Map(sweeps.map((s, k) => [s.i, k]));
    const readmitted = new Set();
    for (let iter = 0; iter < 10; iter++) {
      const comp = components(sp, nx, nz, stepMm, (k) => reached[k] === 1).lab;
      let changed = false;
      for (const [a, b] of neighbourPairs(sweeps)) {
        const ka = idx.get(a), kb = idx.get(b), ja = seeds[ka], jb = seeds[kb];
        if (rawSweepComp[ka] < 0 || rawSweepComp[ka] !== rawSweepComp[kb] || ja < 0 || jb < 0) continue;
        if (reached[ja] && reached[jb] && comp[ja] === comp[jb]) continue;
        for (const j of spanPath(sp, nx, nz, stepMm, ja, jb, (k) => !sp.blocked[k])) {
          if (sp.pile[j] && !readmitted.has(sp.pileId[j])) { readmitted.add(sp.pileId[j]); changed = true; }
        }
      }
      if (!changed) break;
      for (let j = 0; j < sp.S; j++) if (sp.pile[j] && readmitted.has(sp.pileId[j])) sp.pile[j] = 0;
      reached = flood(sp, nx, nz, stepMm, seeds, (k) => !sp.blocked[k] && !sp.pile[k]);
    }
    clean.pilesReadmitted = readmitted.size;
  }

  // 6: layers.
  const layers = [];
  for (let l = 0; l < L; l++) layers.push({ height: new Int16Array(N).fill(NO_HEIGHT), flags: new Uint8Array(N), pick: new Int32Array(N).fill(-1), tripod: new Uint8Array(N) });
  let conflicts = 0;
  for (let c = 0; c < N; c++) {
    for (let l = 0; l < L; l++) {
      const fy = mm(floorHeights[l]);
      let best = -1, nIn = 0, kind = -1; // kind: 3 reached in band, 2 reached stairs of another band, 1 unblocked in band, 0 any in band
      for (let j = sp.start[c]; j < sp.start[c + 1]; j++) {
        const inBand = band(sp.h[j]) === l;
        let kj = -1;
        if (reached[j] && inBand) { kj = 3; nIn++; }
        else if (reached[j] && sp.stairs[j]) kj = 2;
        else if (inBand) kj = sp.blocked[j] ? 0 : 1;
        if (kj < 0) continue;
        let better = kj > kind;
        if (kj === kind) {
          // two reached surfaces in one band: the tripod disc's (known free floor), then STAIRS, then the lowest
          // (clutter below the body band is ignored: you walk on the floor under it)
          if (kj === 3) better = (sp.carved[j] === CARVED_TRIPOD) !== (sp.carved[best] === CARVED_TRIPOD) ? sp.carved[j] === CARVED_TRIPOD
            : sp.stairs[j] > sp.stairs[best];
          else if (kj === 2) better = Math.abs(sp.h[j] - fy) < Math.abs(sp.h[best] - fy);
          else better = false; // lowest
        }
        if (better) { best = j; kind = kj; }
      }
      if (nIn > 1) conflicts++;
      if (best < 0) continue;
      const lay = layers[l];
      lay.pick[c] = best;
      lay.tripod[c] = sp.carved[best] === CARVED_TRIPOD && reached[best] ? 1 : 0;
      lay.height[c] = Math.max(-32767, Math.min(32767, sp.h[best]));
      lay.flags[c] = FLAGS.FLOOR | (sp.blocked[best] ? FLAGS.BLOCKED : 0) | (reached[best] ? FLAGS.WALKABLE : 0)
        | (sp.stairs[best] && reached[best] ? FLAGS.STAIRS : 0) | (sp.carved[best] ? FLAGS.CARVED : 0);
    }
  }
  clean.layerConflictsResolved = conflicts;

  // Sweep cells per layer (band layer).
  const sweepCell = sweeps.map((s) => { const [ix, iz] = cellOf(s.floor[0], s.floor[2]); return { ix, iz, layer: band(mm(s.floor[1])) }; });

  // 7: pinholes, holes, ledges, SDF.
  const sdfClampMm = mm(cfg.sdfClampM);
  let holeCells = 0, pinholeCells = 0;
  for (let l = 0; l < L; l++) {
    const { height, flags } = layers[l];
    // Pinholes: a 4-connected group of ≤ pinholeMaxCells cells that are neither WALKABLE nor BLOCKED (no floor, or an
    // unreached surface), ringed only by walkable cells whose heights agree within stepM, becomes floor at their mean
    // height if the body band there is empty.
    {
      const seen = new Uint8Array(N), cand = (c) => !(flags[c] & (FLAGS.WALKABLE | FLAGS.BLOCKED));
      for (let s = 0; s < N; s++) {
        if (seen[s] || !cand(s)) continue;
        const grp = [s];
        seen[s] = 1;
        let ok = true, lo = 1e9, hi = -1e9, sum = 0, n = 0, stairs = 0;
        for (let q = 0; q < grp.length; q++) {
          const c = grp[q], ix = c % nx, iz = (c - ix) / nx;
          for (const [dx, dz] of D4) {
            const jx = ix + dx, jz = iz + dz;
            if (!inGrid(jx, jz)) { ok = false; continue; }
            const k = jz * nx + jx;
            if (flags[k] & FLAGS.WALKABLE) { lo = Math.min(lo, height[k]); hi = Math.max(hi, height[k]); sum += height[k]; n++; stairs |= flags[k] & FLAGS.STAIRS; }
            else if (cand(k)) { if (!seen[k]) { seen[k] = 1; grp.push(k); } }
            else ok = false; // touches a blocked cell
          }
        }
        if (!ok || grp.length > cfg.pinholeMaxCells || n === 0 || hi - lo > stepMm) continue;
        const h = Math.round(sum / n);
        if ((!stairs && band(h) !== l) || grp.some((c) => boxBlocked(c, h))) continue;
        for (const c of grp) { height[c] = h; flags[c] = FLAGS.FLOOR | FLAGS.WALKABLE | FLAGS.CARVED | stairs; pinholeCells++; }
      }
    }
    const walk = (c) => (flags[c] & FLAGS.WALKABLE) !== 0;
    const lab = new Int32Array(N).fill(-1), sizes = [], hasSweep = [];
    const queue = new Int32Array(N);
    for (let s = 0; s < N; s++) {
      if (lab[s] >= 0 || !walk(s)) continue;
      const id = sizes.length;
      let qh = 0, qt = 0, n = 0;
      lab[s] = id; queue[qt++] = s;
      while (qh < qt) {
        const c = queue[qh++], ix = c % nx, iz = (c - ix) / nx; n++;
        for (const [dx, dz] of D4) {
          const jx = ix + dx, jz = iz + dz;
          if (!inGrid(jx, jz)) continue;
          const k = jz * nx + jx;
          if (lab[k] >= 0 || !walk(k) || Math.abs(height[k] - height[c]) > stepMm) continue;
          lab[k] = id; queue[qt++] = k;
        }
      }
      sizes.push(n); hasSweep.push(false);
    }
    for (const sc of sweepCell) if (sc.layer === l && inGrid(sc.ix, sc.iz) && lab[sc.iz * nx + sc.ix] >= 0) hasSweep[lab[sc.iz * nx + sc.ix]] = true;
    for (let c = 0; c < N; c++) {
      if (lab[c] < 0 || hasSweep[lab[c]] || sizes[lab[c]] >= cfg.minHoleCells) continue;
      holeCells++;
      if (band(height[c]) === l) flags[c] &= ~(FLAGS.WALKABLE | FLAGS.STAIRS);
      else { flags[c] = 0; height[c] = NO_HEIGHT; } // a stair overlap of another band: drop it from this layer
    }
    layers[l].sdf = ledgesAndSdf(layers[l], nx, nz, stepMm, cellMm, sdfClampMm);
  }
  clean.holeCellsDropped = holeCells; clean.pinholeCells = pinholeCells;

  // Sweep results: walkable on the band layer, height within seedTolM, SDF ≥ r + sdfMarginM (bilinear at the floor point).
  const sdfAt = (l, x, z) => {
    const u = (mm(x) - x0) / cellMm - 0.5, v = (mm(z) - z0) / cellMm - 0.5;
    const i0 = Math.max(0, Math.min(nx - 2, Math.floor(u))), k0 = Math.max(0, Math.min(nz - 2, Math.floor(v)));
    const fu = u - i0, fv = v - k0, s = layers[l].sdf, c = k0 * nx + i0;
    return Math.round((s[c] * (1 - fu) + s[c + 1] * fu) * (1 - fv) + (s[c + nx] * (1 - fu) + s[c + nx + 1] * fu) * fv);
  };
  const needMm = radiusMm + mm(cfg.sweepSdfMarginM);
  const sweepOut = sweeps.map((s, k) => {
    const { ix, iz, layer } = sweepCell[k];
    const o = { i: s.i, layer, ...(s.floorIndex !== undefined && s.floorIndex !== layer ? { floorIndex: s.floorIndex } : {}), ix, iz };
    let reason = null, sdfMm = null;
    if (!inGrid(ix, iz)) reason = 'outside grid';
    else {
      const c = iz * nx + ix, f = layers[layer].flags[c];
      sdfMm = sdfAt(layer, s.floor[0], s.floor[2]);
      if (!(f & FLAGS.FLOOR)) reason = 'no floor';
      else if (!(f & FLAGS.WALKABLE)) reason = (f & FLAGS.BLOCKED) ? 'blocked' : 'not reached';
      else if (Math.abs(layers[layer].height[c] - mm(s.floor[1])) > seedTolMm) reason = 'height';
      else if (sdfMm < needMm) reason = 'sdf';
    }
    const stairs = inGrid(ix, iz) && (layers[layer].flags[iz * nx + ix] & FLAGS.STAIRS) !== 0;
    return { ...o, sdfMm, ...(stairs ? { stairs: true } : {}), ok: !reason, ...(reason ? { reason } : {}) };
  });

  // Route check (stats): raw-connected same-floor neighbour pairs < 8 m stay connected; also with SDF ≥ r everywhere.
  // For comparison, the same checks on the raw map's layers (O2 pick, same LEDGE/SDF rules).
  const rawLayers = [];
  for (let l = 0; l < L; l++) {
    const height = new Int16Array(N).fill(NO_HEIGHT), flags = new Uint8Array(N);
    for (let c = 0; c < N; c++) {
      let best = -1;
      const rank = (j) => (rawReached[j] ? 2 : raw.blocked[j] ? 0 : 1);
      for (let j = raw.start[c]; j < raw.start[c + 1]; j++) if (band(raw.h[j]) === l && (best < 0 || rank(j) > rank(best))) best = j;
      if (best < 0) continue;
      height[c] = raw.h[best];
      flags[c] = FLAGS.FLOOR | (rawReached[best] ? FLAGS.WALKABLE : 0);
    }
    const lay = { height, flags };
    lay.sdf = ledgesAndSdf(lay, nx, nz, stepMm, cellMm, sdfClampMm);
    rawLayers.push(lay);
  }
  const routes = routeCheck({ layers, nx, nz, stepMm, sweeps, sweepCell, rawSweepComp, radiusMm, cellMm, x0, z0, openLines });
  const rawRoutes = routeCheck({ layers: rawLayers, nx, nz, stepMm, sweeps, sweepCell, rawSweepComp, radiusMm, cellMm, x0, z0, openLines });
  routes.raw = { keptAtRadius: rawRoutes.keptAtRadius, straightClear: rawRoutes.straightClear, openLinesClear: rawRoutes.openLinesClear };

  // Serialize.
  const sections = [];
  const parts = [];
  let offset = 0;
  const add = (name, layer, type, arr) => {
    const buf = Buffer.from(arr.buffer, arr.byteOffset, arr.byteLength); // little-endian hosts only (asserted below)
    sections.push({ name, layer, type, offset, byteLength: buf.length });
    parts.push(buf);
    offset += buf.length;
    const pad = (4 - (offset % 4)) % 4;
    if (pad) { parts.push(Buffer.alloc(pad)); offset += pad; }
  };
  if (new Uint8Array(new Uint16Array([1]).buffer)[0] !== 1) throw new Error('big-endian host: not supported');
  for (let l = 0; l < L; l++) { add('height', l, 'int16', layers[l].height); add('flags', l, 'uint8', layers[l].flags); add('sdf', l, 'int16', layers[l].sdf); }
  const bin = Buffer.concat(parts);

  const count = (l, bit) => layers[l].flags.reduce((n, f) => n + ((f & bit) ? 1 : 0), 0);
  Object.assign(stats, {
    spans: sp.S, spansBlocked: sp.blocked.reduce((a, b) => a + b, 0), spansReached: reached.reduce((a, b) => a + b, 0),
    cleanup: clean, routes,
    perLayer: layers.map((_, l) => ({ floor: count(l, FLAGS.FLOOR), blocked: count(l, FLAGS.BLOCKED), walkable: count(l, FLAGS.WALKABLE), stairs: count(l, FLAGS.STAIRS), ledge: count(l, FLAGS.LEDGE), carved: count(l, FLAGS.CARVED) })),
    sweeps: sweepOut.length, sweepsWalkable: sweepOut.filter((s) => s.ok).length,
  });
  const header = {
    format: 'house-tour-walkmap', version: VERSION, stage: 'clean',
    frame: 'three.js Y-up metres; grid in XZ, cell index = iz*nx + ix, cell (ix,iz) starts at originMm + (ix,iz)*cellMm',
    cellMm, originMm: [x0, z0], nx, nz, layers: L, layerFloorY: floorHeights, noHeight: NO_HEIGHT, flags: FLAGS,
    params: {
      maxSlopeDeg: cfg.maxSlopeDeg, stepMm, clearMm, headMm, mergeMm, seedTolMm, radiusMm,
      stairMinSlopeDeg: cfg.stairMinSlopeDeg, stairMaxSlopeDeg: cfg.stairMaxSlopeDeg, stairMinRiseMm: mm(cfg.stairMinRiseM),
      stairDirMin: cfg.stairDirMin, stairGrowMm: mm(cfg.stairGrowM), minBlockCells: cfg.minBlockCells, minHoleCells: cfg.minHoleCells,
      tripodFreeMm: tripodMm, doorHalfWidthMm: hwMm, sdfClampMm, sdfSmooth: '3x3 [1 6 1]^2/64',
    },
    sections, binBytes: bin.length, binSha256: crypto.createHash('sha256').update(bin).digest('hex'),
    stats, sweeps: sweepOut,
  };
  // One key per line; arrays of objects one element per line (readable diffs, still deterministic).
  const json = '{\n' + Object.entries(header).map(([k, v]) => `  ${JSON.stringify(k)}: ` + (Array.isArray(v) && typeof v[0] === 'object'
    ? '[\n' + v.map((e) => '    ' + JSON.stringify(e)).join(',\n') + '\n  ]' : JSON.stringify(v))).join(',\n') + '\n}\n';
  return { bin, json, header, layers: layers.map(({ height, flags, sdf }) => ({ height, flags, sdf })), raw: { sweepComp: rawSweepComp } };
}

/** Sets LEDGE on a layer (walkable cells next to a walkable 4-neighbour more than stepMm higher or lower; never on a tripod
 *  disc cell, the cell outside it takes the flag) and returns its SDF (obstacle = not WALKABLE, or LEDGE). */
function ledgesAndSdf({ height, flags, tripod }, nx, nz, stepMm, cellMm, clampMm) {
  const N = nx * nz, obstacle = new Uint8Array(N);
  const walk = (c) => (flags[c] & FLAGS.WALKABLE) !== 0;
  for (let c = 0; c < N; c++) {
    if (!walk(c)) { obstacle[c] = 1; continue; }
    if (tripod && tripod[c]) continue;
    const ix = c % nx, iz = (c - ix) / nx;
    for (const [dx, dz] of D4) {
      const jx = ix + dx, jz = iz + dz;
      if (jx < 0 || jz < 0 || jx >= nx || jz >= nz) continue;
      const k = jz * nx + jx;
      if (walk(k) && Math.abs(height[k] - height[c]) > stepMm) { flags[c] |= FLAGS.LEDGE; obstacle[c] = 1; break; }
    }
  }
  return signedDistanceMm(obstacle, nx, nz, cellMm, clampMm);
}

/** Connectivity on the layered output: nodes (layer, cell) WALKABLE; 4-neighbour edges on a layer with |Δh| ≤ stepMm;
 *  layer edges where a cell is walkable on two layers at the same height (a STAIRS overlap). minSdf filters nodes. */
export function layerComponents(layers, nx, nz, stepMm, minSdf = -Infinity) {
  const N = nx * nz, L = layers.length, lab = new Int32Array(N * L).fill(-1), queue = new Int32Array(N * L);
  const ok = (l, c) => (layers[l].flags[c] & FLAGS.WALKABLE) !== 0 && layers[l].sdf[c] >= minSdf;
  let n = 0;
  for (let s = 0; s < N * L; s++) {
    const sl = Math.floor(s / N), sc = s - sl * N;
    if (lab[s] >= 0 || !ok(sl, sc)) continue;
    let qh = 0, qt = 0;
    lab[s] = n; queue[qt++] = s;
    while (qh < qt) {
      const u = queue[qh++], l = Math.floor(u / N), c = u - l * N, ix = c % nx, iz = (c - ix) / nx, h = layers[l].height[c];
      for (const [dx, dz] of D4) {
        const jx = ix + dx, jz = iz + dz;
        if (jx < 0 || jz < 0 || jx >= nx || jz >= nz) continue;
        const k = jz * nx + jx, v = l * N + k;
        if (lab[v] >= 0 || !ok(l, k) || Math.abs(layers[l].height[k] - h) > stepMm) continue;
        lab[v] = n; queue[qt++] = v;
      }
      for (let m = 0; m < L; m++) {
        const v = m * N + c;
        if (m === l || lab[v] >= 0 || !ok(m, c) || layers[m].height[c] !== h) continue;
        lab[v] = n; queue[qt++] = v;
      }
    }
    n++;
  }
  return lab;
}

function routeCheck({ layers, nx, nz, stepMm, sweeps, sweepCell, rawSweepComp, radiusMm, cellMm, x0, z0, openLines }) {
  const N = nx * nz;
  const labAll = layerComponents(layers, nx, nz, stepMm), labR = layerComponents(layers, nx, nz, stepMm, radiusMm);
  const idx = new Map(sweeps.map((s, k) => [s.i, k]));
  const node = (k) => sweepCell[k].layer * N + sweepCell[k].iz * nx + sweepCell[k].ix;
  let pairs = 0, rawConnected = 0, kept = 0, keptR = 0;
  const closed = [], closedR = [];
  for (const [a, b] of neighbourPairs(sweeps)) {
    pairs++;
    const ka = idx.get(a), kb = idx.get(b);
    if (rawSweepComp[ka] < 0 || rawSweepComp[ka] !== rawSweepComp[kb]) continue;
    rawConnected++;
    const la = labAll[node(ka)], lb = labAll[node(kb)];
    if (la >= 0 && la === lb) kept++; else closed.push([a, b]);
    const ra = labR[node(ka)], rb = labR[node(kb)];
    if (ra >= 0 && ra === rb) keptR++; else closedR.push([a, b]);
  }
  // Straight-line clearance (a predictor for the O1/O4 probe's straight neighbour walks): every 25 mm along the segment,
  // outside the 0.35 m arrival discs, the walkable cell (any layer) nearest the interpolated height must have SDF ≥ r.
  let straight = 0, open = 0, openClear = 0;
  const notClear = [];
  for (const [a, b] of neighbourPairs(sweeps)) {
    const A = sweeps[idx.get(a)].floor, B = sweeps[idx.get(b)].floor, len = Math.hypot(B[0] - A[0], B[2] - A[2]);
    const n = Math.ceil((len * 1000) / 25);
    let clear = true;
    for (let k = 0; k <= n && clear; k++) {
      const t = k / n;
      if (t * len < 0.35 || (1 - t) * len < 0.35) continue;
      const x = A[0] + (B[0] - A[0]) * t, y = Math.round((A[1] + (B[1] - A[1]) * t) * 1000), z = A[2] + (B[2] - A[2]) * t;
      const c = Math.floor((Math.round(z * 1000) - z0) / cellMm) * nx + Math.floor((Math.round(x * 1000) - x0) / cellMm);
      let best = -1;
      for (let l = 0; l < layers.length; l++) {
        if (!(layers[l].flags[c] & FLAGS.WALKABLE)) continue;
        if (best < 0 || Math.abs(layers[l].height[c] - y) < Math.abs(layers[best].height[c] - y)) best = l;
      }
      clear = best >= 0 && layers[best].sdf[c] >= radiusMm;
    }
    if (clear) straight++;
    if (openLines.has(`${a}-${b}`)) { open++; if (clear) openClear++; else notClear.push([a, b]); }
  }
  return { pairs, rawConnected, kept, closed, keptAtRadius: keptR, closedAtRadius: closedR, straightClear: straight,
    openLines: open, openLinesClear: openClear, openLinesNotClear: notClear };
}

/** Parse walkmap.json + walkmap.bin back into typed arrays: { header, get(name, layer) }. */
export function readWalkmap(json, bin) {
  const header = typeof json === 'string' ? JSON.parse(json) : json;
  const ab = bin.buffer.slice(bin.byteOffset, bin.byteOffset + bin.byteLength);
  const T = { int16: Int16Array, uint8: Uint8Array, uint16: Uint16Array, int32: Int32Array, float32: Float32Array };
  return {
    header,
    get(name, layer = 0) {
      const s = header.sections.find((x) => x.name === name && x.layer === layer);
      if (!s) return null;
      const A = T[s.type];
      return new A(ab, s.offset, s.byteLength / A.BYTES_PER_ELEMENT);
    },
  };
}

/** Review images per layer, top view, +X right, +Z down, 2 px per cell; sweeps = yellow (ok) or magenta (not).
 *  walkmap-L<k>.png: walkable = grey by height (dark = 0.5 m below the floor, white = 1.5 m above), stairs = cyan,
 *  carved = green tint, ledge = orange, blocked = red, floor not reached = dark blue, no floor = black.
 *  walkmap-sdf-L<k>.png: SDF: obstacles black, SDF < r red, then blue → white up to 1 m. */
export async function writeReviewPngs(header, layers, dir) {
  const { default: sharp } = await import('sharp');
  fs.mkdirSync(dir, { recursive: true });
  const { nx, nz } = header, S = 2, files = [], r = header.params.radiusMm;
  for (let l = 0; l < layers.length; l++) {
    for (const kind of ['map', 'sdf']) {
      const img = Buffer.alloc(nx * nz * 3 * S * S);
      const put = (ix, iz, rr, g, b) => {
        if (ix < 0 || iz < 0 || ix >= nx || iz >= nz) return;
        for (let dy = 0; dy < S; dy++) for (let dx = 0; dx < S; dx++) {
          const o = ((iz * S + dy) * nx * S + ix * S + dx) * 3;
          img[o] = rr; img[o + 1] = g; img[o + 2] = b;
        }
      };
      const { height, flags, sdf } = layers[l];
      for (let iz = 0; iz < nz; iz++) for (let ix = 0; ix < nx; ix++) {
        const c = iz * nx + ix, f = flags[c];
        if (kind === 'sdf') {
          const d = sdf[c];
          if (d <= 0) continue;
          if (d < r) put(ix, iz, 190, 40, 40);
          else { const t = Math.min(1, (d - r) / 750); put(ix, iz, Math.round(40 + 215 * t), Math.round(70 + 185 * t), 230); }
          continue;
        }
        if (f & FLAGS.LEDGE) put(ix, iz, 255, 140, 0);
        else if (f & FLAGS.STAIRS) put(ix, iz, 0, 220, 230);
        else if (f & FLAGS.WALKABLE) {
          const v = 90 + Math.max(0, Math.min(165, Math.round((height[c] - header.layerFloorY[l] * 1000 + 500) / 12)));
          if (f & FLAGS.CARVED) put(ix, iz, v >> 1, Math.min(255, v + 40), v >> 1); else put(ix, iz, v, v, v);
        } else if (f & FLAGS.BLOCKED) put(ix, iz, 200, 30, 30);
        else if (f & FLAGS.FLOOR) put(ix, iz, 30, 40, 110);
      }
      for (const s of header.sweeps) {
        if (s.layer !== l) continue;
        for (let d = -1; d <= 1; d++) { put(s.ix + d, s.iz, ...(s.ok ? [255, 230, 0] : [255, 0, 255])); put(s.ix, s.iz + d, ...(s.ok ? [255, 230, 0] : [255, 0, 255])); }
      }
      const file = path.join(dir, kind === 'map' ? `walkmap-L${l}.png` : `walkmap-sdf-L${l}.png`);
      await sharp(img, { raw: { width: nx * S, height: nz * S, channels: 3 } }).png().toFile(file);
      files.push(file);
    }
  }
  return files;
}

function summary(header) {
  const st = header.stats, cl = st.cleanup, rt = st.routes;
  return [
    `raw: spans=${st.raw.spans} blocked=${st.raw.spansBlocked} reached=${st.raw.spansReached} layerConflicts=${st.raw.layerConflicts} sweeps=${st.raw.sweepsWalkable}`,
    `clean: spans=${st.spans} blocked=${st.spansBlocked} reached=${st.spansReached}`,
    `cleanup: cracks=${cl.crackCells} specks=${cl.specksFreedCells} piles=${cl.pileCells} (readmitted ${cl.pilesReadmitted} comps) stairs=${cl.stairs.length} comps (${cl.stairs.map((s) => `${s.cells}c ${s.loMm}..${s.hiMm}`).join(', ')}) steepDropped=${cl.steepDropped}`,
    `  tripod freed=${cl.tripodFreedCells} synth=${cl.tripodSynthCells}; doors lines=${cl.doorLines} open=${cl.doorLinesOpen} shaved=${cl.doorShavedCells} synth=${cl.doorSynthCells}; stairGrown=${cl.stairGrownCells}; conflictsResolved=${cl.layerConflictsResolved}; holes=${cl.holeCellsDropped} pinholes=${cl.pinholeCells}`,
    ...st.perLayer.map((s, l) => `  L${l}: ${JSON.stringify(s)}`),
    `routes: pairs=${rt.pairs} rawConnected=${rt.rawConnected} kept=${rt.kept} closed=${JSON.stringify(rt.closed)} keptAtRadius=${rt.keptAtRadius} (raw ${rt.raw.keptAtRadius}) straightClear=${rt.straightClear}/${rt.pairs} (raw ${rt.raw.straightClear}) open lines clear=${rt.openLinesClear}/${rt.openLines} (raw ${rt.raw.openLinesClear}) not: ${JSON.stringify(rt.openLinesNotClear)}`,
    `sweeps ok ${st.sweepsWalkable}/${st.sweeps}`,
    ...header.sweeps.filter((s) => !s.ok).map((s) => `  sweep ${s.i} (L${s.layer}, cell ${s.ix},${s.iz}, sdf ${s.sdfMm}): ${s.reason}`),
  ].join('\n');
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const args = Object.fromEntries(process.argv.slice(2).reduce((a, x, i, v) => (x.startsWith('--') ? [...a, [x.slice(2), v[i + 1]]] : a), []));
  if (args['sweep-clear']) {
    for (const v of args['sweep-clear'].split(',').map(Number)) {
      const cfg = { ...CONFIG.walk, clearM: v };
      const { header } = buildWalkmap({ cfg, cast: castColumns({ cfg }) });
      const st = header.stats;
      const walk = st.perLayer.reduce((a, s) => a + s.walkable, 0);
      const minSdf = Math.min(...header.sweeps.map((s) => s.sdfMm ?? -1e9));
      console.log(`clearM=${v}: walkable cells=${walk} blocked spans=${st.spansBlocked} sweeps ok=${st.sweepsWalkable}/${st.sweeps} min sweep sdf=${minSdf} mm routes kept=${st.routes.kept}/${st.routes.rawConnected} at r=${st.routes.keptAtRadius}/${st.routes.rawConnected}`);
    }
  } else {
    const outDir = path.resolve(here, args.out ?? DATA_DIR);
    const t0 = process.hrtime.bigint();
    const { bin, json, header, layers } = buildWalkmap();
    const ms = Number((process.hrtime.bigint() - t0) / 1000000n);
    fs.writeFileSync(path.join(outDir, 'walkmap.bin'), bin);
    fs.writeFileSync(path.join(outDir, 'walkmap.json'), json);
    console.log(`walkmap ${header.nx}×${header.nz}×${header.layers} @ ${header.cellMm} mm, ${bin.length} B, built in ${ms} ms`);
    console.log(summary(header));
    const files = await writeReviewPngs(header, layers, path.resolve(here, args.png ?? 'out'));
    console.log(`review: ${files.map((f) => path.relative(process.cwd(), f)).join(', ')}`);
  }
}
