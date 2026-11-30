// DEBUGGING ONLY (the runtime never stitches on the CPU): writes the six stitched faces and a contact sheet for one sweep.
// Usage: node tools/stitch-debug.mjs <sweepIndex> [1k|2k] [outDir]
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import sharp from 'sharp';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const [i = '0', res = '1k', out = path.join(root, 'tools/out/stitch')] = process.argv.slice(2);
const sweep = JSON.parse(fs.readFileSync(path.join(root, 'game/public/data/sweeps.json'), 'utf8')).sweeps[Number(i)];
if (!sweep) { console.error(`no sweep ${i}`); process.exit(1); }
const dir = path.join(root, 'cdn-1.matterport.com/models/709b8dd7998744d1aff8be33291d4854/assets/~/tiles', sweep.tileDir);
const n = { '1k': 2, '2k': 4 }[res];
fs.mkdirSync(out, { recursive: true });
const faces = [];
for (let f = 0; f < 6; f++) {
  const composite = [];
  for (let x = 0; x < n; x++) for (let y = 0; y < n; y++) composite.push({ input: path.join(dir, `${res}_face${f}_${x}_${y}.jpg`), left: x * 512, top: y * 512 });
  const file = path.join(out, `sweep${i}_${res}_face${f}.png`);
  await sharp({ create: { width: n * 512, height: n * 512, channels: 3, background: '#000' } }).composite(composite).png().toFile(file);
  faces.push(file);
}
// Contact sheet: 3 x 2 grid of faces at 256 px.
const sheet = path.join(out, `sweep${i}_${res}_sheet.png`);
const thumbs = await Promise.all(faces.map((f, k) => sharp(f).resize(256, 256).toBuffer().then((input) => ({ input, left: (k % 3) * 256, top: Math.floor(k / 3) * 256 }))));
await sharp({ create: { width: 768, height: 512, channels: 3, background: '#000' } }).composite(thumbs).png().toFile(sheet);
console.log(`wrote ${faces.length} faces + ${sheet}`);
