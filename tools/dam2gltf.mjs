#!/usr/bin/env node
// P1.1: convert the Matterport .dam mesh to game/public/data/house.gltf + house.bin
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { decodeDam } from './lib/dam.mjs';
import { mpToThreePos } from './lib/coords.mjs';
import { atlasTiles } from './lib/mesh-atlas.mjs';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const ASSETS = 'cdn-1.matterport.com/models/709b8dd7998744d1aff8be33291d4854/assets/~';
const PREFIX = 'da1a5ccd99d044f586788232864f0004_50k';
const damPath = path.join(root, ASSETS, PREFIX + '.dam');
const outDir = path.join(root, 'game/public/data');
// served as data/house.gltf at the site root, so the archive is one level up.
// The glTF image is the material's whole atlas at 512 px (`_texture_jpg_low/<name>.1.jpg`); the high-res atlas is a
// pyramid of 512 px tiles (see lib/mesh-atlas.mjs), listed per material in `extras.atlas` for the runtime to assemble.
const lowUri = (material) => `../${ASSETS}/${PREFIX}_texture_jpg_low/${material.replace(/\.jpg$/, '.1.jpg')}`;
const highUri = (material) => `../${ASSETS}/${PREFIX}_texture_jpg_high/${material}`;
const atlasExtras = (m) => ({ atlas: Object.fromEntries(['1k', '2k'].map((l) => [l, atlasTiles(highUri(m), l)])) });

const { chunks, kinds } = decodeDam(fs.readFileSync(damPath));
console.error('DAM chunk kinds:', kinds.join(','));

// Group by material
const groups = new Map();
for (const c of chunks) {
  if (!groups.has(c.material)) groups.set(c.material, []);
  groups.get(c.material).push(c);
}
const materials = [...groups.keys()].sort();

const pos = [], nor = [], uvs = [], idx = [];
const prims = [];
const min = [Infinity, Infinity, Infinity], max = [-Infinity, -Infinity, -Infinity];
let vBase = 0, triangles = 0, vertices = 0;

for (const m of materials) {
  const idxStart = idx.length;
  const vStart = vBase;
  for (const c of groups.get(m)) {
    const n = c.xyz.length / 3;
    const p = new Float32Array(n * 3);
    for (let i = 0; i < n; i++) {
      const t = mpToThreePos([c.xyz[3 * i], c.xyz[3 * i + 1], c.xyz[3 * i + 2]]);
      p.set(t, 3 * i);
      for (let k = 0; k < 3; k++) { min[k] = Math.min(min[k], t[k]); max[k] = Math.max(max[k], t[k]); }
    }
    const nn = new Float32Array(n * 3);
    for (let f = 0; f < c.faces.length; f += 3) {
      const [a, b, d] = [c.faces[f], c.faces[f + 1], c.faces[f + 2]];
      const e1 = [0, 1, 2].map((k) => p[3 * b + k] - p[3 * a + k]);
      const e2 = [0, 1, 2].map((k) => p[3 * d + k] - p[3 * a + k]);
      const fn = [e1[1] * e2[2] - e1[2] * e2[1], e1[2] * e2[0] - e1[0] * e2[2], e1[0] * e2[1] - e1[1] * e2[0]];
      for (const v of [a, b, d]) for (let k = 0; k < 3; k++) nn[3 * v + k] += fn[k];
    }
    for (let i = 0; i < n; i++) {
      const l = Math.hypot(nn[3 * i], nn[3 * i + 1], nn[3 * i + 2]) || 1;
      for (let k = 0; k < 3; k++) nn[3 * i + k] /= l;
    }
    for (let i = 0; i < p.length; i++) { pos.push(p[i]); nor.push(nn[i]); }
    // DAM UVs have V up from the bottom of the texture (Matterport loads its textures with three.js' default flipY);
    // glTF puts V = 0 at the top of the image, so V is flipped here.
    if (c.uv.length) for (let i = 0; i < n; i++) uvs.push(c.uv[2 * i], 1 - c.uv[2 * i + 1]);
    else for (let i = 0; i < n; i++) uvs.push(0, 0);
    for (const i of c.faces) idx.push(i + vBase);
    vBase += n; vertices += n; triangles += c.faces.length / 3;
  }
  prims.push({ material: m, idxStart, idxCount: idx.length - idxStart, vStart });
}

const f32 = (a) => Buffer.from(new Float32Array(a).buffer);
const bufs = [f32(pos), f32(nor), f32(uvs), Buffer.from(new Uint32Array(idx).buffer)];
const bin = Buffer.concat(bufs);
const offs = []; let o = 0; for (const b of bufs) { offs.push(o); o += b.length; }

const gltf = {
  asset: { version: '2.0', generator: 'house-tour tools/dam2gltf.mjs' },
  scene: 0,
  scenes: [{ nodes: [0] }],
  nodes: [{ mesh: 0, name: 'house' }],
  meshes: [{
    name: 'house',
    primitives: prims.map((p, i) => ({
      attributes: { POSITION: 0, NORMAL: 1, TEXCOORD_0: 2 },
      indices: 3 + i, material: i, mode: 4,
    })),
  }],
  materials: materials.map((m, i) => ({
    name: m, doubleSided: true, extras: atlasExtras(m),
    pbrMetallicRoughness: { baseColorTexture: { index: i }, metallicFactor: 0, roughnessFactor: 1 },
  })),
  textures: materials.map((_, i) => ({ sampler: 0, source: i })),
  samplers: [{ magFilter: 9729, minFilter: 9987, wrapS: 33071, wrapT: 33071 }],
  images: materials.map((m) => ({ uri: lowUri(m) })),
  buffers: [{ uri: 'house.bin', byteLength: bin.length }],
  bufferViews: [
    { buffer: 0, byteOffset: offs[0], byteLength: bufs[0].length, target: 34962 },
    { buffer: 0, byteOffset: offs[1], byteLength: bufs[1].length, target: 34962 },
    { buffer: 0, byteOffset: offs[2], byteLength: bufs[2].length, target: 34962 },
    ...prims.map((p) => ({ buffer: 0, byteOffset: offs[3] + p.idxStart * 4, byteLength: p.idxCount * 4, target: 34963 })),
  ],
  accessors: [
    { bufferView: 0, componentType: 5126, count: vertices, type: 'VEC3', min, max },
    { bufferView: 1, componentType: 5126, count: vertices, type: 'VEC3' },
    { bufferView: 2, componentType: 5126, count: vertices, type: 'VEC2' },
    ...prims.map((p, i) => ({ bufferView: 3 + i, componentType: 5125, count: p.idxCount, type: 'SCALAR' })),
  ],
};

fs.mkdirSync(outDir, { recursive: true });
fs.writeFileSync(path.join(outDir, 'house.bin'), bin);
fs.writeFileSync(path.join(outDir, 'house.gltf'), JSON.stringify(gltf, null, 1) + '\n');
const report = { kinds, chunks: chunks.length, materials: materials.length, vertices, triangles, bbox: { min, max } };
fs.mkdirSync(path.join(root, 'tools/out'), { recursive: true });
fs.writeFileSync(path.join(root, 'tools/out/dam-report.json'), JSON.stringify(report, null, 1) + '\n');
console.log(JSON.stringify(report));
