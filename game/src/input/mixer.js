// Input mixer (PLAN §4.6): every source writes intents here; the controller only reads them.
import * as THREE from 'three';

export function createMixer() {
  let yaw = 0, pitch = 0, respawn = false;
  return {
    move: new THREE.Vector2(), // x: strafe right, y: forward; each -1..1
    run: 0, // 0..1
    absOrientation: null, // THREE.Quaternion | null (gyro, P2.5)
    yawOffset: 0, // rad, applied before absOrientation
    addLook(dYaw, dPitch) { yaw += dYaw; pitch += dPitch; },
    requestRespawn() { respawn = true; },
    consumeRespawn() { const r = respawn; respawn = false; return r; },
    consumeLookDelta() {
      const d = { yaw, pitch };
      yaw = 0; pitch = 0;
      return d;
    },
  };
}
