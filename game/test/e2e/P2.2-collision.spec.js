// P2.2: in the running game the player lands on the floor and cannot walk through a wall.
import { test, expect } from '@playwright/test';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { mpToThreePos } from '../../../tools/lib/coords.mjs';
import { WALK_ENGINES } from './helpers.js';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../..');
const raw = JSON.parse(fs.readFileSync(path.join(root, 'my.matterport.com/api/v2/models/BGMifUnvLxQ/sweeps'), 'utf8'));
const s99 = raw.find((s) => s.index === 99);
const eye = mpToThreePos([s99.position.x, s99.position.y, s99.position.z]);
const floor = mpToThreePos([s99.floor_position.x, s99.floor_position.y, s99.floor_position.z]);
// Sweep 99 faces a flat wall 2.17 m away along +Z (z = 1.748); forward is +Z at yaw 180.
const WALL_Z = 1.748;
const WALL_YAW = 180;
test.describe.configure({ timeout: 120000 });

for (const walk of WALK_ENGINES) {
  test(`P2.2 @desktop [${walk}] player settles on the floor and a wall stops it`, async ({ page }, info) => {
    await page.goto(`/?mode=meshtex&walk=${walk}`); // physics test: the render mode doesn't matter
    await page.evaluate(() => window.__game.ready);
    const player = () => page.evaluate(() => window.__game.getPlayer());
    expect((await player()).engine).toBe(walk);
    // Drop in 0.5 m above the floor, 1 m from the wall (software GL renders few frames per second, so keep
    // the walk short): gravity must land the feet on the floor (camera = feet + 1.32).
    await page.evaluate(([p, yaw]) => window.__game.setCamera({ pos: p, yaw }), [[eye[0], floor[1] + 0.5 + 1.32, WALL_Z - 1.0], WALL_YAW]);
    await expect.poll(async () => (await player()).onGround, { timeout: 20000 }).toBe(true);
    const landed = await player();
    console.log(`P2.2 e2e [${walk}] landed: camera y ${landed.pos[1].toFixed(3)}, floor ${floor[1].toFixed(3)}`);
    expect(Math.abs(landed.pos[1] - 1.32 - floor[1])).toBeLessThan(0.1);
    expect(landed.floorIndex).toBe(0);

    await page.keyboard.down('KeyW');
    await expect.poll(async () => {
      const p = await player();
      return WALL_Z - p.pos[2];
    }, { timeout: 30000, intervals: [250] }).toBeLessThan(0.5);
    // Keep pushing until the player stops moving (software GL may render only a few frames per second, so a fixed
    // wait can end while it is still walking): two reads 500 ms apart within 1 mm.
    // Frames are only drawn while the view changes, so "unchanged" can also mean "no frame yet" on a loaded CI box:
    // require 4 consecutive stable reads (2 s) instead of one.
    let prev = Infinity, stable = 0;
    await expect.poll(async () => {
      const z = (await player()).pos[2];
      stable = Math.abs(z - prev) < 0.001 ? stable + 1 : 0;
      prev = z;
      return stable >= 4;
    }, { timeout: 30000, intervals: [500] }).toBe(true);
    await page.keyboard.up('KeyW');
    await page.screenshot({ path: `test-results/${info.project.name}/p2.2-at-wall-${walk}.png` });
    const end = await player();
    const gap = WALL_Z - end.pos[2];
    console.log(`P2.2 e2e [${walk}] wall gap after pushing: ${gap.toFixed(3)} m`);
    expect(gap).toBeLessThanOrEqual(0.3);
    expect(gap).toBeGreaterThanOrEqual(0.2);
  });
}
