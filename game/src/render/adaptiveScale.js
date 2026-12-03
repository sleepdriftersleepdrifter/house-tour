// Adaptive render scale (O9). An EMA of the frame time (the interval between two consecutively rendered frames: an idle,
// render-on-demand view gives no samples and changes nothing). Over CONFIG.perf.frameBudgetMs for scaleDownAfterMs of
// rendering -> one step down; under it for scaleUpAfterMs -> one step up. The pixel ratio = min(devicePixelRatio, maxDpr of
// the preset) × scale, scale in [minScale, 1]. One step below minScale is `lean`: the depth pre-pass (O7) is dropped. It
// only pays off when the projection shader's per-pixel cost dominates; a frame still over budget at the smallest scale is
// vertex-bound, and the pre-pass doubles the vertex work. Pure: the caller feeds samples and applies the returned state.
import { CONFIG } from '../config.js';

/**
 * @param dpr     window.devicePixelRatio
 * @param maxDpr  CONFIG.perf.maxDpr[preset]
 */
export function createAdaptiveScale({ dpr = 1, maxDpr = 2, cfg = CONFIG.perf } = {}) {
  const base = Math.min(dpr, maxDpr);
  let scale = 1, ema = null, over = 0, under = 0, steps = 0;
  const levels = [];
  for (let s = 1; s > cfg.minScale + 1e-9; s -= cfg.scaleStep) levels.push(+s.toFixed(4));
  levels.push(cfg.minScale);
  const leanLevel = levels.length; // == minScale, without the depth pre-pass
  let level = 0;
  const scaleOf = (l) => levels[Math.min(l, levels.length - 1)];
  return {
    /** The pixel ratio to render at now. */
    get pixelRatio() { return base * scale; },
    /**
     * One frame-time sample (ms between two consecutively rendered frames). Returns { pixelRatio, lean } when a step was
     * taken, else null.
     */
    sample(ms) {
      ema = ema === null ? ms : ema + cfg.emaAlpha * (ms - ema);
      if (ema > cfg.frameBudgetMs) { over += ms; under = 0; } else { under += ms; over = 0; }
      let next = level;
      if (over >= cfg.scaleDownAfterMs && level < leanLevel) next = level + 1;
      else if (under >= cfg.scaleUpAfterMs && level > 0) next = level - 1;
      if (next === level) return null;
      level = next; scale = scaleOf(level); over = under = 0; steps++;
      return { pixelRatio: base * scale, lean: level === leanLevel };
    },
    get lean() { return level === leanLevel; },
    state: () => ({ scale, pixelRatio: base * scale, lean: level === leanLevel, ema, base, steps, levels: levels.slice() }),
  };
}
