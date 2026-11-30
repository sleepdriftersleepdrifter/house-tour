// Projection material (P4.1; v0 was the P3.3 prototype). Every surface point is coloured by a sweep's cube map in the
// direction (point - sweep position), turned into the sweep's lookup frame by `panoMat` (world -> sweep-local, with the
// P3.3 calibration baked in). Uniforms are arrays sized by the quality preset's N (slots), ready for sweep selection
// (P4.2), occlusion (P4.3: per-slot depth cubes, see depthCubes.js) and blending (P4.4: blender.js drives the slot weights). Shared pano uniforms + one material per mesh texture (meshMap fallback).
import * as THREE from 'three';
import vertexShader from './shaders/projection.vert.glsl?raw';
import fragmentTemplate from './shaders/projection.frag.glsl?raw';
import { CONFIG } from '../config.js';
import { depthDefines, distanceChunk } from './depthCubes.js';

/**
 * The calibrated convention (P3.3 winner #20, tested against calibration.json): d = F_x · C · R(q⁻¹) · (p − sweepPos),
 * where R(q⁻¹) undoes the sweep rotation, C (`cubeRot`, row-major) is a 90° turn about Y and F_x mirrors X.
 */
export const CALIBRATION = Object.freeze({ cubeRot: Object.freeze([0, 0, -1, 0, 1, 0, 1, 0, 0]), mirrorX: true, invertQuat: true });

/** The 24 proper rotations of a cube as row-major 3×3 arrays (signed permutation matrices with det +1), identity first. */
export const CUBE_ROTATIONS = (() => {
  const perms = [[0, 1, 2], [0, 2, 1], [1, 0, 2], [1, 2, 0], [2, 0, 1], [2, 1, 0]];
  const out = [];
  for (const p of perms) for (let s = 0; s < 8; s++) {
    const m = new Array(9).fill(0);
    const sg = [s & 1 ? -1 : 1, s & 2 ? -1 : 1, s & 4 ? -1 : 1];
    for (let r = 0; r < 3; r++) m[r * 3 + p[r]] = sg[r];
    const det = m[0] * (m[4] * m[8] - m[5] * m[7]) - m[1] * (m[3] * m[8] - m[5] * m[6]) + m[2] * (m[3] * m[7] - m[4] * m[6]);
    if (det === 1) out.push(m);
  }
  return out;
})();

/**
 * The 96 conventions the P3.3 search scores. Matterport's literal one first (index 0): showcase.js ~48277 builds
 * pano0Matrix from the INVERSE sweep quaternion and ~125946 applies it to (world - pano position), then `x *= -1.0`.
 */
export const CANDIDATES = (() => {
  const out = [];
  for (const mirrorX of [true, false]) for (const invertQuat of [true, false]) CUBE_ROTATIONS.forEach((cubeRot, rot) => out.push({ rot, cubeRot, mirrorX, invertQuat }));
  return out;
})();

const _q = new THREE.Quaternion(), _m4 = new THREE.Matrix4(), _r = new THREE.Matrix3(), _c = new THREE.Matrix3();

/** world -> sweep-local lookup matrix for a sweep quaternion [x, y, z, w] (Y-up) under a convention. */
export function panoMatrix(quat, { cubeRot, mirrorX, invertQuat } = CALIBRATION, target = new THREE.Matrix3()) {
  _q.fromArray(quat);
  if (invertQuat) _q.invert();
  _r.setFromMatrix4(_m4.makeRotationFromQuaternion(_q));
  _c.set(...cubeRot);
  target.multiplyMatrices(_c, _r);
  if (mirrorX) { const e = target.elements; e[0] = -e[0]; e[3] = -e[3]; e[6] = -e[6]; } // row 0 (column-major storage)
  return target;
}

/** Fragment shader for N slots (distance.glsl decoder included for the RGBA8 depth path). */
export const fragmentShaderFor = (slots) => `${distanceChunk}\n${fragmentTemplate.replaceAll('PANO_SLOTS', String(slots))}`;

/**
 * @param slots  N, the number of sweeps the preset projects at once (CONFIG.projection.slots[preset]).
 * @param depthFormat 'float' | 'rgba8': how the depth cubes (P4.3) store distance (a compile-time define).
 * `materialFor(meshtexMaterial)` gives the projection material for one mesh texture; all of them share the pano uniforms,
 * so `setSlot`/`setSweep`/`setConvention` change every material at once without recompiling (one shared program).
 */
export function createProjectionMaterial({ slots = 1, depthFormat = 'float' } = {}) {
  const shared = {
    panoMap: { value: new Array(slots).fill(null) },
    panoPos: { value: Array.from({ length: slots }, () => new THREE.Vector3()) },
    panoMat: { value: Array.from({ length: slots }, () => new THREE.Matrix3()) },
    panoWeight: { value: new Float32Array(slots) },
    panoDepth: { value: new Array(slots).fill(null) },
    occlusion: { value: 0 },
    biasM: { value: CONFIG.depth.biasM },
    biasPerM: { value: CONFIG.depth.biasPerM },
    normalPow: { value: CONFIG.blend.normalPow },
    fallbackEps: { value: CONFIG.blend.fallbackEps },
  };
  const defines = depthDefines(depthFormat === 'rgba8');
  const fragmentShader = fragmentShaderFor(slots);
  const quats = new Array(slots).fill(null);
  let convention = CALIBRATION;
  const materials = new Map();

  const materialFor = (meshtex) => {
    if (!materials.has(meshtex)) {
      materials.set(meshtex, new THREE.ShaderMaterial({
        name: 'ProjectionMaterial', vertexShader, fragmentShader, defines, side: THREE.DoubleSide,
        uniforms: { ...shared, meshMap: { value: meshtex?.map ?? null } },
      }));
    }
    return materials.get(meshtex);
  };

  const api = {
    slots,
    materialFor,
    /** A standalone material (no mesh texture), e.g. for tests. */
    get material() { return materialFor(null); },
    /**
     * Puts `sweep` (sweeps.json entry: Y-up pos + quat) with its CubeTexture into slot k. weight 0 disables the slot.
     * `depth` = the sweep's depth cube (P4.3). A slot without one is never occluded (empty texels read as 0 = no geometry).
     */
    setSlot(k, sweep, cube, weight = 1, depth = null) {
      shared.panoMap.value[k] = cube;
      shared.panoDepth.value[k] = depth;
      shared.panoPos.value[k].fromArray(sweep.pos);
      quats[k] = sweep.quat;
      panoMatrix(sweep.quat, convention, shared.panoMat.value[k]);
      shared.panoWeight.value[k] = cube ? weight : 0;
    },
    clearSlot(k) { shared.panoMap.value[k] = null; shared.panoDepth.value[k] = null; quats[k] = null; shared.panoWeight.value[k] = 0; },
    /** Occlusion test on/off (uniform only). Off = the P4.1 behaviour. */
    setOcclusion(on) { shared.occlusion.value = on ? 1 : 0; },
    get occlusion() { return shared.occlusion.value === 1; },
    depthFormat,
    /** Single-sweep projection: slot 0 only. */
    setSweep(sweep, cube, depth = null) {
      for (let k = 1; k < slots; k++) api.clearSlot(k);
      api.setSlot(0, sweep, cube, 1, depth);
    },
    /** Overrides the baked calibration (P3.3 search only). Uniforms only: never recompiles. */
    setConvention(c) {
      convention = c;
      quats.forEach((q, k) => { if (q) panoMatrix(q, convention, shared.panoMat.value[k]); });
    },
    get convention() { return convention; },
    uniforms: shared,
  };
  return api;
}
