import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { TILE_ORDERS, place } from '../calibrate-tiles.mjs';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const file = path.join(root, 'game/public/data/calibration.json');

test('P3.3 the 8 tile orders are distinct bijections of the 4 x 4 grid', () => {
  const layouts = new Set();
  for (const o of TILE_ORDERS) {
    const cells = new Set();
    let key = '';
    for (let x = 0; x < 4; x++) for (let y = 0; y < 4; y++) { const c = place(o, x, y).join(','); cells.add(c); key += c + ';'; }
    assert.equal(cells.size, 16);
    layouts.add(key);
  }
  assert.equal(layouts.size, 8);
});

test('P3.3 tile order: winner seam error <= 0.5 x runner-up, and calibration.json is reproducible', () => {
  const before = fs.readFileSync(file);
  execFileSync('node', [path.join(root, 'tools/calibrate-tiles.mjs')], { stdio: 'pipe' });
  assert.ok(before.equals(fs.readFileSync(file)), 'calibration.json changed on rerun');
  const { tileOrder, faceMap, sweepIndices } = JSON.parse(before);
  assert.equal(sweepIndices.length, 5);
  assert.deepEqual([...faceMap].sort(), [0, 1, 2, 3, 4, 5]);
  assert.ok(tileOrder.seamError <= 0.5 * tileOrder.runnerUpSeamError, JSON.stringify(tileOrder));
});
