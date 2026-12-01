// Touch input source: bottom-centre joystick + drag-to-look, routed by touch id (Pointer Events).
import { CONFIG } from '../config.js';

export function attachTouch(mixer, canvas, joystick, { sens = () => 1 } = {}) {
  const J = CONFIG.input.joystick;
  const R = J.basePx / 2;
  let joyId = null, lookId = null, last = null;

  const setJoy = (x, y) => {
    const c = joystick.center();
    let dx = x - c.x, dy = y - c.y;
    const d = Math.hypot(dx, dy);
    const defl = Math.min(d / R, 1);
    if (d > R) { dx *= R / d; dy *= R / d; }
    joystick.setKnob(dx, dy);
    if (defl < J.deadZone) { mixer.move.set(0, 0); mixer.run = 0; return; }
    // Direction only: half deflection still walks at full walk speed; pushing to the rim runs.
    const m = Math.hypot(dx, dy);
    mixer.move.set(dx / m, -dy / m);
    mixer.run = defl >= J.runAt ? 1 : 0;
  };
  const releaseJoy = () => { joyId = null; joystick.setKnob(0, 0); mixer.move.set(0, 0); mixer.run = 0; };

  const onDown = (e) => {
    if (e.pointerType !== 'touch') return;
    if (e.target?.closest?.('[data-hud]')) return; // HUD buttons / toasts are not look or joystick touches
    const c = joystick.center();
    const inJoy = Math.hypot(e.clientX - c.x, e.clientY - c.y) <= R + J.hitPadPx;
    if (inJoy && joyId === null) { joyId = e.pointerId; setJoy(e.clientX, e.clientY); }
    else if (!inJoy && lookId === null) { lookId = e.pointerId; last = { x: e.clientX, y: e.clientY }; }
    else return;
    try { e.target.setPointerCapture?.(e.pointerId); } catch { /* synthetic pointers */ }
  };
  const onMove = (e) => {
    if (e.pointerId === joyId) setJoy(e.clientX, e.clientY);
    else if (e.pointerId === lookId) {
      const s = CONFIG.input.touchLookDegPerPx * sens() * Math.PI / 180;
      mixer.addLook(-(e.clientX - last.x) * s, -(e.clientY - last.y) * s);
      last = { x: e.clientX, y: e.clientY };
    }
  };
  const onUp = (e) => {
    if (e.pointerId === joyId) releaseJoy();
    else if (e.pointerId === lookId) lookId = null;
  };
  addEventListener('pointerdown', onDown);
  addEventListener('pointermove', onMove);
  addEventListener('pointerup', onUp);
  addEventListener('pointercancel', onUp);
  return () => {
    removeEventListener('pointerdown', onDown);
    removeEventListener('pointermove', onMove);
    removeEventListener('pointerup', onUp);
    removeEventListener('pointercancel', onUp);
  };
}
