import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const file = path.join(root, 'game/public/data/sweeps.json');
const tiles = path.join(root, 'cdn-1.matterport.com/models/709b8dd7998744d1aff8be33291d4854/assets/~/tiles');
const data = JSON.parse(fs.readFileSync(file, 'utf8'));

test('163 aligned sweeps with the documented schema', () => {
  assert.equal(data.version, 1);
  assert.equal(data.sweeps.length, 163);
  assert.ok(Math.abs(data.eyeHeightMedian - 1.32) < 0.05, `eye ${data.eyeHeightMedian}`);
  const ids = new Set(data.sweeps.map((s) => s.i));
  assert.equal(ids.size, 163);
  for (const s of data.sweeps) {
    assert.equal(s.tileDir, s.id.replaceAll('-', ''));
    assert.equal(s.pos.length, 3);
    assert.equal(s.floor.length, 3);
    assert.ok(Math.abs(Math.hypot(...s.quat) - 1) < 1e-3, 'unit quat');
    assert.ok(s.pos[1] > s.floor[1], 'Y-up: eye above floor');
    for (const n of s.neighbors) assert.ok(ids.has(n), `neighbour ${n} of ${s.i} is an aligned sweep`);
  }
});

// CI sparse-checks-out only the folders in tools/ci-sweeps.txt; locally (full checkout) every sweep is checked.
const ciList = fs.readFileSync(path.join(root, 'tools/ci-sweeps.txt'), 'utf8').split('\n').filter((l) => l && !l.startsWith('#'));

test('ci-sweeps.txt lists real sweeps', () => {
  const dirs = new Set(data.sweeps.map((s) => s.tileDir));
  for (const d of ciList) assert.ok(dirs.has(d), `${d} not in sweeps.json`);
});

test('every tileDir exists and holds 126 tiles', () => {
  const checked = process.env.CI ? data.sweeps.filter((s) => ciList.includes(s.tileDir)) : data.sweeps;
  assert.ok(checked.length >= 5);
  for (const s of checked) {
    const dir = path.join(tiles, s.tileDir);
    assert.ok(fs.existsSync(dir), `missing ${s.tileDir}`);
    assert.equal(fs.readdirSync(dir).filter((f) => f.endsWith('.jpg')).length, 126, s.tileDir);
  }
});

test('sweeps.json is reproducible', () => {
  const before = fs.readFileSync(file);
  execFileSync('node', [path.join(root, 'tools/gen-sweeps.mjs')], { stdio: 'pipe' });
  assert.ok(before.equals(fs.readFileSync(file)));
});
