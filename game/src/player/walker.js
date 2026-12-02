// Walkmap walker (OPTIMIZATION §3.1, O4): the player is a circle of radius r on one layer of the walkmap. Same interface
// as collision.js createBody ({ feet, vy, onGround, step, set, floorIndex }), so the controller only picks the engine.
// - Move: go to the target, then push out along the SDF gradient where SDF < r (≤ walk.pushIters times). A move that
//   ends with SDF < r and deeper than where it started is replaced by its slide (the motion projected on the wall's
//   tangent), else refused. O(1), no triangle loops, nothing order-dependent.
// - Height: the feet follow the layer's height field, averaged over the footprint (stair noses feel like a ramp).
//   Gravity only acts when the feet are above the floor (teleports, drops); feet below the height field snap up.
// - Layers: on a STAIRS cell (stored on both layers with the same height) the layer becomes floorIndexAt(feet y).
// - Unstuck: set() into an obstacle (SDF < r) moves to the nearest walkable cell with room, so there is no state in
//   which no direction moves you; inside an obstacle every step also pushes out along the gradient.
import * as THREE from 'three';
import { CONFIG } from '../config.js';
import { floorIndexAt } from './collision.js';

/**
 * The grid the walker moves on, for planners and probes (tools/probe-walk.mjs --mode paths): the stair-merged layers
 * ({ h, f, sdf }), the sweep-connected free region per layer (`roomy`), the walker's radius against the SDF (rMm) and
 * the step height (stepMm). Same rules as createWalker.
 */
export function walkGrid(map, cfg = CONFIG.player, wcfg = CONFIG.walk) {
  const rMm = Math.round((cfg.radius - wcfg.sdfBiasM) * 1000), stepMm = Math.round(wcfg.stepM * 1000);
  return { ...prepare(map, rMm, stepMm), rMm, stepMm };
}

export function createWalker(map, cfg = CONFIG.player, wcfg = CONFIG.walk) {
  const { nx, nz, cellM, x0, z0, noHeight } = map;
  const F = map.flags;
  // The SDF measures to the edge of the first obstacle cell, which sits up to a cell before the surface that blocked it:
  // a circle of player.radius - sdfBiasM keeps the capsule's clearance from real walls (P2.2: 0.2-0.3 m).
  const r = cfg.radius - wcfg.sdfBiasM, rMm = r * 1000;
  const { layers, roomy } = prepare(map, Math.round(rMm), Math.round(wcfg.stepM * 1000));
  const inv = 1 / cellM;
  const footM = wcfg.footprintM, snapM = wcfg.snapDownM, toleranceMm = wcfg.heightTolM * 1000;
  const feet = new THREE.Vector3();
  const body = { feet, vy: 0, onGround: false, layer: 0 };
  let L = layers[0];

  /** Bilinear SDF in metres at (x, z) on layer lay, between cell centres. Outside the grid = deep inside an obstacle. */
  function sdf(lay, x, z) {
    const u = (x - x0) * inv - 0.5, v = (z - z0) * inv - 0.5;
    const i = Math.floor(u), k = Math.floor(v);
    if (i < 0 || k < 0 || i >= nx - 1 || k >= nz - 1) return -wcfg.sdfClampM;
    const fu = u - i, fv = v - k, s = lay.sdf, c = k * nx + i;
    return ((s[c] * (1 - fu) + s[c + 1] * fu) * (1 - fv) + (s[c + nx] * (1 - fu) + s[c + nx + 1] * fu) * fv) * 0.001;
  }
  const grad = { x: 0, z: 0 };
  /** Unit SDF gradient (central differences one cell apart) into `grad`; returns its length before normalising. */
  function gradient(lay, x, z) {
    const gx = sdf(lay, x + cellM, z) - sdf(lay, x - cellM, z);
    const gz = sdf(lay, x, z + cellM) - sdf(lay, x, z - cellM);
    const g = Math.hypot(gx, gz);
    if (g > 1e-9) { grad.x = gx / g; grad.z = gz / g; } else { grad.x = 0; grad.z = 0; }
    return g / (2 * cellM);
  }
  /** Bilinear floor height (mm) at (x, z): cells without a floor or more than heightTolM from refMm are left out. NaN if none. */
  function heightMm(lay, x, z, refMm) {
    const u = (x - x0) * inv - 0.5, v = (z - z0) * inv - 0.5;
    const i = Math.floor(u), k = Math.floor(v);
    if (i < 0 || k < 0 || i >= nx - 1 || k >= nz - 1) return NaN;
    const fu = u - i, fv = v - k, c = k * nx + i, h = lay.h;
    let sw = 0, sh = 0;
    for (let q = 0; q < 4; q++) { // no closures: step() must not allocate (GC pauses would show up as worst-case steps)
      const cc = c + (q & 1) + (q >> 1) * nx, w = ((q & 1) ? fu : 1 - fu) * ((q >> 1) ? fv : 1 - fv), hc = h[cc];
      if (hc === noHeight || w <= 0 || Math.abs(hc - refMm) > toleranceMm) continue;
      sw += w; sh += w * hc;
    }
    return sw > 0 ? sh / sw : NaN;
  }
  const cellOf = (x, z) => {
    const ix = Math.floor((x - x0) * inv), iz = Math.floor((z - z0) * inv);
    return ix < 0 || iz < 0 || ix >= nx || iz >= nz ? -1 : iz * nx + ix;
  };
  /** Nearest-cell floor height (mm) or NaN. */
  const cellHeight = (lay, x, z) => { const c = cellOf(x, z); return c < 0 || lay.h[c] === noHeight ? NaN : lay.h[c]; };

  /** Floor height (m) under the feet, averaged over the footprint (centre + 4 points footprintM away). NaN if no floor. */
  function ground(x, z, refY) {
    let ref = cellHeight(L, x, z);
    if (Number.isNaN(ref)) ref = refY * 1000;
    const hc = heightMm(L, x, z, ref);
    if (Number.isNaN(hc)) return NaN;
    let s = hc, n = 1;
    for (let q = 0; q < 4; q++) {
      const h = heightMm(L, x + OX[q] * footM, z + OZ[q] * footM, hc);
      if (!Number.isNaN(h)) { s += h; n++; }
    }
    return s / n * 0.001;
  }

  /** Is (x, z) acceptable from a start with SDF s0? Free (SDF ≥ r) or at least not deeper than the start. */
  const ok = (x, z, s0) => { const s = sdf(L, x, z); return s >= r - 1e-3 || s >= s0 - 1e-6; };

  function moveHorizontal(sx, sz) {
    const s0 = sdf(L, feet.x, feet.z);
    let tx = feet.x + sx, tz = feet.z + sz;
    for (let it = 0; it < wcfg.pushIters; it++) {
      const s = sdf(L, tx, tz);
      if (s >= r) break;
      const g = gradient(L, tx, tz);
      if (g < 1e-6) break;
      // Newton step onto the r contour (the smoothed SDF's slope is below 1 near obstacles); +1 mm so it lands outside.
      const d = (r - s + 1e-3) / Math.max(g, 0.5);
      tx += grad.x * d; tz += grad.z * d;
    }
    if (ok(tx, tz, s0)) { feet.x = tx; feet.z = tz; return; }
    // Slide: the motion projected onto the tangent of the obstacle at the start.
    if (gradient(L, feet.x, feet.z) < 1e-6) return;
    const into = sx * grad.x + sz * grad.z;
    if (into >= 0) return;
    tx = feet.x + sx - into * grad.x; tz = feet.z + sz - into * grad.z;
    if (ok(tx, tz, s0)) { feet.x = tx; feet.z = tz; }
  }

  /** On a STAIRS cell, take the layer of the feet's height band (the stair span is on both layers at the same height). */
  function switchLayer() {
    const c = cellOf(feet.x, feet.z);
    if (c < 0 || !(L.f[c] & F.STAIRS)) return;
    const want = Math.min(floorIndexAt(feet.y, cfg.floorHeights), layers.length - 1);
    if (want !== body.layer && (layers[want].f[c] & F.WALKABLE) && layers[want].h[c] === L.h[c]) setLayer(want);
  }
  const setLayer = (l) => { body.layer = l; L = layers[l]; };

  function moveVertical(dt) {
    const g = ground(feet.x, feet.z, feet.y);
    if (Number.isNaN(g)) { body.onGround = false; return; } // only reachable outside the map: stay put
    if (feet.y <= g + 1e-6 || (body.onGround && body.vy <= 0 && feet.y - g <= snapM)) {
      feet.y = g; body.vy = 0; body.onGround = true;
      return;
    }
    body.vy = Math.max(body.vy - cfg.gravity * dt, -cfg.terminalVelocity);
    feet.y += body.vy * dt;
    if (feet.y <= g) { feet.y = g; body.vy = 0; body.onGround = true; } else body.onGround = false;
  }

  /** Layer for a teleport to (x, y, z): the highest walkable floor at or below the feet (+ heightTolM), else the feet's band. */
  function pickLayer(x, y, z) {
    let best = -1, bestH = -Infinity;
    const c = cellOf(x, z);
    if (c >= 0) for (let l = 0; l < layers.length; l++) {
      const h = layers[l].h[c];
      if (!(layers[l].f[c] & F.WALKABLE)) continue;
      if (h <= y * 1000 + toleranceMm && h > bestH) { best = l; bestH = h; }
    }
    return best >= 0 ? best : Math.min(floorIndexAt(y, cfg.floorHeights), layers.length - 1);
  }
  /** Room to move at (x, z) on the current layer: SDF ≥ r - unstuckMarginM and next to a cell of the free region that is
   *  connected to the sweeps (a pocket the circle fits in but cannot leave does not count). */
  function hasRoom(x, z) {
    if (sdf(L, x, z) < r - wcfg.unstuckMarginM) return false;
    const ix = Math.floor((x - x0) * inv), iz = Math.floor((z - z0) * inv), R = roomy[body.layer];
    for (let dz = -1; dz <= 1; dz++) for (let dx = -1; dx <= 1; dx++) {
      const jx = ix + dx, jz = iz + dz;
      if (jx >= 0 && jz >= 0 && jx < nx && jz < nz && R[jz * nx + jx]) return true;
    }
    return false;
  }

  /**
   * Unstuck: move to the nearest cell centre of the sweep-connected free region with SDF ≥ r + unstuckMarginM, searched
   * ring by ring up to unstuckSearchM on every layer. Cost = horizontal distance + unstuckDownCost × the drop to that floor
   * or unstuckUpCost × the climb, so a teleport onto a table lands on the floor beside it, not on the floor above.
   * Returns true if it moved.
   */
  function unstuck() {
    const ix0 = Math.floor((feet.x - x0) * inv), iz0 = Math.floor((feet.z - z0) * inv);
    const need = rMm + wcfg.unstuckMarginM * 1000, R = Math.ceil(wcfg.unstuckSearchM * inv), yMm = feet.y * 1000;
    let best = null, bestCost = Infinity;
    for (let ring = 0; ring <= R; ring++) {
      if (ring * cellM > bestCost) break; // every cell on later rings is farther than the best cost
      for (let dz = -ring; dz <= ring; dz++) for (let dx = -ring; dx <= ring; dx++) {
        if (Math.max(Math.abs(dx), Math.abs(dz)) !== ring) continue;
        const ix = ix0 + dx, iz = iz0 + dz;
        if (ix < 0 || iz < 0 || ix >= nx || iz >= nz) continue;
        const c = iz * nx + ix;
        for (let l = 0; l < layers.length; l++) {
          const lay = layers[l];
          if (!roomy[l][c] || lay.sdf[c] < need) continue;
          const dh = (lay.h[c] - yMm) * 0.001;
          const cost = Math.hypot(dx, dz) * cellM + (dh > 0 ? dh * wcfg.unstuckUpCost : -dh * wcfg.unstuckDownCost);
          if (cost < bestCost) { bestCost = cost; best = { ix, iz, l }; }
        }
      }
    }
    if (!best) return false;
    setLayer(best.l);
    feet.x = x0 + (best.ix + 0.5) * cellM; feet.z = z0 + (best.iz + 0.5) * cellM;
    feet.y = layers[best.l].h[best.iz * nx + best.ix] * 0.001; // stand on that floor (a sideways move is not a fall)
    body.vy = 0; body.onGround = true;
    return true;
  }

  /** Advance by dt seconds with desired horizontal displacement (dx, dz). */
  body.step = (dx, dz, dt) => {
    const n = Math.max(1, Math.ceil(Math.hypot(dx, dz) / wcfg.maxSubstepM), Math.ceil(Math.abs(body.vy * dt) / wcfg.maxSubstepM));
    for (let i = 0; i < n; i++) {
      moveHorizontal(dx / n, dz / n);
      switchLayer();
      moveVertical(dt / n);
    }
  };
  /** Teleport (feet position) and clear motion. Lands in free space: unstuck if the spot has no room. */
  body.set = (x, y, z) => {
    feet.set(x, y, z); body.vy = 0; body.onGround = false;
    setLayer(pickLayer(x, y, z));
    if (!hasRoom(x, z)) unstuck();
  };
  body.floorIndex = () => floorIndexAt(feet.y, cfg.floorHeights);
  return body;
}

const OX = [1, -1, 0, 0], OZ = [0, 0, 1, -1];

const cache = new WeakMap();
/** Per map and radius (cached): the stair-merged SDFs and, per layer, the cells of the free region (WALKABLE, SDF ≥ r)
 *  connected to an aligned sweep (walkmap.json `sweeps`) by 4-neighbour steps with |Δh| ≤ stepM or stair layer links. */
function prepare(map, rMm, stepMm) {
  let byR = cache.get(map);
  if (!byR) cache.set(map, byR = new Map());
  const key = `${rMm}/${stepMm}`;
  if (byR.has(key)) return byR.get(key);
  const layers = mergeStairs(map), F = map.flags, { nx, nz } = map, N = nx * nz, NL = layers.length;
  const lab = new Uint8Array(N * NL), q = new Int32Array(N * NL);
  const free = (l, c) => (layers[l].f[c] & F.WALKABLE) && layers[l].sdf[c] >= rMm;
  let qt = 0;
  for (const s of map.header.sweeps ?? []) {
    const u = s.layer * N + s.iz * nx + s.ix;
    if (s.layer < NL && !lab[u] && free(s.layer, u % N)) { lab[u] = 1; q[qt++] = u; }
  }
  for (let qh = 0; qh < qt; qh++) {
    const u = q[qh], l = Math.floor(u / N), c = u - l * N, ix = c % nx, h = layers[l].h[c];
    const visit = (m, v) => { const w = m * N + v; if (!lab[w] && free(m, v) && Math.abs(layers[m].h[v] - h) <= (m === l ? stepMm : 0)) { lab[w] = 1; q[qt++] = w; } };
    if (ix > 0) visit(l, c - 1);
    if (ix < nx - 1) visit(l, c + 1);
    if (c >= nx) visit(l, c - nx);
    if (c < N - nx) visit(l, c + nx);
    for (let m = 0; m < NL; m++) if (m !== l) visit(m, c);
  }
  const roomy = layers.map((_, l) => lab.subarray(l * N, (l + 1) * N));
  const out = { layers, roomy };
  byR.set(key, out);
  return out;
}

/**
 * A staircase is stored on both layers (same span, same height), but each layer's SDF also sees that layer's own
 * floor next to it (e.g. the ground-floor room under the upper flight), which is not an obstacle to someone on the stairs.
 * On cells where both layers hold the same walkable span, the walker uses the larger of the two distances: a real
 * obstacle (wall, open side of the flight) is in both layers' SDFs, a layering artefact only in one.
 */
function mergeStairs(map) {
  const { layers } = map, F = map.flags;
  if (layers.length < 2) return layers;
  const out = layers.map((L) => ({ h: L.h, f: L.f, sdf: Int16Array.from(L.sdf) }));
  const N = map.nx * map.nz;
  for (let l = 0; l < layers.length; l++) for (let m = 0; m < layers.length; m++) {
    if (m === l) continue;
    const A = layers[l], B = layers[m], S = out[l].sdf;
    for (let c = 0; c < N; c++) {
      if ((A.f[c] & F.STAIRS) && (B.f[c] & F.WALKABLE) && A.h[c] === B.h[c] && B.sdf[c] > S[c]) S[c] = B.sdf[c];
    }
  }
  return out;
}
