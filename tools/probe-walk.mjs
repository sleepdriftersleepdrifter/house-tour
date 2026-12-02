// O1 + O4: walk probe. Measures how the character body gets around the scanned house.
// usage: node probe-walk.mjs [--engine capsule|walkmap] [--mode walks|paths|random-trap|offmap|all] [--out out/walk-report.json]
// Deterministic: no wall-clock input except the (reported, never gated) step timing.
//
// Modes (O4 metric, changed by the human on 2026-12-02: straight lines conflict with solid furniture, decision 1):
//   paths        the gate. For each same-floor neighbour pair < 8 m (both directions), A* on the walker's grid (walker.js
//                walkGrid: WALKABLE cells with SDF ≥ the walker's radius, 8-connected without corner cutting, |Δh| ≤ stepM,
//                layer links on cells both layers share, deterministic tie-breaking), then the body follows the path at
//                walkSpeed, steering at a waypoint lookaheadM ahead. Counts: arrived, failed (has a map path, did not
//                arrive: a walker failure) and noPath (map connectivity, not the walker).
//   walks        report only (O1): straight steering at the target; with furniture solid, many lines legitimately hit it.
//   random-trap  2000 seeded starts on WALKABLE cells near sweeps; trapped = no direction of 16 moves 0.5 m in 1 s.
//   offmap       report only: the O1 random teleports (down-ray hits near sweeps, on or off the walkable map) and how far
//                the body ends above the hit after settling (the walker's unstuck move).
// Raised (all modes): at every step, feet y minus the walkmap floor height under the feet (the highest cell under the
// footprint, radius walk.footprintM, on the body's layer: walker.layer, or for the capsule the layer whose floor there is
// nearest below the feet) must stay ≤ 0.10 m.
// A walk or state counts once.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import * as THREE from '../game/node_modules/three/build/three.module.js';
import { createBVH, floorIndexAt } from '../game/src/player/collision.js';
import { createBody } from '../game/src/player/collision.js';
import { createWalker, walkGrid } from '../game/src/player/walker.js';
import { parseWalkmap } from '../game/src/player/walkmap.js';
import { CONFIG } from '../game/src/config.js';
import { loadHouseGeometry } from '../game/test/unit/_house.js';

const here = path.dirname(fileURLToPath(import.meta.url));
const args = Object.fromEntries(process.argv.slice(2).reduce((a, x, i, v) => (x.startsWith('--') ? [...a, [x.slice(2), v[i + 1]]] : a), []));
const engine = args.engine ?? 'capsule';
const mode = args.mode ?? 'all';
const outFile = path.resolve(here, args.out ?? 'out/walk-report.json');

const P = CONFIG.player;
const DT = 1 / 60;
const MAX_NEIGHBOUR_M = 8, ARRIVE_M = 0.35, RAISED_M = 0.10, TRAP_MOVE_M = 0.5, CLUSTER_M = 0.6, LOOKAHEAD_M = 0.4;

const geo = loadHouseGeometry();
const bvh = createBVH(geo);
const dataDir = path.join(here, '../game/public/data');
// Shipped data (game/public/data/sweeps.json): `floor` is already three.js Y-up, aligned sweeps only.
const sweeps = JSON.parse(fs.readFileSync(path.join(dataDir, 'sweeps.json'), 'utf8')).sweeps.map((s) => ({
  index: s.i, floorIndex: s.floorIndex, neighbors: s.neighbors,
  p: new THREE.Vector3(...s.pos), f: new THREE.Vector3(...s.floor),
}));
const by = new Map(sweeps.map((s) => [s.index, s]));
// The walkmap: the walker's world, the planner's grid and the floor reference for "raised" (for both engines).
const walkmap = parseWalkmap(fs.readFileSync(path.join(dataDir, 'walkmap.json'), 'utf8'), fs.readFileSync(path.join(dataDir, 'walkmap.bin')));
const grid = walkGrid(walkmap);
const { nx, nz, cellM, x0, z0, noHeight } = walkmap;
const N = nx * nz, NL = grid.layers.length, WALKABLE = walkmap.flags.WALKABLE;
const sweepLayer = new Map(walkmap.header.sweeps.map((s) => [s.i, s]));

/** Engine factory: every engine returns the body interface { feet, step(dx,dz,dt), set(x,y,z) }. */
function newBody() {
  if (engine === 'capsule') return createBody(bvh);
  if (engine === 'walkmap') return createWalker(walkmap);
  throw new Error(`unknown engine "${engine}" (capsule | walkmap)`);
}

const hdist = (a, b) => Math.hypot(a.x - b.x, a.z - b.z);
const round = (v, n = 3) => Math.round(v * 10 ** n) / 10 ** n;
const cellOf = (x, z) => {
  const ix = Math.floor((x - x0) / cellM), iz = Math.floor((z - z0) / cellM);
  return ix < 0 || iz < 0 || ix >= nx || iz >= nz ? -1 : iz * nx + ix;
};

const FOOT_CELLS = (() => { // cell offsets within the walker's footprint (CONFIG.walk.footprintM) of the feet's cell
  const R = Math.ceil(CONFIG.walk.footprintM / cellM), out = [];
  for (let dz = -R; dz <= R; dz++) for (let dx = -R; dx <= R; dx++) if (Math.hypot(dx, dz) * cellM <= CONFIG.walk.footprintM) out.push([dx, dz]);
  return out;
})();
/** Highest walkmap floor (m) under the footprint on layer l, or NaN. */
function footFloor(l, ix, iz) {
  let best = -Infinity;
  for (const [dx, dz] of FOOT_CELLS) {
    const jx = ix + dx, jz = iz + dz;
    if (jx < 0 || jz < 0 || jx >= nx || jz >= nz) continue;
    const h = grid.layers[l].h[jz * nx + jx];
    if (h !== noHeight && h > best) best = h;
  }
  return best === -Infinity ? NaN : best / 1000;
}
/** Walkmap floor height (m) under the feet: the highest cell under the footprint on the body's layer (walker), or on
 *  the layer whose floor there is nearest below the feet (capsule). NaN off the map. */
function floorUnder(b) {
  const c = cellOf(b.feet.x, b.feet.z);
  if (c < 0) return NaN;
  const ix = c % nx, iz = (c - ix) / nx;
  if (b.layer !== undefined) return footFloor(b.layer, ix, iz);
  let best = NaN;
  for (let l = 0; l < NL; l++) {
    const h = footFloor(l, ix, iz);
    if (h <= b.feet.y + 0.05 && !(h <= best)) best = h;
  }
  return best;
}

// Climb tracking: `raise.on` is set per walk/state; every step updates the worst rise above the floor.
const raise = { worst: -Infinity };
// performance.now(), not process.hrtime.bigint(): the BigInt it returns is allocated inside the timed window, so a GC
// scavenge could be charged to a step.
let stepMsSum = 0, stepCount = 0, stepWorstMs = 0, stepsOver1ms = 0;
function step(b, dx, dz) {
  const t0 = performance.now();
  b.step(dx, dz, DT);
  const d = performance.now() - t0;
  stepMsSum += d; stepCount++;
  if (d > stepWorstMs) stepWorstMs = d;
  if (d > 1) stepsOver1ms++;
  const f = floorUnder(b);
  if (!Number.isNaN(f) && b.feet.y - f > raise.worst) raise.worst = b.feet.y - f;
}
const settle = (b, n) => { for (let i = 0; i < n; i++) step(b, 0, 0); };
/** Run fn with climb tracking; returns [fn's result, true if any step rose more than RAISED_M above the floor]. */
function tracked(fn) { raise.worst = -Infinity; const r = fn(); return [r, raise.worst > RAISED_M]; }

/** Walk straight at (tx, tz) at walkSpeed until within ARRIVE_M or timeout. Returns seconds taken or -1. */
function walkTo(b, tx, tz, maxT) {
  for (let t = 0; t < maxT; t += DT) {
    const dx = tx - b.feet.x, dz = tz - b.feet.z, d = Math.hypot(dx, dz);
    if (d <= ARRIVE_M) return t;
    step(b, dx / d * P.walkSpeed * DT, dz / d * P.walkSpeed * DT);
  }
  return Math.hypot(tx - b.feet.x, tz - b.feet.z) <= ARRIVE_M ? maxT : -1;
}

/** Trap test: from the current state, push in 16 directions for 1 s each. Returns the number of directions that move > 0.5 m. */
function freeDirections(b) {
  const x0_ = b.feet.x, y0 = b.feet.y, z0_ = b.feet.z;
  let free = 0;
  for (let k = 0; k < 16; k++) {
    b.set(x0_, y0, z0_);
    settle(b, 10);
    const sx = b.feet.x, sz = b.feet.z;
    const a = (k / 16) * Math.PI * 2, cx = Math.cos(a), cz = Math.sin(a);
    for (let i = 0; i < 60; i++) step(b, cx * P.walkSpeed * DT, cz * P.walkSpeed * DT);
    if (Math.hypot(b.feet.x - sx, b.feet.z - sz) > TRAP_MOVE_M) free++;
  }
  return free;
}

function neighbourWalks() {
  const pairs = [];
  for (const a of sweeps) for (const n of a.neighbors) {
    const b = by.get(n);
    if (!b || b.floorIndex !== a.floorIndex || hdist(a.f, b.f) >= MAX_NEIGHBOUR_M) continue;
    pairs.push([a, b]);
  }
  return pairs;
}

function runWalks() {
  const pairs = neighbourWalks();
  const body = newBody();
  let blocked = 0, raised = 0, trapped = 0, narrow = 0;
  const endpoints = [];
  for (const [a, b] of pairs) {
    const [ok, rose] = tracked(() => {
      body.set(a.f.x, a.f.y, a.f.z);
      settle(body, 30);
      const d = hdist(a.f, b.f);
      return walkTo(body, b.f.x, b.f.z, 2.5 * (d / P.walkSpeed) + 1) >= 0;
    });
    if (rose) raised++;
    if (ok) continue;
    blocked++;
    endpoints.push({ x: body.feet.x, y: body.feet.y, z: body.feet.z, from: a.index, to: b.index });
    const ex = body.feet.x, ey = body.feet.y, ez = body.feet.z;
    body.set(ex, ey, ez);
    settle(body, 10);
    const free = freeDirections(body);
    if (free === 0) trapped++; else if (free <= 3) narrow++;
  }
  // Cluster blocked endpoints (greedy, in order) within CLUSTER_M.
  const clusters = [];
  for (const e of endpoints) {
    const c = clusters.find((q) => Math.hypot(q.x - e.x, q.z - e.z) < CLUSTER_M && Math.abs(q.y - e.y) < 1);
    if (c) c.n++; else clusters.push({ x: e.x, y: e.y, z: e.z, n: 1 });
  }
  clusters.sort((p, q) => q.n - p.n);
  return {
    note: 'straight-line steering, report only (O4)',
    walks: pairs.length, blocked, raised, trapped, canMoveInOnly1to3Of16: narrow,
    stuckSpots: clusters.length,
    worstSpots: clusters.slice(0, 5).map((c) => ({ x: round(c.x, 2), y: round(c.y, 2), z: round(c.z, 2), count: c.n })),
  };
}

// ── A* on the walker's grid ──────────────────────────────────────────────────────────────────────────────────────────
const free = (l, c) => (grid.layers[l].f[c] & WALKABLE) && grid.layers[l].sdf[c] >= grid.rMm;
const D8 = [[1, 0], [-1, 0], [0, 1], [0, -1], [1, 1], [1, -1], [-1, 1], [-1, -1]];
const gScore = new Float64Array(N * NL), came = new Int32Array(N * NL), stamp = new Int32Array(N * NL), closed = new Int32Array(N * NL);
let run = 0;
/** Shortest path (node ids l·N + c) from node s to node t, or null. Ties broken by f, then node id (deterministic). */
function astar(s, t) {
  run++;
  const tc = t % N, tx = tc % nx, tz = (tc - tx) / nx;
  const hOf = (c) => { const dx = Math.abs(c % nx - tx), dz = Math.abs(Math.floor(c / nx) - tz); return Math.max(dx, dz) + (Math.SQRT2 - 1) * Math.min(dx, dz); };
  const heapN = [], heapF = [];
  const less = (i, j) => heapF[i] < heapF[j] || (heapF[i] === heapF[j] && heapN[i] < heapN[j]);
  const swap = (i, j) => { [heapN[i], heapN[j]] = [heapN[j], heapN[i]]; [heapF[i], heapF[j]] = [heapF[j], heapF[i]]; };
  const push = (u, f) => {
    heapN.push(u); heapF.push(f);
    for (let i = heapN.length - 1; i > 0;) { const p = (i - 1) >> 1; if (!less(i, p)) break; swap(i, p); i = p; }
  };
  const pop = () => {
    const u = heapN[0], last = heapN.length - 1;
    swap(0, last); heapN.pop(); heapF.pop();
    for (let i = 0; ;) {
      const l = 2 * i + 1, r = l + 1; let m = i;
      if (l < heapN.length && less(l, m)) m = l;
      if (r < heapN.length && less(r, m)) m = r;
      if (m === i) break; swap(i, m); i = m;
    }
    return u;
  };
  const relax = (u, v, cost) => {
    const g = gScore[u] + cost;
    if (stamp[v] === run && g >= gScore[v]) return;
    stamp[v] = run; gScore[v] = g; came[v] = u;
    push(v, g + hOf(v % N));
  };
  stamp[s] = run; gScore[s] = 0; came[s] = -1;
  push(s, hOf(s % N));
  while (heapN.length) {
    const u = pop();
    if (closed[u] === run) continue;
    closed[u] = run;
    if (u === t) {
      const out = [];
      for (let v = t; v >= 0; v = came[v]) out.push(v);
      return out.reverse();
    }
    const l = Math.floor(u / N), c = u - l * N, ix = c % nx, iz = (c - ix) / nx, L = grid.layers[l], h = L.h[c];
    for (const [dx, dz] of D8) {
      const jx = ix + dx, jz = iz + dz;
      if (jx < 0 || jz < 0 || jx >= nx || jz >= nz) continue;
      const v = jz * nx + jx;
      if (!free(l, v) || Math.abs(L.h[v] - h) > grid.stepMm) continue;
      if (dx && dz) { // no corner cutting: both orthogonal cells must be free too
        const a = iz * nx + jx, b = jz * nx + ix;
        if (!free(l, a) || !free(l, b) || Math.abs(L.h[a] - h) > grid.stepMm || Math.abs(L.h[b] - h) > grid.stepMm) continue;
      }
      relax(u, l * N + v, dx && dz ? Math.SQRT2 : 1);
    }
    for (let m = 0; m < NL; m++) if (m !== l && free(m, c) && grid.layers[m].h[c] === h) relax(u, m * N + c, 0);
  }
  return null;
}
const sweepNode = (s) => { const w = sweepLayer.get(s.index); return w.layer * N + w.iz * nx + w.ix; };
const centre = (u) => { const c = u % N, ix = c % nx; return [x0 + (ix + 0.5) * cellM, z0 + ((c - ix) / nx + 0.5) * cellM]; };

/** Follow waypoints [[x, z], ...] at walkSpeed, steering at the first waypoint ≥ LOOKAHEAD_M ahead of the closest one. */
function followPath(b, pts, target, maxT) {
  let k = 0;
  for (let t = 0; t < maxT; t += DT) {
    if (Math.hypot(target.x - b.feet.x, target.z - b.feet.z) <= ARRIVE_M) return true;
    let best = Infinity;
    for (let j = k, e = Math.min(pts.length, k + 40); j < e; j++) {
      const d = Math.hypot(pts[j][0] - b.feet.x, pts[j][1] - b.feet.z);
      if (d < best) { best = d; k = j; }
    }
    let j = k;
    while (j < pts.length - 1 && Math.hypot(pts[j][0] - b.feet.x, pts[j][1] - b.feet.z) < LOOKAHEAD_M) j++;
    const dx = pts[j][0] - b.feet.x, dz = pts[j][1] - b.feet.z, d = Math.hypot(dx, dz);
    if (d > 1e-6) step(b, dx / d * P.walkSpeed * DT, dz / d * P.walkSpeed * DT);
    else step(b, 0, 0);
  }
  return Math.hypot(target.x - b.feet.x, target.z - b.feet.z) <= ARRIVE_M;
}

function runPaths() {
  const pairs = neighbourWalks();
  const body = newBody();
  let arrived = 0, raised = 0;
  const failed = [], noPath = new Set(), raisedWalks = [];
  for (const [a, b] of pairs) {
    const p = astar(sweepNode(a), sweepNode(b));
    if (!p) { noPath.add(a.index < b.index ? `${a.index}-${b.index}` : `${b.index}-${a.index}`); continue; }
    const pts = p.map(centre);
    let len = 0;
    for (let i = 1; i < pts.length; i++) len += Math.hypot(pts[i][0] - pts[i - 1][0], pts[i][1] - pts[i - 1][1]);
    const [ok, rose] = tracked(() => {
      body.set(a.f.x, a.f.y, a.f.z);
      settle(body, 30);
      return followPath(body, pts, b.f, 2.5 * (len / P.walkSpeed) + 1);
    });
    if (rose) { raised++; raisedWalks.push(`${a.index}->${b.index} (+${round(raise.worst, 2)} m)`); }
    if (ok) arrived++;
    else failed.push({ walk: `${a.index}->${b.index}`, pathM: round(len, 2), end: body.feet.toArray().map((v) => round(v, 2)) });
  }
  const closedAtRadius = new Set((walkmap.header.stats.routes.closedAtRadius ?? []).map(([p, q]) => `${Math.min(p, q)}-${Math.max(p, q)}`));
  const noPathPairs = [...noPath].sort((p, q) => p.split('-')[0] - q.split('-')[0] || p.split('-')[1] - q.split('-')[1]);
  return {
    walks: pairs.length, arrived, failed: failed.length, failedWalks: failed,
    noPathWalks: pairs.length - arrived - failed.length,
    noPathPairs: noPathPairs.length, noPathList: noPathPairs,
    noPathNotInO3ClosedAtRadius: noPathPairs.filter((k) => !closedAtRadius.has(k)),
    raised, raisedWalks, radiusMm: grid.rMm,
  };
}

/** Tripod overlap: capsule segment from floor+r+0.05 to floor+h-r penetrating the mesh by more than 1 cm. */
function runTripod() {
  const r = P.radius, h = P.height;
  const seg = new THREE.Line3(), box = new THREE.Box3(), tp = new THREE.Vector3(), cp = new THREE.Vector3();
  let overlaps = 0;
  for (const s of sweeps) {
    seg.start.set(s.f.x, s.f.y + r + 0.05, s.f.z);
    seg.end.set(s.f.x, s.f.y + h - r, s.f.z);
    box.makeEmpty(); box.expandByPoint(seg.start); box.expandByPoint(seg.end);
    box.min.addScalar(-r); box.max.addScalar(r);
    const hit = bvh.shapecast({
      intersectsBounds: (bb) => bb.intersectsBox(box),
      intersectsTriangle: (tri) => tri.closestPointToSegment(seg, tp, cp) < r - 0.01,
    });
    if (hit) overlaps++;
  }
  return { sweeps: sweeps.length, overlaps };
}

// Small seeded PRNG (mulberry32) so the random modes are reproducible.
function rng(seed) {
  let a = seed >>> 0;
  return () => { a = (a + 0x6D2B79F5) >>> 0; let t = a; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
}

/** Random starts on WALKABLE cells within 3 m of a random sweep, on the sweep's layer, at the cell's floor height. */
function runRandomTrap(count = 2000, seed = 1) {
  const rand = rng(seed), body = newBody();
  let n = 0, trapped = 0, raised = 0, tries = 0;
  while (n < count && tries++ < count * 50) {
    const s = sweeps[Math.floor(rand() * sweeps.length)];
    const ang = rand() * Math.PI * 2, rad = Math.sqrt(rand()) * 3;
    const x = s.f.x + Math.cos(ang) * rad, z = s.f.z + Math.sin(ang) * rad, c = cellOf(x, z), l = sweepLayer.get(s.index).layer;
    if (c < 0 || !(grid.layers[l].f[c] & WALKABLE)) continue;
    n++;
    const [free, rose] = tracked(() => {
      body.set(x, grid.layers[l].h[c] / 1000, z);
      settle(body, 10);
      return freeDirections(body);
    });
    if (rose) raised++;
    if (free === 0) trapped++;
  }
  return { seed, states: n, trapped, raised };
}

/** Report only: the O1 teleports (down-ray hits near sweeps, anywhere on the floor band, walkable or not). */
function runOffmap(count = 2000, seed = 1) {
  const rand = rng(seed), body = newBody(), ray = new THREE.Ray(), down = new THREE.Vector3(0, -1, 0);
  let n = 0, trapped = 0, raisedOver5cm = 0, offMap = 0, movedOver05 = 0, tries = 0, worstRise = 0;
  while (n < count && tries++ < count * 50) {
    const s = sweeps[Math.floor(rand() * sweeps.length)];
    const ang = rand() * Math.PI * 2, rad = Math.sqrt(rand()) * 3;
    ray.origin.set(s.p.x + Math.cos(ang) * rad, s.p.y, s.p.z + Math.sin(ang) * rad);
    ray.direction.copy(down);
    const hit = bvh.raycastFirst(ray, THREE.DoubleSide, 0, 3);
    if (!hit || hit.face.normal.y < 0.7 || floorIndexAt(hit.point.y) !== s.floorIndex) continue;
    n++;
    const c = cellOf(hit.point.x, hit.point.z);
    if (c < 0 || !grid.layers.some((L) => (L.f[c] & WALKABLE) && Math.abs(L.h[c] / 1000 - hit.point.y) <= 0.05)) offMap++;
    body.set(hit.point.x, hit.point.y, hit.point.z);
    settle(body, 10);
    const rise = body.feet.y - hit.point.y;
    if (rise > 0.05) raisedOver5cm++;
    worstRise = Math.max(worstRise, rise);
    if (Math.hypot(body.feet.x - hit.point.x, body.feet.z - hit.point.z) > 0.5) movedOver05++;
    if (freeDirections(body) === 0) trapped++;
  }
  return { note: 'report only (O4)', seed, states: n, offWalkableMap: offMap, trapped, raisedOver5cm, worstRiseM: round(worstRise, 2), movedOver05m: movedOver05 };
}

const report = { engine, generatedBy: 'tools/probe-walk.mjs' };
if (mode === 'paths' || mode === 'all') report.paths = runPaths();
if (mode === 'walks' || mode === 'all') {
  report.walks = runWalks();
  report.tripod = runTripod();
}
if (mode === 'random-trap' || mode === 'all') report.randomTrap = runRandomTrap();
if (mode === 'offmap' || mode === 'all') report.offmap = runOffmap();
report.stepMs = { avg: round(stepMsSum / stepCount, 4), worst: round(stepWorstMs, 1), steps: stepCount, over1ms: stepsOver1ms, note: 'wall-clock, informational only' };

fs.mkdirSync(path.dirname(outFile), { recursive: true });
fs.writeFileSync(outFile, JSON.stringify(report, null, 2) + '\n');
const pa = report.paths, w = report.walks, rt = report.randomTrap, om = report.offmap;
console.log([
  `engine=${engine}`,
  pa && `paths: walks=${pa.walks} arrived=${pa.arrived} failed=${pa.failed} noPath=${pa.noPathWalks} (${pa.noPathPairs} pairs) raised=${pa.raised}`,
  w && `straight (report): blocked=${w.blocked} raised=${w.raised} trapped=${w.trapped} narrow=${w.canMoveInOnly1to3Of16} spots=${w.stuckSpots} tripod=${report.tripod.overlaps}/${report.tripod.sweeps}`,
  rt && `random: states=${rt.states} trapped=${rt.trapped} raised=${rt.raised}`,
  om && `offmap (report): states=${om.states} off=${om.offWalkableMap} trapped=${om.trapped} raised>5cm=${om.raisedOver5cm}`,
  `step=${report.stepMs.avg}ms/${report.stepMs.worst}ms (${report.stepMs.over1ms} of ${report.stepMs.steps} > 1 ms)`,
].filter(Boolean).join(' | '));
