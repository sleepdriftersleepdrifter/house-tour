// Minimap geometry (P5.1). Pure functions, no DOM. World = three.js Y-up metres; the map is north-up with -Z at the
// top (so yaw 0, which looks toward -Z, points up) and x to the right.

/** Segments where triangles cross the horizontal plane y = `planeY`: Float32Array [x1, z1, x2, z2, ...]. */
export function sliceSegments(positions, index, planeY) {
  const out = [];
  const n = index ? index.length : positions.length / 3;
  const at = (k) => (index ? index[k] : k) * 3;
  const pts = [0, 0, 0, 0];
  for (let t = 0; t < n; t += 3) {
    const a = at(t), b = at(t + 1), c = at(t + 2);
    const ya = positions[a + 1] - planeY, yb = positions[b + 1] - planeY, yc = positions[c + 1] - planeY;
    if ((ya > 0 && yb > 0 && yc > 0) || (ya < 0 && yb < 0 && yc < 0) || (ya === 0 && yb === 0 && yc === 0)) continue;
    let m = 0;
    const edge = (p, yp, q, yq) => {
      if ((yp > 0) === (yq > 0) && yp !== 0 && yq !== 0) return;
      if (yp === yq) return;
      const f = yp / (yp - yq);
      if (f < 0 || f > 1 || m > 3) return;
      pts[m++] = positions[p] + f * (positions[q] - positions[p]);
      pts[m++] = positions[p + 2] + f * (positions[q + 2] - positions[p + 2]);
    };
    edge(a, ya, b, yb); edge(b, yb, c, yc); edge(c, yc, a, ya);
    if (m >= 4 && (pts[0] !== pts[2] || pts[1] !== pts[3])) out.push(pts[0], pts[1], pts[2], pts[3]);
  }
  return new Float32Array(out);
}

/** Bounding box [minX, minZ, maxX, maxZ] of segment arrays (and optional extra [x, z] points). */
export function boundsOf(segmentArrays, extra = []) {
  let x0 = Infinity, z0 = Infinity, x1 = -Infinity, z1 = -Infinity;
  for (const s of segmentArrays) {
    for (let i = 0; i < s.length; i += 2) {
      if (s[i] < x0) x0 = s[i]; if (s[i] > x1) x1 = s[i];
      if (s[i + 1] < z0) z0 = s[i + 1]; if (s[i + 1] > z1) z1 = s[i + 1];
    }
  }
  for (const [x, z] of extra) { x0 = Math.min(x0, x); x1 = Math.max(x1, x); z0 = Math.min(z0, z); z1 = Math.max(z1, z); }
  return [x0, z0, x1, z1];
}

/** Uniform world -> pixel transform fitting `bounds` into a w x h canvas with `pad` px around it, centred. */
export function makeTransform(bounds, w, h, pad = 6) {
  const [x0, z0, x1, z1] = bounds;
  const scale = Math.min((w - 2 * pad) / Math.max(x1 - x0, 1e-6), (h - 2 * pad) / Math.max(z1 - z0, 1e-6));
  const ox = (w - scale * (x1 - x0)) / 2 - scale * x0;
  const oy = (h - scale * (z1 - z0)) / 2 - scale * z0;
  return { scale, x: (wx) => ox + scale * wx, y: (wz) => oy + scale * wz };
}

/** Help text per input type (P5.1). */
export const HELP_TEXT = {
  desktop: 'Click to play · WASD walk · Shift run · R respawn · Esc release mouse',
  touch: 'Joystick to walk · turn phone or drag to look',
};
