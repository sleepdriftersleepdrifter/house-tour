import { describe, it, expect } from 'vitest';
import { createStreamer } from '../../src/sweeps/streamer.js';

const sweeps = [
  { i: 0, pos: [0, 0, 0], neighbors: [1, 2] },
  { i: 1, pos: [2, 0, 0], neighbors: [0, 2] },
  { i: 2, pos: [1, 0, 0], neighbors: [0, 1] },
  { i: 3, pos: [9, 0, 0], neighbors: [] },
];
const cfg = { upgradeDwellMs: 100, prefetchIdleMs: 400, retryMs: 250 };

// Fake tile loader: get() returns a promise the test settles; `cached` = resident 1k cubes.
function fakes({ maxRes = '2k' } = {}) {
  const flags = { refuse1k: false };
  let t = 0;
  const calls = [];
  const cached = new Set();
  let pinned = [];
  const tiles = {
    get(i, res, opts = {}) {
      calls.push({ i, res, ...opts });
      if (flags.refuse1k && res === '1k' && !opts.speculative) { flags.refuse1k = false; return Promise.reject(Object.assign(new Error('budget'), { name: 'BudgetError' })); }
      if (res === '1k' && cached.has(i)) return Promise.resolve({ i, res }); // like the real loader's cache hit
      return new Promise((resolve, reject) => {
        const c = { i, res, resolve: () => { if (res === '1k') cached.add(i); resolve({ i, res }); }, reject };
        opts.signal?.addEventListener('abort', () => reject(new DOMException('Aborted', 'AbortError')));
        calls.at(-1).settle = c.resolve;
      });
    },
    has: (i, res) => res === '1k' && cached.has(i),
    pin: (keys) => { pinned = [...keys]; },
    stats: () => ({ inflight: 0, textureBytes: 0, budgetBytes: 1e12 }),
  };
  const cubes = [];
  const blender = {
    active: [], keepIds: [],
    setActive(ids) { this.active = ids; this.keepIds = ids; },
    setCube(id, cube) { cubes.push([id, cube.res]); },
    get keep() { return this.keepIds; },
  };
  const s = createStreamer({ tiles, blender, sweeps, maxRes, cfg, now: () => t });
  return { s, flags, tiles, blender, calls, cubes, cached, pins: () => pinned, advance: (ms) => { t += ms; s.update(); } };
}
const flush = () => new Promise((r) => setTimeout(r));

describe('P4.5 streamer', () => {
  it('P4.5 Low (maxRes 1k) never asks for a 2k cube', async () => {
    const f = fakes({ maxRes: '1k' });
    f.cached.add(0);
    f.s.setActive([0, 1]);
    f.advance(5000);
    expect(f.calls.filter((c) => c.res === '2k')).toEqual([]);
  });

  it('P4.5 upgrades the #1 sweep to 2k after the dwell, then swaps the slot cube', async () => {
    const f = fakes();
    f.cached.add(0);
    f.s.setActive([0, 1]);
    f.advance(50);
    expect(f.calls).toEqual([]); // dwell not over
    f.advance(60);
    const up = f.calls.find((c) => c.res === '2k');
    expect(up).toMatchObject({ i: 0 });
    expect(f.pins()).toContain('0:2k');
    up.settle(); await flush();
    expect(f.cubes).toEqual([[0, '2k']]);
    expect(f.s.state()).toMatchObject({ hi: 0, upgrades: 1 });
  });

  it('P4.5 a new #1 aborts an unfinished upgrade and drops the old 2k back to its 1k', async () => {
    const f = fakes();
    f.cached.add(0); f.cached.add(1);
    f.s.setActive([0, 1]);
    f.advance(150);
    f.calls.find((c) => c.res === '2k').settle(); await flush();
    f.s.setActive([1, 0]); // 1 becomes #1
    await flush();
    expect(f.cubes.at(-1)).toEqual([0, '1k']); // sweep 0 sharpened earlier, now back at 1k
    expect(f.s.state().hi).toBeNull();
    expect(f.pins()).not.toContain('0:2k');
    f.advance(150);
    const second = f.calls.filter((c) => c.res === '2k').at(-1);
    expect(second.i).toBe(1);
    f.s.setActive([0, 1]); // changes again before 1's 2k arrives
    second.settle(); await flush();
    expect(f.s.state().hi).toBeNull(); // result of the abandoned upgrade is ignored
  });

  it('P4.5 a budget refusal on a needed 1k drops the shown 2k and retries', async () => {
    const f = fakes();
    f.cached.add(0);
    f.s.setActive([0]);
    f.advance(150);
    f.calls.find((c) => c.res === '2k').settle(); await flush();
    expect(f.s.state().hi).toBe(0);
    f.flags.refuse1k = true;
    const got = f.s.load1k(1);
    await flush();
    expect(f.cubes.at(-1)).toEqual([0, '1k']); // sweep 0 fell back to its 1k to free 96 MB
    expect(f.s.state()).toMatchObject({ hi: null, downgrades: 1 });
    expect(f.pins()).not.toContain('0:2k');
    f.calls.filter((c) => c.i === 1 && c.res === '1k').at(-1).settle();
    expect(await got).toMatchObject({ i: 1, res: '1k' });
  });

  it('P4.5 prefetches the nearest uncached neighbour once idle, one at a time, speculatively', async () => {
    const f = fakes();
    f.cached.add(0);
    f.s.setActive([0]);
    f.advance(150);
    f.calls.find((c) => c.res === '2k').settle(); await flush();
    f.advance(100);
    expect(f.calls.some((c) => c.speculative)).toBe(false); // not idle long enough
    f.advance(300);
    const pre = f.calls.filter((c) => c.speculative);
    expect(pre).toHaveLength(1);
    expect(pre[0]).toMatchObject({ i: 2, res: '1k' }); // sweep 2 is nearer than sweep 1
    f.advance(1000);
    expect(f.calls.filter((c) => c.speculative)).toHaveLength(1); // still waiting for the first to finish
    pre[0].settle(); await flush();
    f.advance(10);
    expect(f.calls.filter((c) => c.speculative).map((c) => c.i)).toEqual([2, 1]);
  });

  it('P4.5 pins the 1k of every kept sweep (leavers included)', () => {
    const f = fakes();
    f.s.setActive([0, 1]);
    f.blender.keepIds = [0, 1, 3]; // 3 is fading out
    f.advance(1);
    expect(f.pins().sort()).toEqual(['0:1k', '1:1k', '3:1k']);
  });
});
