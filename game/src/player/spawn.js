// Spawn point and fall guard (P2.3). Data comes from public/data/spawns.json (Y-up, see tools/gen-spawns.mjs).
import { CONFIG } from '../config.js';

export async function loadSpawns(url = CONFIG.player.spawnsUrl) {
  const res = await fetch(url);
  if (!res.ok) throw new Error(`spawns: ${res.status}`);
  return (await res.json()).sweeps;
}

/** Controller pose that stands the player on sweep `s`'s floor, facing its yaw. */
export function sweepPose(s, eye = CONFIG.camera.eyeHeight) {
  return { pos: [s.floor[0], s.floor[1] + eye, s.floor[2]], yawDeg: s.yawDeg, pitchDeg: 0 };
}

/** Sweep closest (3D, eye position) to `pos`. */
export function nearestSweep(sweeps, pos) {
  let best = null, bd = Infinity;
  for (const s of sweeps) {
    const d = (s.pos[0] - pos[0]) ** 2 + (s.pos[1] - pos[1]) ** 2 + (s.pos[2] - pos[2]) ** 2;
    if (d < bd) { bd = d; best = s; }
  }
  return best;
}

export const lowestFloor = (sweeps) => Math.min(...sweeps.map((s) => s.floor[1]));

/** True when the feet are more than fallRescueM below the lowest floor. */
export function hasFallen(sweeps, camY, eye = CONFIG.camera.eyeHeight) {
  return camY - eye < lowestFloor(sweeps) - CONFIG.player.fallRescueM;
}
