// O2: raw walkmap (tools/build-walkmap.mjs -> data/walkmap.{bin,json}): reproducible, header matches data, sweeps walkable.
import { test, expect } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { buildWalkmap, readWalkmap, FLAGS, NO_HEIGHT, DATA_DIR } from '../../../tools/build-walkmap.mjs';
import { floorIndexAt } from '../../src/player/collision.js';
import { CONFIG } from '../../src/config.js';
import thresholds from '../thresholds.json';

const T = thresholds.O2;
const sha = (b) => crypto.createHash('sha256').update(b).digest('hex');
const committedBin = fs.readFileSync(path.join(DATA_DIR, 'walkmap.bin'));
const committedJson = fs.readFileSync(path.join(DATA_DIR, 'walkmap.json'), 'utf8');
const here = path.dirname(fileURLToPath(import.meta.url));
const sweeps = JSON.parse(fs.readFileSync(path.join(here, '../../public/data/sweeps.json'), 'utf8')).sweeps;

test('O2 reproducible: two builds and the committed files are byte-identical; build time', () => {
  const t0 = performance.now();
  const a = buildWalkmap();
  const seconds = (performance.now() - t0) / 1000;
  const b = buildWalkmap();
  console.log(`[O2] build ${seconds.toFixed(1)} s, bin ${a.bin.length} B, sha256 ${sha(a.bin).slice(0, 12)}`);
  expect(sha(a.bin)).toBe(sha(b.bin));
  expect(a.json).toBe(b.json);
  expect(sha(a.bin)).toBe(sha(committedBin)); // rerun `node tools/build-walkmap.mjs` after changing the builder or CONFIG.walk
  expect(a.json).toBe(committedJson);
  expect(seconds).toBeLessThan(T.buildSecondsMax);
}, 240000);

test('O2 header matches the data', () => {
  const { header, get } = readWalkmap(committedJson, committedBin);
  const N = header.nx * header.nz;
  expect(header.format).toBe('house-tour-walkmap');
  expect(header.cellMm).toBe(Math.round(CONFIG.walk.cellM * 1000));
  expect(header.layers).toBe(CONFIG.player.floorHeights.length);
  expect(header.binBytes).toBe(committedBin.length);
  expect(header.binSha256).toBe(sha(committedBin));
  const size = { int16: 2, uint8: 1 };
  let end = 0;
  for (const s of [...header.sections].sort((x, y) => x.offset - y.offset)) {
    expect(s.offset % 4).toBe(0);
    expect(s.offset).toBeGreaterThanOrEqual(end); // no overlap
    expect(s.byteLength).toBe(N * size[s.type]);
    end = s.offset + s.byteLength;
  }
  expect(end).toBeLessThanOrEqual(committedBin.length);
  expect(committedBin.length - end).toBeLessThan(4);
  for (let l = 0; l < header.layers; l++) {
    const h = get('height', l), f = get('flags', l);
    expect(h.length).toBe(N);
    let floor = 0, blocked = 0, walkable = 0, bad = 0;
    for (let c = 0; c < N; c++) {
      if (f[c] & FLAGS.FLOOR) floor++;
      if (f[c] & FLAGS.BLOCKED) blocked++;
      if (f[c] & FLAGS.WALKABLE) walkable++;
      // height valid iff FLOOR; WALKABLE implies FLOOR and not BLOCKED; heights are in this layer's band, except STAIRS
      // (since O3 a staircase is on both layers)
      if (((f[c] & FLAGS.FLOOR) !== 0) !== (h[c] !== NO_HEIGHT)) bad++;
      if ((f[c] & FLAGS.WALKABLE) && (!(f[c] & FLAGS.FLOOR) || (f[c] & FLAGS.BLOCKED))) bad++;
      if ((f[c] & FLAGS.FLOOR) && !(f[c] & FLAGS.STAIRS) && floorIndexAt(h[c] / 1000) !== l) bad++;
    }
    expect(bad).toBe(0);
    expect(header.stats.perLayer[l]).toMatchObject({ floor, blocked, walkable });
    expect(walkable).toBeGreaterThan(0);
  }
});

test('O2 aligned sweeps land on walkable cells of their height-band layer', () => {
  const { header, get } = readWalkmap(committedJson, committedBin);
  const tol = Math.round(CONFIG.walk.seedTolM * 1000);
  const failed = [];
  for (const s of sweeps) {
    const [fx, fy, fz] = s.floor;
    const ix = Math.floor((Math.round(fx * 1000) - header.originMm[0]) / header.cellMm);
    const iz = Math.floor((Math.round(fz * 1000) - header.originMm[1]) / header.cellMm);
    // Layer = height band (Matterport's own floorIndex differs on stairs/landings: sweeps 59, 60, 71, 122).
    const l = floorIndexAt(fy), c = iz * header.nx + ix;
    const ok = (get('flags', l)[c] & FLAGS.WALKABLE) && Math.abs(get('height', l)[c] - fy * 1000) <= tol;
    if (!ok) failed.push(s.i);
  }
  console.log(`[O2] sweeps walkable ${sweeps.length - failed.length}/${sweeps.length}, not: ${failed.join(', ') || 'none'}`);
  expect(sweeps.length - failed.length).toBeGreaterThanOrEqual(T.sweepsWalkableMin);
  expect(failed).toEqual(header.sweeps.filter((s) => !s.ok).map((s) => s.i));
});
