// The house mesh format (O6), written offline by tools/build-house.mjs. Pure JS (no three.js, no DOM): the runtime
// loader (render/house.js), the node tests (test/unit/_house.js) and the tools tests all decode through here.
//
// data/house.json (manifest) + data/house.bin (little-endian, every section 4-byte aligned):
//   position  int16 × 3 per vertex: chunk-local steps of `posStep` metres (2^-12, the DAM's own grid, so it's lossless).
//             world = (chunk.origin + local) × posStep, already three.js Y-up (tools/lib/coords.mjs).
//   uv        uint16 × 2 per vertex: steps of `uvStep` (2^-13, the DAM's UV grid, lossless). V = 0 at the image top.
//   index     uint16 × 3 per triangle, chunk-local vertex indices.
// Each chunk's vertices (and triangles) are grouped by atlas layer; `chunk.layers` = [[layer, vertexCount], ...] in
// vertex order, expanded here into the uint8 per-vertex layer attribute (stored run-length, it would cost a byte a vertex).
// manifest.layers[k] = atlas layer k: { material, low: 512 px whole-atlas URI, atlas: { '1k' | '2k': [{ uri, x, y }] } }
// with URIs relative to house.json.

export const HOUSE_FORMAT = 'house-tour-mesh';
export const HOUSE_VERSION = 1;

/** Expands a chunk's layer runs into one uint8 per vertex. */
export function expandLayers(runs, vertexCount) {
  const out = new Uint8Array(vertexCount);
  let o = 0;
  for (const [layer, n] of runs) { out.fill(layer, o, o + n); o += n; }
  if (o !== vertexCount) throw new Error(`house: layer runs cover ${o} of ${vertexCount} vertices`);
  return out;
}

/**
 * Typed-array views of every chunk (no copies except the expanded layer array).
 * Returns { posStep, uvStep, layers, chunks: [{ key, floor, origin, position: Int16Array, uv: Uint16Array,
 * index: Uint16Array, layer: Uint8Array, vertexCount, triangles }] }.
 */
export function decodeHouse(manifest, buffer) {
  if (manifest.format !== HOUSE_FORMAT || manifest.version !== HOUSE_VERSION) {
    throw new Error(`house: unsupported format ${manifest.format} v${manifest.version}`);
  }
  const ab = buffer instanceof ArrayBuffer ? buffer : buffer.buffer.slice(buffer.byteOffset, buffer.byteOffset + buffer.byteLength);
  if (ab.byteLength !== manifest.byteLength) throw new Error(`house: bin is ${ab.byteLength} bytes, manifest says ${manifest.byteLength}`);
  const { position, uv, index } = manifest.sections;
  const chunks = manifest.chunks.map((c) => ({
    key: c.key,
    floor: c.floor,
    origin: c.origin,
    vertexCount: c.vertexCount,
    triangles: c.indexCount / 3,
    position: new Int16Array(ab, position.offset + c.vertexStart * 6, c.vertexCount * 3),
    uv: new Uint16Array(ab, uv.offset + c.vertexStart * 4, c.vertexCount * 2),
    index: new Uint16Array(ab, index.offset + c.indexStart * 2, c.indexCount),
    layer: expandLayers(c.layers, c.vertexCount),
  }));
  return { posStep: manifest.posStep, uvStep: manifest.uvStep, layers: manifest.layers, chunks };
}

/** Every chunk merged into one world-space float32 position array + uint32 index (collision, BVH, tests). */
export function mergeWorld(house) {
  const V = house.chunks.reduce((s, c) => s + c.vertexCount, 0);
  const I = house.chunks.reduce((s, c) => s + c.index.length, 0);
  const position = new Float32Array(V * 3), index = new Uint32Array(I);
  let v = 0, i = 0;
  for (const c of house.chunks) {
    const [ox, oy, oz] = c.origin;
    for (let k = 0; k < c.vertexCount; k++) {
      position[3 * (v + k)] = (ox + c.position[3 * k]) * house.posStep;
      position[3 * (v + k) + 1] = (oy + c.position[3 * k + 1]) * house.posStep;
      position[3 * (v + k) + 2] = (oz + c.position[3 * k + 2]) * house.posStep;
    }
    for (let k = 0; k < c.index.length; k++) index[i + k] = v + c.index[k];
    v += c.vertexCount; i += c.index.length;
  }
  return { position, index };
}
