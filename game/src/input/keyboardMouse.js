// Desktop input source: WASD + Shift, mouse look through pointer lock.
import { CONFIG } from '../config.js';

export function attachKeyboardMouse(mixer, canvas, { isDesktop = matchMedia('(pointer: fine)').matches, sens = () => 1 } = {}) {
  const keys = new Set();
  const sync = () => {
    const k = (c) => (keys.has(c) ? 1 : 0);
    mixer.move.set(k('KeyD') - k('KeyA'), k('KeyW') - k('KeyS'));
    mixer.run = keys.has('ShiftLeft') || keys.has('ShiftRight') ? 1 : 0;
  };
  const onDown = (e) => {
    if (e.target?.closest?.('[data-hud]')) return; // typing in / tabbing through the settings panel is not walking
    keys.add(e.code); sync();
    if (e.code === 'KeyR' && !e.repeat) mixer.requestRespawn();
  };
  const onUp = (e) => { keys.delete(e.code); sync(); };
  const onBlur = () => { keys.clear(); sync(); };
  const onMove = (e) => {
    if (document.pointerLockElement !== canvas) return;
    const s = CONFIG.input.mouseSensitivity * sens(); // sens() = the settings panel's multiplier (P5.2)
    mixer.addLook(-e.movementX * s, -e.movementY * s); // right → turn right (yaw−)
  };
  const onClick = () => { if (isDesktop && document.pointerLockElement !== canvas) canvas.requestPointerLock?.(); };

  addEventListener('keydown', onDown);
  addEventListener('keyup', onUp);
  addEventListener('blur', onBlur);
  document.addEventListener('mousemove', onMove);
  canvas.addEventListener('click', onClick);
  return () => {
    removeEventListener('keydown', onDown);
    removeEventListener('keyup', onUp);
    removeEventListener('blur', onBlur);
    document.removeEventListener('mousemove', onMove);
    canvas.removeEventListener('click', onClick);
  };
}
