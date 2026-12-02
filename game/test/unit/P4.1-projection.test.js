import { describe, it, expect } from 'vitest';
import fs from 'node:fs';
import * as THREE from 'three';
import { CALIBRATION, CANDIDATES, panoMatrix, fragmentShaderFor, createProjectionMaterial } from '../../src/render/projectionMaterial.js';
import { CONFIG } from '../../src/config.js';

const cal = JSON.parse(fs.readFileSync(new URL('../../public/data/calibration.json', import.meta.url), 'utf8'));

// The P3.3 prototype's formula: d = cubeRot · rotate(q or q⁻¹, v); d.x *= mirror.
function prototype(quat, { cubeRot, mirrorX, invertQuat }, v) {
  const q = new THREE.Quaternion().fromArray(quat);
  if (invertQuat) q.invert();
  const d = v.clone().applyQuaternion(q).applyMatrix3(new THREE.Matrix3().set(...cubeRot));
  if (mirrorX) d.x = -d.x;
  return d;
}

describe('P4.1 projection material', () => {
  it('P4.1 baked calibration equals the P3.3 winner in calibration.json', () => {
    expect(cal.projection.passed).toBe(true);
    const w = cal.projection.winner;
    expect([...CALIBRATION.cubeRot]).toEqual(w.cubeRot);
    expect(CALIBRATION.mirrorX).toBe(w.mirrorX);
    expect(CALIBRATION.invertQuat).toBe(w.invertQuat);
  });

  it('P4.1 panoMat reproduces the prototype lookup for every candidate', () => {
    const quat = new THREE.Quaternion().setFromEuler(new THREE.Euler(0.3, -1.1, 0.7)).toArray();
    const v = new THREE.Vector3(0.4, -1.2, 2.5);
    for (const c of [CALIBRATION, ...CANDIDATES.filter((_, k) => k % 7 === 0)]) {
      const got = v.clone().applyMatrix3(panoMatrix(quat, c));
      const want = prototype(quat, c, v);
      expect(got.distanceTo(want)).toBeLessThan(1e-9);
    }
  });

  it('P4.1 uniforms are N-sized arrays and N panos + N depth cubes + 1 fit in 9 texture units', () => {
    for (const n of Object.values(CONFIG.projection.slots)) {
      expect(2 * n + 1).toBeLessThanOrEqual(9);
      const p = createProjectionMaterial({ slots: n });
      expect(p.uniforms.panoMap.value).toHaveLength(n);
      expect(p.uniforms.panoPos.value).toHaveLength(n);
      expect(p.uniforms.panoMat.value).toHaveLength(n);
      expect(p.uniforms.panoWeight.value).toHaveLength(n);
      expect(fragmentShaderFor(n)).toContain(`uniform samplerCube panoMap[${n}]`);
      expect(fragmentShaderFor(n)).not.toContain('PANO_SLOTS');
      expect(p.material.uniforms.panoMat).toBe(p.uniforms.panoMat); // O6: one material for the whole house
      expect(createProjectionMaterial({ slots: n, meshMap: 'a' }).material.uniforms.meshMap.value).toBe('a');
    }
  });

  it('P4.1 setSweep fills slot 0 only; setConvention updates panoMat without new materials', () => {
    const p = createProjectionMaterial({ slots: 3 });
    const sweep = { pos: [1, 2, 3], quat: [0, Math.SQRT1_2, 0, Math.SQRT1_2] };
    p.setSweep(sweep, { isCubeTexture: true });
    expect([...p.uniforms.panoWeight.value]).toEqual([1, 0, 0]);
    expect(p.uniforms.panoPos.value[0].toArray()).toEqual([1, 2, 3]);
    const before = p.uniforms.panoMat.value[0].clone();
    p.setConvention(CANDIDATES[0]);
    expect(p.uniforms.panoMat.value[0].equals(before)).toBe(false);
    expect(p.uniforms.panoMat.value[0].equals(panoMatrix(sweep.quat, CANDIDATES[0]))).toBe(true);
  });
});
