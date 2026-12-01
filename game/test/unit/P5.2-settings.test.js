// P5.2: settings round-trip and automatic preset detection.
import { test, expect } from 'vitest';
import { createSettings, sanitize, detectPreset, resolveQuality } from '../../src/settings.js';
import { CONFIG } from '../../src/config.js';

const memStorage = (init = {}) => {
  const m = { ...init };
  return { getItem: (k) => (k in m ? m[k] : null), setItem: (k, v) => { m[k] = String(v); }, raw: m };
};
const key = CONFIG.settings.storageKey;

test('P5.2 settings round-trip through storage', () => {
  const st = memStorage();
  const a = createSettings({ storage: st });
  expect(a.get()).toEqual(CONFIG.settings.defaults);
  a.set({ fov: 90, eyeHeight: 1.6, mouseSens: 2, quality: 'medium', gyroSmoothing: 0.5, touchSens: 1.5 });
  const b = createSettings({ storage: st });
  expect(b.get()).toEqual({ fov: 90, eyeHeight: 1.6, mouseSens: 2, quality: 'medium', gyroSmoothing: 0.5, touchSens: 1.5 });
  b.reset();
  expect(createSettings({ storage: st }).get()).toEqual(CONFIG.settings.defaults);
});

test('P5.2 values are clamped, unknown keys dropped, bad input falls back to defaults', () => {
  const D = CONFIG.settings.defaults;
  expect(sanitize({ fov: 20 }).fov).toBe(60);
  expect(sanitize({ fov: 500 }).fov).toBe(100);
  expect(sanitize({ eyeHeight: 2 }).eyeHeight).toBe(D.eyeHeight);
  expect(sanitize({ quality: 'ultra' }).quality).toBe('auto');
  expect(sanitize({ fov: 'abc', bogus: 1 })).toEqual(D);
  expect(createSettings({ storage: memStorage({ [key]: '{not json' }) }).get()).toEqual(D);
  expect(createSettings({ storage: null }).get()).toEqual(D);
});

test('P5.2 blocked storage never throws', () => {
  const bad = { getItem() { throw new Error('denied'); }, setItem() { throw new Error('denied'); } };
  const s = createSettings({ storage: bad });
  expect(() => s.set({ fov: 80 })).not.toThrow();
  expect(s.get().fov).toBe(80);
});

test('P5.2 onChange fires with the new values and the patch', () => {
  const s = createSettings({ storage: memStorage() });
  const seen = [];
  const off = s.onChange((v, p) => seen.push([v.fov, p]));
  s.set({ fov: 75 }); off(); s.set({ fov: 80 });
  expect(seen).toEqual([[75, { fov: 75 }]]);
});

const UA = {
  pixel: 'Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 Chrome/126 Mobile Safari/537.36',
  iphone: 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_5 like Mac OS X) AppleWebKit/605.1.15 Version/17.5 Mobile/15E148 Safari/604.1',
  ipad: 'Mozilla/5.0 (iPad; CPU OS 17_5 like Mac OS X) AppleWebKit/605.1.15 Version/17.5 Mobile/15E148 Safari/604.1',
  ipadMac: 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 Version/17.5 Safari/605.1.15',
  mac: 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 Version/17.5 Safari/605.1.15',
  win: 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/126 Safari/537.36',
};
const table = [
  ['Android phone', { touch: true, maxTouchPoints: 5, deviceMemory: 8, ua: UA.pixel, gpu: 'Adreno (TM) 740' }, 'low'],
  ['iPhone', { touch: true, maxTouchPoints: 5, ua: UA.iphone, gpu: 'Apple GPU' }, 'low'],
  ['iPad (iPad UA)', { touch: true, maxTouchPoints: 5, ua: UA.ipad, gpu: 'Apple GPU' }, 'medium'],
  ['iPad (desktop-class Macintosh UA, multi-touch)', { touch: true, maxTouchPoints: 5, ua: UA.ipadMac, gpu: 'Apple GPU' }, 'medium'],
  ['Mac with a mouse', { touch: false, maxTouchPoints: 0, ua: UA.mac, gpu: 'Apple GPU' }, 'high'],
  ['desktop, 4 GB reported', { deviceMemory: 4, ua: UA.win, gpu: 'NVIDIA GeForce RTX 4070' }, 'low'],
  ['desktop, 2 GB reported', { deviceMemory: 2, ua: UA.win, gpu: 'NVIDIA GeForce RTX 4070' }, 'low'],
  ['laptop, Intel UHD', { deviceMemory: 8, ua: UA.win, gpu: 'ANGLE (Intel, Intel(R) UHD Graphics 620 Direct3D11 vs_5_0 ps_5_0, D3D11)' }, 'medium'],
  ['laptop, Intel Iris Xe', { deviceMemory: 8, ua: UA.win, gpu: 'ANGLE (Intel, Intel(R) Iris(R) Xe Graphics)' }, 'medium'],
  ['AMD integrated', { deviceMemory: 8, ua: UA.win, gpu: 'ANGLE (AMD, AMD Radeon(TM) Graphics Direct3D11)' }, 'medium'],
  ['desktop NVIDIA', { deviceMemory: 8, ua: UA.win, gpu: 'ANGLE (NVIDIA, NVIDIA GeForce RTX 4070 Direct3D11)' }, 'high'],
  ['desktop AMD discrete', { deviceMemory: 8, ua: UA.win, gpu: 'ANGLE (AMD, AMD Radeon RX 7800 XT Direct3D11)' }, 'high'],
  ['GPU string hidden', { deviceMemory: 8, ua: UA.win, gpu: '' }, 'high'],
  ['memory unknown (Firefox / Safari)', { deviceMemory: null, ua: UA.win, gpu: 'NVIDIA GeForce GTX 1060' }, 'high'],
  ['software GL (CI, VMs)', { deviceMemory: 8, ua: UA.win, gpu: 'ANGLE (Google, Vulkan 1.3.0 (SwiftShader Device (Subzero)), SwiftShader driver)' }, 'high'],
];
test.each(table)('P5.2 preset detection: %s', (_name, facts, want) => {
  expect(detectPreset(facts)).toBe(want);
});

test('P5.2 detectPreset with no facts is High', () => { expect(detectPreset()).toBe('high'); });

test('P5.2 ?quality= beats the saved choice, which beats detection', () => {
  expect(resolveQuality({ param: 'low', saved: 'high', detected: 'medium' })).toBe('low');
  expect(resolveQuality({ param: 'bogus', saved: 'medium', detected: 'low' })).toBe('medium');
  expect(resolveQuality({ param: null, saved: 'auto', detected: 'low' })).toBe('low');
  expect(resolveQuality({ saved: undefined, detected: 'high' })).toBe('high');
});

test('P5.2 every preset has a budget, slot count, depth size, max resolution and mesh texture', () => {
  for (const p of ['low', 'medium', 'high']) {
    expect(CONFIG.tiles.budgetMBByPreset[p]).toBeGreaterThan(0);
    expect(CONFIG.projection.slots[p]).toBeGreaterThan(0);
    expect(CONFIG.depth.size[p]).toBeGreaterThan(0);
    expect(CONFIG.tiles.maxRes[p]).toBeTruthy();
    expect(p in CONFIG.meshTexture).toBe(true);
  }
});
