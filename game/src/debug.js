// Debug/test hooks driven by URL params (see PLAN P0.2).
// ?cam=x,y,z&yaw=deg&pitch=deg&fov=deg&mode=...&sweep=i&res=1k|2k&freeze=1&w=640&h=480&gyro=fake&quality=low&depthFormat=rgba8&occlusion=0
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
  };
}

const D2R = Math.PI / 180;

// Installs window.__game. `ctx` = { renderer, camera, scene, render(), mixer, player }.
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
      calls: renderer.info.render.calls,
      triangles: renderer.info.render.triangles,
      passes: ctx.passes ?? 1, // O7: house passes in the last frame (depth pre-pass + main = 2); calls/triangles sum them
      textures: renderer.info.memory.textures,
      programs: renderer.info.programs?.length ?? 0,
      geometries: renderer.info.memory.geometries,
      ...(ctx.tiles ? ctx.tiles.stats() : {}),
    }),
    get tiles() { return ctx.tiles; },
    setCamera,
    getPlayer: () => (ctx.player
      ? { ...ctx.player.getState(), fov: camera.fov, projY: camera.projectionMatrix.elements[5], yawOffset: ctx.mixer?.yawOffset ?? 0, gyroActive: !!ctx.mixer?.absOrientation }
      : { pos: camera.position.toArray(), yaw: euler.yaw, pitch: euler.pitch, fov: camera.fov, projY: camera.projectionMatrix.elements[5] }),
    // Real implementation arrives with the sweep manifest (P3.1).
    teleportToSweep: async (i) => { throw new Error(`teleportToSweep(${i}): sweeps not available yet`); },
  };
  return () => resolveReady();
}
