// Writes game/public/data/spawns.json: the aligned sweeps' Y-up eye/floor positions and facing yaw,
// for spawn + fall-recovery (P2.3). P3.1's sweeps.json supersedes this; runtime code never reads raw Matterport JSON.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { mpToThreePos, mpToThreeQuat } from './lib/coords.mjs';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const raw = JSON.parse(fs.readFileSync(path.join(root, 'my.matterport.com/api/v2/models/BGMifUnvLxQ/sweeps'), 'utf8'));
const r = (v, n = 4) => Math.round(v * 10 ** n) / 10 ** n;
const v3 = (p) => mpToThreePos([p.x, p.y, p.z]).map((v) => r(v) + 0);

/** Yaw (deg, three.js convention: 0 faces -Z, positive turns left) of the rotated camera forward (-Z). */
function yawOf([x, y, z, w]) {
  const fx = -2 * (x * z + w * y), fz = -(1 - 2 * (x * x + y * y));
  return r((Math.atan2(-fx, -fz) * 180) / Math.PI, 2) + 0;
}

const sweeps = raw.filter((s) => s.alignment_type === 'aligned').map((s) => ({
  i: s.index,
  pos: v3(s.position),
  floor: v3(s.floor_position),
  yawDeg: yawOf(mpToThreeQuat([s.rotation.x, s.rotation.y, s.rotation.z, s.rotation.w])),
}));
const out = path.join(root, 'game/public/data/spawns.json');
fs.writeFileSync(out, JSON.stringify({ version: 1, sweeps }) + '\n');
console.log(`wrote ${sweeps.length} sweeps to ${path.relative(root, out)}`);
