// Capsule-vs-BVH character body (PLAN P2.2). Pure three.js + three-mesh-bvh: no DOM, runs in node tests.
// Y-up world, feet position = bottom of the capsule. Approach follows the three-mesh-bvh "character
// movement" example: move, then push the capsule segment out of every triangle it overlaps.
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

export function createBody(bvh, cfg = CONFIG.player) {
  const r = cfg.radius, h = cfg.height;
  const cosSlope = Math.cos(cfg.maxSlopeDeg * Math.PI / 180);
  const tanSlope = Math.tan(cfg.maxSlopeDeg * Math.PI / 180);
  const feet = new THREE.Vector3();
  const seg = new THREE.Line3();
  const box = new THREE.Box3();
  const triPoint = new THREE.Vector3();
  const capPoint = new THREE.Vector3();
  const dir = new THREE.Vector3();
  const nrm = new THREE.Vector3();
  const mid = new THREE.Vector3();
  const startFeet = new THREE.Vector3();
  const savedA = new THREE.Vector3();
  const ray = new THREE.Ray();
  const down = new THREE.Vector3(0, -1, 0);
  const body = { feet, vy: 0, onGround: false };

  /**
   * Push the capsule out of the mesh. `flat`: contacts that are too steep to walk on are resolved
   * horizontally only, so walls can't be climbed. Returns true if a walkable ground contact was seen.
   */
  function resolve(flat) {
    let ground = false;
    for (let iter = 0; iter < 5; iter++) {
      seg.start.set(feet.x, feet.y + r, feet.z);
      seg.end.set(feet.x, feet.y + h - r, feet.z);
      box.makeEmpty();
      box.expandByPoint(seg.start);
      box.expandByPoint(seg.end);
      box.min.addScalar(-r);
      box.max.addScalar(r);
      let moved = false;
      bvh.shapecast({
        intersectsBounds: (b) => b.intersectsBox(box),
        intersectsTriangle: (tri) => {
          const d = tri.closestPointToSegment(seg, triPoint, capPoint);
          if (d >= r) return false;
          let depth = r - d;
          if (d > 1e-6) dir.subVectors(capPoint, triPoint).divideScalar(d);
          else {
            // Segment pierces the triangle: push out along the face normal, towards the segment middle.
            tri.getNormal(nrm);
            mid.addVectors(seg.start, seg.end).multiplyScalar(0.5);
            dir.copy(nrm);
            if (dir.dot(mid.sub(triPoint)) < 0) dir.negate();
          }
          if (dir.y >= cosSlope) {
            // Walkable ground: lift straight up (never sideways), so standing on a ramp doesn't slide.
            ground = true;
            depth /= dir.y;
            dir.set(0, 1, 0);
          } else if (flat && dir.y > -0.5) {
            const hl = Math.max(Math.hypot(dir.x, dir.z), 0.5);
            dir.set(dir.x / hl, 0, dir.z / hl);
            depth /= hl;
          }
          seg.start.addScaledVector(dir, depth);
          seg.end.addScaledVector(dir, depth);
          moved = true;
          return false;
        },
      });
      feet.set(seg.start.x, seg.start.y - r, seg.start.z);
      if (!moved) break;
    }
    return ground;
  }

  /** True if the capsule penetrates any triangle by more than eps. */
  function overlaps(eps = 1e-3) {
    seg.start.set(feet.x, feet.y + r, feet.z);
    seg.end.set(feet.x, feet.y + h - r, feet.z);
    box.makeEmpty();
    box.expandByPoint(seg.start);
    box.expandByPoint(seg.end);
    box.min.addScalar(-r);
    box.max.addScalar(r);
    return bvh.shapecast({
      intersectsBounds: (b) => b.intersectsBox(box),
      intersectsTriangle: (tri) => tri.closestPointToSegment(seg, triPoint, capPoint) < r - eps,
    });
  }

  /** Lower the feet by up to `maxDrop`, stopping at first contact (binary search; never penetrates). */
  function lowerToContact(maxDrop) {
    const y0 = feet.y;
    feet.y = y0 - maxDrop;
    if (!overlaps()) return;
    let lo = 0, hi = maxDrop;
    for (let i = 0; i < 8; i++) {
      const mid = (lo + hi) / 2;
      feet.y = y0 - mid;
      if (overlaps()) hi = mid; else lo = mid;
    }
    feet.y = y0 - lo;
  }

  /**
   * How far the feet can drop before the capsule rests on walkable ground below it, or -1 if there is
   * none within maxDrop. A ray from the lower sphere's centre gives the height; four more rays one
   * footprint away give the slope. Measuring over the footprint (not one triangle) lets the capsule ride
   * over the noisy, locally steep stair noses of the scanned mesh while still refusing real cliffs.
   */
  function groundDrop(maxDrop) {
    const far = r / cosSlope + maxDrop + 1e-3;
    const hitAt = (dx, dz) => {
      ray.origin.set(feet.x + dx, feet.y + r, feet.z + dz);
      ray.direction.copy(down);
      return bvh.raycastFirst(ray, THREE.DoubleSide, 0, far);
    };
    const c = hitAt(0, 0);
    if (!c) return -1;
    const o = r * 0.8;
    const slopeAxis = (dx, dz) => {
      const p = hitAt(dx, dz), m = hitAt(-dx, -dz);
      if (p && m) return (m.distance - p.distance) / (2 * o);
      if (p) return (c.distance - p.distance) / o;
      if (m) return (m.distance - c.distance) / o;
      return 0;
    };
    const gx = slopeAxis(o, 0), gz = slopeAxis(0, o);
    const g = Math.hypot(gx, gz);
    if (g > tanSlope) return -1;
    const drop = c.distance - r * Math.sqrt(1 + g * g); // sphere touches a plane of gradient g when its centre is r/ny above it
    return drop > maxDrop ? -1 : Math.max(drop, 0);
  }

  /** Move horizontally by (sx, sz), stepping up ledges of up to cfg.stepUp. */
  function moveHorizontal(sx, sz) {
    const want = Math.hypot(sx, sz);
    if (want < 1e-9) return;
    startFeet.copy(feet);
    feet.x += sx; feet.z += sz;
    resolve(true);
    const progA = ((feet.x - startFeet.x) * sx + (feet.z - startFeet.z) * sz) / want;
    if (!body.onGround || progA >= want * 0.95) return;
    // Blocked: retry from a raised position, then drop onto whatever is there.
    savedA.copy(feet);
    feet.copy(startFeet);
    feet.y += cfg.stepUp;
    feet.x += sx; feet.z += sz;
    resolve(true);
    // Raised by stepUp; may land anywhere from stepUp above the start to stepUp below it.
    const drop = groundDrop(2 * cfg.stepUp + 0.02);
    const landed = drop >= 0;
    if (landed) lowerToContact(drop);
    const progB = ((feet.x - startFeet.x) * sx + (feet.z - startFeet.z) * sz) / want;
    if (landed && progB > progA + 1e-3 && feet.y - startFeet.y <= cfg.stepUp + 0.02) { body.onGround = true; return; }
    feet.copy(savedA);
  }

  function moveVertical(dt) {
    if (body.onGround && body.vy <= 0) {
      // Ground snap: follow the floor down stairs/ramps instead of free-falling.
      const drop = groundDrop(cfg.stepUp);
      if (drop >= 0) { lowerToContact(drop); body.vy = 0; return; }
      body.onGround = false;
    }
    body.vy = Math.max(body.vy - cfg.gravity * dt, -cfg.terminalVelocity);
    const y0 = feet.y;
    feet.y += body.vy * dt;
    const g = resolve(false) || groundDrop(0.03) >= 0;
    if (g && body.vy <= 0) { body.onGround = true; body.vy = 0; }
    else {
      body.onGround = false;
      if (body.vy > 0 && feet.y < y0 + body.vy * dt - 1e-4) body.vy = 0; // bumped a ceiling
    }
  }

  /** Advance by dt seconds with desired horizontal displacement (dx, dz). */
  body.step = (dx, dz, dt) => {
    const n = Math.max(1, Math.ceil(Math.hypot(dx, dz) / (r * 0.5)), Math.ceil(Math.abs(body.vy * dt) / (r * 0.5)));
    for (let i = 0; i < n; i++) {
      moveHorizontal(dx / n, dz / n);
      moveVertical(dt / n);
    }
  };
  /** Teleport (feet position) and clear motion. */
  body.set = (x, y, z) => { feet.set(x, y, z); body.vy = 0; body.onGround = false; };
  body.floorIndex = () => floorIndexAt(feet.y, cfg.floorHeights);
  return body;
}
