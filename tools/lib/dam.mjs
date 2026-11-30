import { Reader } from './protobuf-reader.mjs';

/** Decode a .dam buffer into [{name, material, xyz: Float32Array, uv: Float32Array, faces: Uint32Array}] (Matterport Z-up). */
export function decodeDam(buf) {
  const chunks = []; const kinds = new Set();
  new Reader(buf).fields((f, r) => {
    if (f === 1) { kinds.add('simple'); chunks.push(simple(r.message())); }
    else if (f === 2) { kinds.add('quantized'); chunks.push(quantized(r.message())); }
    else return false;
  });
  return { chunks, kinds: [...kinds] };
}

function simple(r) {
  const c = { name: '', material: '', xyz: [], uv: [], faces: [] };
  r.fields((f, r) => {
    if (f === 1) r.message().fields((g, q) => g === 1 ? q.packedFloat(c.xyz) : g === 2 ? q.packedFloat(c.uv) : false);
    else if (f === 2) r.message().fields((g, q) => g === 1 ? q.packedVarint(c.faces) : false);
    else if (f === 3) c.name = r.string();
    else if (f === 4) c.material = r.string();
    else return false;
  });
  return fin(c);
}

function quantized(r) {
  const c = { name: '', material: '', xyz: [], uv: [], faces: [] };
  r.fields((f, r) => {
    if (f === 1) c.name = r.string();
    else if (f === 2) c.material = r.string();
    else if (f === 3) {
      let q = 1; const t = [], x = [], y = [], z = [];
      r.message().fields((g, s) => {
        if (g === 1) q = s.float(); else if (g === 2) s.packedFloat(t);
        else if (g === 3) s.packedSvarint(x); else if (g === 4) s.packedSvarint(y); else if (g === 5) s.packedSvarint(z);
        else return false;
      });
      for (let i = 0; i < x.length; i++) c.xyz.push(t[0] + q * x[i], t[1] + q * y[i], t[2] + q * z[i]);
    } else if (f === 4) {
      if (c.uv.length) return false; // first UV set only
      let q = 1; const u = [], v = [];
      r.message().fields((g, s) => {
        if (g === 2) q = s.float(); else if (g === 3) s.packedSvarint(u); else if (g === 4) s.packedSvarint(v); else return false;
      });
      for (let i = 0; i < u.length; i++) c.uv.push(q * u[i], q * v[i]);
    } else if (f === 5) r.message().fields((g, s) => g === 1 ? s.packedVarint(c.faces) : false);
    else return false;
  });
  return fin(c);
}

function fin(c) {
  return { ...c, xyz: Float32Array.from(c.xyz), uv: Float32Array.from(c.uv), faces: Uint32Array.from(c.faces) };
}
