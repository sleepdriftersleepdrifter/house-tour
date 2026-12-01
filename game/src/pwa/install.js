// Install UI (P5.5). Android / Chromium: `beforeinstallprompt` -> an "Install app" button in the settings panel.
// iOS Safari has no prompt: a one-time "Share -> Add to Home Screen" hint. Nothing is shown when already running installed.

/** True when launched from the home screen / app launcher (`navigator.standalone` is iOS's own flag). */
export const isInstalled = (win = window) =>
  win.navigator.standalone === true || win.matchMedia('(display-mode: standalone), (display-mode: fullscreen)').matches;

/** iOS or iPadOS (which claims to be a Mac) in a browser that can Add to Home Screen from the Share sheet: Safari. */
export function isIosSafari(ua, platform = '', touchPoints = 0) {
  const ios = /iPad|iPhone|iPod/.test(ua) || (platform === 'MacIntel' && touchPoints > 1);
  return ios && !/CriOS|FxiOS|EdgiOS|OPiOS|GSA\//.test(ua);
}

/** Android's installed PWA starts in a normal window; the start tap is the gesture that lets it go fullscreen. */
export function requestFullscreenIfInstalled(win = window) {
  const el = win.document.documentElement;
  if (!isInstalled(win) || win.document.fullscreenElement || !el.requestFullscreen) return;
  el.requestFullscreen({ navigationUI: 'hide' }).catch(() => {});
}

const store = (win, key, value) => {
  try {
    if (value === undefined) return win.localStorage.getItem(key);
    win.localStorage.setItem(key, value);
  } catch { return null; }
  return null;
};

/**
 * @param {object} o
 * @param {HTMLElement} o.panel  the settings panel; the Install button goes in it (hidden until the browser offers an install)
 * @param {(text:string, parent?:Node, opts?:{ms:number})=>{el:HTMLElement}} o.showToast
 * @param {{hintKey:string, hintMs:number}} o.config
 */
export function initInstall({ panel, showToast, config, win = window }) {
  if (isInstalled(win)) return { installed: true };
  const btn = win.document.createElement('button');
  btn.type = 'button'; btn.id = 'install-btn'; btn.dataset.hud = '1'; btn.hidden = true;
  btn.textContent = 'Install app';
  btn.style.cssText = 'width:100%;min-height:44px;margin-top:8px;border-radius:22px;box-sizing:border-box;border:2px solid rgba(255,255,255,.5);' +
    'background:rgba(20,20,20,.6);color:#fff;font:500 14px system-ui,sans-serif;touch-action:manipulation';
  panel.appendChild(btn);
  let offer = null;
  win.addEventListener('beforeinstallprompt', (e) => { e.preventDefault(); offer = e; btn.hidden = false; });
  win.addEventListener('appinstalled', () => { offer = null; btn.hidden = true; });
  btn.addEventListener('click', async () => {
    const e = offer;
    offer = null; btn.hidden = true; // an offer can be used once
    await e?.prompt();
  });
  let hint = null;
  const nav = win.navigator;
  if (isIosSafari(nav.userAgent, nav.platform, nav.maxTouchPoints) && !store(win, config.hintKey)) {
    store(win, config.hintKey, '1'); // one-time, whether or not it was read
    hint = showToast('To install: tap Share, then Add to Home Screen.', win.document.body, { ms: config.hintMs });
    hint.el.id = 'ios-hint';
  }
  return { installed: false, button: btn, hint };
}
