// Runtime precomputed-visibility culling (O8). The visible set = frustum ∩ PVS: three.js's per-chunk frustum culling, and
// per cluster the PVS row of the eye's walk cell (render/pvsFormat.js) ∩ the camera frustum (cluster bounding boxes; depth
// cubes pass no camera, so they get the PVS alone). A chunk keeps its full index (the house.bin view) and draws from a second,
// dynamic index holding only the triangles of its visible clusters, in their original order (so with every cluster
// visible the draw is the unculled one, triangle for triangle). The dynamic index is rewritten only when the eye moves to
// a cell with a different set for that chunk; a chunk with nothing visible is hidden.
import * as THREE from 'three';
import { CONFIG } from '../config.js';
import { floorIndexAt } from '../player/collision.js';
import { chunkClusters, parsePvs, NO_ROW } from './pvsFormat.js';

/** Fetch pvs.json + pvs.bin and parse them on the walkmap (`wm`: the parsed walkmap, or a promise of it). */
export async function loadPvs(url = CONFIG.pvs.url, wm) {
  const jsonUrl = new URL(url, location.href);
  const res = await fetch(jsonUrl);
  if (!res.ok) throw new Error(`pvs: ${res.status}`);
  const header = await res.json();
  const binRes = await fetch(new URL(header.bin ?? 'pvs.bin', jsonUrl));
  if (!binRes.ok) throw new Error(`pvs.bin: ${binRes.status}`);
  const bin = await binRes.arrayBuffer();
  return parsePvs(header, bin, await wm);
}

/** Walkmap layer of an eye position (the player's feet are eyeHeight below it). */
export const eyeLayer = (eye, eyeHeight = CONFIG.camera.eyeHeight) => floorIndexAt(eye.y - eyeHeight);

/**
 * @param house  decoded house (houseFormat.decodeHouse); chunk k is meshes[k]
 * @param meshes the chunk meshes (render/house.js buildHouseMeshes), in chunk order
 * @param pvs    parsePvs() result
 */
export function createPvsCuller({ house, meshes, pvs }) {
  if (house.chunks.length !== pvs.header.chunkClusters.length) throw new Error('pvs: built for another house');
  const chunks = house.chunks.map((c, k) => {
    const { cluster, keys } = chunkClusters(c, house.posStep, pvs.header.clusterMm);
    if (keys.length !== pvs.header.chunkClusters[k]) throw new Error(`pvs: chunk ${k} has ${keys.length} clusters, pvs says ${pvs.header.chunkClusters[k]}`);
    const mesh = meshes[k], index = mesh.geometry.index;
    const full = index.array;
    index.array = new Uint16Array(full); // the dynamic copy the GPU draws from
    index.setUsage(THREE.DynamicDrawUsage);
    // Cluster bounding boxes (world), for the per-cluster frustum test.
    const boxes = keys.map(() => new THREE.Box3());
    const v = new THREE.Vector3();
    for (let t = 0; t < c.triangles; t++) {
      for (let j = 0; j < 3; j++) {
        const i = full[3 * t + j];
        v.set(c.origin[0] + c.position[3 * i], c.origin[1] + c.position[3 * i + 1], c.origin[2] + c.position[3 * i + 2]).multiplyScalar(house.posStep);
        boxes[cluster[t]].expandByPoint(v);
      }
    }
    return { mesh, index, full, cluster, boxes, first: pvs.firstCluster[k], n: keys.length, mask: null, tris: c.triangles };
  });
  const frustum = new THREE.Frustum(), pv = new THREE.Matrix4();
  const vis = new Uint8Array(Math.max(...chunks.map((c) => c.n)));
  let row = NO_ROW, held = false, rewrites = 0;

  /** Rewrite the chunks whose visible clusters changed. `camera`: also cull clusters outside its frustum. */
  function apply(r, camera = null) {
    row = r;
    if (camera) {
      camera.updateMatrixWorld();
      frustum.setFromProjectionMatrix(pv.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse));
    }
    for (const ch of chunks) {
      let key = '';
      for (let i = 0; i < ch.n; i++) {
        vis[i] = (r === NO_ROW || pvs.visible(r, ch.first + i)) && (!camera || frustum.intersectsBox(ch.boxes[i])) ? 1 : 0;
        key += vis[i];
      }
      if (key === ch.mask) continue;
      ch.mask = key;
      const dst = ch.index.array, src = ch.full, cl = ch.cluster;
      let n = 0;
      for (let t = 0; t < ch.tris; t++) {
        if (!vis[cl[t]]) continue;
        dst[n++] = src[3 * t]; dst[n++] = src[3 * t + 1]; dst[n++] = src[3 * t + 2];
      }
      ch.mesh.geometry.setDrawRange(0, n);
      ch.mesh.visible = n > 0;
      ch.index.clearUpdateRanges();
      if (n) { ch.index.addUpdateRange(0, n); ch.index.needsUpdate = true; }
      rewrites++;
    }
  }

  return {
    /**
     * Cull for an eye position (THREE.Vector3 or [x,y,z]) on walkmap layer `layer` (default: from the eye height), and to
     * `camera`'s frustum if given (the game frame; a depth cube passes none).
     */
    update(eye, layer, camera = null) {
      if (held) return;
      const [x, y, z] = Array.isArray(eye) ? eye : [eye.x, eye.y, eye.z];
      apply(pvs.rowFor(x, z, layer ?? eyeLayer({ y })), camera);
    },
    /** Draw everything (no PVS) until release(): calibration renders, the ?pvs=0 comparison. */
    hold() { held = true; apply(NO_ROW); },
    release() { held = false; },
    get held() { return held; },
    get row() { return row; },
    /** Triangles left in (PVS ∩ cluster frustum, before three's chunk frustum culling), the total, and how many chunk index rewrites so far. */
    stats: () => ({
      row, held, rewrites,
      triangles: chunks.reduce((s, c) => s + (c.mesh.visible ? c.mesh.geometry.drawRange.count / 3 : 0), 0),
      total: chunks.reduce((s, c) => s + c.tris, 0),
    }),
  };
}
