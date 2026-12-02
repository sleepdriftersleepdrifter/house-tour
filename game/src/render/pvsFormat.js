// Precomputed visibility (O8), written offline by tools/build-pvs.mjs. Pure JS (no three.js, no DOM): the runtime
// (render/pvs.js, sweeps/selector.js), the node tests and the builder all decode through here.
//
// Clusters: every house chunk (data/house.json) is split into clusters of `clusterMm` on X/Z by triangle centroid, on the
// chunk's integer position grid, so the runtime recomputes exactly the builder's clusters from house.bin (no per-triangle
// table to download). A chunk's clusters are numbered by key (iz, then ix); global id = chunk.firstCluster + local id.
//
// Walk cells: the walkmap's grid (walkmap.json originMm) in `cellMm` (1 m) squares, one set per walkmap layer. A square on
// layer l holds one walk cell per connected component of its WALKABLE walkmap cells (4-neighbour, |Δh| ≤ the walkmap's
// stepMm, inside the square), numbered in row-major order of their first cell: a wall through a square splits it, so a
// row never mixes the two sides. The runtime recomputes the components from the walkmap (squareLabels, shared with the
// builder). `index` (uint16, l·nx·nz + cz·nx + cx) = the square's first row, or NO_ROW; row = first + component. Per row:
//   "vis" bitset over clusters: visible from the walk cell (rays from eye points in it to cluster sample points), then
//         dilated by one cell: OR-ed with the walk cells it touches (walkable 4-neighbours across the square's border).
//   "los" bitset over sweeps (by sweeps.json index): the cell's candidate sweeps, those with a clear ray to at least one
//         eye point or losGridMm grid point of the cell.
// Per sweep (by sweeps.json index), "horizon": `bins` azimuth bins (bin b covers atan2(dz, dx) in [b, b+1)·2π/bins) for
// each elevation band between horizon.elEdgesDeg (band-major: entry = band·bins + b): the nearest hit from the sweep's
// camera over sub-rays spread across the bin and band, log-encoded in a byte (encodeDistance, rounded down; 255 = no hit
// within maxM). A point is in sight of the sweep if it is nearer than its bin's distance (plus losEpsM): since the value
// is the minimum over the whole bin, an exact ray that is blocked always reads as blocked.
// An eye point off the walkable cells uses the nearest walkable walkmap cell within `snapMm`; none = NO_ROW (no culling,
// every line of sight clear).
// Bit b of a bitset is byte b >> 3, bit b & 7. Every section is little-endian and starts on a 4-byte boundary.
// pvs.json holds the parameters, `sections` ({ name, type, offset, byteLength, rowBytes }), per-chunk cluster counts, the
// house.bin / walkmap.bin SHA-256 it was built from, and stats. binSha256 = SHA-256 of pvs.bin.

export const PVS_FORMAT = 'house-tour-pvs';
export const PVS_VERSION = 1;
export const NO_ROW = 0xffff;

/**
 * Per-triangle local cluster ids of one decoded chunk (houseFormat.decodeHouse), and the chunk's cluster keys in id order.
 * Integer maths on the int16 grid: identical in the builder and the browser.
 */
export function chunkClusters(chunk, posStep, clusterMm) {
  const unit = 3 * (clusterMm / 1000) / posStep; // centroid sums are 3× the coordinate
  const [ox, , oz] = chunk.origin;
  const n = chunk.triangles, raw = new Int32Array(2 * n);
  const keys = new Map();
  for (let t = 0; t < n; t++) {
    let sx = 3 * ox, sz = 3 * oz;
    for (let k = 0; k < 3; k++) { const v = chunk.index[3 * t + k]; sx += chunk.position[3 * v]; sz += chunk.position[3 * v + 2]; }
    const cx = Math.floor(sx / unit), cz = Math.floor(sz / unit);
    raw[2 * t] = cx; raw[2 * t + 1] = cz;
    keys.set(`${cz},${cx}`, [cz, cx]);
  }
  const sorted = [...keys.values()].sort((a, b) => a[0] - b[0] || a[1] - b[1]);
  const id = new Map(sorted.map(([cz, cx], k) => [`${cz},${cx}`, k]));
  const cluster = new Uint16Array(n);
  for (let t = 0; t < n; t++) cluster[t] = id.get(`${raw[2 * t + 1]},${raw[2 * t]}`);
  return { cluster, keys: sorted.map(([cz, cx]) => [cx, cz]) };
}

/** Horizon distances: metres -> byte (log scale between minM and maxM, rounded down so it never overstates; 255 = none). */
export function encodeDistance(m, { minM, maxM }) {
  if (!(m < maxM)) return 255;
  const u = Math.floor((Math.log(Math.max(m, minM)) - Math.log(minM)) / (Math.log(maxM) - Math.log(minM)) * 255);
  return Math.min(254, Math.max(0, u));
}
export const decodeDistance = (u, { minM, maxM }) => (u === 255 ? Infinity : Math.exp(Math.log(minM) + u / 255 * (Math.log(maxM) - Math.log(minM))));

export const bit = (bytes, offset, b) => (bytes[offset + (b >> 3)] >> (b & 7)) & 1;

/**
 * Walk-cell components of square (cx, cz) on walkmap layer l. `wm` = player/walkmap.js parseWalkmap() result, r = walkmap
 * cells per square side. Returns { labels: Int16Array(r·r) (-1 = not walkable; local index (iz % r)·r + ix % r), count }.
 */
export function squareLabels(wm, l, cx, cz, r) {
  const { nx, nz } = wm, { h, f } = wm.layers[l], W = wm.flags.WALKABLE, step = wm.header.params.stepMm;
  const labels = new Int16Array(r * r).fill(-1), q = new Int32Array(r * r);
  let count = 0;
  for (let j = 0; j < r; j++) for (let i = 0; i < r; i++) {
    const ix = cx * r + i, iz = cz * r + j;
    if (ix >= nx || iz >= nz || labels[j * r + i] >= 0 || !(f[iz * nx + ix] & W)) continue;
    let qh = 0, qt = 0;
    labels[j * r + i] = count; q[qt++] = j * r + i;
    while (qh < qt) {
      const u = q[qh++], ui = u % r, uj = (u - ui) / r, hu = h[(cz * r + uj) * nx + cx * r + ui];
      for (const [di, dj] of [[-1, 0], [1, 0], [0, -1], [0, 1]]) {
        const vi = ui + di, vj = uj + dj, vx = cx * r + vi, vz = cz * r + vj;
        if (vi < 0 || vj < 0 || vi >= r || vj >= r || vx >= nx || vz >= nz || labels[vj * r + vi] >= 0) continue;
        const c = vz * nx + vx;
        if (!(f[c] & W) || Math.abs(h[c] - hu) > step) continue;
        labels[vj * r + vi] = count; q[qt++] = vj * r + vi;
      }
    }
    count++;
  }
  return { labels, count };
}

/** Walkmap cells within `rad` cells of the origin, nearest first (ties: dz, then dx): the snap search order. */
export function snapOffsets(rad) {
  const out = [];
  for (let dz = -rad; dz <= rad; dz++) for (let dx = -rad; dx <= rad; dx++) if (dx * dx + dz * dz <= rad * rad) out.push([dx, dz]);
  return out.sort((a, b) => a[0] ** 2 + a[1] ** 2 - b[0] ** 2 - b[1] ** 2 || a[1] - b[1] || a[0] - b[0]);
}

/**
 * Parse pvs.json (object or text) + pvs.bin; `wm` = the walkmap it was built on (player/walkmap.js parseWalkmap()).
 * Returns the header, typed views and lookups.
 */
export function parsePvs(json, bin, wm) {
  const header = typeof json === 'string' ? JSON.parse(json) : json;
  if (header.format !== PVS_FORMAT || header.version !== PVS_VERSION) throw new Error(`pvs: unsupported ${header.format} v${header.version}`);
  const ab = bin instanceof ArrayBuffer ? bin : bin.buffer.slice(bin.byteOffset, bin.byteOffset + bin.byteLength);
  if (ab.byteLength !== header.binBytes) throw new Error(`pvs: bin is ${ab.byteLength} bytes, header says ${header.binBytes}`);
  if (wm.header.binSha256 !== header.walkmapBinSha256) throw new Error('pvs: built for another walkmap');
  const sec = (name) => header.sections.find((s) => s.name === name);
  const index = new Uint16Array(ab, sec('index').offset, sec('index').byteLength / 2);
  const vis = new Uint8Array(ab, sec('vis').offset, sec('vis').byteLength);
  const los = new Uint8Array(ab, sec('los').offset, sec('los').byteLength);
  const horizon = new Uint8Array(ab, sec('horizon').offset, sec('horizon').byteLength);
  const H = header.horizon, hRow = sec('horizon').rowBytes, D2R = Math.PI / 180;
  const edges = H.elEdgesDeg.map((e) => e * D2R);
  const dist = Float64Array.from({ length: 256 }, (_, u) => decodeDistance(u, H));
  const { nx, nz, layers, cellMm, clusters, sweeps } = header;
  const visBytes = sec('vis').rowBytes, losBytes = sec('los').rowBytes;
  const r = cellMm / wm.header.cellMm;
  const firstCluster = [];
  let acc = 0;
  for (const n of header.chunkClusters) { firstCluster.push(acc); acc += n; }
  const snap = snapOffsets(Math.round(header.snapMm / wm.header.cellMm));
  const labelCache = new Map();
  const labelsOf = (l, cx, cz) => {
    const key = (l * nz + cz) * nx + cx;
    let v = labelCache.get(key);
    if (!v) labelCache.set(key, (v = squareLabels(wm, l, cx, cz, r).labels));
    return v;
  };
  /** Row of walkmap cell (ix, iz) on layer l (must be WALKABLE). */
  const rowOfCell = (l, ix, iz) => {
    const cx = Math.floor(ix / r), cz = Math.floor(iz / r);
    const first = index[l * nx * nz + cz * nx + cx];
    if (first === NO_ROW) return NO_ROW;
    return first + labelsOf(l, cx, cz)[(iz % r) * r + (ix % r)];
  };
  /** Row for a world point (Y-up metres) on walkmap layer l: its walk cell, else the nearest within snapMm, else NO_ROW. */
  function rowFor(x, z, l) {
    if (!(l >= 0 && l < layers)) return NO_ROW;
    const ix = Math.floor((x - wm.x0) / wm.cellM), iz = Math.floor((z - wm.z0) / wm.cellM);
    const f = wm.layers[l].f, W = wm.flags.WALKABLE;
    for (const [dx, dz] of snap) {
      const x1 = ix + dx, z1 = iz + dz;
      if (x1 < 0 || z1 < 0 || x1 >= wm.nx || z1 >= wm.nz || !(f[z1 * wm.nx + x1] & W)) continue;
      return rowOfCell(l, x1, z1);
    }
    return NO_ROW;
  }
  return {
    header, index, vis, los, nx, nz, layers, cellMm, clusters, sweeps, visBytes, losBytes, firstCluster,
    rows: header.rows, rowFor, rowOfCell,
    /** Cluster `c` (global id) visible from row r. */
    visible: (row, c) => bit(vis, row * visBytes, c) === 1,
    /** Sweep `s` is a candidate of row r (a clear ray to some point of the walk cell). */
    clear: (row, s) => bit(los, row * losBytes, s) === 1,
    /**
     * Line of sight from sweep s (camera at sp = [x, y, z]) to a point (x, y, z): true = blocked, false = clear, null =
     * the point is outside the horizon's elevation range (steeper than its outer edges).
     */
    blocked(s, sp, x, y, z, epsM) {
      const dx = x - sp[0], dy = y - sp[1], dz = z - sp[2], rho = Math.hypot(dx, dz), d = Math.hypot(rho, dy);
      if (d < 1e-3) return false;
      const el = Math.atan2(dy, rho);
      if (el < edges[0] || el > edges[edges.length - 1]) return null;
      let band = 0;
      while (band < edges.length - 2 && el >= edges[band + 1]) band++;
      let az = Math.atan2(dz, dx);
      if (az < 0) az += 2 * Math.PI;
      const b = Math.min(H.bins - 1, Math.floor(az / (2 * Math.PI) * H.bins));
      return d - epsM > dist[horizon[s * hRow + band * H.bins + b]];
    },
  };
}
