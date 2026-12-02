// Texture sanity metric (P1.1): atlas assembly + V orientation. Where two triangles share an edge in 3D but not in UV space (a texture seam), the
// texels on both sides of that edge show the same surface, so their colours agree when the UVs are read correctly;
// with V mirrored they come from unrelated parts of the atlas. Returns the mean RGB difference (0-255) of the texels at
// the seam-edge midpoints, sampled from each side.
import fs from 'node:fs';
import path from 'node:path';
import sharp from 'sharp';
import { ATLAS_LEVELS } from './mesh-atlas.mjs';
import { decodeHouse } from '../../game/src/render/houseFormat.js';

// `root` = repo root: atlas URIs are relative to house.json (data/house.json -> ../<archive path>), so file() strips the
// leading ../ and joins the rest to root. O6: reads the chunked house format (game/src/render/houseFormat.js); a vertex is
// identified by (layer, position, uv), which is exactly the DAM's vertex identity (no two DAM vertices share all three),
// so a vertex duplicated on a chunk border is not mistaken for a seam.
export async function uvContinuity(housePath, { root, flipV = false, level = '1k' } = {}) {
  const dir = path.dirname(housePath);
  const manifest = JSON.parse(fs.readFileSync(housePath, 'utf8'));
  const house = decodeHouse(manifest, fs.readFileSync(path.join(dir, manifest.bin)));
  const weld = new Map(), ident = new Map(), uv = [], layerOf = [], pid = [], tris = [];
  for (const c of house.chunks) {
    const local = new Uint32Array(c.vertexCount);
    for (let i = 0; i < c.vertexCount; i++) {
      const p = [0, 1, 2].map((k) => c.origin[k] + c.position[3 * i + k]).join(',');
      if (!weld.has(p)) weld.set(p, weld.size);
      const key = `${c.layer[i]}|${p}|${c.uv[2 * i]},${c.uv[2 * i + 1]}`;
      if (!ident.has(key)) {
        ident.set(key, ident.size);
        uv.push(c.uv[2 * i] * house.uvStep, c.uv[2 * i + 1] * house.uvStep);
        layerOf.push(c.layer[i]);
        pid.push(weld.get(p));
      }
      local[i] = ident.get(key);
    }
    for (let t = 0; t < c.index.length; t++) tris.push(local[c.index[t]]);
  }
  const images = [];
  const file = (u) => path.join(root, decodeURI(u).replace(/^(\.\.\/)+/, ''));
  const { size } = ATLAS_LEVELS[level];
  for (const layer of house.layers) {
    const composite = layer.atlas[level].map((t) => ({ input: file(t.uri), left: t.x, top: t.y }));
    images.push(await sharp({ create: { width: size, height: size, channels: 3, background: '#000' } }).composite(composite).removeAlpha().raw().toBuffer({ resolveWithObject: true }));
  }
  const texel = (im, u, v) => {
    if (flipV) v = 1 - v;
    const { data, info } = images[im];
    const x = Math.min(info.width - 1, Math.max(0, Math.floor(u * info.width)));
    const y = Math.min(info.height - 1, Math.max(0, Math.floor(v * info.height)));
    const p = (y * info.width + x) * 3;
    return [data[p], data[p + 1], data[p + 2]];
  };
  const edges = new Map(); // welded edge -> { a, b } (vertex ids ordered by welded position id)
  let sum = 0, seams = 0;
  for (let t = 0; t < tris.length; t += 3) for (let k = 0; k < 3; k++) {
    let a = tris[t + k], b = tris[t + (k + 1) % 3];
    if (pid[a] > pid[b]) [a, b] = [b, a];
    const key = `${pid[a]},${pid[b]}`;
    const e = edges.get(key);
    if (!e) { edges.set(key, { a, b }); continue; }
    if (e.done) continue;
    e.done = true;
    if (e.a === a && e.b === b) continue; // not a seam: both triangles use the same vertices (same layer and UVs)
    const mu = (i, j) => [(uv[2 * i] + uv[2 * j]) / 2, (uv[2 * i + 1] + uv[2 * j + 1]) / 2];
    const [u1, v1] = mu(e.a, e.b), [u2, v2] = mu(a, b);
    const c1 = texel(layerOf[e.a], u1, v1), c2 = texel(layerOf[a], u2, v2);
    sum += Math.abs(c1[0] - c2[0]) + Math.abs(c1[1] - c2[1]) + Math.abs(c1[2] - c2[2]);
    seams++;
  }
  return { meanDiff: sum / seams / 3, seams };
}
