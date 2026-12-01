import { test } from 'node:test';
import assert from 'node:assert';
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import validator from 'gltf-validator';
import { Reader } from '../lib/protobuf-reader.mjs';
import { mpToThreePos, mpToThreeQuat } from '../lib/coords.mjs';
import { uvContinuity } from '../lib/uv-continuity.mjs';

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

test('dam2gltf is idempotent', () => {
  const run = () => execFileSync('node', [path.join(root, 'tools/dam2gltf.mjs')], { stdio: 'pipe' });
  run();
  const a = [sha(path.join(data, 'house.gltf')), sha(path.join(data, 'house.bin'))];
  run();
  assert.deepEqual([sha(path.join(data, 'house.gltf')), sha(path.join(data, 'house.bin'))], a);
});

test('glTF validates with 0 errors; every image URI exists (relative to data/ at the site root)', async () => {
  const gltf = fs.readFileSync(path.join(data, 'house.gltf'));
  const bin = fs.readFileSync(path.join(data, 'house.bin'));
  const rep = await validator.validateBytes(new Uint8Array(gltf), {
    uri: 'house.gltf', ignoreUnusedExternal: true,
    externalResourceFunction: (uri) => uri === 'house.bin' ? Promise.resolve(new Uint8Array(bin)) : Promise.reject(new Error("external resources not checked")),
    validateAccessorData: true,
  });
  const errs = rep.issues.messages.filter((m) => m.severity === 0 && !/IO_ERROR/.test(m.code));
  assert.deepEqual(errs, []);
  const j = JSON.parse(gltf);
  assert.ok(j.images.length > 0);
  const uris = [...j.images.map((im) => im.uri), ...j.materials.flatMap((m) => Object.values(m.extras.atlas).flat().map((t) => t.uri))];
  for (const uri of uris) {
    const p = path.resolve(root, 'data', decodeURI(uri));
    assert.ok(fs.existsSync(p), 'missing ' + uri);
  }
});

test('triangle count within thresholds.json range', () => {
  const t = JSON.parse(fs.readFileSync(path.join(root, 'game/test/thresholds.json')))['P1.1'].triangles;
  const j = JSON.parse(fs.readFileSync(path.join(data, 'house.gltf')));
  const tris = j.meshes[0].primitives.reduce((n, p) => n + j.accessors[p.indices].count / 3, 0);
  assert.ok(tris >= t.min && tris <= t.max, `triangles ${tris} not in ${t.min}-${t.max}`);
});

// Colours must agree across texture seams: the assembled atlas with V as written beats V mirrored by a wide margin.
test('P1.1 texture atlas + V orientation: seam colour error <= ratio x the V-mirrored error', async () => {
  const t = JSON.parse(fs.readFileSync(path.join(root, 'game/test/thresholds.json')))['P1.1'];
  const f = path.join(data, 'house.gltf');
  const ok = await uvContinuity(f, { root, level: '1k' });
  const mirrored = await uvContinuity(f, { root, level: '1k', flipV: true });
  console.log(`seam colour error ${ok.meanDiff.toFixed(1)} vs V-mirrored ${mirrored.meanDiff.toFixed(1)} (${ok.seams} seams)`);
  assert.ok(ok.meanDiff <= t.seamRatioMax * mirrored.meanDiff, `${ok.meanDiff} vs ${mirrored.meanDiff}`);
  assert.ok(ok.meanDiff <= t.seamErrorMax, `seam error ${ok.meanDiff}`);
});
