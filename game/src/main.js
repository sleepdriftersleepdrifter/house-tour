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
import { createProjectionMaterial, DEFAULT_CONVENTION } from './render/projectionMaterial.js';
import { loadAtlas } from './render/meshAtlas.js';
import { parseDebug, installDebug } from './debug.js';

const dbg = parseDebug();
const renderer = new THREE.WebGLRenderer({ antialias: true, preserveDrawingBuffer: dbg.freeze });
renderer.setPixelRatio(Math.min(devicePixelRatio, 2));
document.body.appendChild(renderer.domElement);

const scene = new THREE.Scene();
scene.background = new THREE.Color(0x000000);
const camera = new THREE.PerspectiveCamera(CONFIG.camera.fov, 1, CONFIG.camera.near, CONFIG.camera.far);
const mixer = createMixer();
const player = createController(camera, mixer);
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
const markReady = installDebug({ renderer, camera, scene, render, mixer, player: dbg.freeze ? null : player, get tiles() { return tilesCtx.tiles; } }, dbg);
resize();

// Unlit baked mesh: the photos already contain the lighting. Returns the meshes (for material swaps).
const meshes = [];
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
  // Full-resolution texture atlases (P1.1) on desktop; phones / quality=low keep the glTF's 512 px atlases (CONFIG).
  const level = dbg.quality === 'low' || matchMedia('(pointer: coarse)').matches ? CONFIG.meshTexture.mobile : CONFIG.meshTexture.desktop;
  const houseUrl = new URL(CONFIG.viewer.houseUrl, location.href).href;
  if (level) await Promise.all([...mats.values()].map((m) => loadAtlas(m, level, houseUrl)));
  scene.add(gltf.scene);
  if (!dbg.freeze) player.setCollider(createBVH(buildCollisionGeometry(gltf.scene)));
  // Upload every texture (and its mipmaps) and compile the shaders now, not on whichever later frame first sees
  // them: otherwise the first turn after spawning hitches (~1 s in software GL) and `ready` comes too early.
  for (const m of mats.values()) if (m.map) renderer.initTexture(m.map);
  await renderer.compileAsync(scene, camera);
  render();
}

let spawns = null;
let gyro = null;
if (!dbg.freeze) {
  attachKeyboardMouse(mixer, renderer.domElement);
  if (matchMedia('(pointer: coarse)').matches) {
    attachTouch(mixer, renderer.domElement, createJoystick());
    let toast = null;
    const button = createGyroButton(() => gyro.toggle());
    gyro = createGyro({
      mixer, fake: dbg.gyro === 'fake',
      getYaw: () => player.getState().yaw * Math.PI / 180,
      onChange: (s) => { button.set(s); if (s.available) toast?.close(); },
      onFallback: (reason) => {
        toast?.close();
        toast = showToast(reason === 'denied'
          ? 'Motion access was denied. Drag to look around instead.'
          : 'No motion sensor found. Drag to look around instead.');
      },
    });
    showStartOverlay(() => gyro.start());
  }
  // Render only when the view changed: a continuous loop starves software-GL environments (CI).
  let last = performance.now();
  const tick = (now) => {
    let moved = false;
    if (spawns) {
      const cam = camera.position;
      if (mixer.consumeRespawn() || hasFallen(spawns, cam.y)) {
        player.setPose(sweepPose(nearestSweep(spawns, cam.toArray())));
        moved = true;
      }
    }
    gyro?.update();
    if (player.update((now - last) / 1000) || moved) render();
    last = now;
    requestAnimationFrame(tick);
  };
  requestAnimationFrame(tick);
}

async function initTiles() {
  const [{ sweeps }, cal] = await Promise.all([CONFIG.sweepsUrl, CONFIG.calibrationUrl].map((u) => fetch(u).then((r) => r.json())));
  tilesCtx.sweeps = sweeps;
  tilesCtx.calibration = cal;
  tilesCtx.tiles = createTileLoader({ renderer, sweeps, faceMap: cal.faceMap, tileOrder: cal.tileOrder });
}

// Debug view (P3.3): the mesh coloured by one sweep's panorama via the projection material. `__game.projection`
// lets the calibration search switch sweep, convention and meshtex without reloading.
async function initProjection() {
  const { sweeps, tiles, calibration } = tilesCtx;
  const proj = createProjectionMaterial();
  // A searched convention is used only once its calibration passed; until then Matterport's (from showcase.js).
  proj.setConvention(calibration.projection?.passed ? calibration.projection.winner : DEFAULT_CONVENTION);
  const setMeshtex = (on) => { for (const m of meshes) m.material = on ? m.userData.meshtex : proj.material; };
  const i = dbg.sweep ?? 0;
  proj.setSweep(sweeps[i], await tiles.get(i, dbg.res ?? '1k'));
  setMeshtex(false);
  if (!dbg.cam) {
    camera.position.fromArray(sweeps[i].pos);
    camera.rotation.set((dbg.pitch ?? 0) * Math.PI / 180, (dbg.yaw ?? 0) * Math.PI / 180, 0, 'YXZ');
  }
  await renderer.compileAsync(scene, camera);
  window.__game.projection = {
    proj, setMeshtex, sweeps, render,
    programs: () => renderer.info.programs.length,
    calibrate: async (opts) => (await import('./render/calibrate.js')).runCalibration({ renderer, scene, camera, tiles, sweeps, proj, setMeshtex }, opts),
  };
}

async function init() {
  await initTiles();
  if (dbg.mode === 'skybox') {
    // Debug view (P3.2): just the sweep's cube map as the background, no mesh.
    scene.background = await tilesCtx.tiles.get(dbg.sweep ?? 0, dbg.res ?? '1k');
    return;
  }
  await loadHouse();
  if (dbg.mode === 'projection') return initProjection();
  if (dbg.freeze) return;
  spawns = await loadSpawns();
  // Spawn at sweep 0 unless the URL placed the camera explicitly.
  if (!dbg.cam) player.setPose(sweepPose(spawns.find((s) => s.i === 0)));
}

const nextFrame = () => new Promise((r) => requestAnimationFrame(r));
init().then(async () => {
  render();
  // `ready` = the first real frame has been presented (the GPU work above is done), not merely submitted.
  await nextFrame(); await nextFrame();
  markReady();
});
