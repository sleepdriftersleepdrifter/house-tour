// Hand-written velocity integrator. Reads only the mixer's intents (no DOM).
import * as THREE from 'three';
import { CONFIG } from '../config.js';
import { createWalker } from './walker.js';

const _q = new THREE.Quaternion();
const _e = new THREE.Euler();
const _prevQ = new THREE.Quaternion();

export function createController(camera, mixer) {
  const P = CONFIG.player;
  const maxPitch = P.maxPitchDeg * Math.PI / 180;
  const vel = new THREE.Vector3();
  let yaw = 0, pitch = 0;
  let body = null; // walker on the walkmap once attached
  let eye = CONFIG.camera.eyeHeight;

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
      _prevQ.copy(camera.quaternion);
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
      // Gyro mode: re-render only if the view really turned (a held phone must not burn a frame per tick).
      const turned = look.yaw !== 0 || look.pitch !== 0 ||
        (!!mixer.absOrientation && camera.quaternion.angleTo(_prevQ) > CONFIG.input.gyro.minRenderRad);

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
      if (body) {
        const px = camera.position.x, py = camera.position.y, pz = camera.position.z;
        body.step(vel.x * dt, vel.z * dt, dt);
        camera.position.set(body.feet.x, body.feet.y + eye, body.feet.z);
        const moved = Math.abs(camera.position.x - px) + Math.abs(camera.position.y - py) + Math.abs(camera.position.z - pz) > 1e-6;
        // Pressed into a wall: don't keep a phantom velocity along the blocked axis.
        if (!moved) vel.set(0, 0, 0);
        return moved || turned;
      }
      if (moving) {
        camera.position.x += vel.x * dt;
        camera.position.z += vel.z * dt;
      } else { vel.set(0, 0, 0); }
      return moving || turned;
    },
    setPose({ pos, yawDeg, pitchDeg } = {}) {
      if (pos) {
        camera.position.set(pos[0], pos[1], pos[2]);
        if (body) { body.set(pos[0], pos[1] - eye, pos[2]); vel.set(0, 0, 0); }
      }
      if (yawDeg != null) {
        yaw = yawDeg * Math.PI / 180;
        // Gyro on: face `yaw` by shifting yawOffset (pitch always comes from the gyro).
        if (mixer.absOrientation) mixer.yawOffset = yaw - _e.setFromQuaternion(mixer.absOrientation, 'YXZ').y;
      }
      if (pitchDeg != null) pitch = pitchDeg * Math.PI / 180;
      applyRotation();
    },
    /** Raise / lower the eye above the feet (settings, P5.2); the feet stay where they are. */
    setEyeHeight(h) {
      camera.position.y += h - eye;
      eye = h;
    },
    /** Attach (or detach with null) the walker on `walkmap`. The camera's current position becomes the feet. */
    setCollider(walkmap) {
      body = walkmap ? createWalker(walkmap) : null;
      if (body) body.set(camera.position.x, camera.position.y - eye, camera.position.z);
    },
    /**
     * Respawn / fall guard: put the feet back through the walker's own teleport at the current position. With no room
     * there (inside a wall or furniture) the walker's unstuck move takes the nearest walkable cell; below the floor the
     * feet snap up to the height field. The first sweep is not involved.
     */
    respawn() {
      if (!body) return;
      body.set(camera.position.x, camera.position.y - eye, camera.position.z);
      vel.set(0, 0, 0);
      camera.position.set(body.feet.x, body.feet.y + eye, body.feet.z);
    },
    getState: () => ({
      pos: camera.position.toArray(), yaw: yaw * 180 / Math.PI, pitch: pitch * 180 / Math.PI, velocity: vel.toArray(),
      onGround: body ? body.onGround : null, floorIndex: body ? body.floorIndex() : null, engine: body ? 'walkmap' : null,
    }),
  };
}
