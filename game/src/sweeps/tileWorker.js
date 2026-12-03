// Tile fetch + decode worker (P4.5 follow-up). The main thread of a software-GL page is blocked for most of every frame
// (the compositor waits for the GPU), and each tile used to need three main-thread turns (fetch, body, decode), each
// queued behind a frame. Here they run off the main thread; decoded ImageBitmaps go back in batches (transferred).
// Protocol: in  { load: id, tiles: [{ url, f, x, y }], priority } | { abort: id }
//           out { id, batch: [{ f, x, y, bitmap }] } | { id, error } | { id, done: true }
const jobs = new Map(); // id -> AbortController

// O9: one decode at a time. Fetches still overlap, but a burst of decodes (96 tiles for a 2k cube) would take every core
// at once, and a software-GL renderer then misses frames.
let decoding = Promise.resolve();
const decode = (blob) => {
  const p = decoding.then(() => createImageBitmap(blob, { imageOrientation: 'none', premultiplyAlpha: 'none', colorSpaceConversion: 'none' }));
  decoding = p.catch(() => {});
  return p;
};

self.onmessage = async ({ data }) => {
  if (data.abort !== undefined) { jobs.get(data.abort)?.abort(); jobs.delete(data.abort); return; }
  const { load: id, tiles, priority } = data;
  const controller = new AbortController();
  jobs.set(id, controller);
  let pending = [], timer = 0;
  const flush = () => {
    timer = 0;
    if (!pending.length) return;
    if (controller.signal.aborted) { for (const t of pending) t.bitmap.close(); pending = []; return; }
    self.postMessage({ id, batch: pending }, pending.map((t) => t.bitmap));
    pending = [];
  };
  try {
    await Promise.all(tiles.map(async (t) => {
      const r = await fetch(t.url, { signal: controller.signal, priority });
      if (!r.ok) throw new Error(`tile ${t.url}: HTTP ${r.status}`);
      const bitmap = await decode(await r.blob());
      if (controller.signal.aborted) { bitmap.close(); return; }
      pending.push({ f: t.f, x: t.x, y: t.y, bitmap });
      if (!timer) timer = setTimeout(flush, 4);
    }));
    clearTimeout(timer); flush();
    if (!controller.signal.aborted) self.postMessage({ id, done: true });
  } catch (err) {
    clearTimeout(timer); flush();
    controller.abort();
    if (err?.name !== 'AbortError') self.postMessage({ id, error: String(err?.message ?? err) });
  } finally {
    jobs.delete(id);
  }
};
