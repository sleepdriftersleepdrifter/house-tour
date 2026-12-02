// Runtime reader for the walkmap (OPTIMIZATION §3.1; format v2 documented at the top of tools/build-walkmap.mjs).
// No DOM, no node: runs in the browser and in unit tests. Sections are looked up by (name, layer), never by position.
import { CONFIG } from '../config.js';

const TYPES = { int16: Int16Array, uint8: Uint8Array, uint16: Uint16Array, int32: Int32Array, float32: Float32Array };

/**
 * Parse walkmap.json (object or text) + walkmap.bin (ArrayBuffer or typed view) into
 * { header, nx, nz, cellM, x0, z0, layers: [{ h, f, sdf }], flags, noHeight }.
 */
export function parseWalkmap(json, bin) {
  const header = typeof json === 'string' ? JSON.parse(json) : json;
  if (header.format !== 'house-tour-walkmap' || header.version < 2) throw new Error(`walkmap: unsupported ${header.format} v${header.version}`);
  const ab = bin instanceof ArrayBuffer ? bin : bin.buffer.slice(bin.byteOffset, bin.byteOffset + bin.byteLength);
  if (ab.byteLength !== header.binBytes) throw new Error(`walkmap: bin is ${ab.byteLength} bytes, header says ${header.binBytes}`);
  const get = (name, layer) => {
    const s = header.sections.find((x) => x.name === name && x.layer === layer);
    if (!s) throw new Error(`walkmap: no section ${name}/${layer}`);
    const A = TYPES[s.type];
    return new A(ab, s.offset, s.byteLength / A.BYTES_PER_ELEMENT);
  };
  const layers = [];
  for (let l = 0; l < header.layers; l++) layers.push({ h: get('height', l), f: get('flags', l), sdf: get('sdf', l) });
  return {
    header, layers, flags: header.flags, noHeight: header.noHeight,
    nx: header.nx, nz: header.nz, cellM: header.cellMm / 1000, x0: header.originMm[0] / 1000, z0: header.originMm[1] / 1000,
    floorY: header.layerFloorY,
  };
}

/** Fetch walkmap.json and the walkmap.bin next to it. */
export async function loadWalkmap(url = CONFIG.walk.url) {
  const jsonUrl = new URL(url, location.href);
  const res = await fetch(jsonUrl);
  if (!res.ok) throw new Error(`walkmap: ${res.status}`);
  const header = await res.json();
  const binRes = await fetch(new URL(header.bin ?? 'walkmap.bin', jsonUrl));
  if (!binRes.ok) throw new Error(`walkmap.bin: ${binRes.status}`);
  return parseWalkmap(header, await binRes.arrayBuffer());
}
