// Settings (P5.2): persisted user options + the automatic quality preset. DOM-free: storage and the device facts are
// injected, so the unit tests can feed fake user agents / GPU strings.
import { CONFIG } from './config.js';

const S = CONFIG.settings;
const PRESETS = Object.keys(CONFIG.projection.slots);
const clamp = (v, [lo, hi]) => Math.min(hi, Math.max(lo, v));
const defaultStorage = () => { try { return globalThis.localStorage; } catch { return null; } };

/** Merge `raw` over the defaults, dropping unknown keys and clamping every value into its range. */
export function sanitize(raw) {
  const out = { ...S.defaults };
  if (!raw || typeof raw !== 'object') return out;
  for (const k of Object.keys(S.range)) {
    const v = Number(raw[k]);
    if (raw[k] != null && raw[k] !== '' && Number.isFinite(v)) out[k] = clamp(v, S.range[k]);
  }
  const eh = Number(raw.eyeHeight);
  if (S.eyeHeights.includes(eh)) out.eyeHeight = eh;
  if (raw.quality === 'auto' || PRESETS.includes(raw.quality)) out.quality = raw.quality;
  return out;
}

/** Automatic preset from device facts: { touch, maxTouchPoints, deviceMemory, ua, gpu }. */
export function detectPreset({ touch = false, maxTouchPoints = 0, deviceMemory = null, ua = '', gpu = '' } = {}) {
  // iPadOS Safari sends a Macintosh UA, so a Mac with a multi-touch screen is an iPad. Check before the touch rule.
  const ipad = /iPad/.test(ua) || (/Macintosh/.test(ua) && maxTouchPoints > 1);
  if (ipad) return 'medium';
  if (touch) return 'low';
  if (deviceMemory != null && deviceMemory <= S.lowMemoryGB) return 'low';
  if (gpu && new RegExp(S.integratedGpuRe, 'i').test(gpu)) return 'medium';
  return 'high';
}

/** The unmasked WebGL renderer string ('' when the browser hides it). */
export function readGpu(gl) {
  try { const e = gl.getExtension('WEBGL_debug_renderer_info'); return e ? String(gl.getParameter(e.UNMASKED_RENDERER_WEBGL)) : ''; } catch { return ''; }
}

/** Device facts for detectPreset from the live browser (`gl` = a WebGL context, for the GPU string). */
export function deviceFacts(gl) {
  const n = globalThis.navigator ?? {};
  return {
    touch: !!globalThis.matchMedia?.('(pointer: coarse)').matches,
    maxTouchPoints: n.maxTouchPoints ?? 0,
    deviceMemory: n.deviceMemory ?? null,
    ua: n.userAgent ?? '',
    gpu: gl ? readGpu(gl) : '',
  };
}

/** ?quality= wins, then the saved choice, then the automatic preset. */
export function resolveQuality({ param, saved, detected }) {
  if (PRESETS.includes(param)) return param;
  return PRESETS.includes(saved) ? saved : detected;
}

export function createSettings({ storage = defaultStorage() } = {}) {
  let raw = null;
  try { raw = JSON.parse(storage?.getItem(S.storageKey) ?? 'null'); } catch { /* blocked or corrupt */ }
  let values = sanitize(raw);
  const listeners = new Set();
  return {
    get: () => values,
    set(patch) {
      values = sanitize({ ...values, ...patch });
      try { storage?.setItem(S.storageKey, JSON.stringify(values)); } catch { /* storage blocked */ }
      for (const f of listeners) f(values, patch);
    },
    reset() { this.set(S.defaults); },
    onChange(f) { listeners.add(f); return () => listeners.delete(f); },
  };
}
