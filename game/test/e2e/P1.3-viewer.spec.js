// P1.3: textured mesh viewer. Sweep poses come from the archive via tools/lib/coords.mjs (never Z-up at runtime).
import { test, expect } from '@playwright/test';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { mpToThreePos } from '../../../tools/lib/coords.mjs';
import { shot, nonBlackRatio } from './helpers.js';
import thresholds from '../thresholds.json' with { type: 'json' };

const T = thresholds['P1.3'];
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../..');
const raw = JSON.parse(fs.readFileSync(path.join(root, 'my.matterport.com/api/v2/models/BGMifUnvLxQ/sweeps'), 'utf8'));
const sweeps = raw.filter((s) => s.alignment_type === 'aligned')
  .map((s) => mpToThreePos([s.position.x, s.position.y, s.position.z]));

test.describe.configure({ timeout: 120000 });
for (const n of T.sweeps) {
  test(`P1.3 @desktop sweep ${n} four yaws are not black`, async ({ page }, info) => {
    for (const yaw of [0, 90, 180, 270]) {
      const png = await shot(page, { w: 640, h: 480, cam: sweeps[n].join(','), yaw },
        { path: `test-results/${info.project.name}/p1-sweep${n}-yaw${yaw}.png` });
      const r = nonBlackRatio(png);
      console.log(`P1.3 sweep ${n} yaw ${yaw}: nonBlackRatio ${r.toFixed(3)}`);
      expect(r).toBeGreaterThan(T.nonBlackMin);
    }
  });
}
