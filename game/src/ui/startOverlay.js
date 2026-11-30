// "Tap to start" overlay for touch devices. P2.5 hooks the gyro permission request onto onStart.
export function showStartOverlay(onStart, parent = document.body) {
  const el = document.createElement('div');
  el.id = 'start-overlay';
  el.textContent = 'Tap to start';
  el.style.cssText = 'position:fixed;inset:0;display:flex;align-items:center;justify-content:center;z-index:20;' +
    'background:rgba(0,0,0,.55);color:#fff;font:600 24px system-ui,sans-serif;touch-action:none;user-select:none;-webkit-user-select:none';
  el.addEventListener('pointerdown', async (e) => {
    e.preventDefault();
    el.remove();
    await onStart?.();
  }, { once: true });
  parent.appendChild(el);
  return el;
}
