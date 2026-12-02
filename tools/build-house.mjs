#!/usr/bin/env node
// P1.1 + O6: convert the Matterport .dam mesh to game/public/data/house.json + house.bin (format: game/src/render/houseFormat.js).
// The mesh is pre-chunked here (tools/lib/house-chunks.mjs, CONFIG.render) across all 13 atlases, which the runtime packs
// into one texture array (a layer per atlas). Positions and UVs are stored as integers on the DAM's own grids (2^-12 m and
// 2^-13), so nothing is lost; normals are dropped (the shaders derive face normals from dFdx/dFdy).
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { decodeDam } from './lib/dam.mjs';
import { mpToThreePos } from './lib/coords.mjs';
import { atlasTiles } from './lib/mesh-atlas.mjs';
import { chunkTriangles } from './lib/house-chunks.mjs';
import { CONFIG } from '../game/src/config.js';
import { HOUSE_FORMAT, HOUSE_VERSION } from '../game/src/render/houseFormat.js';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const ASSETS = 'cdn-1.matterport.com/models/709b8dd7998744d1aff8be33291d4854/assets/~';
const PREFIX = 'da1a5ccd99d044f586788232864f0004_50k';
const damPath = path.join(root, ASSETS, PREFIX + '.dam');
const outDir = path.join(root, 'game/public/data');
// Served as data/house.json at the site root, so the archive is one level up.
// `low` = the material's whole atlas at 512 px (`_texture_jpg_low/<name>.1.jpg`); the high-res atlas is a pyramid of
// 512 px tiles (see lib/mesh-atlas.mjs), listed per layer for the runtime to assemble.
const lowUri = (material) => `../${ASSETS}/${PREFIX}_texture_jpg_low/${material.replace(/\.jpg$/, '.1.jpg')}`;
const highUri = (material) => `../${ASSETS}/${PREFIX}_texture_jpg_high/${material}`;

const POS_GRID = 4096; // 1 / posStep
const UV_GRID = 8192; // 1 / uvStep

/** v × grid as an integer, or throw: the DAM's coordinates sit exactly on these grids. */
function onGrid(v, grid, what) {
  const q = v * grid;
  if (q !== Math.round(q)) throw new Error(`${what} ${v} is not on the 1/${grid} grid`);
  return q;
}

const { chunks: dam, kinds } = decodeDam(fs.readFileSync(damPath));
console.error('DAM chunk kinds:', kinds.join(','));
const materials = [...new Set(dam.map((c) => c.material))].sort();
const layerOf = new Map(materials.map((m, i) => [m, i]));

// Global vertex table (integers) and triangle list.
const gpos = [], guv = [], glayer = [], tris = [];
for (const c of dam) {
  const base = glayer.length, n = c.xyz.length / 3, layer = layerOf.get(c.material);
  for (let i = 0; i < n; i++) {
    const t = mpToThreePos([c.xyz[3 * i], c.xyz[3 * i + 1], c.xyz[3 * i + 2]]);
    gpos.push(...t.map((v) => onGrid(v, POS_GRID, 'position')));
    // DAM UVs have V up from the bottom of the texture (Matterport loads its textures with three.js' default flipY); the
    // runtime uploads images top row first, so V is flipped here (V = 0 at the top of the image).
    const u = c.uv.length ? c.uv[2 * i] : 0, v = c.uv.length ? 1 - c.uv[2 * i + 1] : 0;
    guv.push(onGrid(u, UV_GRID, 'u'), onGrid(v, UV_GRID, 'v'));
    glayer.push(layer);
  }
  for (let f = 0; f < c.faces.length; f += 3) {
    const v = [c.faces[f] + base, c.faces[f + 1] + base, c.faces[f + 2] + base];
    const box = [Infinity, Infinity, Infinity, -Infinity, -Infinity, -Infinity], cen = [0, 0, 0];
    for (const i of v) for (let k = 0; k < 3; k++) {
      const x = gpos[3 * i + k] / POS_GRID;
      cen[k] += x / 3; box[k] = Math.min(box[k], x); box[k + 3] = Math.max(box[k + 3], x);
    }
    tris.push({ v, layer, c: cen, box });
  }
}
for (const q of guv) if (q < 0 || q > 65535) throw new Error(`uv ${q / UV_GRID} out of the uint16 range`);

const fh = CONFIG.player.floorHeights;
const floorSplitY = fh.slice(1).map((h, k) => (fh[k] + h) / 2);
const cells = chunkTriangles(tris, { cellM: CONFIG.render.chunkM, minTris: CONFIG.render.chunkMinTris, floorSplitY });

const P = [], UV = [], IDX = [], chunks = [];
for (const cell of cells) {
  // Triangles grouped by layer (stable), vertices numbered in first use, so they come out grouped by layer too.
  const list = cell.tris.map((i) => tris[i]).sort((a, b) => a.layer - b.layer);
  const remap = new Map(), order = [];
  const index = [];
  for (const t of list) for (const g of t.v) {
    let j = remap.get(g);
    if (j === undefined) { j = order.length; remap.set(g, j); order.push(g); }
    index.push(j);
  }
  if (order.length > 65536) throw new Error(`chunk ${cell.key}: ${order.length} vertices don't fit uint16 indices`);
  const min = [Infinity, Infinity, Infinity], max = [-Infinity, -Infinity, -Infinity];
  for (const g of order) for (let k = 0; k < 3; k++) { min[k] = Math.min(min[k], gpos[3 * g + k]); max[k] = Math.max(max[k], gpos[3 * g + k]); }
  const origin = min.map((m, k) => Math.floor((m + max[k]) / 2));
  const layers = [];
  for (const g of order) {
    const l = glayer[g];
    if (layers.length && layers.at(-1)[0] === l) layers.at(-1)[1]++;
    else layers.push([l, 1]);
  }
  chunks.push({
    key: cell.key, floor: cell.floor, origin,
    vertexStart: P.length / 3, vertexCount: order.length, indexStart: IDX.length, indexCount: index.length, layers,
  });
  for (const g of order) {
    for (let k = 0; k < 3; k++) {
      const q = gpos[3 * g + k] - origin[k];
      if (q < -32768 || q > 32767) throw new Error(`chunk ${cell.key} is too big for int16 positions`);
      P.push(q);
    }
    UV.push(guv[2 * g], guv[2 * g + 1]);
  }
  IDX.push(...index);
}

const pad4 = (b) => (b.length % 4 ? Buffer.concat([b, Buffer.alloc(4 - (b.length % 4))]) : b);
const parts = [pad4(Buffer.from(new Int16Array(P).buffer)), pad4(Buffer.from(new Uint16Array(UV).buffer)), pad4(Buffer.from(new Uint16Array(IDX).buffer))];
const sections = {};
let off = 0;
['position', 'uv', 'index'].forEach((name, k) => { sections[name] = { offset: off, byteLength: parts[k].length }; off += parts[k].length; });
const bin = Buffer.concat(parts);

const manifest = {
  format: HOUSE_FORMAT, version: HOUSE_VERSION, generator: 'house-tour tools/build-house.mjs',
  bin: 'house.bin', byteLength: bin.length,
  posStep: 1 / POS_GRID, uvStep: 1 / UV_GRID,
  vertices: P.length / 3, triangles: IDX.length / 3,
  chunking: { cellM: CONFIG.render.chunkM, minTris: CONFIG.render.chunkMinTris, floorSplitY },
  sections,
  layers: materials.map((m) => ({ material: m, low: lowUri(m), atlas: Object.fromEntries(['1k', '2k'].map((l) => [l, atlasTiles(highUri(m), l)])) })),
  chunks,
};

fs.mkdirSync(outDir, { recursive: true });
fs.writeFileSync(path.join(outDir, 'house.bin'), bin);
fs.writeFileSync(path.join(outDir, 'house.json'), JSON.stringify(manifest, null, 1).replace(/\[\s+(-?\d+),\s+(-?\d+)(?:,\s+(-?\d+))?\s+\]/g, (_, a, b, c) => `[${a}, ${b}${c === undefined ? '' : ', ' + c}]`) + '\n');
const report = {
  kinds, damChunks: dam.length, materials: materials.length, vertices: manifest.vertices, triangles: manifest.triangles,
  chunks: chunks.length, minChunkTriangles: Math.min(...chunks.map((c) => c.indexCount / 3)), houseBinBytes: bin.length,
};
fs.mkdirSync(path.join(root, 'tools/out'), { recursive: true });
fs.writeFileSync(path.join(root, 'tools/out/dam-report.json'), JSON.stringify(report, null, 1) + '\n');
console.log(JSON.stringify(report));
