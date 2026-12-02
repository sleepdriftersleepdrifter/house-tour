// Collision geometry for rays (sweep line of sight, depth cubes) and the floor-index rule. The player is moved by
// player/walker.js on the walkmap; the capsule body that lived here was deleted in O5.
import * as THREE from 'three';
import { MeshBVH } from 'three-mesh-bvh';
import { CONFIG } from '../config.js';

/** Merge every mesh under `root` (world space) into one position+index geometry for collision. Typed arrays throughout (O10). */
export function buildCollisionGeometry(root) {
  root.updateMatrixWorld(true);
  const meshes = [];
  let nv = 0, ni = 0;
  root.traverse((o) => {
    if (!o.isMesh) return;
    meshes.push(o);
    nv += o.geometry.attributes.position.count;
    ni += o.geometry.index ? o.geometry.index.count : o.geometry.attributes.position.count;
  });
  const pos = new Float32Array(nv * 3);
  const idx = new Uint32Array(ni);
  const v = new THREE.Vector3();
  let vo = 0, io = 0;
  for (const o of meshes) {
    const g = o.geometry;
    const p = g.attributes.position;
    for (let i = 0; i < p.count; i++) {
      v.fromBufferAttribute(p, i).applyMatrix4(o.matrixWorld);
      v.toArray(pos, (vo + i) * 3);
    }
    if (g.index) for (let i = 0; i < g.index.count; i++) idx[io++] = vo + g.index.getX(i);
    else for (let i = 0; i < p.count; i++) idx[io++] = vo + i;
    vo += p.count;
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  geo.setIndex(new THREE.BufferAttribute(idx, 1));
  return geo;
}

export function createBVH(geometry) { return new MeshBVH(geometry); }

/** 0 if the feet are below the midpoint between the floor heights, else 1 (…and so on per floor). */
export function floorIndexAt(feetY, heights = CONFIG.player.floorHeights) {
  let f = 0;
  for (let i = 1; i < heights.length; i++) if (feetY >= (heights[i - 1] + heights[i]) / 2) f = i;
  return f;
}
