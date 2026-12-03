// Resolution streaming (PLAN P4.5). Sits between the selector and the blender:
//  - every active sweep is loaded at 1k; the #1 sweep (best score) is upgraded to 2k after it has been #1 for
//    CONFIG.streaming.upgradeDwellMs and the player stands still (`still()`, O9) (so walking past a sweep doesn't start a
//    100 MB upload);
//  - what the renderer uses is pinned in the tile loader (1k of every kept sweep, 2k of the #1 sweep): everything else
//    is evictable LRU. Budget pressure on a needed 1k load first drops the 2k (the slot falls back to its 1k);
//  - when nothing is loading and #1 has stayed put for prefetchIdleMs, its neighbours' 1k cubes are prefetched one at a
//    time (speculative: they never evict pinned or in-flight textures).
// `maxRes` '1k' (Low preset) never requests a 2k cube at all.
import { CONFIG } from '../config.js';
import { cubeBytes } from './tileLoader.js';

const key = (id, res) => `${id}:${res}`;
const isAbort = (e) => e?.name === 'AbortError';

/**
 * @param tiles   tile loader (get / has / pin / stats)
 * @param blender createBlender() api (setActive / setCube / keep)
 * @param sweeps  sweeps.json entries ({ i, pos, neighbors })
 */
export function createStreamer({ tiles, blender, sweeps, maxRes = '2k', cfg = CONFIG.streaming, now = () => performance.now(), still = () => true }) {
  const byId = new Map(sweeps.map((s) => [s.i, s]));
  let top = null, topSince = 0;
  let upgrade = null; // { id, controller } while a 2k request is in flight
  let hi = null; // id currently shown at 2k
  let prefetch = null; // { id, controller }
  let retryAt = 0; // a 2k refused for budget (leavers still fading hold memory) is retried after this time
  let ids = [];
  const stats = { upgrades: 0, downgrades: 0, prefetched: 0, upgradeMs: [] };
  const at = { top: 0, start: 0, done: 0 }; // timestamps (ms) of the latest #1 change, 2k request and 2k arrival
  let arrival = 0;

  const pins = () => {
    const keys = [];
    for (const id of new Set([...ids, ...blender.keep])) keys.push(key(id, '1k'));
    if (hi !== null) keys.push(key(hi, '2k'));
    if (upgrade) keys.push(key(upgrade.id, '2k'));
    tiles.pin(keys);
  };

  async function downgrade() {
    if (hi === null) return;
    const id = hi;
    hi = null;
    stats.downgrades++;
    if (tiles.has(id, '1k')) blender.setCube(id, await tiles.get(id, '1k'));
    pins();
  }

  function cancelUpgrade() { if (upgrade) { upgrade.controller.abort(); upgrade = null; } }

  function startUpgrade(id) {
    const controller = new AbortController();
    const mine = upgrade = { id, controller };
    const t0 = at.start = now();
    pins();
    tiles.get(id, '2k', { signal: controller.signal }).then((cube) => {
      if (upgrade !== mine) return;
      upgrade = null;
      if (top !== id) { pins(); return; }
      hi = id;
      at.done = now();
      blender.setCube(id, cube);
      stats.upgrades++;
      stats.upgradeMs.push(now() - Math.max(t0, arrival));
      pins();
    }, (err) => {
      if (upgrade === mine) upgrade = null;
      if (err?.name === 'BudgetError') retryAt = now() + cfg.retryMs;
      else if (!isAbort(err)) console.warn(`stream: 2k of sweep ${id} failed`, err);
      pins();
    });
  }

  function startPrefetch(id) {
    const controller = new AbortController();
    const mine = prefetch = { id, controller };
    tiles.get(id, '1k', { signal: controller.signal, speculative: true }).then(
      () => { stats.prefetched++; if (prefetch === mine) prefetch = null; },
      () => { if (prefetch === mine) prefetch = null; },
    );
  }

  const api = {
    /** The blender's loader: a needed 1k cube. On budget pressure, drop the 2k and retry once. */
    async load1k(id) {
      try { return await tiles.get(id, '1k'); } catch (err) {
        if (err?.name !== 'BudgetError' || (hi === null && !upgrade)) throw err;
        cancelUpgrade();
        await downgrade();
        return tiles.get(id, '1k');
      }
    },
    /** New active set from the selector (best first). Call instead of blender.setActive. */
    setActive(next) {
      ids = next.slice();
      const first = ids[0] ?? null;
      pins(); // before the blender starts its loads, so they can't evict what is in use
      blender.setActive(ids);
      if (first !== top) {
        top = first;
        topSince = arrival = at.top = now();
        retryAt = 0;
        cancelUpgrade();
        if (prefetch) { prefetch.controller.abort(); prefetch = null; }
        if (hi !== null && hi !== top) downgrade();
      }
    },
    /** Once per frame (cheap): keeps the pins current, starts the upgrade and the idle prefetch. */
    update() {
      if (top === null) return;
      pins();
      const t = now();
      // O9 (human-approved): a 2k upgrade (96 MB of uploads) starts only once the player stands still, so walking
      // through sweeps doesn't start and abort one per sweep.
      if (maxRes === '2k' && hi !== top && !upgrade && t >= retryAt && t - topSince >= cfg.upgradeDwellMs && still()) startUpgrade(top);
      if (!prefetch && !upgrade && t - topSince >= cfg.prefetchIdleMs && tiles.stats().inflight === 0 && still()) { // speculative: only when still (O9)
        const eye = byId.get(top);
        const next = [...(eye?.neighbors ?? [])].filter((n) => byId.has(n) && !tiles.has(n, '1k'))
          .sort((a, b) => dist(byId.get(a), eye) - dist(byId.get(b), eye))[0];
        if (next !== undefined && roomFor1k()) startPrefetch(next);
      }
    },
    state: () => ({ at: { ...at }, top, hi, upgrading: upgrade?.id ?? null, prefetching: prefetch?.id ?? null, ...stats }),
    dispose() { cancelUpgrade(); prefetch?.controller.abort(); prefetch = null; hi = null; ids = []; tiles.pin([]); },
  };
  const dist = (a, b) => Math.hypot(a.pos[0] - b.pos[0], a.pos[1] - b.pos[1], a.pos[2] - b.pos[2]);
  // Prefetch only while there is room for one more 1k cube without evicting anything (speculative gets would refuse anyway).
  // Spare cubes (O9: storage allocated before `ready` for recycling) count as room.
  const roomFor1k = () => { const s = tiles.stats(); return s.textureBytes - (s.spareBytes ?? 0) + cubeBytes('1k') <= s.budgetBytes; };
  return api;
}
