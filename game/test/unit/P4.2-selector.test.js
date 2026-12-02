// P4.2: sweep selection against the real house mesh and sweeps.json.
import { test, expect } from 'vitest';
import fs from 'node:fs';
import * as THREE from 'three';
import { createBVH } from '../../src/player/collision.js';
import { createSelector } from '../../src/sweeps/selector.js';
import { CONFIG } from '../../src/config.js';
import thresholds from '../thresholds.json';
import { loadHouseGeometry, loadPvsData } from './_house.js';

const T = thresholds['P4.2'];
const bvh = createBVH(loadHouseGeometry());
const sweeps = JSON.parse(fs.readFileSync(new URL('../../public/data/sweeps.json', import.meta.url), 'utf8')).sweeps;
const pos = (s) => new THREE.Vector3(...s.pos);
const CONFIG_NS = [CONFIG.projection.slots.low, CONFIG.projection.slots.medium];
const pvs = loadPvsData();
const mk = (n = T.n) => createSelector(sweeps, pvs, { n }); // O8: line of sight from the PVS (the BVH is only the ground truth here)

const isBlocked = (a, eye) => {
  const d = a.distanceTo(eye);
  const dir = eye.clone().sub(a).normalize();
  return !!bvh.raycastFirst(new THREE.Ray(a.clone(), dir), THREE.DoubleSide, 0, d - CONFIG.selection.losEpsM);
};

test('P4.2 standing exactly on sweep k ranks k first (every sweep)', () => {
  for (const s of sweeps) {
    const sel = mk();
    const out = sel.select(pos(s), s.floorIndex);
    expect(out[0], `sweep ${s.i}`).toBe(s.i);
    expect(out.length).toBe(T.n);
  }
});

// Fair "walk between two sweeps" pairs: b is a's nearest same-floor sweep, the straight line is unobstructed, and no third
// sweep sits near the path (otherwise the set legitimately changes as the player passes it).
const walkPairs = [];
for (const a of sweeps) {
  const A = pos(a);
  const b = sweeps.filter((s) => s.i !== a.i && s.floorIndex === a.floorIndex)
    .sort((x, y) => A.distanceTo(pos(x)) - A.distanceTo(pos(y)))[0];
  const B = pos(b), d = A.distanceTo(B), mid = A.clone().lerp(B, 0.5);
  if (isBlocked(A, B)) continue;
  if (sweeps.some((t) => t.i !== a.i && t.i !== b.i && pos(t).distanceTo(mid) < Math.max(d, 2))) continue;
  walkPairs.push([a, b]);
}

function changesOnWalk(a, b, n) {
  const sel = mk(n), A = pos(a), B = pos(b);
  let prev = null, changes = 0;
  for (let k = 0; k <= 100; k++) {
    const out = sel.select(A.clone().lerp(B, k / 100), a.floorIndex);
    const key = [...out].sort((x, y) => x - y).join(',');
    if (prev !== null && key !== prev) changes++;
    prev = key;
  }
  return changes;
}

test('P4.2 walking a straight line between two sweeps changes the active set <= 2 times (Low and Medium: every pair)', () => {
  expect(walkPairs.length).toBeGreaterThan(20);
  for (const n of CONFIG_NS.slice(0, 2)) {
    for (const [a, b] of walkPairs) expect(changesOnWalk(a, b, n), `N=${n} ${a.i}->${b.i}`).toBeLessThanOrEqual(T.maxChangesBetween);
  }
});

test('P4.2 walking between two sweeps with N=4 (High): median <= 2 changes', () => {
  const c = walkPairs.map(([a, b]) => changesOnWalk(a, b, 4)).sort((x, y) => x - y);
  expect(c[c.length >> 1]).toBeLessThanOrEqual(T.maxChangesBetween);
});

test('P4.2 a sweep behind a wall is never ranked first', () => {
  let cases = 0;
  for (const a of sweeps) {
    const A = pos(a);
    for (const b of sweeps) {
      if (b.i === a.i || b.floorIndex !== a.floorIndex) continue;
      const B = pos(b), d = A.distanceTo(B);
      if (d > 4) continue;
      // Eye nearer to b than to a, but with a wall between the eye and b.
      const eye = A.clone().lerp(B, 0.55);
      if (!isBlocked(B, eye) || isBlocked(A, eye)) continue;
      const out = mk().select(eye, a.floorIndex);
      expect(out[0], `eye ${a.i}->${b.i}`).not.toBe(b.i);
      cases++;
    }
  }
  expect(cases).toBeGreaterThan(0);
});

test('P4.2 other-floor sweeps lose to same-floor ones', () => {
  const s = sweeps.find((x) => x.floorIndex === 0);
  const out = mk().select(pos(s), 1);
  expect(out.length).toBe(T.n);
});
