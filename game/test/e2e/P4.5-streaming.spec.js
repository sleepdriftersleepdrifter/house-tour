// P4.5: resolution streaming. A scripted tour teleports the player through T.sweeps sweeps (a chain of neighbours from
// sweep 0, always the nearest unvisited one), dwelling T.dwellMs on each (60 s). While it runs, a 50 ms sampler records
// the largest `stats().textureBytes` and whether `webglcontextlost` fired; the network log tells whether any 2k tile was
// requested. At the end everything is disposed and the WebGL texture count must be back at its baseline.
//  - desktop (High; @serial = the `desktop-serial` project runs it after every other project, alone, because it
//    times arrivals in wall-clock): textureBytes <= budget throughout; the #1 sweep reaches 2k within T.upgradeMsMax of arrival.
//  - mobile (?quality=low): textureBytes <= T.lowBudgetMB, no 2k request, no context loss.
import { test, expect } from '@playwright/test';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import thresholds from '../thresholds.json' with { type: 'json' };

const T = thresholds['P4.5'];
const CONFIG_WALK_SPEED = 1.6; // m/s, CONFIG.player.walkSpeed
const here = path.dirname(fileURLToPath(import.meta.url));
const { sweeps } = JSON.parse(fs.readFileSync(path.resolve(here, '../../public/data/sweeps.json'), 'utf8'));

/** A chain of T.sweeps sweeps from sweep 0: each step goes to the nearest unvisited neighbour (any unvisited sweep if stuck). */
function tourPath() {
  const by = new Map(sweeps.map((s) => [s.i, s]));
  const d = (a, b) => Math.hypot(...a.pos.map((v, k) => v - b.pos[k]));
  const seen = [sweeps[0].i];
  while (seen.length < T.sweeps) {
    const cur = by.get(seen.at(-1));
    const pool = cur.neighbors.filter((n) => by.has(n) && !seen.includes(n));
    const from = pool.length ? pool : sweeps.map((s) => s.i).filter((n) => !seen.includes(n));
    seen.push(from.sort((a, b) => d(cur, by.get(a)) - d(cur, by.get(b)))[0]);
  }
  return seen;
}

test.describe.configure({ timeout: 240000 });

async function tour(page, info, quality, expect2k) {
  const ids = tourPath();
  const twoK = [];
  page.on('request', (r) => { if (/\/2k_face/.test(r.url())) twoK.push(r.url()); });
  const errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  // 160x120: software GL renders the 4-sweep shader slowly, and this test is about streaming, not pixels.
  await page.goto(`/?mode=projection&quality=${quality}&w=160&h=120`);
  await page.evaluate(() => window.__game.ready);
  await page.waitForFunction(() => window.__game.projection);
  await page.evaluate(() => window.__game.detail); // O9 allocates the detail atlas before `ready`; count after the swap
  // Non-sweep textures (mesh atlases, ...): what must remain after everything streamed is disposed. Depth cubes still being
  // rendered (O9: one face per frame) hold a target outside the depth LRU, so they are subtracted too.
  const baseline = await page.evaluate(() => {
    const g = window.__game, s = g.stats(), d = g.projection.depths.stats();
    return s.textures - s.entries - d.entries - d.queued;
  });
  await page.evaluate(() => {
    const g = window.__game, canvas = document.querySelector('canvas');
    g.sampler = { maxBytes: 0, budget: 0, lost: false, maxTextures: 0 };
    canvas.addEventListener('webglcontextlost', () => { g.sampler.lost = true; });
    setInterval(() => {
      const s = g.stats();
      g.sampler.maxBytes = Math.max(g.sampler.maxBytes, s.textureBytes);
      g.sampler.budget = s.budgetBytes;
      g.sampler.maxTextures = Math.max(g.sampler.maxTextures, s.textures);
    }, 50);
  });
  const arrivals = [];
  // Walk the chain: glide to each sweep at walking pace (poses set every ~60 ms), then stand there until dwell is over.
  // "Arrival" = the moment the glide ends. A sweep that is already at 2k on arrival counts as 0 ms.
  const sweepPos = Object.fromEntries(sweeps.map((s) => [s.i, s.pos]));
  const t0 = Date.now();
  await page.evaluate((id) => window.__game.teleportToSweep(id), ids[0]);
  for (const [n, id] of ids.entries()) {
    const out = await page.evaluate(async ([id, from, to, speed, dwell, timeout]) => {
      const g = window.__game, st = g.projection.streamer, start = performance.now();
      const len = Math.hypot(to[0] - from[0], to[1] - from[1], to[2] - from[2]);
      const glide = from === to ? 0 : (len / speed) * 1000;
      for (let t = performance.now() - start; t < glide; t = performance.now() - start) {
        const f = t / glide;
        g.setCamera({ pos: from.map((v, k) => v + (to[k] - v) * f), render: false });
        await new Promise((r) => setTimeout(r, 60));
      }
      g.setCamera({ pos: to, render: false });
      const a = performance.now();
      let reached = null, phases = null;
      // Stand here for at least `dwell`, and until the 2k arrived (or `timeout`, recorded as a miss).
      while (performance.now() - start < glide + dwell || (reached === null && timeout > 0)) {
        const s = st.state();
        if (reached === null && s.hi === id) { reached = Math.max(0, s.at.done - a); phases = [s.at.top - a, s.at.start - a, s.at.done - a].map(Math.round); }
        else if (reached === null && timeout > 0 && performance.now() - a > timeout) { reached = -1; break; }
        await new Promise((r) => setTimeout(r, 20));
      }
      const fin = st.state();
      return { reached, phases, top: fin.top, hi: fin.hi, up: fin.upgrading, pos: g.getPlayer().pos.map((v) => +v.toFixed(2)) };
    }, [id, sweepPos[ids[Math.max(0, n - 1)]], sweepPos[id], CONFIG_WALK_SPEED, T.dwellMs, expect2k ? T.arrivalTimeoutMs : 0]);
    arrivals.push({ id, ms: out.reached, phases: out.phases });
    if (out.reached === null) console.log(`P4.5 no 2k on ${id}: top ${out.top} hi ${out.hi} upgrading ${out.up} at ${out.pos} (sweep at ${sweepPos[id].map((v) => +v.toFixed(2))})`);
  }
  const seconds = (Date.now() - t0) / 1000;
  const res = await page.evaluate(() => {
    const g = window.__game, p = g.projection;
    const st = p.streamer.state(), s = g.stats(), sampler = g.sampler;
    p.streamer.dispose(); p.blender.reset(); g.tiles.dispose(); p.depths.dispose();
    return { st, s, sampler, texturesAfter: g.stats().textures };
  });
  console.log('P4.5 phases [#1 chosen, 2k requested, 2k done] ms relative to arrival: ' + arrivals.map((a) => `${a.id}:${a.phases}`).join(' '));
  const reached = arrivals.filter((a) => a.ms !== null && a.ms >= 0).map((a) => a.ms);
  const MB = 1048576;
  console.log(`P4.5 ${quality}: ${ids.length} sweeps in ${seconds.toFixed(0)} s; max textureBytes ${(res.sampler.maxBytes / MB).toFixed(1)} / ` +
    `${(res.sampler.budget / MB).toFixed(0)} MB; 2k reached on ${reached.length}/${ids.length} arrivals, ` +
    `max ${Math.max(0, ...reached).toFixed(0)} ms, median ${[...reached].sort((a, b) => a - b)[reached.length >> 1]?.toFixed(0)} ms; ` +
    `upgrades ${res.st.upgrades}, downgrades ${res.st.downgrades}, prefetched ${res.st.prefetched}, evictions ${res.s.evictions}; ` +
    `2k requests ${twoK.length}; textures baseline ${baseline} -> ${res.texturesAfter}; context lost ${res.sampler.lost}`);
  await page.screenshot({ path: `test-results/${info.project.name}/p45-tour-end.png`, scale: 'css' });
  expect(errors).toEqual([]);
  expect(res.sampler.lost).toBe(false);
  expect(res.texturesAfter).toBe(baseline);
  return { ...res, reached, arrivals, twoK, ids };
}

test('P4.5 @serial @slow 60 s tour: budget held, #1 sweep reaches 2k, textures disposed', async ({ page }, info) => {
  const r = await tour(page, info, 'high', true);
  expect(r.sampler.maxBytes).toBeLessThanOrEqual(r.sampler.budget);
  expect(r.reached.length, `2k reached on ${JSON.stringify(r.arrivals)}`).toBe(r.ids.length);
  expect(Math.max(...r.reached)).toBeLessThanOrEqual(T.upgradeMsMax);
});

test('P4.5 @mobile @portrait @slow 60 s tour on Low: <= 75 MB, never a 2k request', async ({ page }, info) => {
  const r = await tour(page, info, 'low', false);
  expect(r.sampler.maxBytes).toBeLessThanOrEqual(T.lowBudgetMB * 1048576);
  expect(r.twoK).toEqual([]);
  expect(r.st.upgrades).toBe(0);
});

test('P4.5 @desktop tiles are fetched and decoded in a worker; the house is chunked for culling', async ({ page }) => {
  await page.goto('/?mode=projection&freeze=1&w=160&h=120');
  await page.evaluate(() => window.__game.ready);
  await page.waitForFunction(() => window.__game.projection);
  const r = await page.evaluate(async () => {
    const g = window.__game;
    await g.tiles.get(5, '1k');
    return { worker: g.tiles.usingWorker(), fetched: g.tiles.stats().tilesFetched, calls: g.stats().calls, tris: g.stats().triangles / g.stats().passes };
  });
  console.log(`P4.5 worker ${r.worker}, tiles fetched ${r.fetched}, last frame ${r.calls} draw calls / ${r.tris} triangles per pass`);
  expect(r.worker).toBe(true);
  expect(r.fetched).toBeGreaterThanOrEqual(24);
  expect(r.tris).toBeLessThan(115743); // frustum culling drops off-screen chunks (the whole house is 115,743)
});
