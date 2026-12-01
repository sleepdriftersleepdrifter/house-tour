// Dismissible toast, top-centre (the bottom-centre joystick area stays clear).
import { CONFIG } from '../config.js';

export function showToast(text, parent = document.body, { ms = CONFIG.ui.toastMs } = {}) {
  const el = document.createElement('div');
  el.id = 'toast';
  el.setAttribute('role', 'status');
  el.style.cssText = // left/right 0 + auto margins: with left:50% a fixed shrink-to-fit box only gets half the viewport to wrap in.
    'position:fixed;left:0;right:0;margin:0 auto;width:max-content;z-index:30;max-width:min(90vw,420px);box-sizing:border-box;' +
    'top:calc(56px + env(safe-area-inset-top));display:flex;gap:10px;align-items:center;padding:10px 12px 10px 16px;' +
    'border-radius:10px;background:rgba(20,20,20,.88);color:#fff;font:500 15px system-ui,sans-serif;' +
    'pointer-events:none'; // click-through: a touch on the text still starts a look-drag; only the × is interactive
  const msg = document.createElement('span');
  msg.textContent = text;
  const x = document.createElement('button');
  x.type = 'button';
  x.dataset.hud = '1';
  x.textContent = '×';
  x.setAttribute('aria-label', 'Dismiss');
  x.style.cssText = 'min-width:32px;min-height:32px;border:0;border-radius:8px;background:rgba(255,255,255,.18);color:#fff;font:600 20px/1 system-ui,sans-serif;pointer-events:auto;touch-action:manipulation';
  const timer = setTimeout(() => close(), ms);
  function close() { clearTimeout(timer); el.remove(); }
  x.addEventListener('click', close);
  el.append(msg, x);
  parent.appendChild(el);
  return { el, close };
}
