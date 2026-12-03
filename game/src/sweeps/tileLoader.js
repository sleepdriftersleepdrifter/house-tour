// Runtime cube-map tile loader (P3.2). `get(sweepIndex, '1k'|'2k')` -> Promise<THREE.CubeTexture>.
// Tiles are fetched and decoded (createImageBitmap) in a worker (tileWorker.js; on the main thread where workers are
// unavailable) and uploaded straight into the cube texture's face regions with texSubImage2D: nothing is stitched on the CPU. Textures are cached in a byte-budgeted LRU (CONFIG.tiles.budgetMB).
import * as THREE from 'three';
import { CONFIG } from '../config.js';
import { createLRU } from './lru.js';

const TILE = 512;
const GRID = { '1k': 2, '2k': 4 }; // tiles per face edge
const IDENTITY = [0, 1, 2, 3, 4, 5];

export const cubeBytes = (res) => 6 * (GRID[res] * TILE) ** 2 * 4;

const abortError = () => new DOMException('Aborted', 'AbortError');
// Thrown when a cube cannot be made to fit the byte budget (callers retry later or downgrade; not a load failure).
const budgetError = (msg) => Object.assign(new Error(msg), { name: 'BudgetError' });

/**
 * @param renderer  THREE.WebGLRenderer (WebGL2)
 * @param sweeps    sweeps.json `sweeps` array (needs `tileDir`)
 * @param opts      { baseUrl, budgetBytes, faceMap, tileOrder } - from calibration.json (P3.3): faceMap[tileFace] = GL cube
 *                  face index (0 +X … 5 -Z); tileOrder = { swap, flipX, flipY } places tile file (x, y) in a face.
 *                  pacer (O9, render/pacer.js): uploads go through its per-frame byte budget (needed cubes first,
 *                  prefetches last); without one, a batch is uploaded in CONFIG.perf.uploadSliceMs slices (O10).
 *                  recycleAborted (O9): an aborted load's cube becomes a spare instead of being freed.
 */
export function createTileLoader({ renderer, sweeps, baseUrl = CONFIG.tiles.baseUrl, budgetBytes = CONFIG.tiles.budgetMB * 1048576, faceMap = IDENTITY, tileOrder = {}, useWorker = typeof Worker !== 'undefined', pacer = null, recycleAborted = false }) {
  // Tile file (x, y) -> (column, row) inside its face.
  const place = (x, y, n) => {
    let col = tileOrder.swap ? y : x, row = tileOrder.swap ? x : y;
    if (tileOrder.flipX) col = n - 1 - col;
    if (tileOrder.flipY) row = n - 1 - row;
    return [col, row];
  };
  const gl = renderer.getContext();
  const inflight = new Map(); // key -> { promise, controller, waiters, texture }
  let pinned = new Set(); // keys (`${i}:${res}`) that must not be evicted or aborted: what the renderer is using (P4.5)
  let hits = 0, misses = 0, aborted = 0, tilesFetched = 0;

  // O9: allocating a cube (texStorage, then the driver's clear on first upload) is the costliest GPU step of a load: 96 MB
  // for a 2k cube, a long frame under software GL. So textures are recycled: a cube evicted while a new one is being made
  // room for is reused if it has the same size, a new 2k cube takes the oldest unused 2k cube's storage, and `reserve()`
  // allocates spare cubes before `ready` (counted in the budget like any entry; the first eviction pressure frees them).
  let recycle = null; // textures evicted during the current get(): reused by allocate(), the rest disposed
  const lru = createLRU({ budgetBytes, onEvict: (_k, tex) => { if (recycle) recycle.push(tex); else tex.dispose(); } });
  let allocations = 0, reused = 0, disposing = false;
  const keyOf = (i, res) => `${i}:${res}`;

  // A CubeTexture whose six faces are allocated on the GPU (texStorage via three) but hold no CPU pixels.
  function allocate(res) {
    const k = recycle?.findIndex((t) => t.userData.res === res) ?? -1;
    if (k >= 0) { reused++; return recycle.splice(k, 1)[0]; }
    const size = GRID[res] * TILE;
    allocations++;
    const faces = Array.from({ length: 6 }, () => ({ isDataTexture: true, image: { data: null, width: size, height: size } }));
    const tex = new THREE.CubeTexture(faces);
    tex.colorSpace = THREE.SRGBColorSpace;
    tex.generateMipmaps = false;
    tex.minFilter = tex.magFilter = THREE.LinearFilter;
    tex.format = THREE.RGBAFormat;
    tex.type = THREE.UnsignedByteType;
    tex.needsUpdate = true;
    tex.source.dataReady = false; // allocate only: no (null) pixel upload per face
    renderer.initTexture(tex);
    tex.image = null; // drop the placeholders; the GPU storage stays
    tex.userData.bytes = cubeBytes(res);
    tex.userData.res = res;
    return tex;
  }

  function upload(tex, face, tx, ty, bitmap) {
    const glTex = renderer.properties.get(tex).__webglTexture;
    const st = renderer.state;
    st.bindTexture(gl.TEXTURE_CUBE_MAP, glTex);
    gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, false);
    gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, false);
    gl.texSubImage2D(gl.TEXTURE_CUBE_MAP_POSITIVE_X + faceMap[face], 0, tx * TILE, ty * TILE, gl.RGBA, gl.UNSIGNED_BYTE, bitmap);
    st.unbindTexture();
  }

  async function fetchTile(url, signal, priority) {
    const r = await fetch(url, { signal, priority });
    if (!r.ok) throw new Error(`tile ${url}: HTTP ${r.status}`);
    const blob = await r.blob();
    return createImageBitmap(blob, { imageOrientation: 'none', premultiplyAlpha: 'none', colorSpaceConversion: 'none' });
  }

  // Worker path: one message per batch of decoded tiles instead of three main-thread turns per tile.
  let worker = null, nextJob = 0;
  const jobs = new Map(); // job id -> { onBatch, resolve, reject }
  if (useWorker) {
    try {
      worker = new Worker(new URL('./tileWorker.js', import.meta.url), { type: 'module' });
      worker.onmessage = ({ data }) => {
        const job = jobs.get(data.id);
        if (!job) { for (const t of data.batch ?? []) t.bitmap.close(); return; }
        if (data.batch) job.onBatch(data.batch);
        else if (data.done) { jobs.delete(data.id); job.resolve(); }
        else if (data.error) { jobs.delete(data.id); job.reject(new Error(data.error)); }
      };
    } catch { worker = null; }
  }

  function tileList(i, res) {
    const n = GRID[res];
    const dir = new URL(`${baseUrl}${sweeps[i].tileDir}/`, location.href).href;
    const tiles = [];
    for (let f = 0; f < 6; f++) for (let x = 0; x < n; x++) for (let y = 0; y < n; y++) tiles.push({ url: `${dir}${res}_face${f}_${x}_${y}.jpg`, f, x, y });
    return tiles;
  }

  async function load(entry, i, res) {
    const { controller, texture, priority } = entry;
    const n = GRID[res];
    const put = ({ f, x, y, bitmap }) => {
      // Aborted, or failed and disposed while uploads were still queued (O9): drop the tile.
      if (controller.signal.aborted || !renderer.properties.get(texture).__webglTexture) { bitmap.close(); return; }
      const [col, row] = place(x, y, n);
      upload(texture, f, col, row, bitmap);
      bitmap.close();
      tilesFetched++;
    };
    const dropped = ({ bitmap }) => { const gone = controller.signal.aborted; if (gone) bitmap.close(); return gone; };
    const tiles = tileList(i, res);
    if (worker) {
      const id = nextJob++;
      await new Promise((resolve, reject) => {
        // O9: every decoded tile goes through the pacer's per-frame upload budget. Without a pacer (unit setups), O10's
        // time slices: a batch is uploaded in slices of at most CONFIG.perf.uploadSliceMs, yielding between them.
        // `done` waits for every queued upload.
        let chain = Promise.resolve();
        const pending = [];
        const slice = async (batch) => {
          let t0 = performance.now();
          for (const b of batch) {
            put(b);
            if (performance.now() - t0 > CONFIG.perf.uploadSliceMs) { await new Promise((r) => setTimeout(r)); t0 = performance.now(); }
          }
        };
        const onBatch = pacer
          ? (batch) => { for (const b of batch) pending.push(pacer.upload(TILE * TILE * 4, () => put(b), entry.uploadPriority, () => dropped(b))); }
          : (batch) => { chain = chain.then(() => slice(batch)); };
        const done = () => (pacer ? Promise.all(pending) : chain).then(() => resolve(), reject);
        jobs.set(id, { onBatch, resolve: done, reject });
        const onAbort = () => { jobs.delete(id); worker.postMessage({ abort: id }); reject(abortError()); };
        if (controller.signal.aborted) return onAbort();
        controller.signal.addEventListener('abort', onAbort, { once: true });
        worker.postMessage({ load: id, tiles, priority });
      });
    } else {
      await Promise.all(tiles.map((t) => fetchTile(t.url, controller.signal, priority).then((bitmap) =>
        (pacer ? pacer.upload(TILE * TILE * 4, () => put({ ...t, bitmap }), entry.uploadPriority, () => dropped({ bitmap })) : put({ ...t, bitmap })))));
    }
    if (controller.signal.aborted) throw abortError();
    return texture;
  }

  let spareId = 0;
  function release(key, entry) {
    entry.controller.abort();
    // O9 (`recycleAborted`, walking): the aborted cube's storage stays as a spare (same bytes, so still within budget) for
    // the next cube of its size. Otherwise an abort frees it.
    lru.delete(key);
    if (disposing || !recycleAborted) entry.texture.dispose();
    else lru.set(`spare:${entry.texture.userData.res}:r${spareId++}`, entry.texture, entry.texture.userData.bytes);
    inflight.delete(key);
    aborted++;
  }

  return {
    /** Resolves with the cube texture. `signal` cancels this caller's interest; the fetch stops when no caller is left. */
    get(i, res = '1k', { signal, speculative = false } = {}) {
      if (!GRID[res]) throw new Error(`unknown resolution ${res}`);
      if (!sweeps[i]) throw new Error(`no sweep ${i}`);
      if (signal?.aborted) return Promise.reject(abortError());
      const key = keyOf(i, res);

      let entry = inflight.get(key);
      if (!entry) {
        const cached = lru.get(key);
        if (cached) { hits++; return Promise.resolve(cached); }
        misses++;
        // Make room first so the byte total never exceeds the budget. Pinned textures are never evicted; in-flight
        // ones are aborted last, and never for a speculative (prefetch) request.
        const need = cubeBytes(res);
        const busy = (k) => pinned.has(k) || inflight.has(k);
        recycle = [];
        // A spare of this size, else (2k) the oldest cached 2k cube nobody uses: its storage is recycled (O9).
        const spare = lru.keys().find((k) => k.startsWith(`spare:${res}:`))
          ?? (res === '2k' ? lru.keys().find((k) => k.endsWith(':2k') && !k.startsWith('spare:') && !busy(k)) : undefined);
        if (spare) { recycle.push(lru.peek(spare)); lru.delete(spare); }
        if (!lru.makeRoom(need, busy) && !speculative) {
          for (const [k, e] of inflight) {
            if (pinned.has(k)) continue;
            release(k, e);
            if (lru.makeRoom(need, busy)) break;
          }
        }
        const fits = lru.makeRoom(need, (k) => busy(k) || (speculative && k.startsWith('spare:')));
        const texture = fits ? allocate(res) : null;
        for (const t of recycle) t.dispose(); // evicted, not reusable here
        recycle = null;
        if (!fits) return Promise.reject(budgetError(`tile cache budget too small for ${res}`));
        // Speculative prefetches go out at low fetch priority so they never queue ahead of what the renderer needs.
        // Upload priority in the pacer (O9): a 1k cube is what a slot is waiting for, a 2k upgrade sharpens a slot already
        // showing, a prefetch is speculative.
        entry = { controller: new AbortController(), waiters: 0, texture, promise: null, priority: speculative ? 'low' : 'auto',
          uploadPriority: speculative ? 2 : res === '1k' ? 0 : 1 };
        lru.set(key, texture, need);
        inflight.set(key, entry);
        const e = entry;
        entry.promise = load(e, i, res).then(
          (t) => { if (inflight.get(key) === e) inflight.delete(key); return t; },
          (err) => { if (inflight.get(key) === e) { inflight.delete(key); lru.delete(key); e.texture.dispose(); } throw err; },
        );
        entry.promise.catch(() => {}); // avoid unhandled rejection when every waiter has aborted
      }

      entry.waiters++;
      const e = entry;
      return new Promise((resolve, reject) => {
        let done = false;
        const onAbort = () => {
          done = true;
          reject(abortError());
          if (--e.waiters === 0 && inflight.get(key) === e) release(key, e);
        };
        signal?.addEventListener('abort', onAbort, { once: true });
        e.promise.then(
          (t) => { if (done) return; done = true; signal?.removeEventListener('abort', onAbort); e.waiters--; resolve(t); },
          (err) => { if (done) return; done = true; signal?.removeEventListener('abort', onAbort); reject(err); },
        );
      });
    },
    /**
     * O9: allocate up to `n` spare cubes of `res` now (before `ready`), as far as the budget allows without evicting
     * anything. A pixel is written to each face, so the driver's clear of the new storage happens now too, not on the
     * first upload in play.
     */
    reserve(res, n) {
      const px = new Uint8Array(4);
      for (let k = 0; k < n; k++) {
        const key = `spare:${res}:${k}`;
        if (lru.has(key) || !lru.makeRoom(cubeBytes(res), () => true)) break;
        const tex = allocate(res);
        renderer.state.bindTexture(gl.TEXTURE_CUBE_MAP, renderer.properties.get(tex).__webglTexture);
        gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, false);
        gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, false);
        for (let f = 0; f < 6; f++) gl.texSubImage2D(gl.TEXTURE_CUBE_MAP_POSITIVE_X + f, 0, 0, 0, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, px);
        renderer.state.unbindTexture();
        lru.set(key, tex, cubeBytes(res));
      }
    },
    /** A spare cube's texture, if any (O9: bound once before `ready` so the first real frame meets no new sampler state). */
    spare: () => { const k = lru.keys().find((key) => key.startsWith('spare:')); return k ? lru.peek(k) : null; },
    /** Replace the pinned set (keys like '12:1k'). Pinned textures survive eviction pressure until unpinned. */
    pin(keys) { pinned = new Set(keys); },
    has: (i, res) => lru.has(keyOf(i, res)) && !inflight.has(keyOf(i, res)),
    stats() {
      const s = lru.stats();
      const spareBytes = lru.keys().filter((k) => k.startsWith('spare:')).reduce((a, k) => a + lru.peek(k).userData.bytes, 0);
      return { textureBytes: s.bytes, spareBytes, budgetBytes: s.budgetBytes, entries: s.entries, evictions: s.evictions, inflight: inflight.size, hits, misses, aborted, tilesFetched, allocations, reused };
    },
    dispose() {
      disposing = true;
      for (const [k, e] of inflight) release(k, e);
      for (const k of lru.keys()) { lru.peek(k).dispose(); lru.delete(k); }
      disposing = false;
    },
    usingWorker: () => !!worker,
  };
}
