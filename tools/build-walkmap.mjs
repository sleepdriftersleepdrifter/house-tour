// O2: walkmap builder (raw). Turns the scan mesh into a layered 2.5D height field for collision (OPTIMIZATION §3.1).
// usage: node build-walkmap.mjs [--out ../game/public/data] [--png out]   (PNGs: one review image per layer, not committed)
//
// Output: game/public/data/walkmap.json (header) + walkmap.bin (data). Reproducible: integer grid maths, fixed traversal
// order, integer outputs, so a rerun gives byte-identical files.
//
// ── Format (version 1) ────────────────────────────────────────────────────────────────────────────────────────────────
// Frame: three.js Y-up, the same world as the house mesh (house.json). The grid lies in the XZ plane: column ix along +X, row iz along +Z.
// Cell (ix, iz) covers x ∈ [originMm[0] + ix·cellMm, +cellMm) and z ∈ [originMm[1] + iz·cellMm, +cellMm), in mm.
// Cell index = iz·nx + ix (row-major). `layers` = number of floors (layer k = the spans whose height is in floor k's band,
// split at the midpoints of `layerFloorY`, like player/collision.js floorIndexAt), so stairs belong to whichever floor
// band their height is in, and the upper floor overlaps the ground floor.
// walkmap.bin is a concatenation of named sections, each little-endian, starting on a 4-byte boundary. walkmap.json
// lists them in `sections` as { name, layer, type, offset, byteLength }; a reader looks a section up by (name, layer),
// never by position, so later tasks can add sections (O3: "sdf" int16 mm; O8 can add its own) without breaking O4.
// Sections written by this stage (per layer k):
//   "height" int16: the floor height of the cell on layer k, in mm (y·1000 rounded); `noHeight` (-32768) = no floor.
//   "flags"  uint8: bit set from `flags`: FLOOR (a walkable-slope surface exists, height is valid), BLOCKED (geometry
//            fills the body band [clearM, headM] above that surface), WALKABLE (reached by the flood fill from the
//            sweeps across FLOOR, not BLOCKED neighbours with |Δh| ≤ stepM), STAIRS (reserved for O3).
// walkmap.json also holds the build parameters, every aligned sweep's seed cell and result, and summary stats.
// binSha256 is the SHA-256 of walkmap.bin, so a reader can check the pair belongs together.
//
// ── Method ────────────────────────────────────────────────────────────────────────────────────────────────────────────
// 1. One down-ray per cell centre from above the whole house collects every surface in the column (the BVH returns all
//    hits, so this is the same as casting from above each floor and again from just under each walkable span).
//    Upward-facing hits with normal·up ≥ cos(maxSlopeDeg) are spans; of two spans closer than mergeM, the upper one wins.
// 2. Each span gets a BVH box test over the cell footprint × [h + clearM, h + headM]: any triangle in it = BLOCKED.
// 3. Flood fill (4-neighbour BFS, fixed order) from every aligned sweep's floor position across unblocked spans with
//    |Δh| ≤ stepM, over all spans of every column (so it can pass under or over other floors' spans).
// 4. Each layer keeps, per cell, one span of its band: a reached one first, then an unblocked one, then any; the lowest
//    on ties. Cells with more than one reached span in one band are counted in stats.layerConflicts.
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';
import * as THREE from '../game/node_modules/three/build/three.module.js';
import { createBVH, floorIndexAt } from '../game/src/player/collision.js';
import { CONFIG } from '../game/src/config.js';
import { loadHouseGeometry } from '../game/test/unit/_house.js';

const here = path.dirname(fileURLToPath(import.meta.url));
export const DATA_DIR = path.resolve(here, '../game/public/data');
export const FLAGS = { FLOOR: 1, BLOCKED: 2, WALKABLE: 4, STAIRS: 8 };
export const NO_HEIGHT = -32768;
const VERSION = 1;

/** Shipped sweeps (game/public/data/sweeps.json): already three.js Y-up, aligned sweeps only. */
export function loadShippedSweeps() {
  return JSON.parse(fs.readFileSync(path.join(DATA_DIR, 'sweeps.json'), 'utf8')).sweeps
    .map((s) => ({ i: s.i, floorIndex: s.floorIndex, floor: s.floor }));
}

const mm = (m) => Math.round(m * 1000);

/**
 * Build the raw walkmap. Returns { bin: Buffer, json: string, header, layers: [{ height, flags }] }.
 * @param {object} o  geo (BufferGeometry, Y-up), sweeps ([{ i, floor: [x,y,z] }]), cfg (CONFIG.walk), floorHeights
 */
export function buildWalkmap({ geo = loadHouseGeometry(), sweeps = loadShippedSweeps(), cfg = CONFIG.walk,
  floorHeights = CONFIG.player.floorHeights } = {}) {
  const cellMm = mm(cfg.cellM), stepMm = mm(cfg.stepM), clearMm = mm(cfg.clearM), headMm = mm(cfg.headM);
  const mergeMm = mm(cfg.mergeM), seedTolMm = mm(cfg.seedTolM);
  const cosSlope = Math.cos((cfg.maxSlopeDeg * Math.PI) / 180);
  const L = floorHeights.length;

  // Grid bounds from the vertices (integer mm, snapped to the cell size).
  const p = geo.attributes.position.array;
  let minX = Infinity, maxX = -Infinity, maxY = -Infinity, minZ = Infinity, maxZ = -Infinity;
  for (let i = 0; i < p.length; i += 3) {
    if (p[i] < minX) minX = p[i]; if (p[i] > maxX) maxX = p[i];
    if (p[i + 1] > maxY) maxY = p[i + 1];
    if (p[i + 2] < minZ) minZ = p[i + 2]; if (p[i + 2] > maxZ) maxZ = p[i + 2];
  }
  const x0 = Math.floor(mm(minX) / cellMm) * cellMm, z0 = Math.floor(mm(minZ) / cellMm) * cellMm;
  const nx = Math.ceil((mm(maxX) - x0) / cellMm), nz = Math.ceil((mm(maxZ) - z0) / cellMm);
  const N = nx * nz;
  const topY = Math.ceil(maxY) + 1;

  const bvh = createBVH(geo);
  const ray = new THREE.Ray(new THREE.Vector3(), new THREE.Vector3(0, -1, 0));
  const box = new THREE.Box3();
  const ident = new THREE.Matrix4();

  // 1 + 2: spans per column (CSR layout: column c owns spans colStart[c] .. colStart[c+1]-1, ascending height).
  const colStart = new Int32Array(N + 1);
  const spanH = [], spanBlocked = [];
  for (let iz = 0; iz < nz; iz++) {
    for (let ix = 0; ix < nx; ix++) {
      const c = iz * nx + ix;
      colStart[c] = spanH.length;
      const xa = x0 + ix * cellMm, za = z0 + iz * cellMm;
      ray.origin.set((xa + cellMm / 2) / 1000, topY, (za + cellMm / 2) / 1000);
      const hits = bvh.raycast(ray, THREE.DoubleSide)
        .filter((h) => h.face.normal.y >= cosSlope)
        .map((h) => mm(h.point.y))
        .sort((a, b) => a - b);
      for (let k = 0; k < hits.length; k++) {
        if (k + 1 < hits.length && hits[k + 1] - hits[k] < mergeMm) continue; // the upper of two close surfaces wins
        const h = hits[k];
        box.min.set(xa / 1000, (h + clearMm) / 1000, za / 1000);
        box.max.set((xa + cellMm) / 1000, (h + headMm) / 1000, (za + cellMm) / 1000);
        spanH.push(h);
        spanBlocked.push(bvh.intersectsBox(box, ident) ? 1 : 0);
      }
    }
  }
  colStart[N] = spanH.length;
  const S = spanH.length;
  const reached = new Uint8Array(S);

  // 3: flood fill from the sweeps.
  const queue = new Int32Array(S);
  let qh = 0, qt = 0;
  const seeds = sweeps.map((s) => {
    const [fx, fy, fz] = s.floor;
    const ix = Math.floor((mm(fx) - x0) / cellMm), iz = Math.floor((mm(fz) - z0) / cellMm), fyMm = mm(fy);
    const r = { i: s.i, ix, iz, layer: floorIndexAt(fy, floorHeights), span: -1, reason: 'no floor' };
    if (ix < 0 || iz < 0 || ix >= nx || iz >= nz) return { ...r, reason: 'outside grid' };
    const c = iz * nx + ix;
    let best = -1;
    for (let j = colStart[c]; j < colStart[c + 1]; j++) {
      const d = Math.abs(spanH[j] - fyMm);
      if (d <= seedTolMm && (best < 0 || d < Math.abs(spanH[best] - fyMm))) best = j;
    }
    if (best < 0) return r;
    if (spanBlocked[best]) return { ...r, span: best, reason: 'blocked' };
    if (!reached[best]) { reached[best] = 1; queue[qt++] = best; }
    return { ...r, span: best, reason: null };
  });
  const colOf = new Int32Array(S);
  for (let c = 0; c < N; c++) for (let j = colStart[c]; j < colStart[c + 1]; j++) colOf[j] = c;
  while (qh < qt) {
    const j = queue[qh++], c = colOf[j], ix = c % nx, iz = (c - ix) / nx, h = spanH[j];
    for (let d = 0; d < 4; d++) {
      const jx = ix + (d === 0 ? -1 : d === 1 ? 1 : 0), jz = iz + (d === 2 ? -1 : d === 3 ? 1 : 0);
      if (jx < 0 || jz < 0 || jx >= nx || jz >= nz) continue;
      const nc = jz * nx + jx;
      for (let k = colStart[nc]; k < colStart[nc + 1]; k++) {
        if (reached[k] || spanBlocked[k] || Math.abs(spanH[k] - h) > stepMm) continue;
        reached[k] = 1;
        queue[qt++] = k;
      }
    }
  }

  // 4: one span per layer per cell.
  const layers = [];
  for (let l = 0; l < L; l++) layers.push({ height: new Int16Array(N).fill(NO_HEIGHT), flags: new Uint8Array(N), pick: new Int32Array(N).fill(-1) });
  const rank = (j) => (reached[j] ? 2 : spanBlocked[j] ? 0 : 1);
  let layerConflicts = 0;
  for (let c = 0; c < N; c++) {
    const nReached = new Array(L).fill(0);
    for (let j = colStart[c]; j < colStart[c + 1]; j++) {
      const l = floorIndexAt(spanH[j] / 1000, floorHeights), lay = layers[l];
      if (reached[j]) nReached[l]++;
      if (lay.pick[c] < 0 || rank(j) > rank(lay.pick[c])) lay.pick[c] = j; // ascending heights: lowest wins ties
    }
    for (let l = 0; l < L; l++) {
      if (nReached[l] > 1) layerConflicts++;
      const j = layers[l].pick[c];
      if (j < 0) continue;
      layers[l].height[c] = Math.max(-32767, Math.min(32767, spanH[j]));
      layers[l].flags[c] = FLAGS.FLOOR | (spanBlocked[j] ? FLAGS.BLOCKED : 0) | (reached[j] ? FLAGS.WALKABLE : 0);
    }
  }

  // Sweep results against the layer grids (the seed's layer must be the sweep's floor band, and the cell walkable there).
  const sweepOut = seeds.map((s) => {
    let reason = s.reason;
    if (!reason) {
      const c = s.iz * nx + s.ix, spanLayer = floorIndexAt(spanH[s.span] / 1000, floorHeights);
      if (spanLayer !== s.layer) reason = `floor band ${spanLayer}`;
      else if (layers[s.layer].pick[c] !== s.span) reason = 'not kept on layer';
    }
    return { i: s.i, layer: s.layer, ix: s.ix, iz: s.iz, ok: !reason, ...(reason ? { reason } : {}) };
  });

  // Serialize.
  const sections = [];
  const parts = [];
  let offset = 0;
  const add = (name, layer, type, arr) => {
    const buf = Buffer.from(arr.buffer, arr.byteOffset, arr.byteLength); // little-endian hosts only (asserted below)
    sections.push({ name, layer, type, offset, byteLength: buf.length });
    parts.push(buf);
    offset += buf.length;
    const pad = (4 - (offset % 4)) % 4;
    if (pad) { parts.push(Buffer.alloc(pad)); offset += pad; }
  };
  if (new Uint8Array(new Uint16Array([1]).buffer)[0] !== 1) throw new Error('big-endian host: not supported');
  for (let l = 0; l < L; l++) { add('height', l, 'int16', layers[l].height); add('flags', l, 'uint8', layers[l].flags); }
  const bin = Buffer.concat(parts);

  const count = (l, bit) => layers[l].flags.reduce((n, f) => n + ((f & bit) ? 1 : 0), 0);
  const stats = {
    spans: S, spansBlocked: spanBlocked.reduce((a, b) => a + b, 0), spansReached: reached.reduce((a, b) => a + b, 0),
    layerConflicts,
    perLayer: layers.map((_, l) => ({ floor: count(l, FLAGS.FLOOR), blocked: count(l, FLAGS.BLOCKED), walkable: count(l, FLAGS.WALKABLE) })),
    sweeps: sweepOut.length, sweepsWalkable: sweepOut.filter((s) => s.ok).length,
  };
  const header = {
    format: 'house-tour-walkmap', version: VERSION, stage: 'raw',
    frame: 'three.js Y-up metres; grid in XZ, cell index = iz*nx + ix, cell (ix,iz) starts at originMm + (ix,iz)*cellMm',
    cellMm, originMm: [x0, z0], nx, nz, layers: L, layerFloorY: floorHeights, noHeight: NO_HEIGHT, flags: FLAGS,
    params: { maxSlopeDeg: cfg.maxSlopeDeg, stepMm, clearMm, headMm, mergeMm, seedTolMm },
    sections, binBytes: bin.length, binSha256: crypto.createHash('sha256').update(bin).digest('hex'),
    stats, sweeps: sweepOut,
  };
  // One key per line; arrays of objects one element per line (readable diffs, still deterministic).
  const json = '{\n' + Object.entries(header).map(([k, v]) => `  ${JSON.stringify(k)}: ` + (Array.isArray(v) && typeof v[0] === 'object'
    ? '[\n' + v.map((e) => '    ' + JSON.stringify(e)).join(',\n') + '\n  ]' : JSON.stringify(v))).join(',\n') + '\n}\n';
  return { bin, json, header, layers: layers.map(({ height, flags }) => ({ height, flags })) };
}

/** Parse walkmap.json + walkmap.bin back into typed arrays: { header, get(name, layer) }. */
export function readWalkmap(json, bin) {
  const header = typeof json === 'string' ? JSON.parse(json) : json;
  const ab = bin.buffer.slice(bin.byteOffset, bin.byteOffset + bin.byteLength);
  const T = { int16: Int16Array, uint8: Uint8Array, uint16: Uint16Array, int32: Int32Array, float32: Float32Array };
  return {
    header,
    get(name, layer = 0) {
      const s = header.sections.find((x) => x.name === name && x.layer === layer);
      if (!s) return null;
      const A = T[s.type];
      return new A(ab, s.offset, s.byteLength / A.BYTES_PER_ELEMENT);
    },
  };
}

/** Review image per layer: walkable = grey by height (dark = 0.5 m below the floor, white = 1.5 m above), blocked = red, floor not reached = dark blue, stairs = cyan,
 *  no floor = black; sweeps = yellow (walkable) or magenta (not). Top view, +X right, +Z down, 2 px per cell. */
export async function writeReviewPngs(header, layers, dir) {
  const { default: sharp } = await import('sharp');
  fs.mkdirSync(dir, { recursive: true });
  const { nx, nz } = header, S = 2, files = [];
  for (let l = 0; l < layers.length; l++) {
    const img = Buffer.alloc(nx * nz * 3 * S * S);
    const put = (ix, iz, r, g, b) => {
      if (ix < 0 || iz < 0 || ix >= nx || iz >= nz) return;
      for (let dy = 0; dy < S; dy++) for (let dx = 0; dx < S; dx++) {
        const o = ((iz * S + dy) * nx * S + ix * S + dx) * 3;
        img[o] = r; img[o + 1] = g; img[o + 2] = b;
      }
    };
    const { height, flags } = layers[l];
    for (let iz = 0; iz < nz; iz++) for (let ix = 0; ix < nx; ix++) {
      const c = iz * nx + ix, f = flags[c];
      if (f & FLAGS.STAIRS) put(ix, iz, 0, 220, 230);
      else if (f & FLAGS.WALKABLE) { const v = 90 + Math.max(0, Math.min(165, Math.round((height[c] - header.layerFloorY[l] * 1000 + 500) / 12))); put(ix, iz, v, v, v); }
      else if (f & FLAGS.BLOCKED) put(ix, iz, 200, 30, 30);
      else if (f & FLAGS.FLOOR) put(ix, iz, 30, 40, 110);
    }
    for (const s of header.sweeps) {
      if (s.layer !== l) continue;
      for (let d = -1; d <= 1; d++) { put(s.ix + d, s.iz, ...(s.ok ? [255, 230, 0] : [255, 0, 255])); put(s.ix, s.iz + d, ...(s.ok ? [255, 230, 0] : [255, 0, 255])); }
    }
    const file = path.join(dir, `walkmap-L${l}.png`);
    await sharp(img, { raw: { width: nx * S, height: nz * S, channels: 3 } }).png().toFile(file);
    files.push(file);
  }
  return files;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const args = Object.fromEntries(process.argv.slice(2).reduce((a, x, i, v) => (x.startsWith('--') ? [...a, [x.slice(2), v[i + 1]]] : a), []));
  const outDir = path.resolve(here, args.out ?? DATA_DIR);
  const t0 = process.hrtime.bigint();
  const { bin, json, header, layers } = buildWalkmap();
  const ms = Number((process.hrtime.bigint() - t0) / 1000000n);
  fs.writeFileSync(path.join(outDir, 'walkmap.bin'), bin);
  fs.writeFileSync(path.join(outDir, 'walkmap.json'), json);
  const st = header.stats;
  console.log(`walkmap ${header.nx}×${header.nz}×${header.layers} @ ${header.cellMm} mm, ${bin.length} B, built in ${ms} ms`);
  console.log(`spans=${st.spans} blocked=${st.spansBlocked} reached=${st.spansReached} layerConflicts=${st.layerConflicts}`);
  st.perLayer.forEach((s, l) => console.log(`  L${l}: floor=${s.floor} blocked=${s.blocked} walkable=${s.walkable}`));
  console.log(`sweeps walkable ${st.sweepsWalkable}/${st.sweeps}`);
  for (const s of header.sweeps) if (!s.ok) console.log(`  sweep ${s.i} (L${s.layer}, cell ${s.ix},${s.iz}): ${s.reason}`);
  const files = await writeReviewPngs(header, layers, path.resolve(here, args.png ?? 'out'));
  console.log(`review: ${files.map((f) => path.relative(process.cwd(), f)).join(', ')}`);
}
