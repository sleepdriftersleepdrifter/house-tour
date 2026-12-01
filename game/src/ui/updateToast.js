// "Update available" toast (P5.5): stays until the user taps Reload or dismisses it. Below the regular toast slot.
const btn = 'min-width:44px;min-height:36px;border:0;border-radius:8px;color:#fff;font:600 15px system-ui,sans-serif;pointer-events:auto;touch-action:manipulation';

export function showUpdateToast(onReload, parent = document.body) {
  const el = document.createElement('div');
  el.id = 'update-toast';
  el.setAttribute('role', 'status');
  el.style.cssText = 'position:fixed;left:0;right:0;margin:0 auto;width:max-content;z-index:30;max-width:min(90vw,420px);box-sizing:border-box;' +
    'top:calc(112px + env(safe-area-inset-top));display:flex;gap:10px;align-items:center;padding:10px 12px 10px 16px;' +
    'border-radius:10px;background:rgba(20,20,20,.92);color:#fff;font:500 15px system-ui,sans-serif;pointer-events:none';
  const msg = document.createElement('span');
  msg.textContent = 'Update available';
  const reload = document.createElement('button');
  reload.type = 'button'; reload.id = 'update-reload'; reload.dataset.hud = '1'; reload.textContent = 'Reload';
  reload.style.cssText = btn + ';background:#2b6cff;padding:0 14px';
  const later = document.createElement('button');
  later.type = 'button'; later.id = 'update-dismiss'; later.dataset.hud = '1'; later.textContent = '×'; later.setAttribute('aria-label', 'Later');
  later.style.cssText = btn + ';background:rgba(255,255,255,.18);font-size:20px';
  reload.addEventListener('click', () => { reload.disabled = true; reload.textContent = 'Updating…'; onReload(); });
  later.addEventListener('click', () => el.remove());
  el.append(msg, reload, later);
  parent.appendChild(el);
  return { el };
}
