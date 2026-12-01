// Settings panel (P5.2): a gear button (top-left; the gyro button owns top-right) opening a small dialog of sliders.
// Everything is a [data-hud] element, so touches on it are neither look-drags nor joystick presses.
import { CONFIG } from '../config.js';

const btnCss = 'min-width:44px;min-height:44px;border-radius:22px;box-sizing:border-box;border:2px solid rgba(255,255,255,.5);' +
  'background:rgba(20,20,20,.6);color:#fff;font:600 14px system-ui,sans-serif;touch-action:manipulation;user-select:none;-webkit-user-select:none';

/**
 * @param {object} o
 * @param {{get:()=>object,set:(p:object)=>void,reset:()=>void}} o.settings
 * @param {boolean} o.touch      show the touch-look and gyro rows
 * @param {string} o.quality     the preset in use this session (quality changes need a reload)
 * @param {() => object|null} [o.getGyro]  gyro controller (state/setPref), for the on/off checkbox
 */
export function createSettingsPanel({ settings, touch = false, quality, getGyro = () => null, parent = document.body }) {
  const R = CONFIG.settings.range;
  const gear = document.createElement('button');
  gear.id = 'settings-toggle'; gear.type = 'button'; gear.dataset.hud = '1';
  gear.textContent = '⚙'; gear.setAttribute('aria-label', 'Settings'); gear.setAttribute('aria-expanded', 'false');
  gear.style.cssText = btnCss + ';position:fixed;z-index:15;font-size:20px;top:calc(8px + env(safe-area-inset-top));left:calc(8px + env(safe-area-inset-left))';

  const panel = document.createElement('div');
  panel.id = 'settings-panel'; panel.dataset.hud = '1'; panel.setAttribute('role', 'dialog'); panel.setAttribute('aria-label', 'Settings');
  panel.hidden = true;
  panel.style.cssText = 'position:fixed;z-index:20;box-sizing:border-box;width:min(320px,calc(100vw - 16px));' +
    'top:calc(60px + env(safe-area-inset-top));left:calc(8px + env(safe-area-inset-left));max-height:calc(100vh - 80px);overflow:auto;' +
    'padding:12px 14px;border-radius:12px;background:rgba(20,20,20,.92);color:#fff;font:500 14px system-ui,sans-serif;touch-action:pan-y';

  const rows = [];
  const row = (label, control, show = true) => {
    const l = document.createElement('label');
    l.style.cssText = 'display:flex;justify-content:space-between;align-items:center;gap:10px;margin:8px 0;min-height:32px';
    const t = document.createElement('span'); t.textContent = label;
    l.append(t, control);
    if (show) panel.appendChild(l);
    return l;
  };
  const slider = (key, label, step, fmt = (v) => v.toFixed(2), show = true) => {
    const input = document.createElement('input');
    input.type = 'range'; input.id = `set-${key}`; input.min = R[key][0]; input.max = R[key][1]; input.step = step;
    input.style.cssText = 'width:140px;touch-action:manipulation';
    const out = document.createElement('output'); out.style.cssText = 'min-width:40px;text-align:right';
    const wrap = document.createElement('span'); wrap.style.cssText = 'display:flex;gap:8px;align-items:center'; wrap.append(input, out);
    input.addEventListener('input', () => settings.set({ [key]: Number(input.value) }));
    row(label, wrap, show);
    rows.push(() => { input.value = settings.get()[key]; out.textContent = fmt(settings.get()[key]); });
  };
  const select = (key, label, options) => {
    const el = document.createElement('select'); el.id = `set-${key}`;
    el.style.cssText = 'min-height:32px;font:inherit';
    for (const [v, t] of options) el.add(new Option(t, v));
    el.addEventListener('change', () => settings.set({ [key]: key === 'eyeHeight' ? Number(el.value) : el.value }));
    row(label, el);
    rows.push(() => { el.value = String(settings.get()[key]); });
    return el;
  };

  slider('mouseSens', 'Mouse look', 0.05, (v) => `${v.toFixed(2)}×`, !touch);
  slider('touchSens', 'Touch look', 0.05, (v) => `${v.toFixed(2)}×`, touch);
  slider('fov', 'Field of view', 1, (v) => `${Math.round(v)}°`);
  select('eyeHeight', 'Eye height', CONFIG.settings.eyeHeights.map((h) => [String(h), `${h.toFixed(2)} m`]));
  if (touch) {
    const cb = document.createElement('input'); cb.type = 'checkbox'; cb.id = 'set-gyro';
    cb.addEventListener('change', () => getGyro()?.setPref(cb.checked));
    row('Gyro look', cb);
    rows.push(() => { const g = getGyro(); cb.checked = g ? g.state().pref : true; cb.disabled = !g; });
    slider('gyroSmoothing', 'Gyro smoothing', 0.05, (v) => `${Math.round((1 - v) * 100)}%`);
  }
  select('quality', 'Quality', [['auto', `Auto (${quality})`], ['low', 'Low'], ['medium', 'Medium'], ['high', 'High']]);
  const note = document.createElement('div');
  note.style.cssText = 'font-size:12px;opacity:.75;margin:-4px 0 8px';
  note.textContent = 'Changing quality reloads the page.';
  panel.appendChild(note);
  const reset = document.createElement('button');
  reset.type = 'button'; reset.id = 'set-reset'; reset.textContent = 'Reset to defaults'; reset.style.cssText = btnCss + ';width:100%;font-weight:500';
  reset.addEventListener('click', () => settings.reset());
  panel.appendChild(reset);

  const refresh = () => { for (const f of rows) f(); };
  settings.onChange(refresh);
  const open = (on) => { panel.hidden = !on; gear.setAttribute('aria-expanded', String(on)); if (on) refresh(); };
  gear.addEventListener('click', () => open(panel.hidden));
  addEventListener('keydown', (e) => { if (e.code === 'Escape' && !panel.hidden) open(false); });
  refresh();
  parent.append(gear, panel);
  return { gear, panel, open, refresh };
}
