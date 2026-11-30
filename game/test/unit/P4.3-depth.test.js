import { describe, it, expect } from 'vitest';
import fs from 'node:fs';
import { packDistance, unpackDistance, toHalf, occlusionBias, depthDefines, chooseDepthFormat } from '../../src/render/depthCubes.js';
import { fragmentShaderFor } from '../../src/render/projectionMaterial.js';
import { CONFIG } from '../../src/config.js';
import thresholds from '../thresholds.json' with { type: 'json' };

const T = thresholds['P4.3'];
const glsl = fs.readFileSync(new URL('../../src/render/shaders/distance.glsl', import.meta.url), 'utf8');

describe('P4.3 depth cubes', () => {
  it('P4.3 RGBA8 fallback matches the float path within 1 cm over 0–20 m', () => {
    let worst = 0;
    for (let d = 0.05; d <= T.packRangeM; d += 0.0137) {
      const err = Math.abs(unpackDistance(packDistance(d)) - toHalf(d));
      worst = Math.max(worst, err);
    }
    expect(worst).toBeLessThanOrEqual(T.packTolM);
    // Both paths are also within 1 cm of the true distance.
    for (const d of [0.1, 1, 3.33, 7.77, 12.5, 19.99]) {
      expect(Math.abs(unpackDistance(packDistance(d)) - d)).toBeLessThan(T.packTolM);
      expect(Math.abs(toHalf(d) - d)).toBeLessThan(T.packTolM);
    }
  });

  it('P4.3 JS mirror uses the same constants as distance.glsl', () => {
    for (const c of ['65025.0', '16581375.0', '0.99999', 'DEPTH_RANGE_M']) expect(glsl).toContain(c);
    expect(depthDefines(true)).toEqual({ DEPTH_RANGE_M: CONFIG.depth.rangeM.toFixed(1), DEPTH_PACKED: '' });
    expect(depthDefines(false)).not.toHaveProperty('DEPTH_PACKED');
    expect(packDistance(0)).toEqual([0, 0, 0, 0]); // a cleared texel decodes to 0 = no geometry
  });

  it('P4.3 bias is 0.05 m + 0.02 x distance', () => {
    expect(occlusionBias(0)).toBeCloseTo(0.05, 9);
    expect(occlusionBias(10)).toBeCloseTo(0.25, 9);
  });

  it('P4.3 projection shader tests every slot against its depth cube', () => {
    const src = fragmentShaderFor(4);
    expect(src).toContain('uniform samplerCube panoDepth[4]');
    expect(src).toContain('unpackDistance');
    expect(src).not.toContain('PANO_SLOTS');
  });

  it('P4.3 depth format: float when renderable, rgba8 otherwise or when forced', () => {
    const r = (exts) => ({ extensions: { has: (e) => exts.includes(e) } });
    expect(chooseDepthFormat(r(['EXT_color_buffer_float']))).toBe('float');
    expect(chooseDepthFormat(r(['EXT_color_buffer_half_float']))).toBe('float');
    expect(chooseDepthFormat(r([]))).toBe('rgba8');
    expect(chooseDepthFormat(r(['EXT_color_buffer_float']), 'rgba8')).toBe('rgba8');
  });

  it('P4.3 Low preset uses 128² depth cubes, others 256²', () => {
    expect(CONFIG.depth.size).toEqual({ low: 128, medium: 256, high: 256 });
  });
});
