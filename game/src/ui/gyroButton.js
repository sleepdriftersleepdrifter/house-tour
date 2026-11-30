// Gyro on/off toggle, top-right HUD corner. Greyed out (disabled) when no motion data is available.
export function createGyroButton(onToggle, parent = document.body) {
  const el = document.createElement('button');
  el.id = 'gyro-toggle';
  el.type = 'button';
  el.dataset.hud = '1';
  el.style.cssText = 'position:fixed;z-index:15;min-width:44px;min-height:44px;padding:0 14px;border-radius:22px;box-sizing:border-box;' +
    'top:calc(8px + env(safe-area-inset-top));right:calc(8px + env(safe-area-inset-right));border:2px solid rgba(255,255,255,.5);' +
    'background:rgba(20,20,20,.6);color:#fff;font:600 14px system-ui,sans-serif;touch-action:manipulation;' +
    'user-select:none;-webkit-user-select:none';
  el.addEventListener('click', () => { if (!el.disabled) onToggle(); });
  parent.appendChild(el);
  const set = ({ available, active }) => {
    el.disabled = !available;
    el.setAttribute('aria-pressed', String(active));
    el.textContent = !available ? '🧭 Gyro n/a' : `🧭 Gyro ${active ? 'on' : 'off'}`;
    el.style.opacity = available ? '1' : '0.45';
    el.style.background = active ? 'rgba(46,160,90,.75)' : 'rgba(20,20,20,.6)';
  };
  set({ available: false, active: false });
  return { el, set };
}
