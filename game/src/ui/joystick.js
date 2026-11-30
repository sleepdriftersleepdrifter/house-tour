// On-screen joystick (DOM, touch devices only). Pure presentation + geometry; input/touch.js drives it.
import { CONFIG } from '../config.js';

export function createJoystick(parent = document.body) {
  const J = CONFIG.input.joystick;
  const base = document.createElement('div');
  base.id = 'joystick';
  base.style.cssText = `position:fixed;left:50%;transform:translateX(-50%);bottom:calc(${J.bottomPx}px + env(safe-area-inset-bottom));` +
    `width:${J.basePx}px;height:${J.basePx}px;border-radius:50%;background:rgba(255,255,255,.14);box-sizing:border-box;` +
    'border:2px solid rgba(255,255,255,.3);touch-action:none;user-select:none;-webkit-user-select:none;z-index:10;pointer-events:none';
  const knob = document.createElement('div');
  knob.style.cssText = `position:absolute;left:50%;top:50%;width:${J.knobPx}px;height:${J.knobPx}px;margin:${-J.knobPx / 2}px 0 0 ${-J.knobPx / 2}px;` +
    'border-radius:50%;background:rgba(255,255,255,.4);border:2px solid rgba(255,255,255,.55);box-sizing:border-box';
  base.appendChild(knob);
  parent.appendChild(base);
  return {
    el: base,
    setKnob(dx, dy) { knob.style.transform = `translate(${dx}px,${dy}px)`; },
    center() { const r = base.getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + r.height / 2 }; },
    remove() { base.remove(); },
  };
}
