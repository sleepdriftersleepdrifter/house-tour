// Writes game/public/data/sweeps.json (P3.1): the aligned sweeps in three.js Y-up, so runtime code never reads
// raw Matterport JSON. Neighbour indices refer to the original sweep index `i` (unaligned sweeps are omitted).
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { mpToThreePos, mpToThreeQuat } from './lib/coords.mjs';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const raw = JSON.parse(fs.readFileSync(path.join(root, 'my.matterport.com/api/v2/models/BGMifUnvLxQ/sweeps'), 'utf8'));
const r = (v, n = 4) => Math.round(v * 10 ** n) / 10 ** n + 0;
const v3 = (p) => mpToThreePos([p.x, p.y, p.z]).map((v) => r(v));

const aligned = raw.filter((s) => s.alignment_type === 'aligned');
const alignedIdx = new Set(aligned.map((s) => s.index));
const sweeps = aligned.map((s) => ({
  i: s.index,
  id: s.sweep_uuid,
  tileDir: s.sweep_uuid.replaceAll('-', ''),
  pos: v3(s.position),
  floor: v3(s.floor_position),
  quat: mpToThreeQuat([s.rotation.x, s.rotation.y, s.rotation.z, s.rotation.w]).map((v) => r(v, 6)),
  floorIndex: s.floor_index,
  room: s.room_index,
  neighbors: (s.neighbors || []).filter((n) => alignedIdx.has(n)),
}));
const heights = sweeps.map((s) => s.pos[1] - s.floor[1]).sort((a, b) => a - b);
const eyeHeightMedian = r(heights[heights.length >> 1], 3);

const out = path.join(root, 'game/public/data/sweeps.json');
fs.writeFileSync(out, JSON.stringify({ version: 1, eyeHeightMedian, sweeps }) + '\n');
console.log(`wrote ${sweeps.length} sweeps to ${path.relative(root, out)} (eye ${eyeHeightMedian})`);
