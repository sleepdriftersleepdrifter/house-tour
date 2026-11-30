import { describe, it, expect } from 'vitest';
import { createBlender } from '../../src/render/blender.js';
import { CONFIG } from '../../src/config.js';
import thresholds from '../thresholds.json' with { type: 'json' };

const T = thresholds['P4.4'];
const sweeps = [0, 1, 2, 3, 4].map((i) => ({ i, pos: [i * 2, 1.3, 0], quat: [0, 0, 0, 1] }));

/** Fake projection api recording what reaches the shader uniforms. */
function fakeProj(slots) {
  const w = new Array(slots).fill(0), ids = new Array(slots).fill(null);
  return {
    slots, w, ids,
    setSlot(k, sweep, cube, weight) { ids[k] = sweep.i; w[k] = cube ? weight : 0; },
    clearSlot(k) { ids[k] = null; w[k] = 0; },
  };
}
const setup = (slots = 2) => {
  const proj = fakeProj(slots);
  const b = createBlender({ proj, sweeps, load: async (id) => ({ cube: { id }, depth: null }) });
  return { proj, b };
};
const weightOf = (proj, id) => proj.w[proj.ids.indexOf(id)] ?? 0;

describe('P4.4 blender', () => {
  it('P4.4 config fade time matches the card', () => expect(CONFIG.blend.fadeMs).toBe(T.fadeMs));

  it('P4.4 a newcomer fades in linearly over fadeMs once loaded', async () => {
    const { proj, b } = setup();
    b.setActive([0]);
    await b.settled();
    b.update(0, [0, 1.3, 0]);
    expect(weightOf(proj, 0)).toBe(0);
    b.update(T.fadeMs / 2000, [0, 1.3, 0]);
    expect(weightOf(proj, 0)).toBeCloseTo(0.5, 6);
    expect(b.update(T.fadeMs / 2000, [0, 1.3, 0])).toBe(true);
    expect(weightOf(proj, 0)).toBeCloseTo(1, 6);
    expect(b.update(0.1, [0, 1.3, 0])).toBe(false); // settled: nothing left to render
  });

  it('P4.4 weights follow 1/(ε + d²), strongest slot normalised to 1', async () => {
    const { proj, b } = setup();
    b.setActive([0, 1]);
    await b.settled();
    b.prime();
    const eye = [0.5, 1.3, 0];
    b.update(0, eye);
    const e = CONFIG.blend.distEpsM2;
    expect(weightOf(proj, 0)).toBeCloseTo(1, 6);
    expect(weightOf(proj, 1)).toBeCloseTo((e + 0.25) / (e + 1.5 ** 2), 6);
  });

  it('P4.4 a leaver fades out before its slot is reused; the newcomer then fades in', async () => {
    const { proj, b } = setup(2);
    b.setActive([0, 1]);
    await b.settled();
    b.prime();
    b.update(0, [1, 1.3, 0]);
    b.setActive([0, 2]); // 1 leaves, 2 arrives
    await b.settled();
    const dt = T.fadeMs / 3000;
    const seen = [];
    for (let f = 0; f < 8; f++) { b.update(dt, [1, 1.3, 0]); seen.push([weightOf(proj, 1), weightOf(proj, 2)]); }
    // Sweep 1's weight only falls, sweep 2's only rises, and never both above 0 in one slot (2 waited for the slot).
    for (let f = 1; f < seen.length; f++) {
      expect(seen[f][0]).toBeLessThanOrEqual(seen[f - 1][0] + 1e-9);
      expect(seen[f][1]).toBeGreaterThanOrEqual(seen[f - 1][1] - 1e-9);
    }
    expect(seen[0][0]).toBeGreaterThan(0);
    expect(seen.at(-1)[0]).toBe(0);
    expect(seen.at(-1)[1]).toBeGreaterThan(0);
    expect(b.state().map((s) => s.id).sort()).toEqual([0, 2]);
  });

  it('P4.4 a sweep that comes back while fading out fades back in from where it was', async () => {
    const { proj, b } = setup(2);
    b.setActive([0, 1]);
    await b.settled();
    b.prime();
    b.setActive([0]);
    b.update(T.fadeMs / 3000, [2, 1.3, 0]);
    const mid = b.state().find((s) => s.id === 1).fade;
    expect(mid).toBeCloseTo(2 / 3, 6);
    b.setActive([0, 1]);
    b.update(T.fadeMs / 3000, [2, 1.3, 0]);
    expect(b.state().find((s) => s.id === 1).fade).toBeCloseTo(1, 6);
    expect(weightOf(proj, 1)).toBeGreaterThan(0);
  });

  it('P4.4 nothing loaded yet: every slot weight is 0 (the shader shows the mesh texture)', () => {
    const proj = fakeProj(2);
    const b = createBlender({ proj, sweeps, load: () => new Promise(() => {}) });
    b.setActive([0, 1]);
    expect(b.update(0.1, [0, 1.3, 0])).toBe(true); // still loading
    expect(proj.w).toEqual([0, 0]);
  });
});
