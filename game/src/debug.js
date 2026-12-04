// Debug/test hooks driven by URL params (see PLAN P0.2).
// ?cam=x,y,z&yaw=deg&pitch=deg&fov=deg&mode=...&sweep=i&res=1k|2k&freeze=1&w=640&h=480&gyro=fake&quality=low&depthFormat=rgba8&occlusion=0&pvs=0&adaptive=0
const num = (v) => (v === null || v === '' || !Number.isFinite(Number(v)) ? null : Number(v));

export function parseDebug(search = location.search) {
  const q = new URLSearchParams(search);
  const cam = q.get('cam')?.split(',').map(Number);
  return {
    cam: cam?.length === 3 && cam.every(Number.isFinite) ? cam : null,
    yaw: num(q.get('yaw')),
    pitch: num(q.get('pitch')),
    fov: num(q.get('fov')),
    mode: q.get('mode') || 'projection',
    sweep: num(q.get('sweep')),
    res: q.get('res'),
    freeze: q.get('freeze') === '1',
    w: num(q.get('w')),
    h: num(q.get('h')),
    gyro: q.get('gyro'),
    quality: q.get('quality'),
    depthFormat: q.get('depthFormat'),
    occlusion: num(q.get('occlusion')),
    pvs: num(q.get('pvs')), // O8: ?pvs=0 = no precomputed-visibility culling (frustum only)
    coords: q.get('coords') === '1', // ?coords=1: live camera position/yaw readout (tap/click it to copy startPos)
    adaptive: num(q.get('adaptive')), // O9: 0 = fixed render scale (no adaptive DPR, the depth pre-pass stays on)
  };
}

const D2R = Math.PI / 180;

// ?coords=1: on-screen readout of the camera position (game coords, Y-up) and yaw, formatted like CONFIG.player.startPos.
export function installCoordsOverlay(camera) {
  const el = document.createElement('pre');
  el.id = 'coords-debug';
  el.style.cssText = 'position:fixed;top:8px;left:50%;transform:translateX(-50%);margin:0;padding:6px 10px;background:rgba(0,0,0,.7);' +
    'color:#0f0;font:12px/1.4 monospace;z-index:99999;border-radius:6px;white-space:pre;user-select:all;pointer-events:auto';
  document.body.appendChild(el);
  const tick = () => {
    const p = camera.position;
    const yaw = Math.round(((camera.rotation.y / D2R) % 360 + 540) % 360 - 180);
    el.textContent = `startPos: [${p.x.toFixed(2)}, ${p.y.toFixed(2)}, ${p.z.toFixed(2)}]\nyawDeg: ${yaw}`;
    requestAnimationFrame(tick);
  };
  tick();
  el.addEventListener('click', () => navigator.clipboard?.writeText(el.textContent).catch(() => {}));
}

// Installs window.__game. `ctx` = { renderer, camera, scene, render(), mixer, player, frame (last game frame counts) }.
export function installDebug(ctx, dbg) {
  const { camera, renderer } = ctx;
  const euler = { yaw: 0, pitch: 0 };
  const setCamera = ({ pos, yaw, pitch, fov, render = true } = {}) => {
    if (yaw != null) euler.yaw = yaw;
    if (pitch != null) euler.pitch = pitch;
    if (ctx.player) ctx.player.setPose({ pos, yawDeg: yaw, pitchDeg: pitch });
    else {
      if (pos) camera.position.set(pos[0], pos[1], pos[2]);
      camera.rotation.set(euler.pitch * D2R, euler.yaw * D2R, 0, 'YXZ');
    }
    if (fov != null) { camera.fov = fov; camera.updateProjectionMatrix(); }
    if (render) ctx.render(); // render:false = a walking test that lets the game loop draw the next frame
  };
  if (dbg.cam || dbg.yaw != null || dbg.pitch != null || dbg.fov != null) {
    setCamera({ pos: dbg.cam, yaw: dbg.yaw, pitch: dbg.pitch, fov: dbg.fov });
  }
  let resolveReady;
  const ready = new Promise((r) => (resolveReady = r));
  window.__game = {
    ready,
    debug: dbg,
    quality: ctx.quality, // the preset in use (P5.2)
    settings: ctx.settings,
    stats: () => ({
      frame: renderer.info.render.frame,
      // The last game frame (render()), not whatever rendered last (depth cubes, calibration). O7: `passes` = 2 with the
      // depth pre-pass, and calls/triangles sum both passes.
      calls: ctx.frame.calls,
      triangles: ctx.frame.triangles,
      passes: ctx.frame.passes,
      textures: renderer.info.memory.textures,
      programs: renderer.info.programs?.length ?? 0,
      geometries: renderer.info.memory.geometries,
      ...(ctx.tiles ? ctx.tiles.stats() : {}),
    }),
    get tiles() { return ctx.tiles; },
    // O9 frame pacing: per-frame main-thread work and upload stats (reset() starts a new measurement), adaptive scale.
    pacing: ctx.pacer ? { stats: () => ctx.pacer.stats(), reset: () => ctx.pacer.reset(), log: () => ctx.pacer.log() } : null,
    scale: () => ctx.scaler?.state() ?? null,
    setCamera,
    getPlayer: () => (ctx.player
      ? { ...ctx.player.getState(), fov: camera.fov, projY: camera.projectionMatrix.elements[5], yawOffset: ctx.mixer?.yawOffset ?? 0, gyroActive: !!ctx.mixer?.absOrientation }
      : { pos: camera.position.toArray(), yaw: euler.yaw, pitch: euler.pitch, fov: camera.fov, projY: camera.projectionMatrix.elements[5] }),
    // Real implementation arrives with the sweep manifest (P3.1).
    teleportToSweep: async (i) => { throw new Error(`teleportToSweep(${i}): sweeps not available yet`); },
  };
  return () => resolveReady();
}
