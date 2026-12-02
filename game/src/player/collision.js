// Collision geometry for rays (sweep line of sight, depth cubes) and the floor-index rule. The player is moved by
// player/walker.js on the walkmap; the capsule body that lived here was deleted in O5.
import * as THREE from 'three';
import { MeshBVH } from 'three-mesh-bvh';
import { CONFIG } from '../config.js';

/** Merge every mesh under `root` (world space) into one position+index geometry for collision. */
export function buildCollisionGeometry(root) {
  root.updateMatrixWorld(true);
  const pos = [];
  const idx = [];
  const v = new THREE.Vector3();
  root.traverse((o) => {
    if (!o.isMesh) return;
    const g = o.geometry;
    const p = g.attributes.position;
    const base = pos.length / 3;
    for (let i = 0; i < p.count; i++) {
      v.fromBufferAttribute(p, i).applyMatrix4(o.matrixWorld);
      pos.push(v.x, v.y, v.z);
    }
    if (g.index) for (let i = 0; i < g.index.count; i++) idx.push(base + g.index.getX(i));
    else for (let i = 0; i < p.count; i++) idx.push(base + i);
  });
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(new Float32Array(pos), 3));
  geo.setIndex(new THREE.BufferAttribute(new Uint32Array(idx), 1));
  return geo;
}

export function createBVH(geometry) { return new MeshBVH(geometry); }

/** 0 if the feet are below the midpoint between the floor heights, else 1 (…and so on per floor). */
export function floorIndexAt(feetY, heights = CONFIG.player.floorHeights) {
  let f = 0;
  for (let i = 1; i < heights.length; i++) if (feetY >= (heights[i - 1] + heights[i]) / 2) f = i;
  return f;
}
