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
 * @param beforeRender (sweep) => void, called right before a cube is rendered (O8: cull to the sweep's PVS)
 * `get(sweep)` -> the sweep's depth cube texture (rendered on a miss). `keep` ids are never evicted (the active set).
 */
export function createDepthCubes({ renderer, scene, size = CONFIG.depth.size.high, format = 'float', budgetMB = CONFIG.depth.lruMB, beforeRender = null }) {
  const packed = format === 'rgba8';
  const material = new THREE.ShaderMaterial({
    name: 'DepthDistance', vertexShader, side: THREE.DoubleSide,
    defines: depthDefines(packed),
    fragmentShader: `${distanceChunk}\n${depthFrag}`,
    uniforms: { origin: { value: new THREE.Vector3() } },
  });
  const bytes = 6 * size * size * (packed ? 4 : 8) + 6 * size * size * 4; // colour + depth buffer
  const lru = createLRU({ budgetBytes: budgetMB * 1048576, onEvict: (_k, rt) => rt.dispose() });
  let renders = 0;

  function renderCube(sweep) {
    const rt = new THREE.WebGLCubeRenderTarget(size, {
      type: packed ? THREE.UnsignedByteType : THREE.HalfFloatType, format: THREE.RGBAFormat,
      minFilter: THREE.NearestFilter, magFilter: THREE.NearestFilter, generateMipmaps: false, depthBuffer: true,
    });
    const cam = new THREE.CubeCamera(CONFIG.depth.near, CONFIG.camera.far, rt);
    cam.position.fromArray(sweep.pos);
    cam.updateMatrixWorld();
    material.uniforms.origin.value.fromArray(sweep.pos);
    beforeRender?.(sweep);
    const { background, overrideMaterial } = scene;
    const clear = renderer.getClearColor(new THREE.Color()), alpha = renderer.getClearAlpha();
    scene.background = null; scene.overrideMaterial = material;
    renderer.setClearColor(0x000000, 0); // 0 = no geometry in that direction (never occludes)
    cam.update(renderer, scene);
    scene.background = background; scene.overrideMaterial = overrideMaterial;
    renderer.setClearColor(clear, alpha);
    renders++;
    return rt;
  }

  return {
    format, size, packed,
    get(sweep, keep = []) {
      const hit = lru.get(sweep.i);
      if (hit) return hit.texture;
      lru.makeRoom(bytes, (k) => keep.includes(k));
      const rt = renderCube(sweep);
      lru.set(sweep.i, rt, bytes);
      return rt.texture;
    },
    stats: () => ({ ...lru.stats(), renders, format, size }),
    /** Free every cached cube (tests: the texture count must return to its baseline). */
    dispose() { for (const k of lru.keys()) { lru.peek(k).dispose(); lru.delete(k); } },
  };
}
