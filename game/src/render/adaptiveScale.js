// Adaptive render scale (O9). An EMA of the frame time (the interval between two consecutively rendered frames: an idle,
// render-on-demand view gives no samples and changes nothing). The levels, cheapest first:
//   lean (minScale, no depth pre-pass), minScale, ..., 1   (scale steps of scaleStep)
// `lean` drops the O7 pre-pass: it only pays off when the projection shader's per-pixel cost dominates, and a frame still
// over budget at the smallest scale is vertex-bound, where the pre-pass doubles the work.
// Over CONFIG.perf.frameBudgetMs for scaleDownAfterMs of rendering -> step down; under it for scaleUpAfterMs -> step up.
// A step goes to the best level whose predicted frame time fits the budget (frame time taken as proportional to the pixel
// count, i.e. scale², a fragment-bound GPU), at least one level. Walking starts at `startLevel` (default lean, the
// cheapest: no slow first seconds on a weak GPU; a fast one is at full scale after two up-steps). A level left for being
// over budget keeps its measured frame time for scaleRetryMs of rendering and isn't re-entered while that is over budget
// (the model can't tell lean from minScale, so without this the two would alternate).
// The pixel ratio = min(devicePixelRatio, maxDpr of the preset) × scale. Pure: the caller feeds samples, applies the state.
import { CONFIG } from '../config.js';

/**
 * @param dpr     window.devicePixelRatio
 * @param maxDpr  CONFIG.perf.maxDpr[preset]
 */
export function createAdaptiveScale({ dpr = 1, maxDpr = 2, cfg = CONFIG.perf, startLevel = 0 } = {}) {
  const base = Math.min(dpr, maxDpr);
  const scales = [];
  for (let s = 1; s > cfg.minScale + 1e-9; s -= cfg.scaleStep) scales.push(+s.toFixed(4));
  scales.push(cfg.minScale);
  // levels[0] = lean; then minScale ... 1
  const levels = [{ scale: cfg.minScale, lean: true }, ...scales.reverse().map((scale) => ({ scale, lean: false }))];
  let level = Math.min(Math.max(startLevel, 0), levels.length - 1);
  let ema = null, over = 0, under = 0, steps = 0, clock = 0;
  const seen = new Map(); // level -> { ms: EMA when it was left downward, at: clock }
  const cost = (l) => levels[l].scale ** 2; // relative frame time at a level (lean and minScale count the same)

  function pick(dir) {
    const now = cost(level), budget = cfg.frameBudgetMs;
    let next = level + dir; // at least one level
    const blocked = (l) => { const m = seen.get(l); return m && clock - m.at < cfg.scaleRetryMs && m.ms > budget; };
    if (dir > 0) {
      if (blocked(next)) return level;
      while (next + 1 < levels.length && ema * cost(next + 1) / now <= budget && !blocked(next + 1)) next++;
    }
    else while (next - 1 >= 0 && ema * cost(next) / now > budget) next--;
    return Math.min(Math.max(next, 0), levels.length - 1);
  }

  const state = () => ({ pixelRatio: base * levels[level].scale, lean: levels[level].lean });
  return {
    get pixelRatio() { return base * levels[level].scale; },
    get lean() { return levels[level].lean; },
    /**
     * One frame-time sample (ms between two consecutively rendered frames). Returns { pixelRatio, lean } when a step was
     * taken, else null.
     */
    sample(ms) {
      ema = ema === null ? ms : ema + cfg.emaAlpha * (ms - ema);
      clock += ms;
      if (ema > cfg.frameBudgetMs) { over += ms; under = 0; } else { under += ms; over = 0; }
      let next = level;
      if (over >= cfg.scaleDownAfterMs && level > 0) next = pick(-1);
      else if (under >= cfg.scaleUpAfterMs && level < levels.length - 1) next = pick(1);
      if (next === level) { if (under >= cfg.scaleUpAfterMs) under = 0; return null; }
      if (next < level) seen.set(level, { ms: ema, at: clock });
      level = next; over = under = 0; steps++;
      return state();
    },
    state: () => ({ ...state(), scale: levels[level].scale, level, ema, base, steps, levels: levels.map((l) => (l.lean ? 'lean' : l.scale)) }),
  };
}
