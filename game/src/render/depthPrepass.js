// O7: depth pre-pass for the projection mode, and a debug-only overdraw counter.
//
// Pre-pass: the house is drawn once depth-only, then the projection pass runs with depthFunc EQUAL and depth writes off,
// so the expensive multi-slot projection shader runs once per pixel (the nearest surface) instead of once per surface that
// happens to be nearest when it is drawn. Both passes use the same vertex shader (shaders/projection.vert.glsl), so the
// depths match exactly and EQUAL never z-fights. The depth-only material reuses the meshtex shaders, so it shares the
// meshtex program and `info.programs` does not grow. The projection material's depth state is only switched for the
// duration of the main pass, so every other render of the scene (depth cubes, calibration) sees the default state.
//
// Overdraw counter: the same passes into a float target with a shader that adds 1 per shaded fragment (blend ONE, ONE),
// read back as shaded fragments / covered pixels. A fragment counts when it passes the depth test (early-Z), which is
// deterministic for a given draw order, so the number is stable under software GL.
import * as THREE from 'three';
import vertexShader from './shaders/projection.vert.glsl?raw';

const countFragment = 'void main() { gl_FragColor = vec4(1.0); }';

/**
 * @param renderer THREE.WebGLRenderer, @param scene, @param camera
 * @param meshtex  the meshtex ShaderMaterial (its program is reused for the depth-only pass)
 * @param mainMaterial () => the material the house chunks are drawn with right now
 * @param projection the projection ShaderMaterial (the pre-pass only runs while it is the main material)
 * @param enabled  initial state (CONFIG.perf.depthPrepass)
 */
export function createDepthPrepass({ renderer, scene, camera, meshtex, mainMaterial, projection, enabled = true }) {
  const depthMaterial = new THREE.ShaderMaterial({
    name: 'DepthPrepassMaterial', vertexShader: meshtex.vertexShader, fragmentShader: meshtex.fragmentShader,
    uniforms: meshtex.uniforms, side: THREE.DoubleSide, colorWrite: false,
  });
  let on = enabled;
  const active = (want = on) => want && mainMaterial() === projection;

  /** One frame. With the pre-pass active, `info` holds both passes and `info.render.frame` still counts one frame. */
  let passes = 1;
  function render() {
    passes = active() ? 2 : 1;
    if (passes === 1) { renderer.render(scene, camera); return; }
    const { overrideMaterial, background } = scene;
    scene.overrideMaterial = depthMaterial;
    renderer.render(scene, camera); // clears to the background, then depth only
    scene.overrideMaterial = overrideMaterial;
    scene.background = null; // a Color background forces a clear (depth too) even with autoClear off
    const { autoClear } = renderer, { autoReset } = renderer.info;
    projection.depthFunc = THREE.EqualDepth;
    projection.depthWrite = false;
    renderer.autoClear = false;
    renderer.info.autoReset = false;
    try {
      renderer.render(scene, camera);
    } finally {
      projection.depthFunc = THREE.LessEqualDepth;
      projection.depthWrite = true;
      scene.background = background;
      renderer.autoClear = autoClear;
      renderer.info.autoReset = autoReset;
      renderer.info.render.frame--;
    }
  }

  let countMaterial = null;
  /**
   * Debug only: shaded fragments of the main pass at the current view, at the drawing-buffer size.
   * `prepass` overrides the current toggle (to measure before/after without reloading).
   * Returns { fragments, pixels, covered, overdraw = fragments / covered, perPixel = fragments / pixels, prepass, maxPerPixel }.
   */
  function countOverdraw({ prepass = on } = {}) {
    const floatBlend = renderer.extensions.has('EXT_float_blend');
    const type = floatBlend ? THREE.FloatType : THREE.HalfFloatType;
    countMaterial ??= new THREE.ShaderMaterial({
      name: 'OverdrawCountMaterial', vertexShader, fragmentShader: countFragment, uniforms: { uvStep: meshtex.uniforms.uvStep },
      side: THREE.DoubleSide, blending: THREE.CustomBlending, blendEquation: THREE.AddEquation,
      blendSrc: THREE.OneFactor, blendDst: THREE.OneFactor, blendSrcAlpha: THREE.OneFactor, blendDstAlpha: THREE.OneFactor,
    });
    const size = renderer.getDrawingBufferSize(new THREE.Vector2());
    const w = size.x, h = size.y;
    const rt = new THREE.WebGLRenderTarget(w, h, { type, format: THREE.RGBAFormat, depthBuffer: true, minFilter: THREE.NearestFilter, magFilter: THREE.NearestFilter });
    const saved = {
      target: renderer.getRenderTarget(), background: scene.background, override: scene.overrideMaterial,
      autoClear: renderer.autoClear, color: renderer.getClearColor(new THREE.Color()), alpha: renderer.getClearAlpha(),
      info: { ...renderer.info.render },
    };
    const usePrepass = active(prepass);
    try {
      scene.background = null;
      renderer.setClearColor(0x000000, 0);
      renderer.setRenderTarget(rt);
      renderer.clear(true, true, true);
      renderer.autoClear = false;
      if (usePrepass) {
        scene.overrideMaterial = depthMaterial;
        renderer.render(scene, camera);
      }
      countMaterial.depthFunc = usePrepass ? THREE.EqualDepth : THREE.LessEqualDepth;
      countMaterial.depthWrite = !usePrepass;
      scene.overrideMaterial = countMaterial;
      renderer.render(scene, camera);
      const px = type === THREE.FloatType ? new Float32Array(w * h * 4) : new Uint16Array(w * h * 4);
      renderer.readRenderTargetPixels(rt, 0, 0, w, h, px);
      const read = type === THREE.FloatType ? (i) => px[i] : (i) => THREE.DataUtils.fromHalfFloat(px[i]);
      let fragments = 0, covered = 0, maxPerPixel = 0;
      for (let i = 0; i < w * h; i++) {
        const n = Math.round(read(i * 4));
        fragments += n;
        if (n > 0) covered++;
        if (n > maxPerPixel) maxPerPixel = n;
      }
      return { fragments, pixels: w * h, covered, overdraw: covered ? fragments / covered : 0, perPixel: fragments / (w * h), maxPerPixel, prepass: usePrepass, type: type === THREE.FloatType ? 'float' : 'half' };
    } finally {
      renderer.setRenderTarget(saved.target);
      scene.background = saved.background;
      scene.overrideMaterial = saved.override;
      renderer.autoClear = saved.autoClear;
      renderer.setClearColor(saved.color, saved.alpha);
      Object.assign(renderer.info.render, saved.info); // the counter leaves the last frame's stats as they were
      rt.dispose();
    }
  }

  return {
    render,
    countOverdraw,
    depthMaterial,
    get enabled() { return on; },
    set enabled(v) { on = !!v; },
    /** True when the next frame runs the pre-pass (enabled and the projection material is the main material). */
    get active() { return active(); },
    /** Passes over the house in the last frame (2 with the pre-pass): `info` calls/triangles are summed over them. */
    get passes() { return passes; },
  };
}
