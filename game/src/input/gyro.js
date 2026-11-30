// Gyro look source (P2.5): DeviceOrientation -> quaternion -> mixer.absOrientation (+ yawOffset).
// DOM-free apart from the default `target`/`storage`, so the maths and state machine can be unit-tested.
import * as THREE from 'three';
import { CONFIG } from '../config.js';

const D2R = Math.PI / 180;
const _euler = new THREE.Euler();
const _q0 = new THREE.Quaternion();
const _q1 = new THREE.Quaternion(-Math.sqrt(0.5), 0, 0, Math.sqrt(0.5)); // -90° about X: phone upright = horizon
const ZEE = new THREE.Vector3(0, 0, 1);

/**
 * The old three.js DeviceOrientationControls formula. Angles in degrees (alpha/beta/gamma are the
 * DeviceOrientationEvent values, screenAngle is screen.orientation.angle). Writes into `out`.
 */
export function deviceQuaternion(out, alpha, beta, gamma, screenAngle = 0) {
  _euler.set(beta * D2R, alpha * D2R, -gamma * D2R, 'YXZ'); // ZXY intrinsic
  out.setFromEuler(_euler);
  out.multiply(_q1);
  out.multiply(_q0.setFromAxisAngle(ZEE, -screenAngle * D2R));
  return out;
}

const defaultAngle = () => globalThis.screen?.orientation?.angle ?? globalThis.window?.orientation ?? 0;
const defaultStorage = () => { try { return globalThis.localStorage; } catch { return null; } };

/**
 * @param {object} o
 * @param {object} o.mixer          input mixer (absOrientation / yawOffset are written here)
 * @param {() => number} o.getYaw   current camera yaw in radians (captured as yawOffset when the gyro turns on)
 * @param {boolean} [o.fake]        `?gyro=fake`: skip the permission step
 * @param {(s:{pref:boolean,available:boolean,active:boolean}) => void} [o.onChange]
 * @param {(reason:'denied'|'unsupported'|'no-events') => void} [o.onFallback]
 */
export function createGyro({
  mixer, getYaw, fake = false, onChange, onFallback,
  target = globalThis.window, readAngle = defaultAngle, storage = defaultStorage(), config = CONFIG.input.gyro,
}) {
  const targetQ = new THREE.Quaternion();
  const current = new THREE.Quaternion();
  const _e = new THREE.Euler();
  let pref = true; // user's toggle: default on
  try { if (storage?.getItem(config.storageKey) === '0') pref = false; } catch { /* storage blocked */ }
  let available = false; // at least one real event seen
  let active = false; // pref && available: the gyro drives the camera
  let started = false, timer = null;

  const state = () => ({ pref, available, active });
  const emit = () => onChange?.(state());

  const activate = () => {
    active = true;
    current.copy(targetQ);
    // Keep the current heading: yawOffset = (camera yaw) - (device yaw).
    mixer.yawOffset = getYaw() - _e.setFromQuaternion(targetQ, 'YXZ').y;
    mixer.absOrientation = current;
  };
  const deactivate = () => { active = false; mixer.absOrientation = null; };

  const onOrientation = (e) => {
    if (e.beta == null || e.gamma == null) return; // desktop Chrome fires one all-null event
    deviceQuaternion(targetQ, e.alpha ?? 0, e.beta, e.gamma, readAngle());
    const was = available;
    available = true;
    if (pref && !active) activate();
    if (!was || active) emit();
  };
  target?.addEventListener?.('deviceorientation', onOrientation);

  const fallback = (reason) => { if (pref) onFallback?.(reason); emit(); };

  return {
    state,
    /** Call from inside the "Tap to start" handler (iOS needs the permission request in a gesture). */
    async start() {
      if (started) return;
      started = true;
      if (!fake) {
        const DOE = globalThis.DeviceOrientationEvent;
        if (!DOE) { fallback('unsupported'); return; }
        if (typeof DOE.requestPermission === 'function') {
          try {
            if ((await DOE.requestPermission()) !== 'granted') { fallback('denied'); return; }
          } catch { fallback('denied'); return; }
        }
      }
      timer = setTimeout(() => { if (!available) fallback('no-events'); }, config.noEventMs);
    },
    /** Per frame: smooth the displayed orientation toward the latest sensor reading. */
    update() { if (active) current.slerp(targetQ, config.smoothing); },
    setPref(on) {
      pref = !!on;
      try { storage?.setItem(config.storageKey, pref ? '1' : '0'); } catch { /* storage blocked */ }
      if (pref && available && !active) activate();
      else if (!pref && active) deactivate();
      emit();
    },
    toggle() { this.setPref(!pref); },
    dispose() {
      clearTimeout(timer);
      target?.removeEventListener?.('deviceorientation', onOrientation);
      if (active) deactivate();
    },
  };
}
