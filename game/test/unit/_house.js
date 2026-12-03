// Test helper: load the house mesh (house.json + house.bin, O6 format: src/render/houseFormat.js) as one merged
// world-space geometry, and the aligned sweeps (three.js Y-up via coords.mjs).
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import * as THREE from 'three';
import { mpToThreePos } from '../../../tools/lib/coords.mjs';
import { decodeHouse, mergeWorld } from '../../src/render/houseFormat.js';
import { parsePvs } from '../../src/render/pvsFormat.js';
import { parseWalkmap } from '../../src/player/walkmap.js';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../..');
const data = path.join(root, 'game/public/data');

/** The decoded house: { posStep, uvStep, layers, chunks } (see houseFormat.js). */
export function loadHouse() {
  const manifest = JSON.parse(fs.readFileSync(path.join(data, 'house.json'), 'utf8'));
  return decodeHouse(manifest, fs.readFileSync(path.join(data, manifest.bin)));
}

/** Every chunk merged: float32 world positions + uint32 index (no other attributes). */
export function loadHouseGeometry() {
  const { position, index } = mergeWorld(loadHouse());
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(position, 3));
  geo.setIndex(new THREE.BufferAttribute(index, 1));
  return geo;
}

/** The walkmap (data/walkmap.json + walkmap.bin) as the runtime parses it (player/walkmap.js). */
export function loadWalkmapData() {
  return parseWalkmap(fs.readFileSync(path.join(data, 'walkmap.json'), 'utf8'), fs.readFileSync(path.join(data, 'walkmap.bin')));
}

/** The precomputed visibility (O8: data/pvs.json + pvs.bin) on the walkmap, parsed. */
export function loadPvsData(wm = loadWalkmapData()) {
  return parsePvs(fs.readFileSync(path.join(data, 'pvs.json'), 'utf8'), fs.readFileSync(path.join(data, 'pvs.bin')), wm);
}

export function loadSweeps() {
  const raw = JSON.parse(fs.readFileSync(path.join(root, 'my.matterport.com/api/v2/models/BGMifUnvLxQ/sweeps'), 'utf8'));
  return raw.filter((s) => s.alignment_type === 'aligned').map((s) => ({
    index: s.index,
    floorIndex: s.floor_index,
    neighbors: s.neighbors,
    p: new THREE.Vector3(...mpToThreePos([s.position.x, s.position.y, s.position.z])),
    f: new THREE.Vector3(...mpToThreePos([s.floor_position.x, s.floor_position.y, s.floor_position.z])),
  }));
}
