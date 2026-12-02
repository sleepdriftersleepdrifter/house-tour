import { PNG } from 'pngjs';
import { ssim as ssimFn } from 'ssim.js';

const toQuery = (params = {}) =>
  Object.entries(params).map(([k, v]) => `${k}=${encodeURIComponent(v)}`).join('&');

/** Load the game with debug params, wait for __game.ready, return a PNG buffer of the page. */
export async function shot(page, params = {}, { path } = {}) {
  // mode=meshtex unless the test asks for another mode: the shot helper predates projection being the default.
  await page.goto('/?' + toQuery({ freeze: 1, mode: 'meshtex', ...params }));
  await page.evaluate(() => window.__game.ready);
  const buf = await page.screenshot({ path });
  return buf;
}

const decode = (b) => PNG.sync.read(b);

export function ssim(a, b) {
  const A = decode(a), B = decode(b);
  return ssimFn(
    { data: A.data, width: A.width, height: A.height },
    { data: B.data, width: B.width, height: B.height },
  ).mssim;
}

export function meanLuma(png) {
  const { data } = decode(png);
  let s = 0;
  for (let i = 0; i < data.length; i += 4) s += 0.2126 * data[i] + 0.7152 * data[i + 1] + 0.0722 * data[i + 2];
  return s / (data.length / 4) / 255;
}

export function nonBlackRatio(png, threshold = 20) {
  const { data } = decode(png);
  let n = 0;
  for (let i = 0; i < data.length; i += 4) if (data[i] + data[i + 1] + data[i + 2] > threshold) n++;
  return n / (data.length / 4);
}

/**
 * Multi-touch through CDP. points: [{id, x, y}] per phase.
 * phases: 'start' | 'move' | 'end' (end ignores points' coordinates but needs ids).
 */
export async function touch(page, phase, points) {
  const cdp = page.__cdp ??= await page.context().newCDPSession(page);
  const type = { start: 'touchStart', move: 'touchMove', end: 'touchEnd' }[phase];
  await cdp.send('Input.dispatchTouchEvent', {
    type,
    touchPoints: phase === 'end' ? [] : points.map((p) => ({ id: p.id ?? 0, x: p.x, y: p.y })),
  });
}

/** Synthetic deviceorientation event (use with ?gyro=fake). */
export async function gyro(page, { alpha = 0, beta = 0, gamma = 0 }, screenAngle = 0) {
  await page.evaluate(([a, b, g, s]) => {
    try { Object.defineProperty(screen.orientation, 'angle', { value: s, configurable: true }); } catch {}
    window.dispatchEvent(new DeviceOrientationEvent('deviceorientation', { alpha: a, beta: b, gamma: g, absolute: false }));
  }, [alpha, beta, gamma, screenAngle]);
}

// Collision engines the movement specs (P2.2–P2.4) run under (O4): the default from CONFIG.walk.engine, and each engine
// forced with ?walk=. O5 deletes the capsule body and this list.
export const WALK_ENGINES = ['capsule', 'walkmap'];
