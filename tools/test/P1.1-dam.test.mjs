import { test } from 'node:test';
import assert from 'node:assert';
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { Reader } from '../lib/protobuf-reader.mjs';
import { mpToThreePos, mpToThreeQuat } from '../lib/coords.mjs';
import { uvContinuity } from '../lib/uv-continuity.mjs';
import { decodeDam } from '../lib/dam.mjs';
import { decodeHouse } from '../../game/src/render/houseFormat.js';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const data = path.join(root, 'game/public/data');
const sha = (f) => crypto.createHash('sha256').update(fs.readFileSync(f)).digest('hex');

test('protobuf reader: varint, svarint, float, packed', () => {
  const r = new Reader(Buffer.from([0xac, 0x02, 0x03, 0x00, 0x00, 0x80, 0x3f, 0x02, 0x01, 0x02]));
  assert.equal(r.varint(), 300);
  assert.equal(r.svarint(), -2);
  assert.equal(r.float(), 1.0);
  assert.deepEqual(r.packedVarint([]), [1, 2]);
});

test('coords: position and quaternion conversion', () => {
  assert.deepEqual(mpToThreePos([1, 2, 3]), [1, 3, -2]);
  const q = mpToThreeQuat([0, 0, 0, 1]);
  for (const [a, b] of q.map((v, i) => [v, [0, 0, 0, 1][i]])) assert.ok(Math.abs(a - b) < 1e-12);
  // yaw about Matterport +Z (up) becomes yaw about three.js +Y
  const s = Math.SQRT1_2;
  const y = mpToThreeQuat([0, 0, s, s]);
  assert.ok(Math.abs(y[1] - s) < 1e-12 && Math.abs(y[0]) < 1e-12 && Math.abs(y[2]) < 1e-12 && Math.abs(y[3] - s) < 1e-12);
});

test('build-house is idempotent (byte-identical house.json + house.bin)', () => {
  const run = () => execFileSync('node', [path.join(root, 'tools/build-house.mjs')], { stdio: 'pipe' });
  run();
  const a = [sha(path.join(data, 'house.json')), sha(path.join(data, 'house.bin'))];
  run();
  assert.deepEqual([sha(path.join(data, 'house.json')), sha(path.join(data, 'house.bin'))], a);
});

const loadHouse = () => {
  const manifest = JSON.parse(fs.readFileSync(path.join(data, 'house.json'), 'utf8'));
  return { manifest, house: decodeHouse(manifest, fs.readFileSync(path.join(data, manifest.bin))) };
};

test('house.json + house.bin decode; sections in bounds and aligned; every atlas URI exists (relative to data/ at the site root)', () => {
  const { manifest, house } = loadHouse();
  let end = 0;
  for (const s of Object.values(manifest.sections)) {
    assert.equal(s.offset % 4, 0);
    assert.equal(s.offset, end);
    end = s.offset + s.byteLength;
  }
  assert.equal(end, manifest.byteLength);
  assert.equal(house.chunks.reduce((n, c) => n + c.vertexCount, 0), manifest.vertices);
  assert.ok(manifest.layers.length > 0);
  const uris = manifest.layers.flatMap((l) => [l.low, ...Object.values(l.atlas).flat().map((t) => t.uri)]);
  for (const uri of uris) {
    const p = path.resolve(root, 'data', decodeURI(uri));
    assert.ok(fs.existsSync(p), 'missing ' + uri);
  }
});

// The chunks hold exactly the DAM's triangles, losslessly: same positions (Y-up via coords.mjs), UVs (V flipped) and atlas.
test('house chunks partition the DAM triangles exactly (positions, UVs, atlas layer)', () => {
  const { house } = loadHouse();
  const ASSETS = 'cdn-1.matterport.com/models/709b8dd7998744d1aff8be33291d4854/assets/~';
  const { chunks: dam } = decodeDam(fs.readFileSync(path.join(root, ASSETS, 'da1a5ccd99d044f586788232864f0004_50k.dam')));
  const layers = house.layers.map((l) => l.material);
  const key = (verts) => verts.map((v) => v.join(',')).sort().join('|'); // rotation-independent
  const want = [];
  for (const c of dam) {
    const layer = layers.indexOf(c.material);
    assert.ok(layer >= 0, c.material);
    for (let f = 0; f < c.faces.length; f += 3) {
      want.push(key([0, 1, 2].map((k) => {
        const i = c.faces[f + k];
        return [...mpToThreePos([c.xyz[3 * i], c.xyz[3 * i + 1], c.xyz[3 * i + 2]]), c.uv[2 * i], 1 - c.uv[2 * i + 1], layer];
      })));
    }
  }
  const got = [];
  for (const c of house.chunks) {
    for (let t = 0; t < c.index.length; t += 3) {
      got.push(key([0, 1, 2].map((k) => {
        const i = c.index[t + k];
        return [...[0, 1, 2].map((d) => (c.origin[d] + c.position[3 * i + d]) * house.posStep), c.uv[2 * i] * house.uvStep, c.uv[2 * i + 1] * house.uvStep, c.layer[i]];
      })));
    }
  }
  assert.equal(got.length, want.length);
  want.sort(); got.sort();
  for (let i = 0; i < want.length; i++) if (got[i] !== want[i]) assert.fail(`triangle mismatch: ${got[i]} vs ${want[i]}`);
});

test('triangle count within thresholds.json range', () => {
  const t = JSON.parse(fs.readFileSync(path.join(root, 'game/test/thresholds.json')))['P1.1'].triangles;
  const tris = loadHouse().house.chunks.reduce((n, c) => n + c.triangles, 0);
  assert.ok(tris >= t.min && tris <= t.max, `triangles ${tris} not in ${t.min}-${t.max}`);
});

// Colours must agree across texture seams: the assembled atlas with V as written beats V mirrored by a wide margin.
test('P1.1 texture atlas + V orientation: seam colour error <= ratio x the V-mirrored error', async () => {
  const t = JSON.parse(fs.readFileSync(path.join(root, 'game/test/thresholds.json')))['P1.1'];
  const f = path.join(data, 'house.json');
  const ok = await uvContinuity(f, { root, level: '1k' });
  const mirrored = await uvContinuity(f, { root, level: '1k', flipV: true });
  console.log(`seam colour error ${ok.meanDiff.toFixed(1)} vs V-mirrored ${mirrored.meanDiff.toFixed(1)} (${ok.seams} seams)`);
  assert.ok(ok.meanDiff <= t.seamRatioMax * mirrored.meanDiff, `${ok.meanDiff} vs ${mirrored.meanDiff}`);
  assert.ok(ok.meanDiff <= t.seamErrorMax, `seam error ${ok.meanDiff}`);
});
