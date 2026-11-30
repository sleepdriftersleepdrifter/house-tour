// P2.3: spawn pose, nearest sweep, fall guard.
import { test, expect } from 'vitest';
import fs from 'node:fs';
import { nearestSweep, sweepPose, hasFallen, lowestFloor } from '../../src/player/spawn.js';
import { createMixer } from '../../src/input/mixer.js';

const sweeps = JSON.parse(fs.readFileSync(new URL('../../public/data/spawns.json', import.meta.url), 'utf8')).sweeps;

test('P2.3 spawns.json has the 163 aligned sweeps', () => {
  expect(sweeps.length).toBe(163);
  expect(sweeps.find((s) => s.i === 0)).toBeTruthy();
});

test('P2.3 spawn pose stands on sweep 0 floor facing its yaw', () => {
  const s0 = sweeps.find((s) => s.i === 0);
  const p = sweepPose(s0);
  expect(p.pos[1]).toBeCloseTo(s0.floor[1] + 1.32, 6);
  expect(p.yawDeg).toBe(s0.yawDeg);
});

test('P2.3 nearest sweep is the sweep itself, even from far below', () => {
  const s = sweeps[40];
  expect(nearestSweep(sweeps, s.pos).i).toBe(s.i);
  expect(nearestSweep(sweeps, [s.pos[0], s.pos[1] - 20, s.pos[2]]).floor[1]).toBeLessThan(1.5);
});

test('P2.3 fall guard triggers 3 m below the lowest floor only', () => {
  const lo = lowestFloor(sweeps);
  expect(hasFallen(sweeps, lo + 1.32 - 2.9)).toBe(false);
  expect(hasFallen(sweeps, lo + 1.32 - 3.1)).toBe(true);
  expect(hasFallen(sweeps, 1.32)).toBe(false);
});

test('P2.3 mixer respawn request is consumed once', () => {
  const m = createMixer();
  m.requestRespawn();
  expect(m.consumeRespawn()).toBe(true);
  expect(m.consumeRespawn()).toBe(false);
});
