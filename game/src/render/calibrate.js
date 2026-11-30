// P3.3 projection-convention search, run inside one page session (no reload per candidate).
// For each sweep × yaw: render meshtex once, then every candidate's projection into a small render target, read the
// pixels back and score by mean SSIM (luma, 8×8 windows, stride 4). Only uniforms change between candidates.
import * as THREE from 'three';
import { CANDIDATES } from './projectionMaterial.js';

const C1 = (0.01 * 255) ** 2, C2 = (0.03 * 255) ** 2, WIN = 8, STEP = 4;

// Luma, box-downsampled by `s` (scores layout, not the fine texture the baked mesh texture lacks).
function luma(px, w, h, s = 1) {
  const W = Math.floor(w / s), H = Math.floor(h / s);
  const out = new Float32Array(W * H);
  for (let y = 0; y < H * s; y++) for (let x = 0; x < W * s; x++) {
    const i = (y * w + x) * 4;
    out[Math.floor(y / s) * W + Math.floor(x / s)] += (0.2126 * px[i] + 0.7152 * px[i + 1] + 0.0722 * px[i + 2]) / (s * s);
  }
  return out;
}

// Coarse colour signature: mean RGB per cell of a gx × gy grid (layout + colour, no fine texture).
function grid(px, w, h, gx = 16, gy = 12) {
  const out = new Float64Array(gx * gy * 3), cw = w / gx, ch = h / gy;
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const c = (Math.floor(y / ch) * gx + Math.floor(x / cw)) * 3, i = (y * w + x) * 4;
    out[c] += px[i]; out[c + 1] += px[i + 1]; out[c + 2] += px[i + 2];
  }
  return out;
}
/** Pearson correlation of two vectors. */
export function corr(a, b) {
  const n = a.length; let ma = 0, mb = 0;
  for (let i = 0; i < n; i++) { ma += a[i]; mb += b[i]; }
  ma /= n; mb /= n;
  let ab = 0, aa = 0, bb = 0;
  for (let i = 0; i < n; i++) { const x = a[i] - ma, y = b[i] - mb; ab += x * y; aa += x * x; bb += y * y; }
  return ab / Math.sqrt(aa * bb + 1e-9);
}

export function ssim(a, b, w, h) {
  let sum = 0, n = 0;
  const k = WIN * WIN;
  for (let y = 0; y + WIN <= h; y += STEP) for (let x = 0; x + WIN <= w; x += STEP) {
    let ma = 0, mb = 0, va = 0, vb = 0, cov = 0;
    for (let j = 0; j < WIN; j++) for (let i = 0; i < WIN; i++) {
      const p = (y + j) * w + x + i, A = a[p], B = b[p];
      ma += A; mb += B; va += A * A; vb += B * B; cov += A * B;
    }
    ma /= k; mb /= k;
    va = va / k - ma * ma; vb = vb / k - mb * mb; cov = cov / k - ma * mb;
    sum += ((2 * ma * mb + C1) * (2 * cov + C2)) / ((ma * ma + mb * mb + C1) * (va + vb + C2));
    n++;
  }
  return sum / n;
}

const toBase64 = (u8) => { let s = ''; for (let i = 0; i < u8.length; i += 0x8000) s += String.fromCharCode(...u8.subarray(i, i + 0x8000)); return btoa(s); };

/**
 * ctx = { renderer, scene, camera, tiles, sweeps, proj (createProjectionMaterial()), setMeshtex(bool) }
 * opts = { sweepIndices, yaws, pitches, w, h, fov, res, scale (luma box-downsample before SSIM), only (candidate indices) }
 * Each candidate also gets `grid`: mean correlation of a coarse RGB grid (diagnostic; ranking is by SSIM).
 * Returns candidates sorted by mean SSIM, plus base64 RGBA (bottom-up rows) of meshtex and the winner for every view.
 */
export async function runCalibration(ctx, { sweepIndices, yaws, w = 320, h = 240, fov = 75, res = '1k', scale = 1, only = null, pitches = [0] }) {
  const cands = only ? only.map((k) => CANDIDATES[k]) : CANDIDATES;
  const sw = Math.floor(w / scale), sh = Math.floor(h / scale);
  const { renderer, scene, camera, tiles, sweeps, proj, setMeshtex } = ctx;
  const rt = new THREE.WebGLRenderTarget(w, h, { depthBuffer: true });
  rt.texture.colorSpace = THREE.SRGBColorSpace;
  const px = new Uint8Array(w * h * 4);
  const saved = { aspect: camera.aspect, fov: camera.fov, pos: camera.position.clone(), quat: camera.quaternion.clone() };
  camera.aspect = w / h; camera.fov = fov; camera.updateProjectionMatrix();

  const grab = () => {
    renderer.setRenderTarget(rt);
    renderer.render(scene, camera);
    renderer.readRenderTargetPixels(rt, 0, 0, w, h, px);
    renderer.setRenderTarget(null);
    return px;
  };
  // Views are grouped by sweep and the cube map is fetched per view (an LRU hit within a sweep), so only one sweep's
  // cube needs to fit the tile budget at a time (2k = 100 MB).
  const views = [];
  for (const si of sweepIndices) for (const pitch of pitches) for (const yaw of yaws) views.push({ si, yaw, pitch });
  const setView = async (v) => {
    const cube = await tiles.get(v.si, res);
    camera.position.fromArray(sweeps[v.si].pos);
    camera.rotation.set(((v.pitch ?? 0) * Math.PI) / 180, (v.yaw * Math.PI) / 180, 0, 'YXZ');
    camera.updateMatrixWorld();
    proj.setSweep(sweeps[v.si], cube);
  };

  const sums = new Float64Array(cands.length), gsums = new Float64Array(cands.length);
  const t0 = performance.now();
  for (const v of views) {
    await setView(v);
    setMeshtex(true);
    v.ref = luma(grab(), w, h, scale);
    v.gref = grid(px, w, h);
    v.refPx = toBase64(px);
    setMeshtex(false);
    cands.forEach((c, k) => { proj.setConvention(c); const g = grab(); sums[k] += ssim(v.ref, luma(g, w, h, scale), sw, sh); gsums[k] += corr(v.gref, grid(g, w, h)); });
  }
  const scored = cands.map((c, k) => ({ index: only ? only[k] : k, rot: c.rot, cubeRot: c.cubeRot, mirrorX: c.mirrorX, invertQuat: c.invertQuat, ssim: sums[k] / views.length, grid: gsums[k] / views.length }))
    .sort((a, b) => b.ssim - a.ssim);

  // Pixels of the winner for every view (for side-by-side PNGs).
  proj.setConvention(scored[0]);
  const out = [];
  for (const v of views) {
    await setView(v);
    out.push({ sweep: v.si, yaw: v.yaw, pitch: v.pitch, meshtex: v.refPx, projection: toBase64(grab()), ssim: ssim(v.ref, luma(px, w, h, scale), sw, sh) });
  }

  camera.aspect = saved.aspect; camera.fov = saved.fov; camera.updateProjectionMatrix();
  camera.position.copy(saved.pos); camera.quaternion.copy(saved.quat);
  rt.dispose();
  return { w, h, views: out, scored, ms: Math.round(performance.now() - t0) };
}
