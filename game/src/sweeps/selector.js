// Sweep selection (PLAN P4.2): pick up to N active sweeps for the player's eye. Pure three.js + three-mesh-bvh, no DOM.
// score = distance + blockedM x (line of sight blocked) + otherFloorM x (different floor); lower is better.
// O8: the candidates are the nearest sweeps, the nearest one's 2-ring neighbours, the active set and the PVS candidates of
// the eye's walk cell (render/pvsFormat.js). Line of sight is an exact BVH ray (decision 2026-12-03: precomputed line of
// sight can't match exact rays at doorway knife edges, see OPTIMIZATION O8): one per candidate per tick.
import * as THREE from 'three';
import { CONFIG } from '../config.js';
import { floorIndexAt } from '../player/collision.js';
import { NO_ROW } from '../render/pvsFormat.js';

/**
 * @param sweeps sweeps.json entries: { i, pos: [x,y,z] (Y-up), floorIndex, neighbors: [i...] } (i = index in the array)
 * @param bvh    MeshBVH of the house (collision geometry) for line-of-sight rays
 * @param pvs    parsePvs() result (null: no PVS candidates)
 */
export function createSelector(sweeps, bvh, pvs, { n = CONFIG.projection.slots.high, cfg = CONFIG.selection } = {}) {
  const byId = new Map(sweeps.map((s) => [s.i, s]));
  const P = new Map(sweeps.map((s) => [s.i, new THREE.Vector3(...s.pos)]));
  const ray = new THREE.Ray();
  const dir = new THREE.Vector3();
  let active = []; // sweep ids, best first
  let rays = 0; // line-of-sight rays cast so far (tests)

  function blocked(id, eye, row, dist) {
    if (dist < 1e-3) return false;
    rays++;
    dir.subVectors(eye, P.get(id)).divideScalar(dist);
    ray.origin.copy(P.get(id));
    ray.direction.copy(dir);
    return !!bvh.raycastFirst(ray, THREE.DoubleSide, 0, dist - cfg.losEpsM);
  }

  function candidates(eye, row) {
    const dist = new Map();
    for (const s of sweeps) dist.set(s.i, P.get(s.i).distanceTo(eye));
    const sorted = [...dist.keys()].sort((a, b) => dist.get(a) - dist.get(b));
    const set = new Set(sorted.slice(0, 1 + cfg.nearestExtra));
    for (const id of active) set.add(id);
    if (row !== NO_ROW) for (const s of sweeps) if (pvs.clear(row, s.i)) set.add(s.i);
    const first = sorted[0];
    for (const a of byId.get(first).neighbors) {
      set.add(a);
      for (const b of byId.get(a)?.neighbors ?? []) set.add(b);
    }
    return { set, dist };
  }

  /** Select for an eye position (Y-up, metres). Returns the active sweep ids, best score first. */
  function select(eye, floorIndex = floorIndexAt(eye.y - CONFIG.camera.eyeHeight)) {
    const row = pvs ? pvs.rowFor(eye.x, eye.z, floorIndex) : NO_ROW;
    const { set, dist } = candidates(eye, row);
    const score = new Map();
    for (const id of set) {
      const s = byId.get(id);
      if (!s) continue;
      const d = dist.get(id) ?? P.get(id).distanceTo(eye);
      score.set(id, d + (s.floorIndex !== floorIndex ? cfg.otherFloorM : 0) + (blocked(id, eye, row, d) ? cfg.blockedM : 0));
    }
    const ranked = [...score.keys()].sort((a, b) => score.get(a) - score.get(b));
    const next = active.filter((id) => score.has(id));
    // Fill free slots with the best newcomers, then swap newcomers in only if they beat the worst active by the hysteresis.
    for (const id of ranked) {
      if (next.length >= n) break;
      if (!next.includes(id)) next.push(id);
    }
    for (const id of ranked) {
      if (next.includes(id)) continue;
      let worst = next[0];
      for (const a of next) if (score.get(a) > score.get(worst)) worst = a;
      if (score.get(id) + cfg.hysteresisM <= score.get(worst)) next[next.indexOf(worst)] = id;
      else break; // ranked ascending: later ones are no better
    }
    next.sort((a, b) => score.get(a) - score.get(b));
    active = next;
    return active.slice();
  }

  return { select, get active() { return active.slice(); }, get rays() { return rays; }, reset() { active = []; } };
}
