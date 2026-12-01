// P5.5: app icons from the tour thumbnail (2560×1440 WebP). Output is deterministic: same input + same sharp -> same bytes.
// usage: node tools/make-icons.mjs   ->  game/public/icons/{icon-192,icon-512,icon-maskable-512,apple-touch-icon-180}.png
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import sharp from 'sharp';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
export const THUMB = path.join(root, 'my.matterport.com/api/v1/player/models/BGMifUnvLxQ/thumb');
export const OUT = path.join(root, 'game/public/icons');
export const BACKGROUND = '#111111'; // = theme_color / background_color in the manifest and index.html
const SAFE = 0.8; // maskable icons: content inside the central 80 % (the OS may crop the rest to a circle / squircle)
const PNG = { compressionLevel: 9, adaptiveFiltering: false, palette: false };

export const ICONS = [
  { file: 'icon-192.png', size: 192 },
  { file: 'icon-512.png', size: 512 },
  { file: 'icon-maskable-512.png', size: 512, safe: SAFE },
  { file: 'apple-touch-icon-180.png', size: 180 }, // iOS fills transparency with black, so this one is opaque too
];

/** Centre square of the thumbnail, scaled to `px`. */
async function square(input, px) {
  const { width, height } = await sharp(input).metadata();
  const side = Math.min(width, height);
  return sharp(input)
    .extract({ left: Math.floor((width - side) / 2), top: Math.floor((height - side) / 2), width: side, height: side })
    .resize(px, px, { kernel: 'lanczos3' })
    .removeAlpha()
    .png(PNG)
    .toBuffer();
}

export async function makeIcons(outDir = OUT, input = THUMB) {
  fs.mkdirSync(outDir, { recursive: true });
  const written = [];
  for (const { file, size, safe } of ICONS) {
    let buf;
    if (!safe) buf = await square(input, size);
    else {
      const inner = Math.round(size * safe);
      buf = await sharp({ create: { width: size, height: size, channels: 3, background: BACKGROUND } })
        .composite([{ input: await square(input, inner), left: Math.round((size - inner) / 2), top: Math.round((size - inner) / 2) }])
        .png(PNG)
        .toBuffer();
    }
    fs.writeFileSync(path.join(outDir, file), buf);
    written.push(file);
  }
  return written;
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const files = await makeIcons();
  console.log(`wrote ${files.length} icons to ${path.relative(root, OUT)}: ${files.join(', ')}`);
}
