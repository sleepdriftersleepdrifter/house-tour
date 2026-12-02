// O4: the walker on the walkmap (src/player/walker.js). The P2.2 suite runs on it too (P2.2-collision.test.js); here:
// the walk probe's numbers, the unstuck guarantee and layer switching.
import { test, expect } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { execFileSync } from 'node:child_process';
import { createWalker } from '../../src/player/walker.js';
import { parseWalkmap } from '../../src/player/walkmap.js';
import { CONFIG } from '../../src/config.js';
import thresholds from '../thresholds.json';

const T = thresholds.O4;
const root = path.resolve(import.meta.dirname, '../../..');
const data = path.join(root, 'game/public/data');
const map = parseWalkmap(fs.readFileSync(path.join(data, 'walkmap.json'), 'utf8'), fs.readFileSync(path.join(data, 'walkmap.bin')));
const sweeps = JSON.parse(fs.readFileSync(path.join(data, 'sweeps.json'), 'utf8')).sweeps;
const DT = 1 / 60;

test('O4 walkmap reader: sections by (name, layer), sizes match the grid', () => {
  expect(map.layers).toHaveLength(map.header.layers);
  for (const L of map.layers) for (const a of [L.h, L.f, L.sdf]) expect(a.length).toBe(map.nx * map.nz);
  expect(() => parseWalkmap(map.header, new ArrayBuffer(8))).toThrow(/bytes/);
});

// The O4 metric (changed by the human on 2026-12-02: straight lines conflict with solid furniture, decision 1): neighbour
// walks follow an A* path on the walker's grid; straight-line walks and off-map teleports are report-only.
test('O4 walk probe: every walk with a map path arrives, nothing climbs, nobody trapped', () => {
  const out = path.join(os.tmpdir(), `o4-walk-${process.pid}.json`);
  execFileSync(process.execPath, [path.join(root, 'tools/probe-walk.mjs'), '--out', out], { stdio: 'pipe' });
  const r = JSON.parse(fs.readFileSync(out, 'utf8'));
  fs.rmSync(out, { force: true });
  const p = r.paths;
  console.log(`O4 probe: paths ${p.arrived} arrived, ${p.failed} failed, ${p.noPathWalks} walks / ${p.noPathPairs} pairs without a map path (r = ${p.radiusMm} mm), raised ${p.raised}; ` +
    `straight (report) blocked ${r.walks.blocked}/${r.walks.walks}, raised ${r.walks.raised}, trapped ${r.walks.trapped}; random trapped ${r.randomTrap.trapped}, raised ${r.randomTrap.raised}; ` +
    `offmap (report) ${r.offmap.offWalkableMap}/${r.offmap.states} off the map, trapped ${r.offmap.trapped}; step ${r.stepMs.avg} / ${r.stepMs.worst} ms (${r.stepMs.over1ms} of ${r.stepMs.steps} > 1 ms)`);
  expect(p.walks).toBe(922);
  expect(p.failed, JSON.stringify(p.failedWalks)).toBeLessThanOrEqual(T.pathsFailedMax);
  expect(p.noPathPairs, p.noPathList.join(' ')).toBeLessThanOrEqual(T.pathsNoPathPairsMax);
  expect(p.noPathNotInO3ClosedAtRadius).toEqual([]); // every unconnected pair is one O3 already reported closed at radius r
  expect(p.raised, p.raisedWalks.join(' ')).toBeLessThanOrEqual(T.pathsRaisedMax);
  expect(r.walks.raised).toBeLessThanOrEqual(T.walksRaisedMax);
  expect(r.walks.trapped).toBeLessThanOrEqual(T.walksTrappedMax);
  expect(r.randomTrap.trapped).toBeLessThanOrEqual(T.randomTrappedMax);
  expect(r.randomTrap.raised).toBeLessThanOrEqual(T.randomRaisedMax);
  // O5: the O1 report values the walker met in O4 are gates now (straight-line blocked counts stay report-only: they
  // conflict with solid furniture). Step time is CPU in node, not software GL, but only its average is gated: the worst
  // case is dominated by hypervisor stalls (O4 note).
  const G = thresholds.O5;
  expect(p.failed).toBeLessThanOrEqual(G.pathsFailedMax);
  expect(p.raised).toBeLessThanOrEqual(G.pathsRaisedMax);
  expect(r.walks.trapped).toBeLessThanOrEqual(G.walksTrappedMax);
  expect(r.randomTrap.trapped).toBeLessThanOrEqual(G.randomTrappedMax);
  expect(r.randomTrap.raised).toBeLessThanOrEqual(G.randomRaisedMax);
  expect(r.offmap.trapped).toBeLessThanOrEqual(G.offmapTrappedMax);
  expect(r.stepMs.avg).toBeLessThanOrEqual(G.stepAvgMsMax);
}, 180000);

test('O4 unstuck: a teleport anywhere near a sweep (walls, furniture, below the floor) can walk away', () => {
  const w = createWalker(map);
  let rnd = 7;
  const rand = () => ((rnd = (rnd * 1103515245 + 12345) >>> 0) / 4294967296);
  let stuck = 0;
  for (let n = 0; n < T.teleportStates; n++) {
    const s = sweeps[Math.floor(rand() * sweeps.length)];
    const x = s.floor[0] + (rand() * 2 - 1) * 2, z = s.floor[2] + (rand() * 2 - 1) * 2, y = s.floor[1] + (rand() * 2 - 1) * 0.5;
    let free = 0;
    for (let k = 0; k < 8 && !free; k++) {
      w.set(x, y, z);
      const sx = w.feet.x, sz = w.feet.z, a = k / 8 * Math.PI * 2;
      for (let i = 0; i < 60; i++) w.step(Math.cos(a) * CONFIG.player.walkSpeed * DT, Math.sin(a) * CONFIG.player.walkSpeed * DT, DT);
      if (Math.hypot(w.feet.x - sx, w.feet.z - sz) > 0.5) free++;
    }
    if (!free) stuck++;
  }
  expect(stuck).toBe(0);
});

test('O4 feet below the floor snap up; a drop falls under gravity and lands', () => {
  const s = sweeps.find((q) => q.i === 0), w = createWalker(map);
  w.set(s.floor[0], s.floor[1] - 10, s.floor[2]);
  w.step(0, 0, DT);
  expect(Math.abs(w.feet.y - s.floor[1])).toBeLessThan(0.05);
  expect(w.onGround).toBe(true);
  w.set(s.floor[0], s.floor[1] + 0.5, s.floor[2]);
  w.step(0, 0, DT);
  expect(w.onGround).toBe(false);
  for (let t = 0; t < 1; t += DT) w.step(0, 0, DT);
  expect(w.onGround).toBe(true);
  expect(Math.abs(w.feet.y - s.floor[1])).toBeLessThan(0.05);
});

test('O4 layer switch on the stairs: walking 16 -> 19 ends on layer 1, walking back ends on layer 0', () => {
  const by = new Map(sweeps.map((q) => [q.i, q]));
  const w = createWalker(map);
  const go = (ids) => {
    w.set(...by.get(ids[0]).floor);
    for (const id of ids.slice(1)) {
      const f = by.get(id).floor;
      for (let t = 0; t < 10; t += DT) {
        const dx = f[0] - w.feet.x, dz = f[2] - w.feet.z, d = Math.hypot(dx, dz);
        if (d < 0.25) break;
        w.step(dx / d * CONFIG.player.walkSpeed * DT, dz / d * CONFIG.player.walkSpeed * DT, DT);
      }
    }
  };
  go([16, 17, 18, 19]);
  expect(w.layer).toBe(1);
  expect(w.floorIndex()).toBe(1);
  go([19, 18, 17, 16]);
  expect(w.layer).toBe(0);
  expect(w.floorIndex()).toBe(0);
});
