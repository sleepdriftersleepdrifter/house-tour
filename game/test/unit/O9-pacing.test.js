import { describe, it, expect } from 'vitest';
import { createPacer } from '../../src/render/pacer.js';
import { createAdaptiveScale } from '../../src/render/adaptiveScale.js';
import { resolveQuality, detectPreset } from '../../src/settings.js';
import { CONFIG } from '../../src/config.js';

/** A pacer driven by hand: `tick(ms)` runs the pending frame callback at time `t`. */
function manualPacer(opts = {}) {
  let cb = null, t = 0;
  const pacer = createPacer({ bytesPerFrame: 4, sliceMs: 1000, budgetMs: 10, raf: (f) => { cb = f; }, now: () => t, ...opts });
  return { pacer, tick: (ms = 0) => { const f = cb; cb = null; t += ms; f?.(t); return !!f; }, pending: () => !!cb, advance: (ms) => { t += ms; } };
}

describe('O9 pacer', () => {
  it('uploads at most bytesPerFrame per frame (but always one), in priority order', async () => {
    const { pacer, tick } = manualPacer();
    const done = [];
    const ps = [[3, 'a', 1], [3, 'b', 1], [6, 'big', 1], [1, 'now', 0]].map(([bytes, name, prio]) => pacer.upload(bytes, () => done.push(name), prio));
    tick(16); // 'now' (1) + 'a' (3) = 4 bytes
    expect(done).toEqual(['now', 'a']);
    tick(16); // 'b' (3); 'big' would overflow
    expect(done).toEqual(['now', 'a', 'b']);
    tick(16); // 'big' alone exceeds the budget but runs alone
    expect(done).toEqual(['now', 'a', 'b', 'big']);
    await Promise.all(ps);
    expect(tick(16)).toBe(false); // idle: no frame requested
    const s = pacer.stats();
    expect(s.maxUploadBytes).toBe(6);
    expect(s.uploads).toBe(3);
  });

  it('skipped (cancelled) uploads cost nothing', async () => {
    const { pacer, tick } = manualPacer();
    const done = [];
    const skipped = pacer.upload(4, () => done.push('x'), 1, () => true);
    pacer.upload(4, () => done.push('y'), 1);
    tick(16);
    expect(done).toEqual(['y']);
    expect(await skipped).toBeUndefined();
  });

  it('calls each stepper once per frame while it has work, and accounts frame work', () => {
    const { pacer, tick, advance } = manualPacer();
    let left = 3, calls = 0;
    pacer.addStepper(() => { if (!left) return null; calls++; advance(4); return --left > 0; });
    tick(16); tick(16); tick(16);
    expect(calls).toBe(3);
    expect(tick(16)).toBe(false);
    pacer.track(1000, 12, 'd'); // a game-loop frame over the 10 ms budget
    const s = pacer.stats();
    expect(s.maxMs).toBe(12);
    expect(s.over).toBe(1);
    expect(pacer.log().map((f) => f[2])).toEqual(['f', 'f', 'f']); // the open frame is logged once it closes
  });
});

describe('O9 adaptive scale', () => {
  const cfg = CONFIG.perf;
  const feed = (a, ms, totalMs) => { let out = null; for (let t = 0; t < totalMs; t += ms) out = a.sample(ms) ?? out; return out; };

  it('starts lean, steps up after scaleUpAfterMs under budget, to full scale when the frame time allows', () => {
    const a = createAdaptiveScale({ dpr: 3, maxDpr: 2, cfg });
    expect(a.state()).toMatchObject({ lean: true, scale: cfg.minScale, pixelRatio: 2 * cfg.minScale });
    expect(feed(a, 4, cfg.scaleUpAfterMs - 8)).toBeNull();
    const up = feed(a, 4, 16);
    expect(up.lean).toBe(false);
    expect(a.state().scale).toBe(1); // 4 ms at 0.25 of the pixels: 16 ms at full scale fits the budget
    expect(a.pixelRatio).toBe(2); // capped by maxDpr
  });

  it('steps down after scaleDownAfterMs over budget, to lean at most, and never back into a level it left too slow', () => {
    const a = createAdaptiveScale({ dpr: 1, maxDpr: 2, cfg, startLevel: 99 });
    expect(a.state().scale).toBe(1);
    feed(a, 50, cfg.scaleDownAfterMs + 100);
    expect(a.state().scale).toBeLessThan(1);
    feed(a, 50, 10 * cfg.scaleDownAfterMs);
    expect(a.state()).toMatchObject({ lean: true, scale: cfg.minScale });
    // Now fast enough by the model (19 ms), but the levels above minScale were measured over budget when left: at most
    // minScale (it was skipped on the way down, so it may be tried).
    feed(a, 19, 4 * cfg.scaleUpAfterMs);
    expect(a.state().scale).toBe(cfg.minScale);
    // ... and if minScale is over budget too, back to lean, and it stays there.
    feed(a, 30, 3 * cfg.scaleDownAfterMs);
    expect(a.state().lean).toBe(true);
    feed(a, 19, 4 * cfg.scaleUpAfterMs);
    expect(a.state().lean).toBe(true);
  });

  it('an idle view gives no samples and changes nothing', () => {
    const a = createAdaptiveScale({ dpr: 1, maxDpr: 2, cfg });
    expect(a.state().steps).toBe(0);
    expect(a.state().ema).toBeNull();
  });
});

describe('O9 MSAA per preset', () => {
  it('whether the preset is Low is known without the GPU string (MSAA is chosen before the context exists)', () => {
    for (const facts of [{ touch: true }, { deviceMemory: 2 }, {}, { gpu: 'Intel UHD' }, { ua: 'iPad' }]) {
      for (const saved of [undefined, 'low', 'high']) {
        const early = resolveQuality({ saved, detected: detectPreset({ ...facts, gpu: '' }) });
        const late = resolveQuality({ saved, detected: detectPreset(facts) });
        expect(early === 'low').toBe(late === 'low');
      }
    }
    expect(CONFIG.perf.msaa.low).toBe(false);
    expect(CONFIG.perf.msaa.medium).toBe(CONFIG.perf.msaa.high); // main.js picks MSAA before telling them apart
    expect(CONFIG.perf.maxDpr).toEqual({ low: 1.5, medium: 2, high: 2 });
  });
});
