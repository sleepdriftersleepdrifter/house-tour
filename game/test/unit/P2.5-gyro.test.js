// P2.5: device orientation -> quaternion maths (hand-computed), gyro state machine, controller hand-off.
import { test, expect } from 'vitest';
import * as THREE from 'three';
import thresholds from '../thresholds.json';
import { deviceQuaternion, createGyro } from '../../src/input/gyro.js';
import { createMixer } from '../../src/input/mixer.js';
import { createController } from '../../src/player/controller.js';

const T = thresholds['P2.5'];
const R2D = 180 / Math.PI;
const H = Math.SQRT1_2;
const quat = (...a) => deviceQuaternion(new THREE.Quaternion(), ...a);
const expectQ = (q, [x, y, z, w]) => {
  for (const [got, want] of [[q.x, x], [q.y, y], [q.z, z], [q.w, w]]) expect(Math.abs(got - want)).toBeLessThan(T.quatTol);
};
// Look direction -> { yaw, pitch } in degrees (three.js: +yaw = turn left, +pitch = look up).
const look = (q) => {
  const e = new THREE.Euler().setFromQuaternion(q, 'YXZ');
  return { yaw: e.y * R2D, pitch: e.x * R2D };
};

// Phone upright (beta 90, alpha = gamma = 0): the Rx(+90) of the Euler cancels the -90° about X, leaving
// only the screen rotation Rz(-angle) = (0, 0, -sin(a/2), cos(a/2)).
test('P2.5 quaternion: upright phone at the four screen angles (hand-computed)', () => {
  expectQ(quat(0, 90, 0, 0), [0, 0, 0, 1]);
  expectQ(quat(0, 90, 0, 90), [0, 0, -H, H]);
  expectQ(quat(0, 90, 0, 180), [0, 0, -1, 0]);
  expectQ(quat(0, 90, 0, 270), [0, 0, -H, -H]);
});

test('P2.5 quaternion: alpha is yaw about +Y: alpha 90 = (0, sin45, 0, cos45)', () => {
  expectQ(quat(90, 90, 0, 0), [0, H, 0, H]);
});

test('P2.5 pitch: beta 90 is the horizon, beta 135 looks up 45°, beta 45 looks down 45°', () => {
  expect(Math.abs(look(quat(0, 90, 0, 0)).pitch)).toBeLessThan(T.pitchTolDeg);
  expect(Math.abs(look(quat(0, 135, 0, 0)).pitch - 45)).toBeLessThan(T.pitch45TolDeg);
  expect(Math.abs(look(quat(0, 45, 0, 0)).pitch + 45)).toBeLessThan(T.pitch45TolDeg);
});

test('P2.5 landscape: upright phone at each screen angle looks at the horizon, +90° alpha is +90° yaw', () => {
  // [screenAngle, beta, gamma] for a phone held upright in that orientation.
  for (const [angle, beta, gamma] of [[0, 90, 0], [90, 0, -90], [180, -90, 0], [270, 0, 90]]) {
    const a = look(quat(0, beta, gamma, angle)), b = look(quat(90, beta, gamma, angle));
    expect(Math.abs(a.pitch)).toBeLessThan(T.pitchTolDeg);
    let dy = b.yaw - a.yaw;
    dy = ((dy + 540) % 360) - 180;
    expect(Math.abs(dy - 90)).toBeLessThan(T.yawTolDeg);
  }
});

function rig({ stored = null } = {}) {
  const mixer = createMixer();
  const target = new EventTarget();
  const store = new Map(stored == null ? [] : [['k', stored]]);
  const storage = { getItem: (k) => store.get(k) ?? null, setItem: (k, v) => store.set(k, v) };
  const changes = [];
  let yaw = 0.5, angle = 0;
  const gyro = createGyro({
    mixer, target, storage, fake: true, readAngle: () => angle, getYaw: () => yaw,
    config: { smoothing: 0.35, noEventMs: T.noEventMs, storageKey: 'k' }, onChange: (s) => changes.push(s),
  });
  const fire = (alpha, beta, gamma) => target.dispatchEvent(Object.assign(new Event('deviceorientation'), { alpha, beta, gamma }));
  return { mixer, gyro, fire, store, changes, setYaw: (v) => (yaw = v), setAngle: (v) => (angle = v) };
}

test('P2.5 gyro: all-null events (desktop) are ignored; first real event activates and keeps the heading', () => {
  const r = rig();
  r.fire(null, null, null);
  expect(r.gyro.state()).toEqual({ pref: true, available: false, active: false });
  expect(r.mixer.absOrientation).toBeNull();
  r.fire(40, 90, 0); // device yaw 40°, camera currently facing yaw 0.5 rad
  expect(r.gyro.state()).toEqual({ pref: true, available: true, active: true });
  const cam = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), r.mixer.yawOffset).multiply(r.mixer.absOrientation);
  expect(Math.abs(new THREE.Euler().setFromQuaternion(cam, 'YXZ').y - 0.5)).toBeLessThan(1e-6);
});

test('P2.5 gyro: smoothing slerps toward the target; later events never touch yawOffset', () => {
  const r = rig();
  r.fire(0, 90, 0);
  const off = r.mixer.yawOffset;
  r.fire(90, 90, 0);
  expect(Math.abs(look(r.mixer.absOrientation).yaw)).toBeLessThan(1e-6); // not smoothed yet
  r.gyro.update();
  const y1 = look(r.mixer.absOrientation).yaw;
  expect(y1).toBeGreaterThan(20); expect(y1).toBeLessThan(40); // ~0.35 of the way
  for (let i = 0; i < 40; i++) r.gyro.update();
  expect(Math.abs(look(r.mixer.absOrientation).yaw - 90)).toBeLessThan(0.1);
  expect(r.mixer.yawOffset).toBe(off);
});

test('P2.5 gyro: off = events have no effect; preference is stored; on again keeps the heading', () => {
  const r = rig();
  r.fire(0, 90, 0);
  r.gyro.setPref(false);
  expect(r.mixer.absOrientation).toBeNull();
  expect(r.store.get('k')).toBe('0');
  r.fire(90, 135, 0);
  expect(r.mixer.absOrientation).toBeNull();
  r.setYaw(1.2);
  r.gyro.toggle();
  expect(r.store.get('k')).toBe('1');
  expect(r.gyro.state().active).toBe(true); // uses the latest reading, no new event needed
  const cam = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), r.mixer.yawOffset).multiply(r.mixer.absOrientation);
  expect(Math.abs(new THREE.Euler().setFromQuaternion(cam, 'YXZ').y - 1.2)).toBeLessThan(1e-6);
});

test('P2.5 gyro: stored "0" means off at startup, events still mark the sensor available', () => {
  const r = rig({ stored: '0' });
  r.fire(0, 90, 0);
  expect(r.gyro.state()).toEqual({ pref: false, available: true, active: false });
});

test('P2.5 controller: gyro camera = Ry(yawOffset) * absOrientation; drag moves yawOffset; setPose yaw faces the heading', () => {
  const camera = new THREE.PerspectiveCamera();
  const mixer = createMixer();
  const ctl = createController(camera, mixer);
  mixer.absOrientation = deviceQuaternion(new THREE.Quaternion(), 30, 135, 0, 0);
  mixer.yawOffset = 0.25;
  ctl.update(1 / 60);
  const e = new THREE.Euler().setFromQuaternion(camera.quaternion, 'YXZ');
  expect(Math.abs(e.y * R2D - (30 + 0.25 * R2D))).toBeLessThan(1e-4);
  expect(Math.abs(e.x * R2D - 45)).toBeLessThan(1e-4);
  mixer.addLook(-0.5, 0.3); // drag: yaw applies to yawOffset, pitch is ignored (gyro owns pitch)
  ctl.update(1 / 60);
  expect(mixer.yawOffset).toBeCloseTo(-0.25, 6);
  expect(new THREE.Euler().setFromQuaternion(camera.quaternion, 'YXZ').x * R2D).toBeCloseTo(45, 3);
  ctl.setPose({ yawDeg: 90 });
  expect(new THREE.Euler().setFromQuaternion(camera.quaternion, 'YXZ').y * R2D).toBeCloseTo(90, 3);
});

test('P2.5 controller: a held gyro orientation does not request re-renders; a turn does', () => {
  const camera = new THREE.PerspectiveCamera();
  const mixer = createMixer();
  const ctl = createController(camera, mixer);
  mixer.absOrientation = deviceQuaternion(new THREE.Quaternion(), 10, 90, 0, 0); // != identity start
  expect(ctl.update(1 / 60)).toBe(true); // first frame applies the orientation
  expect(ctl.update(1 / 60)).toBe(false);
  expect(ctl.update(1 / 60)).toBe(false);
  mixer.absOrientation = deviceQuaternion(new THREE.Quaternion(), 5, 90, 0, 0);
  expect(ctl.update(1 / 60)).toBe(true);
});
