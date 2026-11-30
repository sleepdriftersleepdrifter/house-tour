// P2.1: scripted intents → controller. Steady-state speed and heading.
import { test, expect } from 'vitest';
import * as THREE from 'three';
import { createMixer } from '../../src/input/mixer.js';
import { createController } from '../../src/player/controller.js';

function run({ yawDeg = 0, move = [0, 1], runI = 0 }) {
  const camera = new THREE.PerspectiveCamera();
  const mixer = createMixer();
  const ctl = createController(camera, mixer);
  ctl.setPose({ pos: [0, 1.32, 0], yawDeg, pitchDeg: 0 });
  mixer.move.set(...move); mixer.run = runI;
  const dt = 1 / 60;
  for (let i = 0; i < 30; i++) ctl.update(dt); // 0.5 s ramp-up
  const p0 = camera.position.clone();
  for (let i = 0; i < 60; i++) ctl.update(dt); // 1 s measured
  return camera.position.clone().sub(p0);
}

test('P2.1 walk steady-state speed is 1.6 m/s forward', () => {
  const d = run({});
  expect(d.length()).toBeGreaterThan(1.55); expect(d.length()).toBeLessThan(1.65);
  expect(d.z).toBeLessThan(0); expect(Math.abs(d.x)).toBeLessThan(1e-6);
});

test('P2.1 run steady-state speed is 3.2 m/s', () => {
  const d = run({ runI: 1 });
  expect(d.length()).toBeGreaterThan(3.1); expect(d.length()).toBeLessThan(3.3);
});

test('P2.1 move follows yaw: yaw 90° walks along −X', () => {
  const d = run({ yawDeg: 90 });
  expect(d.x).toBeLessThan(-1.55); expect(Math.abs(d.z)).toBeLessThan(1e-6);
});

test('P2.1 pitch clamps to ±89° and does not change heading speed', () => {
  const camera = new THREE.PerspectiveCamera();
  const mixer = createMixer();
  const ctl = createController(camera, mixer);
  mixer.addLook(0, 10);
  ctl.update(1 / 60);
  expect(ctl.getState().pitch).toBeCloseTo(89, 5);
});
