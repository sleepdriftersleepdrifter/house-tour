// All tunables live here.
export const CONFIG = {
  debug: { defaultWidth: 0, defaultHeight: 0 },
  viewer: { houseUrl: './data/house.gltf', startPos: [-3.4, 15, -5.6], startTarget: [-3.4, 0, -5.7] },
  input: { mouseSensitivity: 0.0022 }, // rad per pixel
  player: { startPos: [-3.4, 1.32, -5.6], walkSpeed: 1.6, runSpeed: 3.2, accel: 10, maxDt: 0.05, maxPitchDeg: 89 },
  camera: { fov: 60, near: 0.1, far: 100, eyeHeight: 1.32 },
};
