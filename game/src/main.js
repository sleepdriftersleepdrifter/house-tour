import * as THREE from 'three';
import { CONFIG } from './config.js';
import { createMixer } from './input/mixer.js';
import { attachKeyboardMouse } from './input/keyboardMouse.js';
import { createController } from './player/controller.js';
import { buildCollisionGeometry } from './player/collision.js';
import { createBVHAsync } from './player/bvhAsync.js';
import { loadWalkmap } from './player/walkmap.js';
import { loadSpawns, sweepPose, nearestSweep, hasFallen } from './player/spawn.js';
import { showToast } from './ui/toast.js';
import { createTileLoader } from './sweeps/tileLoader.js';
import { createProjectionMaterial, panoMatrix } from './render/projectionMaterial.js';
import { loadAtlasArray } from './render/meshAtlas.js';
import { fetchHouse, buildHouseMeshes, createMeshTexMaterial } from './render/house.js';
import { createDepthCubes, chooseDepthFormat } from './render/depthCubes.js';
import { createDepthPrepass } from './render/depthPrepass.js';
import { loadPvs, createPvsCuller, eyeLayer } from './render/pvs.js';
import { createSelector } from './sweeps/selector.js';
import { createBlender } from './render/blender.js';
import { createStreamer } from './sweeps/streamer.js';
import { parseDebug, installDebug } from './debug.js';
import { createSettings, detectPreset, deviceFacts, resolveQuality } from './settings.js';
import { createSettingsPanel } from './ui/settingsPanel.js';
import { showUpdateToast } from './ui/updateToast.js';
import { initInstall } from './pwa/install.js';
import { registerServiceWorker } from './pwa/register.js';

const dbg = parseDebug();
// Collision engine (O4): CONFIG.walk.engine, or ?walk=capsule|walkmap.
const walkEngine = ['capsule', 'walkmap'].includes(dbg.walk) ? dbg.walk : CONFIG.walk.engine;
const settings = createSettings();
const renderer = new THREE.WebGLRenderer({ antialias: true, preserveDrawingBuffer: dbg.freeze });
// Quality preset (P5.2): ?quality= overrides the saved choice, which overrides the automatic detection.
const autoPreset = detectPreset(deviceFacts(renderer.getContext()));
const preset = resolveQuality({ param: dbg.quality, saved: settings.get().quality, detected: autoPreset });
renderer.setPixelRatio(Math.min(devicePixelRatio, 2));
document.body.appendChild(renderer.domElement);

const scene = new THREE.Scene();
scene.background = new THREE.Color(0x000000);
const camera = new THREE.PerspectiveCamera(settings.get().fov, 1, CONFIG.camera.near, CONFIG.camera.far);
const mixer = createMixer();
const player = createController(camera, mixer);
const eyeHeight = () => settings.get().eyeHeight;
player.setEyeHeight(eyeHeight());
if (dbg.freeze) {
  camera.position.set(...CONFIG.viewer.startPos);
  camera.lookAt(...CONFIG.viewer.startTarget);
} else {
  player.setPose({ pos: CONFIG.player.startPos, yawDeg: 0, pitchDeg: 0 });
}

// The frame. initProjection swaps in the depth pre-pass (O7), which draws the house twice: depth-only, then EQUAL.
// `frame` keeps the last game frame's counts: depth-cube and calibration renders overwrite renderer.info in between.
const passes = { prepass: null };
const frame = { calls: 0, triangles: 0, passes: 1 };
const culling = { pvs: null, culler: null }; // O8: precomputed visibility (render/pvs.js), set up by loadHouse
const render = () => {
  culling.culler?.update(camera.position, eyeLayer(camera.position, eyeHeight()), camera);
  if (passes.prepass) passes.prepass.render();
  else renderer.render(scene, camera);
  frame.calls = renderer.info.render.calls;
  frame.triangles = renderer.info.render.triangles;
  frame.passes = passes.prepass?.passes ?? 1;
};

function resize() {
  const w = dbg.w || innerWidth, h = dbg.h || innerHeight;
  renderer.setSize(w, h);
  camera.aspect = w / h;
  camera.updateProjectionMatrix();
  render();
}
addEventListener('resize', resize);

// Tile loader (P3.2): created once the sweep manifest is in; the getter lets the debug hooks see it later.
const tilesCtx = { tiles: null, sweeps: null, calibration: null };
const markReady = installDebug({ quality: preset, settings, renderer, camera, scene, render, mixer, player: dbg.freeze ? null : player, get tiles() { return tilesCtx.tiles; }, frame }, dbg);
resize();

// Unlit baked mesh: the photos already contain the lighting. The chunks arrive pre-built (O6, tools/build-house.mjs) and
// all share one material: `meshtex` here, swapped for the projection material by initProjection.
const meshes = [];
const house = { meshtex: null, atlas: null, uvStep: 1, detail: null, startDetail: () => Promise.resolve() };
const atlasUsers = []; // materials sampling the atlas array (meshtex, projection): the detail swap updates them all
let houseBVH = null;
// O10: the 512 px whole atlases gate `ready`; the full-resolution tiles (CONFIG.meshTexture[preset]) stream in after it into
// a second array that replaces the first (`house.detail` resolves once it has). Low keeps the 512 px array for good.
const setAtlas = (tex) => { house.atlas = tex; for (const m of atlasUsers) m.uniforms.meshMap.value = tex; };
async function loadHouse(walkmapP, pvsP) {
  const houseUrl = new URL(CONFIG.viewer.houseUrl, location.href).href;
  const data = await fetchHouse(houseUrl);
  performance.mark('o10:house-fetched');
  house.uvStep = data.uvStep;
  house.meshtex = createMeshTexMaterial({ map: null, uvStep: data.uvStep });
  atlasUsers.push(house.meshtex);
  const root = new THREE.Group();
  root.name = 'house';
  meshes.push(...buildHouseMeshes(data, house.meshtex));
  root.add(...meshes);
  scene.add(root);
  // Concurrently: the atlas download/upload, and the BVH build (in a worker; the main thread only flattens the geometry).
  const wantBVH = !dbg.freeze || dbg.mode === 'projection';
  const bvhP = wantBVH ? createBVHAsync(buildCollisionGeometry(root)) : null;
  setAtlas(await loadAtlasArray(renderer, data.layers, null, houseUrl));
  performance.mark('o10:atlas-low');
  // O8: cull with the PVS (after the collision geometry is flattened: the culler swaps in its own index arrays).
  culling.pvs = await pvsP;
  if (culling.pvs) {
    culling.culler = createPvsCuller({ house: data, meshes, pvs: culling.pvs });
    if (dbg.pvs === 0) culling.culler.hold();
    window.__game.pvs = {
      stats: () => culling.culler.stats(),
      /** Culling on/off without reloading (off = frustum only). Depth cubes already rendered keep what they drew. */
      setEnabled: (on) => { if (on) culling.culler.release(); else culling.culler.hold(); render(); },
    };
  }
  const level = CONFIG.meshTexture[preset];
  if (level) {
    let started = null; // memoized: started once, after `ready` (it would starve the first frames), or earlier by a frozen test frame
    house.startDetail = () => (started ??= loadAtlasArray(renderer, data.layers, level, houseUrl).then((tex) => {
      const low = house.atlas;
      setAtlas(tex);
      low.dispose();
      render();
    }));
  }
  if (bvhP) houseBVH = await bvhP;
  performance.mark('o10:bvh');
  // The BVH stays for rays (sweep line of sight, depth cubes) whichever engine moves the player.
  if (!dbg.freeze) player.setCollider(houseBVH, await walkmapP);
  // Compile the shaders now, not on whichever later frame first sees them: otherwise the first turn after spawning
  // hitches (~1 s in software GL) and `ready` comes too early. (The atlas array is already uploaded, mipmaps included.)
  await renderer.compileAsync(scene, camera);
  performance.mark('o10:compiled');
  render();
}

let spawns = null;
let gyro = null;
let touchSetup = null; // the lazily loaded touch module (coarse pointers); `init` waits for it
const gyroConfig = { ...CONFIG.input.gyro, smoothing: settings.get().gyroSmoothing }; // live copy: the settings panel edits it
const live = { projection: null }; // per-frame hook set by initProjection when walking with mode=projection
if (!dbg.freeze) {
  attachKeyboardMouse(mixer, renderer.domElement, { sens: () => settings.get().mouseSens });
  // Touch, joystick, gyro and the start overlay only exist on coarse pointers: their code is a separate chunk (O10).
  if (matchMedia('(pointer: coarse)').matches) {
    touchSetup = import('./input/touchSetup.js').then((m) => { gyro = m.setupTouch({ mixer, renderer, settings, dbg, gyroConfig, player }); });
  }
  // Settings panel (P5.2). FOV / eye height / gyro smoothing apply live; a different quality needs a reload.
  const touch = matchMedia('(pointer: coarse)').matches;
  const { panel } = createSettingsPanel({ settings, touch, quality: autoPreset, getGyro: () => gyro });
  initInstall({ panel, showToast, config: { hintKey: CONFIG.pwa.iosHintKey, hintMs: CONFIG.pwa.iosHintMs } });
  let applied = settings.get();
  settings.onChange((v) => {
    if (v.fov !== applied.fov) { camera.fov = v.fov; camera.updateProjectionMatrix(); }
    if (v.eyeHeight !== applied.eyeHeight) player.setEyeHeight(v.eyeHeight);
    gyroConfig.smoothing = v.gyroSmoothing;
    if (resolveQuality({ saved: v.quality, detected: autoPreset }) !== preset && !dbg.quality) location.reload();
    applied = v;
    render();
  });
  // Render only when the view changed: a continuous loop starves software-GL environments (CI).
  let last = performance.now();
  const tick = (now) => {
    let moved = false;
    if (spawns) {
      const cam = camera.position;
      if (mixer.consumeRespawn() || hasFallen(spawns, cam.y, eyeHeight())) {
        player.setPose(sweepPose(nearestSweep(spawns, cam.toArray()), eyeHeight()));
        moved = true;
      }
    }
    gyro?.update();
    const dt = (now - last) / 1000;
    const stepped = player.update(dt);
    const blending = live.projection?.(Math.min(dt, CONFIG.player.maxDt), camera.position) ?? false;
    if (stepped || moved || blending) render();
    last = now;
    requestAnimationFrame(tick);
  };
  requestAnimationFrame(tick);
}

async function initTiles() {
  const [{ sweeps }, cal] = await Promise.all([CONFIG.sweepsUrl, CONFIG.calibrationUrl].map((u) => fetch(u).then((r) => r.json())));
  tilesCtx.sweeps = sweeps;
  tilesCtx.calibration = cal;
  tilesCtx.tiles = createTileLoader({ renderer, sweeps, budgetBytes: CONFIG.tiles.budgetMBByPreset[preset] * 1048576, faceMap: cal.faceMap, tileOrder: cal.tileOrder });
}

// mode=projection: the mesh coloured by sweep panoramas through the production projection material (P4.1), with
// per-sweep depth cubes for occlusion (P4.3; ?occlusion=0 turns it off, ?depthFormat=rgba8 forces the packed path).
// `__game.projection` lets tests switch sweep, position, occlusion, convention and meshtex without reloading.
async function initProjection() {
  const { sweeps, tiles } = tilesCtx;
  const slots = CONFIG.projection.slots[preset];
  const depthFormat = chooseDepthFormat(renderer, dbg.depthFormat);
  const proj = createProjectionMaterial({ slots, depthFormat, meshMap: house.atlas, uvStep: house.uvStep });
  atlasUsers.push(proj.material);
  // O8: a depth cube draws the PVS of its sweep's walk cell; the selector's line of sight comes from the PVS (no rays).
  const depths = createDepthCubes({ renderer, scene, size: CONFIG.depth.size[preset], format: depthFormat,
    beforeRender: (s) => culling.culler?.update(s.pos, eyeLayer({ y: s.pos[1] })) });
  const selector = createSelector(sweeps, culling.pvs, { n: slots });
  const res = dbg.res ?? '1k';
  proj.setOcclusion(dbg.occlusion !== 0);
  // Blended multi-sweep projection (P4.4): selector -> blender -> slot uniforms.
  const blender = createBlender({
    proj, sweeps,
    load: async (id) => { const cube = await streamer.load1k(id); return { cube, depth: depths.get(sweeps[id], blender.keep) }; },
  });
  // Resolution streaming (P4.5). (?res= only applies to the single-sweep test modes: showSweep / showAt.)
  const streamer = createStreamer({ tiles, blender, sweeps, maxRes: CONFIG.tiles.maxRes[preset] });
  const setMeshtex = (on) => { for (const m of meshes) m.material = on ? house.meshtex : proj.material; };
  passes.prepass = createDepthPrepass({
    renderer, scene, camera, meshtex: house.meshtex, projection: proj.material,
    mainMaterial: () => meshes[0]?.material, enabled: CONFIG.perf.depthPrepass,
  });
  const aim = (yaw, pitch) => camera.rotation.set(pitch * Math.PI / 180, yaw * Math.PI / 180, 0, 'YXZ');
  // Single sweep, camera at its centre (P4.1).
  const showSweep = async (i, { yaw = dbg.yaw ?? 0, pitch = dbg.pitch ?? 0 } = {}) => {
    proj.setSweep(sweeps[i], await tiles.get(i, res), depths.get(sweeps[i], [i]));
    camera.position.fromArray(sweeps[i].pos);
    aim(yaw, pitch);
    render();
  };
  // Any eye position: the selector's N sweeps (P4.2), equal weights until P4.4's blending. Returns the active ids.
  const showAt = async (pos, { yaw = 0, pitch = 0 } = {}) => {
    selector.reset();
    const ids = selector.select(new THREE.Vector3(...pos));
    const cubes = await Promise.all(ids.map((id) => tiles.get(id, res)));
    for (let k = 0; k < slots; k++) {
      if (k < ids.length) proj.setSlot(k, sweeps[ids[k]], cubes[k], 1, depths.get(sweeps[ids[k]], ids));
      else proj.clearSlot(k);
    }
    camera.position.fromArray(pos);
    aim(yaw, pitch);
    render();
    return ids;
  };
  // Scripted walk (P4.4 test): a polyline through sweep positions, sampled at fixed steps of virtual time. Each step
  // re-runs the selector, waits for tile loads (so the frames are deterministic) and advances the fades by dt.
  // The walk starts primed, as if the player had been standing at its first point.
  let walk = null;
  const walkTo = (t) => {
    const { pts, lens, total, yaw } = walk;
    let d = Math.min(Math.max(t, 0), 1) * total, k = 0;
    while (k < lens.length - 1 && d > lens[k]) d -= lens[k++];
    const f = lens[k] ? d / lens[k] : 0;
    return { pos: pts[k].clone().lerp(pts[k + 1], f), yaw };
  };
  // Split in two so a test can see blending alone: walkMove places the camera and re-selects (uniforms still hold the
  // previous frame's blend), walkBlend advances the fades and writes the new weights at the same pose.
  const walkMove = async (t) => {
    const { pos, yaw } = walkTo(t);
    blender.setActive(selector.select(pos));
    await blender.settled();
    camera.position.copy(pos);
    aim(yaw, 0);
    render();
  };
  const walkBlend = (dt) => {
    if (dt === 0) blender.prime();
    blender.update(dt, camera.position);
    render();
    return { pos: camera.position.toArray(), slots: blender.state() };
  };
  const walkFrame = async (t, dt) => { await walkMove(t); return walkBlend(dt); };
  const startWalk = async (ids) => {
    const pts = ids.map((id) => new THREE.Vector3(...sweeps[id].pos));
    const lens = pts.slice(1).map((p, k) => p.distanceTo(pts[k]));
    const a = pts[0], b = pts.at(-1); // one fixed heading (first -> last point): turning would add its own frame deltas
    const yaw = Math.atan2(-(b.x - a.x), -(b.z - a.z)) * 180 / Math.PI;
    walk = { pts, lens, total: lens.reduce((x, y) => x + y, 0), yaw };
    selector.reset();
    blender.reset();
    return walkFrame(0, 0);
  };
  performance.mark('o10:proj-created');
  const i = dbg.sweep ?? 0;
  setMeshtex(false);
  if (!dbg.freeze) {
    // Walking with ?mode=projection: the blender follows the player (selector at CONFIG.selection.hz).
    let since = Infinity;
    live.projection = (dt, eye) => {
      since += dt;
      if (since >= 1 / CONFIG.selection.hz) { since = 0; streamer.setActive(selector.select(eye)); }
      streamer.update();
      return blender.update(dt, eye);
    };
  } else if (dbg.cam) proj.setSweep(sweeps[i], await tiles.get(i, res), depths.get(sweeps[i], [i]));
  else await showSweep(i);
  performance.mark('o10:proj-first-frame');
  await renderer.compileAsync(scene, camera);
  window.__game.projection = {
    proj, setMeshtex, sweeps, render, showSweep, showAt, startWalk, walkFrame, walkMove, walkBlend,
    blendState: () => blender.state(),
    streamer, blender, depths,
    setOcclusion: (on) => { proj.setOcclusion(on); render(); },
    depthStats: () => depths.stats(),
    programs: () => renderer.info.programs.length,
    // O7: depth pre-pass toggle and the debug overdraw counter (shaded fragments / covered pixels of the main pass).
    setPrepass: (on) => { passes.prepass.enabled = on; render(); },
    prepassActive: () => passes.prepass.active,
    overdraw: (opts) => passes.prepass.countOverdraw(opts),
    calibrate: async (opts) => {
      const held = culling.culler?.held;
      culling.culler?.hold(); // calibration renders from sweeps through renderer.render: draw everything
      try {
        return await (await import('./render/calibrate.js')).runCalibration({ renderer, scene, camera, tiles, sweeps, proj, setMeshtex }, opts);
      } finally { if (!held) culling.culler?.release(); }
    },
  };
}

// mode=skybox: the sweep's raw cube map as three.js's own background, turned to the sweep's pose with the same calibrated
// world -> lookup matrix (an independent path from the projection shader). three's background lookup is
// F_x · Rᵀ · dir for a CubeTexture, and ours is F_x · (C · R(q⁻¹)) · dir, so R = (C · R(q⁻¹))ᵀ.
async function initSkybox() {
  const i = dbg.sweep ?? 0;
  scene.background = await tilesCtx.tiles.get(i, dbg.res ?? '1k');
  const m = panoMatrix(tilesCtx.sweeps[i].quat);
  const e = m.elements; e[0] = -e[0]; e[3] = -e[3]; e[6] = -e[6]; // undo F_x: C · R(q⁻¹)
  m.transpose();
  scene.backgroundRotation.setFromRotationMatrix(new THREE.Matrix4().setFromMatrix3(m));
  if (!dbg.cam) camera.position.fromArray(tilesCtx.sweeps[i].pos);
}

async function init() {
  // Everything the first frame needs is requested at once: sweeps + calibration, the house (json, bin, atlases; BVH in a
  // worker), the walkmap (2 MB; if it fails, the capsule body takes over) and the spawns. Debug modes that skip the house
  // don't fetch it.
  const walkmapP = !dbg.freeze && walkEngine === 'walkmap'
    ? loadWalkmap().catch((e) => { console.warn('walkmap failed, using the capsule body:', e); return null; })
    : Promise.resolve(null);
  // O8: the PVS works on the walkmap's walk cells, so it needs the walkmap whichever engine moves the player.
  const pvsP = CONFIG.pvs.enabled && dbg.mode !== 'skybox'
    ? loadPvs(CONFIG.pvs.url, walkmapP.then((wm) => wm ?? loadWalkmap()))
      .catch((e) => { console.warn('pvs failed, culling by frustum only:', e); return null; })
    : Promise.resolve(null);
  const spawnsP = dbg.freeze || dbg.mode === 'skybox' ? null : loadSpawns();
  spawnsP?.catch(() => {}); // awaited below; this only keeps an early failure from being reported as unhandled
  if (dbg.mode === 'skybox') { await initTiles(); return initSkybox(); }
  await Promise.all([initTiles(), loadHouse(walkmapP, pvsP), touchSetup]);
  performance.mark('o10:house-loaded');
  if (dbg.mode === 'projection') await initProjection();
  performance.mark('o10:projection');
  // Frozen (pixel-test) frames show the final textures: wait for the detail atlas before `ready`.
  if (dbg.freeze) await house.startDetail();
  if (dbg.freeze) return;
  spawns = await spawnsP;
  // Spawn at sweep 0 unless the URL placed the camera explicitly.
  if (!dbg.cam) player.setPose(sweepPose(spawns.find((s) => s.i === 0), eyeHeight()));
  window.__game.teleportToSweep = async (i) => { player.setPose(sweepPose(spawns.find((s) => s.i === i), eyeHeight())); render(); };
}

const nextFrame = () => new Promise((r) => requestAnimationFrame(r));
init().then(async () => {
  render();
  // `ready` = the first real frame has been presented (the GPU work above is done), not merely submitted.
  await nextFrame(); await nextFrame();
  markReady();
  // O10: the full-resolution atlas streams in after the first frame. `__game.detail` resolves once it is in place.
  // A short delay first: the upload (and its mip chain) would otherwise stall the first seconds of play.
  window.__game.detail = new Promise((r) => setTimeout(r, CONFIG.perf.detailDelayMs)).then(() => house.startDetail());
  // Offline support (P5.5): production builds only, and after the first frame so the 10 MB precache doesn't compete with loading.
  if (import.meta.env.PROD) registerServiceWorker({ onUpdate: (reload) => showUpdateToast(reload), checkMs: CONFIG.pwa.updateCheckMs }).catch(() => {});
});
