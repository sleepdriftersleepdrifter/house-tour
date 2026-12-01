// HUD (P5.1): minimap (floor-sliced mesh outline + sweep dots + player arrow), floor indicator, device-aware help.
// Top-left column. On touch devices the minimap and help collapse behind small buttons; nothing sits bottom-centre.
import { CONFIG } from '../config.js';
import { floorIndexAt } from '../player/collision.js';
import { sliceSegments, boundsOf, makeTransform, HELP_TEXT } from './minimapGeom.js';

const PANEL = 'background:rgba(20,20,20,.6);color:#fff;font:600 13px system-ui,sans-serif;border-radius:10px;box-sizing:border-box';
const BTN = 'min-width:44px;min-height:44px;padding:0 12px;border:2px solid rgba(255,255,255,.5);border-radius:22px;touch-action:manipulation;' +
  'user-select:none;-webkit-user-select:none;cursor:pointer;' + PANEL;

/**
 * @param geometry world-space BufferGeometry of the house (collision geometry)
 * @param spawns   spawns.json sweeps ({ i, pos, floor })
 * @param touch    true on touch devices
 */
export function createHUD({ geometry, spawns, touch, parent = document.body }) {
  const H = CONFIG.hud;
  const heights = CONFIG.player.floorHeights;
  const pos = geometry.attributes.position.array;
  const idx = geometry.index?.array ?? null;
  const layers = heights.map((h) => sliceSegments(pos, idx, h + H.sliceAboveFloorM));
  const tf = makeTransform(boundsOf(layers, spawns.map((s) => [s.pos[0], s.pos[2]])), H.sizePx, H.sizePx, 8);
  const dotsByFloor = heights.map((_, f) => spawns.filter((s) => floorIndexAt(s.floor[1]) === f));

  // Static layer per floor, drawn once.
  const base = layers.map((segs, f) => {
    const c = document.createElement('canvas');
    c.width = c.height = H.sizePx;
    const g = c.getContext('2d');
    g.strokeStyle = 'rgba(255,255,255,.75)'; g.lineWidth = 1; g.beginPath();
    for (let i = 0; i < segs.length; i += 4) { g.moveTo(tf.x(segs[i]), tf.y(segs[i + 1])); g.lineTo(tf.x(segs[i + 2]), tf.y(segs[i + 3])); }
    g.stroke();
    g.fillStyle = 'rgba(120,200,255,.8)';
    for (const s of dotsByFloor[f]) { g.beginPath(); g.arc(tf.x(s.pos[0]), tf.y(s.pos[2]), 1.8, 0, 7); g.fill(); }
    return c;
  });

  const root = document.createElement('div');
  root.id = 'hud-root';
  root.style.cssText = 'position:fixed;z-index:15;top:calc(8px + env(safe-area-inset-top));left:calc(8px + env(safe-area-inset-left));' +
    'display:flex;flex-direction:column;align-items:flex-start;gap:6px;pointer-events:none;max-width:220px';
  const row = document.createElement('div');
  row.style.cssText = 'display:flex;gap:6px;align-items:center';
  const floorEl = document.createElement('div');
  floorEl.id = 'hud-floor';
  floorEl.style.cssText = `${PANEL};padding:6px 12px;min-height:30px;display:flex;align-items:center`;
  const canvas = document.createElement('canvas');
  canvas.id = 'hud-minimap';
  canvas.width = canvas.height = H.sizePx;
  canvas.style.cssText = `width:${H.sizePx}px;height:${H.sizePx}px;${PANEL};background:rgba(20,20,20,.55)`;
  const helpEl = document.createElement('div');
  helpEl.id = 'hud-help';
  helpEl.textContent = touch ? HELP_TEXT.touch : HELP_TEXT.desktop;
  helpEl.style.cssText = `${PANEL};padding:8px 12px;font-weight:500;line-height:1.35`;

  let mapOpen = !touch, helpOpen = true;
  const apply = () => {
    canvas.style.display = mapOpen ? 'block' : 'none';
    helpEl.style.display = helpOpen ? 'block' : 'none';
  };
  const mk = (id, text, label, onClick) => {
    const b = document.createElement('button');
    b.id = id; b.type = 'button'; b.dataset.hud = '1'; b.textContent = text; b.setAttribute('aria-label', label);
    b.style.cssText = BTN + ';pointer-events:auto';
    b.addEventListener('click', onClick);
    return b;
  };
  if (touch) {
    const mapBtn = mk('hud-map-btn', '🗺', 'Toggle minimap', () => { mapOpen = !mapOpen; mapBtn.setAttribute('aria-pressed', String(mapOpen)); apply(); redraw(); });
    mapBtn.setAttribute('aria-pressed', 'false');
    const helpBtn = mk('hud-help-btn', '?', 'Toggle help', () => { helpOpen = !helpOpen; apply(); });
    row.append(mapBtn, floorEl, helpBtn);
  } else {
    row.append(floorEl);
    // Desktop help stays in the corner column; fades out after a while so it doesn't clutter the view.
    setTimeout(() => { helpOpen = false; apply(); }, H.helpDesktopMs);
  }
  root.append(row, canvas, helpEl);
  parent.appendChild(root);
  apply();

  let last = { x: NaN, z: NaN, yaw: NaN, floor: -1 };
  const arrow = { x: 0, y: 0, yaw: 0 };
  const ctx = canvas.getContext('2d');
  let shownFloor = -1;
  function redraw() {
    const { x, z, yaw, floor } = last;
    if (floor !== shownFloor) { shownFloor = floor; floorEl.textContent = `Floor ${floor + 1}`; }
    if (!mapOpen || !Number.isFinite(x)) return;
    ctx.clearRect(0, 0, H.sizePx, H.sizePx);
    ctx.drawImage(base[floor], 0, 0);
    arrow.x = tf.x(x); arrow.y = tf.y(z); arrow.yaw = yaw;
    ctx.save();
    ctx.translate(arrow.x, arrow.y);
    ctx.rotate(-yaw * Math.PI / 180); // yaw > 0 turns left (counter-clockwise); map up = -Z
    ctx.fillStyle = H.arrowColor; ctx.strokeStyle = '#000'; ctx.lineWidth = 1;
    ctx.beginPath(); ctx.moveTo(0, -6); ctx.lineTo(4.5, 5); ctx.lineTo(0, 2.5); ctx.lineTo(-4.5, 5); ctx.closePath();
    ctx.fill(); ctx.stroke();
    ctx.restore();
  }
  redraw();

  return {
    root, canvas, floorEl, helpEl,
    /** Call every frame with the eye position and yaw (deg); redraws only when something changed. */
    update(p, yawDeg) {
      const floor = floorIndexAt(p[1] - CONFIG.camera.eyeHeight);
      if (Math.abs(p[0] - last.x) < 0.02 && Math.abs(p[2] - last.z) < 0.02 && Math.abs(yawDeg - last.yaw) < 0.5 && floor === last.floor) return;
      last = { x: p[0], z: p[2], yaw: yawDeg, floor };
      redraw();
    },
    state: () => ({ floor: last.floor, mapOpen, helpOpen, arrow: { ...arrow }, canvasSize: H.sizePx, segments: layers.map((l) => l.length / 4) }),
  };
}
