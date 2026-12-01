import * as THREE from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { CONFIG } from './config.js';
import { createMixer } from './input/mixer.js';
import { attachKeyboardMouse } from './input/keyboardMouse.js';
import { createController } from './player/controller.js';
import { buildCollisionGeometry, createBVH } from './player/collision.js';
import { loadSpawns, sweepPose, nearestSweep, hasFallen } from './player/spawn.js';
import { attachTouch } from './input/touch.js';
import { createJoystick } from './ui/joystick.js';
import { createGyro } from './input/gyro.js';
import { createGyroButton } from './ui/gyroButton.js';
import { showToast } from './ui/toast.js';
import { showStartOverlay } from './ui/startOverlay.js';
import { createTileLoader } from './sweeps/tileLoader.js';
import { createProjectionMaterial, panoMatrix } from './render/projectionMaterial.js';
import { loadAtlas } from './render/meshAtlas.js';
import { chunkMesh } from './render/chunks.js';
import { createDepthCubes, chooseDepthFormat } from './render/depthCubes.js';
import { createSelector } from './sweeps/selector.js';
import { createBlender } from './render/blender.js';
import { createStreamer } from './sweeps/streamer.js';
import { parseDebug, installDebug } from './debug.js';
import { createSettings, detectPreset, deviceFacts, resolveQuality } from './settings.js';
import { createSettingsPanel } from './ui/settingsPanel.js';
import { showUpdateToast } from './ui/updateToast.js';
import { initInstall, requestFullscreenIfInstalled } from './pwa/install.js';
import { registerServiceWorker } from './pwa/register.js';

const dbg = parseDebug();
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

const render = () => renderer.render(scene, camera);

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
const markReady = installDebug({ quality: preset, settings, renderer, camera, scene, render, mixer, player: dbg.freeze ? null : player, get tiles() { return tilesCtx.tiles; } }, dbg);
resize();

// Unlit baked mesh: the photos already contain the lighting. Returns the meshes (for material swaps).
const meshes = [];
let houseBVH = null;
async function loadHouse() {
  const gltf = await new GLTFLoader().loadAsync(CONFIG.viewer.houseUrl);
  const mats = new Map();
  gltf.scene.traverse((o) => {
    if (!o.isMesh) return;
    meshes.push(o);
    const src = o.material;
    if (!mats.has(src)) {
      const m = new THREE.MeshBasicMaterial({ map: src.map, side: THREE.DoubleSide });
      m.userData.atlas = src.userData.atlas;
      mats.set(src, m);
    }
    o.material = mats.get(src);
    o.userData.meshtex = o.material;
  });
  // Full-resolution texture atlases (P1.1) on High; Low keeps the glTF's 512 px atlases (CONFIG).
  const level = CONFIG.meshTexture[preset];
  const houseUrl = new URL(CONFIG.viewer.houseUrl, location.href).href;
  if (level) await Promise.all([...mats.values()].map((m) => loadAtlas(m, level, houseUrl)));
  scene.add(gltf.scene);
  if (!dbg.freeze || dbg.mode === 'projection') houseBVH = createBVH(buildCollisionGeometry(gltf.scene));
  if (!dbg.freeze) player.setCollider(houseBVH);
  // Split the atlas meshes into spatial chunks so frustum culling works (render/chunks.js). Done after the collision
  // geometry is built, which doesn't need them.
  const split = CONFIG.player.floorHeights.slice(1).map((h, k) => (CONFIG.player.floorHeights[k] + h) / 2);
  for (const o of meshes.splice(0)) {
    const parts = chunkMesh(o, CONFIG.render.chunkM, split);
    o.parent.add(...parts);
    o.removeFromParent();
    meshes.push(...parts);
  }
  // Upload every texture (and its mipmaps) and compile the shaders now, not on whichever later frame first sees
  // them: otherwise the first turn after spawning hitches (~1 s in software GL) and `ready` comes too early.
  for (const m of mats.values()) if (m.map) renderer.initTexture(m.map);
  await renderer.compileAsync(scene, camera);
  render();
}

let spawns = null;
let gyro = null;
const gyroConfig = { ...CONFIG.input.gyro, smoothing: settings.get().gyroSmoothing }; // live copy: the settings panel edits it
const live = { projection: null }; // per-frame hook set by initProjection when walking with mode=projection
if (!dbg.freeze) {
  attachKeyboardMouse(mixer, renderer.domElement, { sens: () => settings.get().mouseSens });
  if (matchMedia('(pointer: coarse)').matches) {
    attachTouch(mixer, renderer.domElement, createJoystick(), { sens: () => settings.get().touchSens });
    let toast = null;
    const button = createGyroButton(() => gyro.toggle());
    gyro = createGyro({
      mixer, fake: dbg.gyro === 'fake', config: gyroConfig,
      getYaw: () => player.getState().yaw * Math.PI / 180,
      onChange: (s) => { button.set(s); if (s.available) toast?.close(); },
      onFallback: (reason) => {
        toast?.close();
        toast = showToast(reason === 'denied'
          ? 'Motion access was denied. Drag to look around instead.'
          : 'No motion sensor found. Drag to look around instead.');
      },
    });
    // Installed app: go fullscreen on this tap (a user gesture). The gyro permission request (iOS asks per app) stays in it too.
    showStartOverlay(() => { requestFullscreenIfInstalled(); return gyro.start(); });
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
  const proj = createProjectionMaterial({ slots, depthFormat });
  const depths = createDepthCubes({ renderer, scene, size: CONFIG.depth.size[preset], format: depthFormat });
  const selector = createSelector(sweeps, houseBVH, { n: slots });
  const res = dbg.res ?? '1k';
  proj.setOcclusion(dbg.occlusion !== 0);
  // Blended multi-sweep projection (P4.4): selector -> blender -> slot uniforms.
  const blender = createBlender({
    proj, sweeps,
    load: async (id) => { const cube = await streamer.load1k(id); return { cube, depth: depths.get(sweeps[id], blender.keep) }; },
  });
  // Resolution streaming (P4.5). (?res= only applies to the single-sweep test modes: showSweep / showAt.)
  const streamer = createStreamer({ tiles, blender, sweeps, maxRes: CONFIG.tiles.maxRes[preset] });
  const setMeshtex = (on) => { for (const m of meshes) m.material = on ? m.userData.meshtex : proj.materialFor(m.userData.meshtex); };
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
  await renderer.compileAsync(scene, camera);
  window.__game.projection = {
    proj, setMeshtex, sweeps, render, showSweep, showAt, startWalk, walkFrame, walkMove, walkBlend,
    blendState: () => blender.state(),
    streamer, blender, depths,
    setOcclusion: (on) => { proj.setOcclusion(on); render(); },
    depthStats: () => depths.stats(),
    programs: () => renderer.info.programs.length,
    calibrate: async (opts) => (await import('./render/calibrate.js')).runCalibration({ renderer, scene, camera, tiles, sweeps, proj, setMeshtex }, opts),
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
  await initTiles();
  if (dbg.mode === 'skybox') return initSkybox();
  await loadHouse();
  if (dbg.mode === 'projection') await initProjection();
  if (dbg.freeze) return;
  spawns = await loadSpawns();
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
  // Offline support (P5.5): production builds only, and after the first frame so the 10 MB precache doesn't compete with loading.
  if (import.meta.env.PROD) registerServiceWorker({ onUpdate: (reload) => showUpdateToast(reload), checkMs: CONFIG.pwa.updateCheckMs }).catch(() => {});
});
