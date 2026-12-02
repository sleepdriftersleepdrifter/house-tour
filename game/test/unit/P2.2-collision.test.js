// P2.2: collision against the real house, gravity, stairs, on the walkmap walker (the capsule body was deleted in O5).
// The BVH is only used here to find known walls and floors by ray.
import fs from 'node:fs';
import path from 'node:path';
import { test, expect, describe } from 'vitest';
import * as THREE from 'three';
import { createBVH, floorIndexAt } from '../../src/player/collision.js';
import { createWalker } from '../../src/player/walker.js';
import { parseWalkmap } from '../../src/player/walkmap.js';
import { CONFIG } from '../../src/config.js';
import thresholds from '../thresholds.json';
import { loadHouseGeometry, loadSweeps } from './_house.js';

const T = thresholds['P2.2'];
const bvh = createBVH(loadHouseGeometry());
const sweeps = loadSweeps();
const by = new Map(sweeps.map((s) => [s.index, s]));
const DT = 1 / 60;

const dataDir = path.resolve(import.meta.dirname, '../../public/data');
const walkmap = parseWalkmap(fs.readFileSync(path.join(dataDir, 'walkmap.json'), 'utf8'), fs.readFileSync(path.join(dataDir, 'walkmap.bin')));
const create = () => createWalker(walkmap);

test('P2.2 floor index rule: y < 1.46 -> 0, else 1', () => {
  expect(floorIndexAt(0)).toBe(0);
  expect(floorIndexAt(1.459)).toBe(0);
  expect(floorIndexAt(1.461)).toBe(1);
  expect(floorIndexAt(2.92)).toBe(1);
  expect(CONFIG.player.floorHeights).toEqual([0, 2.92]);
});

// Known walls come from the data: scanning sweeps in index order, take up to 5 (at least 3 required) that have a face-on,
// near-vertical surface hit at the same distance (±5 cm) at 5 heights and 3 lateral offsets (the capsule's width), 1–4 m
// away over level floor (so it is a real wall, not furniture, a doorway, stairs or a sliding contact).
function findWall(s, ray) {
  let best = null;
  for (let a = 0; a < 32; a++) {
    const d = new THREE.Vector3(Math.cos(a * Math.PI / 16), 0, Math.sin(a * Math.PI / 16));
    // 5 heights x 3 lateral offsets (the capsule's width), so nothing sits in the walking corridor.
    const hits = [];
    for (const lat of [0, -0.25, 0.25]) {
      for (const hy of [1.32, 0.1, 0.3, 0.8, 1.8]) {
        ray.origin.set(s.p.x - d.z * lat, s.f.y + hy, s.p.z + d.x * lat); ray.direction.copy(d);
        hits.push(bvh.raycastFirst(ray, THREE.DoubleSide));
      }
    }
    if (hits.some((h) => !h || Math.abs(h.face.normal.y) > 0.2 || Math.abs(h.face.normal.dot(d)) < 0.97)) continue;
    const dist = hits[0].distance;
    if (dist < 1 || dist > 4 || hits.some((h) => Math.abs(h.distance - dist) > 0.05)) continue;
    // The floor along the way must be level (within 10 cm of the sweep's floor), so no stairs or drops.
    let level = true;
    for (let k = 0; k * 0.25 < dist - 0.4 && level; k++) {
      ray.origin.set(s.p.x + d.x * k * 0.25, s.f.y + 1.0, s.p.z + d.z * k * 0.25); ray.direction.set(0, -1, 0);
      const fl = bvh.raycastFirst(ray, THREE.DoubleSide);
      level = !!fl && Math.abs(fl.point.y - s.f.y) < 0.1;
    }
    if (!level) continue;
    if (!best || dist < best.distance) best = { d, point: hits[0].point.clone(), distance: dist };
  }
  return best;
}

describe('walker', () => {
  const newBody = (s) => { const b = create(); b.set(s.f.x, s.f.y, s.f.z); return b; };

  test(`P2.2 (a) walking into a wall for 3 s stops within 0.3 m of it`, () => {
    const ray = new THREE.Ray();
    const walls = [];
    for (const s of sweeps) {
      const w = findWall(s, ray);
      if (w) walls.push({ s, ...w });
      if (walls.length === 5) break;
    }
    expect(walls.length).toBeGreaterThanOrEqual(3);
    for (const w of walls) {
      const b = newBody(w.s);
      for (let t = 0; t < 3; t += DT) {
        b.step(w.d.x * CONFIG.player.walkSpeed * DT, w.d.z * CONFIG.player.walkSpeed * DT, DT);
      }
      const gap = new THREE.Vector3().subVectors(w.point, b.feet).dot(w.d);
      console.log(`P2.2 wall: sweep ${w.s.index} wall at ${w.distance.toFixed(2)} m, stopped ${gap.toFixed(3)} m from it`);
      expect(gap).toBeLessThanOrEqual(T.wallGapMaxM);
      expect(gap).toBeGreaterThanOrEqual(T.wallGapMinM);
    }
  });

  test(`P2.2 (b) standing at sweep 0 floor point stays put for 5 s`, () => {
    const s = by.get(0);
    const b = newBody(s);
    const start = b.feet.clone();
    let maxDrift = 0;
    for (let t = 0; t < T.idleSeconds; t += DT) {
      b.step(0, 0, DT);
      maxDrift = Math.max(maxDrift, b.feet.distanceTo(start));
    }
    console.log(`P2.2 idle: max drift ${maxDrift.toFixed(4)} m, onGround=${b.onGround}`);
    expect(maxDrift).toBeLessThanOrEqual(T.idleDriftM);
    expect(b.onGround).toBe(true);
  });

  // (c) Staircase found from the data: sweep 17 (floor_index 0, floor z 1.02 m) has neighbour 18
  // (floor_index 1, 1.91 m) – the first neighbouring pair whose floor_index changes along the stairs.
  // The path 16 -> 17 -> 18 -> 19 climbs from the bottom (16, floor z 0.60) to the top landing (19, 2.90).
  test(`P2.2 (c) scripted walk up the staircase changes floor index 0 -> 1`, () => {
    const pair = [17, 18];
    expect(by.get(pair[0]).floorIndex).toBe(0);
    expect(by.get(pair[1]).floorIndex).toBe(1);
    expect(by.get(pair[0]).neighbors).toContain(pair[1]);
    const path = T.stairPath.map((i) => by.get(i));
    const b = newBody(path[0]);
    b.step(0, 0, DT);
    expect(b.floorIndex()).toBe(0);
    let t = 0;
    const speed = CONFIG.player.walkSpeed;
    for (const target of path.slice(1)) {
      for (; t < T.stairMaxSeconds; t += DT) {
        const dx = target.f.x - b.feet.x, dz = target.f.z - b.feet.z, d = Math.hypot(dx, dz);
        if (d < 0.25) break;
        b.step(dx / d * speed * DT, dz / d * speed * DT, DT);
      }
      expect(t, `never reached sweep ${target.index}`).toBeLessThan(T.stairMaxSeconds);
    }
    const top = path[path.length - 1];
    console.log(`P2.2 stairs: reached sweep ${top.index} in ${t.toFixed(1)} s, feet y ${b.feet.y.toFixed(2)}, floor ${b.floorIndex()}`);
    expect(b.floorIndex()).toBe(1);
    expect(Math.abs(b.feet.y - top.f.y)).toBeLessThanOrEqual(T.stairTopTolM);
  });

  test(`P2.2 falls under gravity and lands on the floor`, () => {
    const s = by.get(0);
    const b = create();
    b.set(s.f.x, s.f.y + 1.0, s.f.z);
    for (let t = 0; t < 2; t += DT) b.step(0, 0, DT);
    expect(b.onGround).toBe(true);
    expect(Math.abs(b.feet.y - s.f.y)).toBeLessThan(0.1);
  });

  // Respawn and the fall guard go through set(): below the floor the feet come back up, inside furniture or a wall the
  // walker's unstuck move takes the nearest walkable cell (the first sweep is not involved).
  test('P2.2 set() far below the floor comes back up onto it', () => {
    const s = by.get(0);
    const b = create();
    b.set(s.f.x, s.f.y - 3, s.f.z);
    for (let t = 0; t < 1; t += DT) b.step(0, 0, DT);
    expect(b.onGround).toBe(true);
    expect(Math.abs(b.feet.y - s.f.y)).toBeLessThan(0.1);
  });

  test('P2.2 set() into a wall moves to free space and the walker can move afterwards', () => {
    const ray = new THREE.Ray();
    let w = null;
    for (const s of sweeps) { w = findWall(s, ray); if (w) { w.s = s; break; } }
    expect(w).not.toBeNull();
    const b = create();
    b.set(w.point.x + w.d.x * 0.05, w.s.f.y, w.point.z + w.d.z * 0.05); // 5 cm inside the wall
    const start = b.feet.clone();
    b.step(-w.d.x * 0.05, -w.d.z * 0.05, DT);
    expect(Math.hypot(b.feet.x - w.point.x, b.feet.z - w.point.z)).toBeGreaterThan(CONFIG.player.radius - 0.1);
    expect(b.feet.distanceTo(start)).toBeLessThan(3);
  });
});
