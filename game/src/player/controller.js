// Hand-written velocity integrator. Reads only the mixer's intents (no DOM).
import * as THREE from 'three';
import { CONFIG } from '../config.js';

const _q = new THREE.Quaternion();
const _e = new THREE.Euler();

export function createController(camera, mixer) {
  const P = CONFIG.player;
  const maxPitch = P.maxPitchDeg * Math.PI / 180;
  const vel = new THREE.Vector3();
  let yaw = 0, pitch = 0;

  const applyRotation = () => {
    if (mixer.absOrientation) {
      _q.setFromAxisAngle(THREE.Object3D.DEFAULT_UP, mixer.yawOffset);
      camera.quaternion.copy(_q).multiply(mixer.absOrientation);
    } else {
      camera.rotation.set(pitch, yaw, 0, 'YXZ');
    }
  };

  return {
    /** Advance by dt seconds (capped). Returns true if the camera changed. */
    update(dtRaw) {
      const dt = Math.min(Math.max(dtRaw, 0), P.maxDt);
      const look = mixer.consumeLookDelta();
      if (mixer.absOrientation) {
        // yaw/pitch integration is overridden; movement heading follows the camera's yaw.
        _e.setFromQuaternion(camera.quaternion, 'YXZ');
        yaw = _e.y; pitch = _e.x;
        mixer.yawOffset += look.yaw;
      } else {
        yaw += look.yaw;
        pitch = Math.max(-maxPitch, Math.min(maxPitch, pitch + look.pitch));
      }
      applyRotation();

      const speed = P.walkSpeed + (P.runSpeed - P.walkSpeed) * Math.min(Math.max(mixer.run, 0), 1);
      const mx = mixer.move.x, my = mixer.move.y;
      const len = Math.hypot(mx, my);
      const k = len > 1 ? 1 / len : 1;
      // Heading is yaw only, never pitch. Forward at yaw 0 is −Z.
      const sin = Math.sin(yaw), cos = Math.cos(yaw);
      const tx = (mx * cos - my * sin) * k * speed;
      const tz = (-mx * sin - my * cos) * k * speed;
      const a = 1 - Math.exp(-P.accel * dt);
      vel.x += (tx - vel.x) * a;
      vel.z += (tz - vel.z) * a;
      const moving = Math.abs(vel.x) + Math.abs(vel.z) > 1e-4;
      if (moving) {
        camera.position.x += vel.x * dt;
        camera.position.z += vel.z * dt;
      } else { vel.set(0, 0, 0); }
      return moving || look.yaw !== 0 || look.pitch !== 0 || !!mixer.absOrientation;
    },
    setPose({ pos, yawDeg, pitchDeg } = {}) {
      if (pos) camera.position.set(pos[0], pos[1], pos[2]);
      if (yawDeg != null) yaw = yawDeg * Math.PI / 180;
      if (pitchDeg != null) pitch = pitchDeg * Math.PI / 180;
      applyRotation();
    },
    getState: () => ({ pos: camera.position.toArray(), yaw: yaw * 180 / Math.PI, pitch: pitch * 180 / Math.PI, velocity: vel.toArray() }),
  };
}
