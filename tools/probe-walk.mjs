// O1: walk probe. Measures how often the character body gets stuck on the scanned house.
// usage: node probe-walk.mjs [--engine capsule|walkmap] [--mode walks|random-trap|all] [--out out/walk-report.json]
// Deterministic: no wall-clock input except the (reported, never gated) step timing.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import * as THREE from '../game/node_modules/three/build/three.module.js';
import { createBVH, floorIndexAt } from '../game/src/player/collision.js';
import { createBody } from '../game/src/player/collision.js';
import { createWalker } from '../game/src/player/walker.js';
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
const MAX_NEIGHBOUR_M = 8, ARRIVE_M = 0.35, RAISED_M = 0.10, TRAP_MOVE_M = 0.5, CLUSTER_M = 0.6;

const geo = loadHouseGeometry();
const bvh = createBVH(geo);
// Shipped data (game/public/data/sweeps.json): `floor` is already three.js Y-up, aligned sweeps only.
const sweeps = JSON.parse(fs.readFileSync(path.join(here, '../game/public/data/sweeps.json'), 'utf8')).sweeps.map((s) => ({
  index: s.i, floorIndex: s.floorIndex, neighbors: s.neighbors,
  p: new THREE.Vector3(...s.pos), f: new THREE.Vector3(...s.floor),
}));
const by = new Map(sweeps.map((s) => [s.index, s]));

const dataDir = path.join(here, '../game/public/data');
const walkmap = engine === 'walkmap'
  ? parseWalkmap(fs.readFileSync(path.join(dataDir, 'walkmap.json'), 'utf8'), fs.readFileSync(path.join(dataDir, 'walkmap.bin')))
  : null;

/** Engine factory: every engine returns the body interface { feet, step(dx,dz,dt), set(x,y,z) }. */
function newBody() {
  if (engine === 'capsule') return createBody(bvh);
  if (engine === 'walkmap') return createWalker(walkmap);
  throw new Error(`unknown engine "${engine}" (capsule | walkmap)`);
}

const hdist = (a, b) => Math.hypot(a.x - b.x, a.z - b.z);
const round = (v, n = 3) => Math.round(v * 10 ** n) / 10 ** n;
const settle = (b, n) => { for (let i = 0; i < n; i++) b.step(0, 0, DT); };

let stepNs = 0n, stepCount = 0, stepWorstNs = 0n;
function timedStep(b, dx, dz) {
  const t0 = process.hrtime.bigint();
  b.step(dx, dz, DT);
  const d = process.hrtime.bigint() - t0;
  stepNs += d; stepCount++;
  if (d > stepWorstNs) stepWorstNs = d;
}

/** Walk straight at (tx, tz) at walkSpeed until within ARRIVE_M or timeout. Returns seconds taken or -1. */
function walkTo(b, tx, tz, maxT) {
  for (let t = 0; t < maxT; t += DT) {
    const dx = tx - b.feet.x, dz = tz - b.feet.z, d = Math.hypot(dx, dz);
    if (d <= ARRIVE_M) return t;
    timedStep(b, dx / d * P.walkSpeed * DT, dz / d * P.walkSpeed * DT);
  }
  return Math.hypot(tx - b.feet.x, tz - b.feet.z) <= ARRIVE_M ? maxT : -1;
}

/** Trap test: from the current state, push in 16 directions for 1 s each. Returns the number of directions that move > 0.5 m. */
function freeDirections(b) {
  const x0 = b.feet.x, y0 = b.feet.y, z0 = b.feet.z;
  let free = 0;
  for (let k = 0; k < 16; k++) {
    b.set(x0, y0, z0);
    settle(b, 10);
    const sx = b.feet.x, sz = b.feet.z;
    const a = (k / 16) * Math.PI * 2, cx = Math.cos(a), cz = Math.sin(a);
    for (let i = 0; i < 60; i++) b.step(cx * P.walkSpeed * DT, cz * P.walkSpeed * DT, DT);
    if (Math.hypot(b.feet.x - sx, b.feet.z - sz) > TRAP_MOVE_M) free++;
  }
  return free;
}

function runWalks() {
  const pairs = [];
  for (const a of sweeps) for (const n of a.neighbors) {
    const b = by.get(n);
    if (!b || b.floorIndex !== a.floorIndex || hdist(a.f, b.f) >= MAX_NEIGHBOUR_M) continue;
    pairs.push([a, b]);
  }
  const body = newBody();
  let blocked = 0, raised = 0, trapped = 0, narrow = 0;
  const endpoints = [];
  for (const [a, b] of pairs) {
    body.set(a.f.x, a.f.y, a.f.z);
    settle(body, 30);
    const d = hdist(a.f, b.f);
    const maxT = 2.5 * (d / P.walkSpeed) + 1;
    if (walkTo(body, b.f.x, b.f.z, maxT) >= 0) continue;
    blocked++;
    const isRaised = body.feet.y - a.f.y > RAISED_M;
    if (isRaised) raised++;
    endpoints.push({ x: body.feet.x, y: body.feet.y, z: body.feet.z, from: a.index, to: b.index, raised: isRaised });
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
    walks: pairs.length, blocked, raised, trapped, canMoveInOnly1to3Of16: narrow,
    stuckSpots: clusters.length,
    worstSpots: clusters.slice(0, 5).map((c) => ({ x: round(c.x, 2), y: round(c.y, 2), z: round(c.z, 2), count: c.n })),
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

// Small seeded PRNG (mulberry32) so the random mode is reproducible.
function rng(seed) {
  let a = seed >>> 0;
  return () => { a = (a + 0x6D2B79F5) >>> 0; let t = a; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
}

function runRandomTrap(count = 2000, seed = 1) {
  const rand = rng(seed), body = newBody(), ray = new THREE.Ray(), down = new THREE.Vector3(0, -1, 0);
  let n = 0, trapped = 0, raised = 0, tries = 0;
  while (n < count && tries++ < count * 50) {
    const s = sweeps[Math.floor(rand() * sweeps.length)];
    const ang = rand() * Math.PI * 2, rad = Math.sqrt(rand()) * 3;
    ray.origin.set(s.p.x + Math.cos(ang) * rad, s.p.y, s.p.z + Math.sin(ang) * rad);
    ray.direction.copy(down);
    const hit = bvh.raycastFirst(ray, THREE.DoubleSide, 0, 3);
    if (!hit || hit.face.normal.y < 0.7 || floorIndexAt(hit.point.y) !== s.floorIndex) continue;
    n++;
    body.set(hit.point.x, hit.point.y, hit.point.z);
    settle(body, 10);
    if (body.feet.y - hit.point.y > 0.05) raised++;
    if (freeDirections(body) === 0) trapped++;
  }
  return { seed, states: n, trapped, raisedOver5cm: raised };
}

const report = { engine, generatedBy: 'tools/probe-walk.mjs' };
if (mode === 'walks' || mode === 'all') {
  report.walks = runWalks();
  report.tripod = runTripod();
  report.stepMs = { avg: round(Number(stepNs) / stepCount / 1e6, 4), worst: round(Number(stepWorstNs) / 1e6, 1), note: 'wall-clock, informational only' };
}
if (mode === 'random-trap' || mode === 'all') report.randomTrap = runRandomTrap();

fs.mkdirSync(path.dirname(outFile), { recursive: true });
fs.writeFileSync(outFile, JSON.stringify(report, null, 2) + '\n');
const w = report.walks, rt = report.randomTrap;
console.log([
  `engine=${engine}`,
  w && `walks=${w.walks} blocked=${w.blocked} raised=${w.raised} trapped=${w.trapped} narrow=${w.canMoveInOnly1to3Of16} spots=${w.stuckSpots} tripod=${report.tripod.overlaps}/${report.tripod.sweeps} step=${report.stepMs.avg}ms/${report.stepMs.worst}ms`,
  rt && `random: states=${rt.states} trapped=${rt.trapped} raised>5cm=${rt.raisedOver5cm}`,
].filter(Boolean).join(' | '));
