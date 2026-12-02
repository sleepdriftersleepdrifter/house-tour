// Adaptive render scale (O9). An EMA of the frame time (the interval between two consecutively rendered frames: an idle,
// render-on-demand view gives no samples and changes nothing). Over CONFIG.perf.frameBudgetMs for scaleDownAfterMs of
// rendering -> one step down; under it for scaleUpAfterMs -> one step up. The pixel ratio = min(devicePixelRatio, maxDpr of
// the preset) × scale, scale in [minScale, 1]. Pure: the caller feeds samples and applies the returned pixel ratio.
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
  let level = 0;
  return {
    /** The pixel ratio to render at now. */
    get pixelRatio() { return base * scale; },
    /**
     * One frame-time sample (ms between two consecutively rendered frames). Returns the new pixel ratio when the scale
     * changed, else null.
     */
    sample(ms) {
      ema = ema === null ? ms : ema + cfg.emaAlpha * (ms - ema);
      if (ema > cfg.frameBudgetMs) { over += ms; under = 0; } else { under += ms; over = 0; }
      let next = level;
      if (over >= cfg.scaleDownAfterMs && level < levels.length - 1) next = level + 1;
      else if (under >= cfg.scaleUpAfterMs && level > 0) next = level - 1;
      if (next === level) return null;
      level = next; scale = levels[level]; over = under = 0; steps++;
      return base * scale;
    },
    state: () => ({ scale, pixelRatio: base * scale, ema, base, steps, levels: levels.slice() }),
  };
}
