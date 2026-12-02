// Sweep selection (PLAN P4.2): pick up to N active sweeps for the player's eye. Pure three.js, no DOM, no rays (O8).
// score = distance + blockedM x (line of sight blocked) + otherFloorM x (different floor); lower is better.
// Candidates and line of sight come from the precomputed visibility (render/pvsFormat.js), with no rays: the candidates
// are the nearest sweeps, the nearest one's 2-ring neighbours, the active set and the PVS candidates of the eye's walk
// cell; line of sight is the sweep's horizon table (conservative: a blocked ray reads as blocked), or, for an eye steeper
// than the table's elevation range, whether the sweep is a candidate of the eye's walk cell (no walk cell: clear).
import * as THREE from 'three';
import { CONFIG } from '../config.js';
import { floorIndexAt } from '../player/collision.js';
import { NO_ROW } from '../render/pvsFormat.js';

/**
 * @param sweeps sweeps.json entries: { i, pos: [x,y,z] (Y-up), floorIndex, neighbors: [i...] } (i = index in the array)
 * @param pvs    parsePvs() result (null: no PVS, every line of sight clear)
 */
export function createSelector(sweeps, pvs, { n = CONFIG.projection.slots.high, cfg = CONFIG.selection } = {}) {
  const byId = new Map(sweeps.map((s) => [s.i, s]));
  const P = new Map(sweeps.map((s) => [s.i, new THREE.Vector3(...s.pos)]));
  let active = []; // sweep ids, best first

  function blocked(id, eye, row, dist) {
    if (dist < 1e-3) return false;
    if (!pvs) return false;
    const b = pvs.blocked(id, byId.get(id).pos, eye.x, eye.y, eye.z, cfg.losEpsM);
    return b ?? (row !== NO_ROW && !pvs.clear(row, id));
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

  return { select, get active() { return active.slice(); }, reset() { active = []; } };
}
