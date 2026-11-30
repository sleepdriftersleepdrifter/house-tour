// The ONLY place Matterport Z-up is converted to three.js Y-up (PLAN §4.1).
// (x, y, z) -> (x, z, -y): a pure rotation of -90° about X, so winding is preserved.

export function mpToThreePos([x, y, z]) { return [x, z, -y]; }

const S = Math.SQRT1_2;
// B = rotation of -90° about X, as a quaternion (x, y, z, w)
const B = [-S, 0, 0, S];
const Binv = [S, 0, 0, S];

export function quatMul([ax, ay, az, aw], [bx, by, bz, bw]) {
  return [
    aw * bx + ax * bw + ay * bz - az * by,
    aw * by - ax * bz + ay * bw + az * bx,
    aw * bz + ax * by - ay * bx + az * bw,
    aw * bw - ax * bx - ay * by - az * bz,
  ];
}

/** q' = B · q · B⁻¹ */
export function mpToThreeQuat(q) { return quatMul(quatMul(B, q), Binv); }
