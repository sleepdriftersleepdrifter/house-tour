// Single-sweep projection material, v0 (P3.3 prototype; P4.1 hardens this file). No occlusion.
// Every surface point is coloured by the sweep's cube map in the direction (point - sweep position). The convention that
// turns that world direction into a cube lookup direction is uniforms only, so switching candidates never recompiles:
//   d = uCubeRot * rotate(uInvertQuat ? q⁻¹ : q, worldDir);  d.x *= uMirrorX;  colour = cube(d)
import * as THREE from 'three';

const vertexShader = /* glsl */ `
varying vec3 vWorld;
void main() {
  vec4 w = modelMatrix * vec4(position, 1.0);
  vWorld = w.xyz;
  gl_Position = projectionMatrix * viewMatrix * w;
}`;

const fragmentShader = /* glsl */ `
uniform samplerCube uCube;
uniform vec3 uSweepPos;
uniform vec4 uSweepQuat;
uniform float uInvertQuat;
uniform mat3 uCubeRot;
uniform float uMirrorX;
varying vec3 vWorld;
vec3 qrot(vec4 q, vec3 v) { return v + 2.0 * cross(q.xyz, cross(q.xyz, v) + q.w * v); }
void main() {
  vec4 q = uInvertQuat > 0.5 ? vec4(-uSweepQuat.xyz, uSweepQuat.w) : uSweepQuat;
  vec3 d = uCubeRot * qrot(q, vWorld - uSweepPos);
  d.x *= uMirrorX;
  gl_FragColor = vec4(texture(uCube, d).rgb, 1.0);
  #include <colorspace_fragment>
}`;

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
 * 96 candidates. Matterport's own convention first (index 0): showcase.js ~48277 sets pano0Matrix from the INVERSE sweep
 * quaternion, and ~125946 applies it to (world - pano position) and then does `x *= -1.0`; identity cube rotation.
 */
export const CANDIDATES = (() => {
  const out = [];
  for (const mirrorX of [true, false]) for (const invertQuat of [true, false]) CUBE_ROTATIONS.forEach((cubeRot, rot) => out.push({ rot, cubeRot, mirrorX, invertQuat }));
  return out;
})();

// Fallback only: the runtime uses calibration.json's searched winner whenever its calibration passed (P3.3).
// (The winner, #20, is this convention plus a 90° turn about Y: Matterport's internal frame differs from ours.)
export const DEFAULT_CONVENTION = CANDIDATES[0];

export function createProjectionMaterial() {
  const material = new THREE.ShaderMaterial({
    name: 'ProjectionMaterial',
    vertexShader, fragmentShader,
    side: THREE.DoubleSide,
    uniforms: {
      uCube: { value: null },
      uSweepPos: { value: new THREE.Vector3() },
      uSweepQuat: { value: new THREE.Vector4(0, 0, 0, 1) },
      uInvertQuat: { value: 0 },
      uCubeRot: { value: new THREE.Matrix3() },
      uMirrorX: { value: 1 },
    },
  });
  const u = material.uniforms;
  return {
    material,
    /** sweep = sweeps.json entry (Y-up pos + quat), cube = its CubeTexture. */
    setSweep(sweep, cube) {
      u.uCube.value = cube;
      u.uSweepPos.value.fromArray(sweep.pos);
      u.uSweepQuat.value.fromArray(sweep.quat);
    },
    setConvention({ cubeRot, mirrorX, invertQuat }) {
      u.uCubeRot.value.set(...cubeRot);
      u.uMirrorX.value = mirrorX ? -1 : 1;
      u.uInvertQuat.value = invertQuat ? 1 : 0;
    },
  };
}
