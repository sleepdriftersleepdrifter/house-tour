// Spatial chunking of the house mesh for frustum culling. house.gltf is a handful of meshes (one per texture atlas)
// that each span the whole house, so three.js could never cull anything: every frame drew all ~116k triangles, which
// in software GL cost ~50-100 ms of GPU time per frame and starved tile uploads (P4.5's 2k latency). Each mesh is split
// into cells of `cellM` metres on X/Z (and per floor on Y), each with its own compact vertex buffers (only vertices on
// cell borders are duplicated, so GPU memory barely grows).
import * as THREE from 'three';

/**
 * Split `mesh` (indexed BufferGeometry) into one mesh per occupied cell. A triangle goes to the cell of its centroid
 * (in the mesh's local space). `floorSplitY` = local-space Y values that separate floors. Returns the chunk meshes
 * (same material, same transform, `userData` copied); `mesh` itself is left untouched.
 */
export function chunkMesh(mesh, cellM, floorSplitY = []) {
  const g = mesh.geometry;
  const pos = g.attributes.position;
  const idx = g.index ? g.index.array : Uint32Array.from({ length: pos.count }, (_, k) => k);
  const p = pos.array;
  const cells = new Map();
  for (let t = 0; t < idx.length; t += 3) {
    const a = idx[t] * 3, b = idx[t + 1] * 3, c = idx[t + 2] * 3;
    const cx = (p[a] + p[b] + p[c]) / 3, cy = (p[a + 1] + p[b + 1] + p[c + 1]) / 3, cz = (p[a + 2] + p[b + 2] + p[c + 2]) / 3;
    let fy = 0;
    while (fy < floorSplitY.length && cy >= floorSplitY[fy]) fy++;
    const key = `${Math.floor(cx / cellM)},${fy},${Math.floor(cz / cellM)}`;
    let list = cells.get(key);
    if (!list) cells.set(key, (list = []));
    list.push(idx[t], idx[t + 1], idx[t + 2]);
  }
  const keys = [...cells.keys()].sort(); // deterministic chunk order
  return keys.map((key) => {
    const list = cells.get(key);
    // Compact copy: only the vertices this chunk references, re-indexed. (Sharing the source buffers is not enough:
    // a software rasteriser still processes the whole referenced index range on every draw.)
    const remap = new Map();
    const index = new Uint32Array(list.length);
    for (let k = 0; k < list.length; k++) {
      let j = remap.get(list[k]);
      if (j === undefined) { j = remap.size; remap.set(list[k], j); }
      index[k] = j;
    }
    const order = [...remap.keys()];
    const cg = new THREE.BufferGeometry();
    for (const name of Object.keys(g.attributes)) {
      const src = g.attributes[name], n = src.itemSize;
      const out = new src.array.constructor(order.length * n);
      for (let j = 0; j < order.length; j++) for (let c = 0; c < n; c++) out[j * n + c] = src.array[order[j] * n + c];
      cg.setAttribute(name, new THREE.BufferAttribute(out, n, src.normalized));
    }
    cg.setIndex(new THREE.BufferAttribute(order.length > 65535 ? index : Uint16Array.from(index), 1));
    cg.computeBoundingBox();
    cg.computeBoundingSphere();
    const m = new THREE.Mesh(cg, mesh.material);
    m.name = `${mesh.name}#${key}`;
    m.position.copy(mesh.position); m.quaternion.copy(mesh.quaternion); m.scale.copy(mesh.scale);
    m.userData = { ...mesh.userData };
    return m;
  });
}
