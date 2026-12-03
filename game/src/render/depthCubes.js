// Depth cube maps (P4.3): for a sweep, the mesh rendered once from the sweep's position into a cube render target that
// stores the LINEAR distance to the nearest surface in every direction. The projection shader uses it to drop surface
// points the sweep's camera could not see (a photo painted through a wall). Half-float target where the GPU can render
// to one, else the distance packed into RGBA8 (distance / CONFIG.depth.rangeM). Cached in their own small LRU.
// Cube render targets are sampled with the plain world direction (three only flips CubeTextures, not render targets).
import * as THREE from 'three';
import { CONFIG } from '../config.js';
import { createLRU } from '../sweeps/lru.js';
import vertexShader from './shaders/projection.vert.glsl?raw';
import distanceChunk from './shaders/distance.glsl?raw';
import depthFrag from './shaders/depth.frag.glsl?raw';

/** GLSL #defines shared by the depth pass and the projection shader. */
export const depthDefines = (packed, rangeM = CONFIG.depth.rangeM) => ({
  DEPTH_RANGE_M: rangeM.toFixed(1),
  ...(packed ? { DEPTH_PACKED: '' } : {}),
});
export { distanceChunk };

// --- JS mirror of shaders/distance.glsl (unit-tested: RGBA8 path vs float path) ---
const fract = (x) => x - Math.floor(x);
const f32 = Math.fround;
/** packDistance as the GPU computes it (float32 arithmetic) and stores it (each channel rounded to 8 bits). */
export function packDistance(metres, rangeM = CONFIG.depth.rangeM) {
  const v = f32(Math.min(Math.max(metres / rangeM, 0), 0.99999));
  const e = [1, 255, 65025, 16581375].map((k) => f32(fract(f32(v * k))));
  const enc = [f32(e[0] - e[1] / 255), f32(e[1] - e[2] / 255), f32(e[2] - e[3] / 255), e[3]];
  return enc.map((c) => Math.round(Math.min(Math.max(c, 0), 1) * 255));
}
/** unpackDistance on the stored bytes. */
export const unpackDistance = (bytes, rangeM = CONFIG.depth.rangeM) =>
  (bytes[0] / 255 + bytes[1] / 255 / 255 + bytes[2] / 255 / 65025 + bytes[3] / 255 / 16581375) * rangeM;
/** What a half-float target stores for `metres` (IEEE 754 binary16, round to nearest). */
export function toHalf(metres) {
  if (metres === 0) return 0;
  const e = Math.floor(Math.log2(Math.abs(metres)));
  const step = 2 ** (Math.max(e, -14) - 10);
  return Math.round(metres / step) * step;
}
/** The shader's occlusion bias for a point `distance` metres from the sweep. */
export const occlusionBias = (distance, { biasM, biasPerM } = CONFIG.depth) => biasM + biasPerM * distance;

/** 'float' if the GPU can render to half-float colour attachments, else 'rgba8'. `force` = ?depthFormat=. */
export function chooseDepthFormat(renderer, force) {
  if (force === 'rgba8' || force === 'float') return force;
  const ext = renderer.extensions;
  return ext.has('EXT_color_buffer_float') || ext.has('EXT_color_buffer_half_float') ? 'float' : 'rgba8';
}

/**
 * @param renderer THREE.WebGLRenderer
 * @param scene    scene holding only the house (rendered with an override material; background suppressed)
 * @param size     cube face size (CONFIG.depth.size[preset])
 * @param format   'float' | 'rgba8'
 * @param pacer    O9 (render/pacer.js): `request()` renders one face per frame through it
 * @param meshes   O9: () => the house chunks; with it a face is split over frames in slices of <= trisPerFrame triangles
 * @param beforeRender (sweep) => void, called right before each render for a cube (O8: cull to the sweep's PVS)
 * `get(sweep)` -> the sweep's depth cube texture (rendered on a miss). `keep` ids are never evicted (the active set).
 */
export function createDepthCubes({ renderer, scene, size = CONFIG.depth.size.high, format = 'float', budgetMB = CONFIG.depth.lruMB, pacer = null, meshes = null, trisPerFrame = CONFIG.perf.depthTrisPerFrame, beforeRender = null }) {
  const packed = format === 'rgba8';
  const material = new THREE.ShaderMaterial({
    name: 'DepthDistance', vertexShader, side: THREE.DoubleSide,
    defines: depthDefines(packed),
    fragmentShader: `${distanceChunk}\n${depthFrag}`,
    uniforms: { origin: { value: new THREE.Vector3() } },
  });
  const bytes = 6 * size * size * (packed ? 4 : 8) + 6 * size * size * 4; // colour + depth buffer
  // O9: render targets are recycled: a new cube takes a spare (reserve(), before `ready`) or, with the LRU full, the storage
  // of the cube it evicts. A fresh target's first render costs a long GPU frame under software GL.
  let recycling = null;
  const lru = createLRU({ budgetBytes: budgetMB * 1048576, onEvict: (_k, rt) => { if (recycling) recycling.push(rt); else rt.dispose(); } });
  const isSpare = (k) => typeof k === 'string';
  let renders = 0, faces = 0, steps = 0, spareSeq = 0;
  const jobs = new Map(); // sweep id -> { sweep, rt, cam, face, resolve, promise, keep } (O9: rendered one face per frame)

  const newTarget = (n = size) => new THREE.WebGLCubeRenderTarget(n, {
    type: packed ? THREE.UnsignedByteType : THREE.HalfFloatType, format: THREE.RGBAFormat,
    minFilter: THREE.NearestFilter, magFilter: THREE.NearestFilter, generateMipmaps: false, depthBuffer: true,
  });
  /** A render target for a new cube: a spare, else the oldest evictable cube's (if the LRU is full), else a new one. */
  function acquire(keep) {
    const spare = lru.keys().find(isSpare);
    if (spare !== undefined) { const rt = lru.peek(spare); lru.delete(spare); return rt; }
    recycling = [];
    lru.makeRoom(bytes, (k) => keep.includes(k) || jobs.has(k));
    const rt = recycling.pop();
    for (const r of recycling) r.dispose();
    recycling = null;
    return rt ?? newTarget();
  }
  function newJob(sweep, rt = newTarget()) {
    const cam = new THREE.CubeCamera(CONFIG.depth.near, CONFIG.camera.far, rt);
    cam.position.fromArray(sweep.pos);
    cam.updateMatrixWorld();
    if (cam.coordinateSystem !== renderer.coordinateSystem) { cam.coordinateSystem = renderer.coordinateSystem; cam.updateCoordinateSystem(); }
    return { sweep, rt, cam, face: 0 };
  }

  /** Render face `job.face` of the job's cube (the same six renders CubeCamera.update does, one at a time). */
  // O9: the house chunks of a face, split into slices of at most `trisPerFrame` triangles (a slice = one step). Software GL
  // is vertex-bound here, so a face is cheaper per frame only with fewer triangles, not fewer pixels.
  const frustum = new THREE.Frustum(), viewProj = new THREE.Matrix4();
  const trisOf = (m) => Math.min(m.geometry.drawRange.count, m.geometry.index ? m.geometry.index.count : m.geometry.attributes.position.count) / 3;
  function slices(cam) {
    if (!meshes) return [null];
    cam.updateMatrixWorld();
    frustum.setFromProjectionMatrix(viewProj.multiplyMatrices(cam.projectionMatrix, cam.matrixWorldInverse));
    const out = [];
    let cur = [], tris = 0;
    for (const m of meshes()) {
      if (!m.visible || !frustum.intersectsObject(m)) continue; // culled to the PVS (O8) or outside the face
      const t = trisOf(m);
      if (cur.length && tris + t > trisPerFrame) { out.push(cur); cur = []; tris = 0; }
      cur.push(m); tris += t;
    }
    out.push(cur); // an empty face still gets its clear
    return out;
  }

  /** One slice of face `job.face` (the whole face when `whole`); the face advances after its last slice. */
  function renderFace(job, whole = false) {
    const { rt, cam, sweep } = job;
    const view = cam.children[job.face];
    beforeRender?.(sweep); // O8: the sweep's PVS (cheap when it is already applied)
    job.slices ??= whole ? [null] : slices(view);
    const part = job.slices[job.slice ?? 0];
    material.uniforms.origin.value.fromArray(sweep.pos);
    const { background, overrideMaterial } = scene;
    const clear = renderer.getClearColor(new THREE.Color()), alpha = renderer.getClearAlpha();
    const target = renderer.getRenderTarget(), cubeFace = renderer.getActiveCubeFace(), mip = renderer.getActiveMipmapLevel();
    scene.background = null; scene.overrideMaterial = material;
    renderer.setClearColor(0x000000, 0); // 0 = no geometry in that direction (never occludes)
    const autoClear = renderer.autoClear;
    const hidden = part ? meshes().filter((m) => m.visible && !part.includes(m)) : [];
    for (const m of hidden) m.visible = false;
    try {
      renderer.setRenderTarget(rt, job.face);
      renderer.autoClear = !job.slice; // the first slice clears; later ones add to the same colour/depth
      renderer.render(scene, view);
    } finally {
      for (const m of hidden) m.visible = true;
      renderer.autoClear = autoClear;
      renderer.setRenderTarget(target, cubeFace, mip);
      scene.background = background; scene.overrideMaterial = overrideMaterial;
      renderer.setClearColor(clear, alpha);
    }
    job.slice = (job.slice ?? 0) + 1;
    steps++;
    if (job.slice < job.slices.length) return;
    job.face++;
    job.slice = 0;
    job.slices = null;
    faces++;
  }

  /** A finished cube goes into the LRU (never evicting `keep` ids: the active set). */
  function finish(job, keep) {
    lru.makeRoom(bytes, (k) => keep.includes(k));
    lru.set(job.sweep.i, job.rt, bytes);
    renders++;
  }

  function renderCube(sweep) {
    const job = newJob(sweep);
    while (job.face < 6) renderFace(job, true);
    return job.rt;
  }

  // O9: one face of the oldest queued cube per frame; the cube's promise resolves after its sixth face.
  const step = () => {
    const job = jobs.values().next().value;
    if (!job) return null; // nothing to do (the pacer tells idle from done)
    renderFace(job);
    if (job.face === 6) { jobs.delete(job.sweep.i); finish(job, job.keep); job.resolve(job.rt.texture); }
    return jobs.size > 0;
  };
  pacer?.addStepper(step);

  return {
    format, size, packed,
    /** The sweep's depth cube now (all six faces in this call on a miss; finishes a queued one). Test / still paths. */
    get(sweep, keep = []) {
      const hit = lru.get(sweep.i);
      if (hit) return hit.texture;
      const job = jobs.get(sweep.i);
      if (job) {
        while (job.face < 6) renderFace(job, true);
        jobs.delete(sweep.i);
        finish(job, keep);
        job.resolve(job.rt.texture);
        return job.rt.texture;
      }
      const rt = renderCube(sweep);
      finish({ sweep, rt }, keep);
      return rt.texture;
    },
    /**
     * O9: the sweep's depth cube, rendered one face per frame by the pacer (without one, at once). Resolves once all six
     * faces are done, so a blend slot only fades in on a complete cube. `keep` = ids never evicted to make room.
     */
    request(sweep, keep = []) {
      const hit = lru.get(sweep.i);
      if (hit) return Promise.resolve(hit.texture);
      if (!pacer) return Promise.resolve(this.get(sweep, keep));
      let job = jobs.get(sweep.i);
      if (!job) {
        job = newJob(sweep, acquire(keep));
        job.promise = new Promise((r) => { job.resolve = r; });
        jobs.set(sweep.i, job);
        pacer.wake();
      }
      job.keep = keep;
      return job.promise;
    },
    /**
     * Link the depth program without blocking where KHR_parallel_shader_compile exists (O9). `mesh` = any house chunk (its
     * geometry); the program key depends on the render target, so a cube target is bound while three prepares it.
     */
    async compileAsync(mesh, camera) {
      const rt = newTarget(1), target = renderer.getRenderTarget();
      const probe = new THREE.Mesh(mesh.geometry, material);
      renderer.setRenderTarget(rt, 0);
      let p;
      try { p = renderer.compileAsync(probe, camera, scene); } finally { renderer.setRenderTarget(target); }
      await p;
      rt.dispose();
    },
    /** Precompile the depth program before `ready` (O9): render one face of a 1 px cube, so the link stall happens now. */
    warm() {
      const job = newJob({ pos: [0, 0, 0] }, newTarget(1));
      renderFace(job, true);
      job.rt.dispose();
    },
    /** O9: fill the LRU budget with spare targets now (before `ready`), each set up and cleared once. */
    reserve() {
      const target = renderer.getRenderTarget(), clear = renderer.getClearColor(new THREE.Color()), alpha = renderer.getClearAlpha();
      renderer.setClearColor(0x000000, 0);
      for (let k = 0; lru.makeRoom(bytes, () => true); k++) {
        const rt = newTarget();
        for (let f = 0; f < 6; f++) { renderer.setRenderTarget(rt, f); renderer.clear(); }
        lru.set(`spare:${k}`, rt, bytes);
      }
      renderer.setRenderTarget(target);
      renderer.setClearColor(clear, alpha);
    },
    /**
     * O9: drop queued cubes whose sweep isn't in `ids` (the blender's wanted + shown set): their target goes back to the
     * spares and their promise resolves with null (the caller asks again if it still wants one).
     */
    retain(ids) {
      for (const [id, job] of jobs) {
        if (ids.includes(id)) continue;
        jobs.delete(id);
        lru.set(`spare:c${spareSeq++}`, job.rt, bytes);
        job.resolve(null);
      }
    },
    /** A spare target's texture, if any (O9: see tiles.spare()). */
    spare: () => { const k = lru.keys().find(isSpare); return k !== undefined ? lru.peek(k).texture : null; },
    queued: () => jobs.size,
    stats: () => ({ ...lru.stats(), spares: lru.keys().filter(isSpare).length, renders, faces, steps, queued: jobs.size, format, size }),
    /** Free every cached cube (tests: the texture count must return to its baseline). */
    dispose() {
      for (const k of lru.keys()) { lru.peek(k).dispose(); lru.delete(k); }
      for (const job of jobs.values()) { job.rt.dispose(); job.resolve(null); }
      jobs.clear();
    },
  };
}
