import { test } from 'node:test';
import assert from 'node:assert';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import sharp from 'sharp';
import { makeIcons, ICONS, OUT, BACKGROUND } from '../make-icons.mjs';

const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'icons-'));

test('P5.5 make-icons: rerunning gives byte-identical files', async () => {
  const a = tmp(), b = tmp();
  await makeIcons(a);
  await makeIcons(b);
  for (const { file } of ICONS) assert.ok(fs.readFileSync(path.join(a, file)).equals(fs.readFileSync(path.join(b, file))), file);
});

test('P5.5 committed icons have the declared sizes; the maskable one keeps its content in the central 80 %', async () => {
  for (const { file, size } of ICONS) {
    const m = await sharp(path.join(OUT, file)).metadata();
    assert.deepEqual([m.width, m.height], [size, size], file);
  }
  const { data, info } = await sharp(path.join(OUT, 'icon-maskable-512.png')).raw().toBuffer({ resolveWithObject: true });
  const bg = Buffer.from(BACKGROUND.slice(1), 'hex');
  const margin = Math.round(info.width * 0.1);
  for (let y = 0; y < info.height; y++) for (let x = 0; x < info.width; x++) {
    if (x >= margin && x < info.width - margin && y >= margin && y < info.height - margin) continue;
    const o = (y * info.width + x) * info.channels;
    assert.ok(data[o] === bg[0] && data[o + 1] === bg[1] && data[o + 2] === bg[2], `non-background pixel at ${x},${y}`);
  }
});
