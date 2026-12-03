// O5: respawn / fall guard go through the walker (nearest walkable cell via its unstuck move), and no capsule body is left.
import fs from 'node:fs';
import path from 'node:path';
import { test, expect } from 'vitest';
import * as THREE from 'three';
import { createController } from '../../src/player/controller.js';
import * as collision from '../../src/player/collision.js';
import { parseWalkmap } from '../../src/player/walkmap.js';
import { CONFIG } from '../../src/config.js';

const dataDir = path.resolve(import.meta.dirname, '../../public/data');
const map = parseWalkmap(fs.readFileSync(path.join(dataDir, 'walkmap.json'), 'utf8'), fs.readFileSync(path.join(dataDir, 'walkmap.bin')));
const sweeps = JSON.parse(fs.readFileSync(path.join(dataDir, 'spawns.json'), 'utf8')).sweeps;
const mixer = { move: { x: 0, y: 0 }, run: 0, absOrientation: null, yawOffset: 0, consumeLookDelta: () => ({ yaw: 0, pitch: 0 }) };
const EYE = CONFIG.camera.eyeHeight;

function player(pos) {
  const camera = new THREE.PerspectiveCamera();
  const c = createController(camera, mixer);
  camera.position.set(...pos);
  c.setCollider(map);
  return { c, camera };
}

test('O5 the default engine is the walkmap and the capsule body is gone', () => {
  expect(CONFIG.walk.engine).toBe('walkmap');
  expect(collision.createBody).toBeUndefined();
  expect(fs.readFileSync(path.resolve(import.meta.dirname, '../../src/player/controller.js'), 'utf8')).not.toMatch(/createBody/);
});

test('O5 respawn inside a wall puts the player on a walkable cell that can move, without teleporting to a sweep', () => {
  const s = sweeps.find((q) => q.i === 0);
  const inWall = [s.floor[0] + 6, s.floor[1] + EYE, s.floor[2] + 6];
  const { c, camera } = player(inWall);
  c.respawn();
  expect(c.getState().engine).toBe('walkmap');
  const sx = camera.position.x, sz = camera.position.z;
  expect(Math.hypot(sx - inWall[0], sz - inWall[2])).toBeLessThan(CONFIG.walk.unstuckSearchM + 0.1);
  mixer.move.x = 1; // free to walk somewhere
  let free = false;
  for (let a = 0; a < 8 && !free; a++) {
    c.setPose({ pos: [sx, camera.position.y, sz], yawDeg: a * 45 });
    for (let i = 0; i < 30; i++) c.update(1 / 60);
    free = Math.hypot(camera.position.x - sx, camera.position.z - sz) > 0.3;
  }
  mixer.move.x = 0;
  expect(free).toBe(true);
});

test('O5 the fall guard: far below the floor, respawn brings the feet back up onto the floor', () => {
  const s = sweeps.find((q) => q.i === 0);
  const { c, camera } = player([s.floor[0], s.floor[1] - 6 + EYE, s.floor[2]]);
  c.respawn();
  for (let i = 0; i < 60; i++) c.update(1 / 60);
  expect(Math.abs(camera.position.y - EYE - s.floor[1])).toBeLessThan(0.1);
  expect(c.getState().onGround).toBe(true);
});
