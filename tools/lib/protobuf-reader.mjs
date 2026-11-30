// Minimal protobuf reader (no dependencies).
export class Reader {
  constructor(buf, pos = 0, end = buf.length) {
    this.buf = buf; this.pos = pos; this.end = end;
    this.dv = new DataView(buf.buffer, buf.byteOffset, buf.byteLength);
  }
  varint() {
    let r = 0, shift = 0, b;
    do {
      b = this.buf[this.pos++];
      r += (b & 0x7f) * 2 ** shift; shift += 7;
    } while (b & 0x80);
    return r;
  }
  svarint() { const n = this.varint(); return n % 2 === 0 ? n / 2 : -(n + 1) / 2; }
  float() { const v = this.dv.getFloat32(this.pos, true); this.pos += 4; return v; }
  bytes() { const n = this.varint(); const s = this.pos; this.pos += n; return this.buf.subarray(s, s + n); }
  string() { return Buffer.from(this.bytes()).toString('utf8'); }
  message() { const n = this.varint(); const r = new Reader(this.buf, this.pos, this.pos + n); this.pos += n; return r; }
  packed(readOne, out = []) {
    const n = this.varint(); const end = this.pos + n;
    while (this.pos < end) out.push(readOne.call(this));
    return out;
  }
  packedFloat(out) { return this.packed(this.float, out); }
  packedVarint(out) { return this.packed(this.varint, out); }
  packedSvarint(out) { return this.packed(this.svarint, out); }
  skip(wire) {
    if (wire === 0) this.varint();
    else if (wire === 1) this.pos += 8;
    else if (wire === 2) this.pos += this.varint();
    else if (wire === 5) this.pos += 4;
    else throw new Error('bad wire type ' + wire);
  }
  /** Calls fn(fieldNumber, reader, wireType); fn must consume the field or return false to skip. */
  fields(fn) {
    while (this.pos < this.end) {
      const tag = this.varint();
      if (fn(tag >>> 3, this, tag & 7) === false) this.skip(tag & 7);
    }
  }
}
