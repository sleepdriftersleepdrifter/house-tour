// Texture sanity metric (P1.1): atlas assembly + V orientation. Where two triangles share an edge in 3D but not in UV space (a texture seam), the
// texels on both sides of that edge show the same surface, so their colours agree when the UVs are read correctly;
// with V mirrored they come from unrelated parts of the atlas. Returns the mean RGB difference (0-255) of the texels at
// the seam-edge midpoints, sampled from each side.
import fs from 'node:fs';
import path from 'node:path';
import sharp from 'sharp';
import { ATLAS_LEVELS } from './mesh-atlas.mjs';

// `root` = repo root: image URIs are relative to the glTF (data/house.gltf -> ../<archive path>), so file() strips the leading ../ and joins the rest to root.
export async function uvContinuity(gltfPath, { root, flipV = false, level = '1k' } = {}) {
  const dir = path.dirname(gltfPath);
  const g = JSON.parse(fs.readFileSync(gltfPath, 'utf8'));
  const bin = fs.readFileSync(path.join(dir, g.buffers[0].uri));
  const view = (acc) => {
    const a = g.accessors[acc], bv = g.bufferViews[a.bufferView];
    const n = a.count * { VEC3: 3, VEC2: 2, SCALAR: 1 }[a.type];
    const off = bin.byteOffset + (bv.byteOffset || 0) + (a.byteOffset || 0);
    return a.componentType === 5126 ? new Float32Array(bin.buffer, off, n) : new Uint32Array(bin.buffer, off, n);
  };
  const prims = g.meshes[0].primitives;
  const pos = view(prims[0].attributes.POSITION), uv = view(prims[0].attributes.TEXCOORD_0);
  const weld = new Map(), id = new Uint32Array(pos.length / 3);
  for (let i = 0; i < id.length; i++) {
    const k = `${Math.round(pos[3 * i] * 1e4)},${Math.round(pos[3 * i + 1] * 1e4)},${Math.round(pos[3 * i + 2] * 1e4)}`;
    if (!weld.has(k)) weld.set(k, weld.size);
    id[i] = weld.get(k);
  }
  const images = [];
  for (const prim of prims) {
    const file = (u) => path.join(root, decodeURI(u).replace(/^(\.\.\/)+/, ''));
    const { size } = ATLAS_LEVELS[level];
    const composite = g.materials[prim.material].extras.atlas[level].map((t) => ({ input: file(t.uri), left: t.x, top: t.y }));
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
  const edges = new Map(); // welded edge -> { im, a, b } (original vertex indices ordered by welded id)
  let sum = 0, seams = 0;
  prims.forEach((prim, im) => {
    const idx = view(prim.indices);
    for (let t = 0; t < idx.length; t += 3) for (let k = 0; k < 3; k++) {
      let a = idx[t + k], b = idx[t + (k + 1) % 3];
      if (id[a] > id[b]) [a, b] = [b, a];
      const key = `${id[a]},${id[b]}`;
      const e = edges.get(key);
      if (!e) { edges.set(key, { im, a, b }); continue; }
      if (e.done) continue;
      e.done = true;
      const same = e.im === im && e.a === a && e.b === b;
      if (same) continue; // not a seam: both triangles use the same UVs
      const mu = (i, j) => [(uv[2 * i] + uv[2 * j]) / 2, (uv[2 * i + 1] + uv[2 * j + 1]) / 2];
      const [u1, v1] = mu(e.a, e.b), [u2, v2] = mu(a, b);
      const c1 = texel(e.im, u1, v1), c2 = texel(im, u2, v2);
      sum += Math.abs(c1[0] - c2[0]) + Math.abs(c1[1] - c2[1]) + Math.abs(c1[2] - c2[2]);
      seams++;
    }
  });
  return { meanDiff: sum / seams / 3, seams };
}
