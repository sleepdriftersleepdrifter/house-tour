// P3.3 step 1: find how the 512 px tiles assemble into a face, by search (Node + sharp, no GPU).
// For 5 well-spread sweeps, every 2k face is assembled under the 8 options (x/y vs y/x × flip x × flip y) and scored by
// the mean colour discontinuity across the internal tile seams. The winner goes to game/public/data/calibration.json
// as `tileOrder`, together with the sweeps used and Matterport's face -> GL cube face map (showcase.js ~72589).
// The `projection` section of calibration.json is written by the P3.3 e2e search and is kept as is.
// Usage: node tools/calibrate-tiles.mjs
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import sharp from 'sharp';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const TILES = path.join(root, 'cdn-1.matterport.com/models/709b8dd7998744d1aff8be33291d4854/assets/~/tiles');
const OUT = path.join(root, 'game/public/data/calibration.json');
const N = 4, T = 512; // 2k face = 4 × 4 tiles

// Matterport tile face -> GL cube face index (0 +X, 1 -X, 2 +Y, 3 -Y, 4 +Z, 5 -Z), from mapFaceToCubemapFace in showcase.js.
const FACE_MAP = [2, 4, 0, 5, 1, 3];

/** Farthest-point sampling over the candidate sweep positions (array indices), seeded with the first: deterministic, well spread. */
export function spreadSweeps(sweeps, k, candidates = sweeps.map((_, j) => j)) {
  const picked = [candidates[0]];
  const d = sweeps.map((s) => Infinity);
  while (picked.length < k) {
    const last = sweeps[picked.at(-1)].pos;
    let best = -1;
    for (const j of candidates) {
      const s = sweeps[j];
      d[j] = Math.min(d[j], Math.hypot(s.pos[0] - last[0], s.pos[1] - last[1], s.pos[2] - last[2]));
      if (best < 0 || d[j] > d[best]) best = j;
    }
    picked.push(best);
  }
  return picked;
}

/** The 8 options. Tile file (x, y) goes to column/row (col, row) of the face. */
export const TILE_ORDERS = [];
for (const swap of [false, true]) for (const flipX of [false, true]) for (const flipY of [false, true]) TILE_ORDERS.push({ swap, flipX, flipY });
export function place({ swap, flipX, flipY }, x, y, n = N) {
  let col = swap ? y : x, row = swap ? x : y;
  if (flipX) col = n - 1 - col;
  if (flipY) row = n - 1 - row;
  return [col, row];
}

// Edge pixels (RGB) of one tile: left/right columns and top/bottom rows.
async function edges(file) {
  const { data } = await sharp(file).removeAlpha().raw().toBuffer({ resolveWithObject: true });
  const px = (x, y) => (y * T + x) * 3;
  const col = (x) => { const a = new Uint8Array(T * 3); for (let y = 0; y < T; y++) a.set(data.subarray(px(x, y), px(x, y) + 3), y * 3); return a; };
  return { left: col(0), right: col(T - 1), top: data.slice(px(0, 0), px(0, 0) + T * 3), bottom: data.slice(px(0, T - 1), px(0, T - 1) + T * 3) };
}
const meanAbs = (a, b) => { let s = 0; for (let i = 0; i < a.length; i++) s += Math.abs(a[i] - b[i]); return s / a.length; };

async function main() {
  const { sweeps } = JSON.parse(fs.readFileSync(path.join(root, 'game/public/data/sweeps.json'), 'utf8'));
  // Only sweeps whose tiles CI checks out (tools/ci-sweeps.txt), so the e2e search can run there too.
  // Lines after the '# e2e-only' marker were added for later e2e tests and must not change this tool's output.
  const ci = fs.readFileSync(path.join(root, 'tools/ci-sweeps.txt'), 'utf8').split('# e2e-only')[0].split('\n').filter((l) => l && !l.startsWith('#'));
  const picked = spreadSweeps(sweeps, 5, sweeps.flatMap((s, j) => (ci.includes(s.tileDir) ? [j] : [])));
  const err = TILE_ORDERS.map(() => 0);
  let seams = 0;
  for (const si of picked) {
    for (let f = 0; f < 6; f++) {
      const grid = []; // grid[x][y] = edges of tile file (x, y)
      for (let x = 0; x < N; x++) { grid[x] = []; for (let y = 0; y < N; y++) grid[x][y] = await edges(path.join(TILES, sweeps[si].tileDir, `2k_face${f}_${x}_${y}.jpg`)); }
      TILE_ORDERS.forEach((o, k) => {
        const at = []; // at[col][row] = tile edges
        for (let x = 0; x < N; x++) for (let y = 0; y < N; y++) { const [c, r] = place(o, x, y); (at[c] ??= [])[r] = grid[x][y]; }
        for (let c = 0; c < N; c++) for (let r = 0; r < N; r++) {
          if (c + 1 < N) err[k] += meanAbs(at[c][r].right, at[c + 1][r].left);
          if (r + 1 < N) err[k] += meanAbs(at[c][r].bottom, at[c][r + 1].top);
        }
      });
      seams += 2 * N * (N - 1);
    }
  }
  const scored = TILE_ORDERS.map((o, k) => ({ ...o, seamError: Math.round((err[k] / seams) * 1000) / 1000 }))
    .sort((a, b) => a.seamError - b.seamError);
  const [win, runner] = scored;
  for (const s of scored) console.log(`swap ${+s.swap} flipX ${+s.flipX} flipY ${+s.flipY}: seam error ${s.seamError}`);
  const ratio = Math.round((win.seamError / runner.seamError) * 1000) / 1000;
  console.log(`winner/runner-up = ${ratio} (need <= 0.5)`);

  const prev = fs.existsSync(OUT) ? JSON.parse(fs.readFileSync(OUT, 'utf8')) : {};
  const out = {
    version: 1,
    sweepIndices: picked, // positions in sweeps.json `sweeps` (what the tile loader takes)
    faceMap: FACE_MAP,
    tileOrder: { swap: win.swap, flipX: win.flipX, flipY: win.flipY, seamError: win.seamError, runnerUpSeamError: runner.seamError, ratio },
    ...(prev.projection ? { projection: prev.projection } : {}),
  };
  fs.writeFileSync(OUT, JSON.stringify(out, null, 2) + '\n');
  console.log(`wrote ${path.relative(root, OUT)}`);
  if (ratio > 0.5) process.exit(1);
}

if (process.argv[1] === fileURLToPath(import.meta.url)) await main();
