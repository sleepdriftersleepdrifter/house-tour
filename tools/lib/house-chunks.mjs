// Offline spatial chunking of the house mesh (O6). Triangles go to the cell of their centroid: `cellM` metres on X/Z, one
// set of cells per floor (split at `floorSplitY`), across every atlas (the runtime draws all of them with one material).
// Cells with fewer than `minTris` triangles are merged, smallest first, into the same-floor cell that keeps the merged
// bounding box smallest, so no draw call is wasted on a handful of triangles. Deterministic: ties break on the cell key.

/**
 * @param tris  [{ c: [x, y, z] centroid, box: [minx, miny, minz, maxx, maxy, maxz] }] (any extra fields are ignored)
 * @returns [{ key, floor, tris: [triangle indices in input order] }] sorted by key
 */
export function chunkTriangles(tris, { cellM, minTris, floorSplitY = [] }) {
  const cells = new Map();
  tris.forEach((t, i) => {
    let floor = 0;
    while (floor < floorSplitY.length && t.c[1] >= floorSplitY[floor]) floor++;
    const key = `${Math.floor(t.c[0] / cellM)},${floor},${Math.floor(t.c[2] / cellM)}`;
    let cell = cells.get(key);
    if (!cell) cells.set(key, (cell = { key, floor, tris: [], box: [Infinity, Infinity, Infinity, -Infinity, -Infinity, -Infinity] }));
    cell.tris.push(i);
    grow(cell.box, t.box);
  });
  const byKey = (a, b) => (a.key < b.key ? -1 : a.key > b.key ? 1 : 0);
  for (;;) {
    const small = [...cells.values()].filter((c) => c.tris.length < minTris).sort((a, b) => a.tris.length - b.tris.length || byKey(a, b));
    let merged = false;
    for (const cell of small) {
      let best = null, bestSize = Infinity;
      for (const other of [...cells.values()].sort(byKey)) {
        if (other === cell || other.floor !== cell.floor) continue;
        const size = diagonal(grow([...other.box], cell.box));
        if (size < bestSize) { bestSize = size; best = other; }
      }
      if (!best) continue; // the only cell on its floor
      best.tris.push(...cell.tris);
      best.tris.sort((a, b) => a - b);
      grow(best.box, cell.box);
      cells.delete(cell.key);
      merged = true;
      break;
    }
    if (!merged) break;
  }
  return [...cells.values()].sort(byKey).map(({ key, floor, tris: t }) => ({ key, floor, tris: t }));
}

function grow(box, b) {
  for (let k = 0; k < 3; k++) { box[k] = Math.min(box[k], b[k]); box[k + 3] = Math.max(box[k + 3], b[k + 3]); }
  return box;
}
const diagonal = (b) => Math.hypot(b[3] - b[0], b[4] - b[1], b[5] - b[2]);
