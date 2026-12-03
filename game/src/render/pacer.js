// Frame pacing (O9). One per-frame scheduler for the work that used to land in whatever task it arrived in:
//  - texture uploads (panorama tiles, mesh atlas tiles) run from a queue, at most CONFIG.perf.uploadBytesPerFrame bytes and
//    CONFIG.perf.uploadSliceMs of main-thread time per frame (at least one upload per frame, so a queue always drains);
//  - "steppers" (the depth cubes: one face per frame) get one call per frame;
//  - per-frame main-thread work is accounted: every requestAnimationFrame callback of one frame gets the same timestamp,
//    so the game loop and the pacer add their time to the same frame (`track`), and `stats()` reports the worst frame.
// The pacer only requests animation frames while it has work: an idle view stays idle. No DOM beyond `raf`.
import { CONFIG } from '../config.js';

/**
 * @param bytesPerFrame upload byte budget per frame
 * @param sliceMs       main-thread time per frame the queue may use (a frame's stepper work counts against it)
 * @param budgetMs      frame work above this counts as "over" in stats (CONFIG.perf.frameBudgetMs)
 */
export function createPacer({
  bytesPerFrame = CONFIG.perf.uploadBytesPerFrame.high, sliceMs = CONFIG.perf.uploadSliceMs, budgetMs = CONFIG.perf.frameBudgetMs,
  raf = (f) => requestAnimationFrame(f), now = () => performance.now(),
} = {}) {
  const queue = []; // { bytes, run, priority, resolve, reject } sorted by priority (0 first), FIFO within one
  const steppers = new Set(); // () => boolean: does one unit of work, returns true while it has more
  let scheduled = false;
  const st = { frames: 0, maxMs: 0, over: 0, uploads: 0, uploadBytes: 0, maxUploadBytes: 0, worst: [] };
  let cur = { ts: null, ms: 0 };

  const close = () => {
    if (cur.ts === null) return;
    st.frames++;
    if (cur.ms > st.maxMs) st.maxMs = cur.ms;
    if (cur.ms > budgetMs) st.over++;
    st.worst.push(Math.round(cur.ms * 10) / 10);
    st.worst.sort((a, b) => b - a).splice(5);
  };
  /** Add `ms` of main-thread work to the frame with rAF timestamp `ts`. */
  function track(ts, ms) {
    if (ts !== cur.ts) { close(); cur = { ts, ms: 0 }; }
    cur.ms += ms;
  }

  function schedule() {
    if (scheduled) return;
    scheduled = true;
    raf(frame);
  }

  function frame(ts) {
    scheduled = false;
    const t0 = now();
    let busy = false;
    for (const s of steppers) if (s()) busy = true;
    let bytes = 0;
    while (queue.length) {
      const u = queue[0];
      if (u.skip?.()) { queue.shift(); u.resolve(undefined); continue; } // cancelled (e.g. its load was aborted): free
      if (bytes > 0 && (bytes + u.bytes > bytesPerFrame || now() - t0 >= sliceMs)) break;
      queue.shift();
      bytes += u.bytes;
      try { u.resolve(u.run()); } catch (e) { u.reject(e); }
    }
    if (bytes) { st.uploads++; st.uploadBytes += bytes; st.maxUploadBytes = Math.max(st.maxUploadBytes, bytes); }
    track(ts, now() - t0);
    if (busy || queue.length) schedule();
  }

  return {
    /**
     * Queue an upload of `bytes`; `run` does it (inside a frame). Resolves with run's result (undefined if `skip()` said
     * it was no longer wanted when its turn came: then it costs nothing). priority 0 = needed now.
     */
    upload(bytes, run, priority = 1, skip = null) {
      return new Promise((resolve, reject) => {
        let k = queue.length;
        while (k > 0 && queue[k - 1].priority > priority) k--;
        queue.splice(k, 0, { bytes, run, priority, resolve, reject, skip });
        schedule();
      });
    },
    /** Register a stepper (called once per frame while it returns true). Call `wake()` when it has new work. */
    addStepper(fn) { steppers.add(fn); schedule(); return () => steppers.delete(fn); },
    wake: schedule,
    track,
    /** Frame work since the last reset: frames with any tracked work, the worst, how many exceeded budgetMs, the top 5. */
    stats() {
      const s = { ...st, worst: st.worst.slice(), queued: queue.length, budgetMs, bytesPerFrame };
      if (cur.ts !== null) { // the frame in progress, without closing it
        s.frames++;
        s.maxMs = Math.max(s.maxMs, cur.ms);
        if (cur.ms > budgetMs) s.over++;
        s.worst = [...s.worst, Math.round(cur.ms * 10) / 10].sort((a, b) => b - a).slice(0, 5);
      }
      return s;
    },
    reset() { cur = { ts: null, ms: 0 }; Object.assign(st, { frames: 0, maxMs: 0, over: 0, uploads: 0, uploadBytes: 0, maxUploadBytes: 0, worst: [] }); },
    get queued() { return queue.length; },
  };
}
