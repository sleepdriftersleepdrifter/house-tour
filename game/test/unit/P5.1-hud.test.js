// P5.1: minimap geometry (slice, bounds, transform) and the device-dependent help text.
import { test, expect } from 'vitest';
import { sliceSegments, boundsOf, makeTransform, HELP_TEXT } from '../../src/ui/minimapGeom.js';
import { loadHouseGeometry } from './_house.js';

test('P5.1 slice of one triangle gives one segment at the plane', () => {
  const pos = new Float32Array([0, 0, 0, 2, 0, 0, 0, 2, 2]); // rises from y=0 to y=2
  const s = sliceSegments(pos, null, 1);
  expect(s.length).toBe(4);
  const pts = [[s[0], s[1]], [s[2], s[3]]].sort((a, b) => a[0] - b[0]);
  expect(pts[0][0]).toBeCloseTo(0); expect(pts[0][1]).toBeCloseTo(1);
  expect(pts[1][0]).toBeCloseTo(1); expect(pts[1][1]).toBeCloseTo(1);
  expect(sliceSegments(pos, null, 5).length).toBe(0);
});

test('P5.1 transform fits bounds inside the canvas, uniform scale', () => {
  const b = [-4, -10, 6, 10];
  const t = makeTransform(b, 100, 100, 5);
  for (const [x, z] of [[b[0], b[1]], [b[2], b[3]]]) {
    expect(t.x(x)).toBeGreaterThanOrEqual(5 - 1e-6); expect(t.x(x)).toBeLessThanOrEqual(95 + 1e-6);
    expect(t.y(z)).toBeGreaterThanOrEqual(5 - 1e-6); expect(t.y(z)).toBeLessThanOrEqual(95 + 1e-6);
  }
  expect(t.y(-10)).toBeLessThan(t.y(10)); // -Z is up
  expect(boundsOf([new Float32Array([1, 2, 3, 4])], [[9, 9]])).toEqual([1, 2, 9, 9]);
});

test('P5.1 help text depends on the device', () => {
  for (const w of ['WASD', 'Shift', 'R', 'Esc', 'Click to play']) expect(HELP_TEXT.desktop).toContain(w);
  expect(HELP_TEXT.touch).toMatch(/joystick/i);
  expect(HELP_TEXT.touch).toMatch(/drag to look/i);
  expect(HELP_TEXT.touch).not.toContain('WASD');
});

test('P5.1 real house slices to an outline on both floors', () => {
  const g = loadHouseGeometry();
  for (const y of [1.0, 3.92]) {
    const s = sliceSegments(g.attributes.position.array, g.index.array, y);
    expect(s.length / 4).toBeGreaterThan(500);
  }
});
