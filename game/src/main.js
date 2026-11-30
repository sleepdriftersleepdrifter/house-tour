import * as THREE from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { CONFIG } from './config.js';
import { createMixer } from './input/mixer.js';
import { attachKeyboardMouse } from './input/keyboardMouse.js';
import { createController } from './player/controller.js';
import { buildCollisionGeometry, createBVH } from './player/collision.js';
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

const markReady = installDebug({ renderer, camera, scene, render, player: dbg.freeze ? null : player }, dbg);
resize();

// Unlit baked mesh: the photos already contain the lighting.
async function loadHouse() {
  const gltf = await new GLTFLoader().loadAsync(CONFIG.viewer.houseUrl);
  const mats = new Map();
  gltf.scene.traverse((o) => {
    if (!o.isMesh) return;
    const src = o.material;
    if (!mats.has(src)) mats.set(src, new THREE.MeshBasicMaterial({ map: src.map, side: THREE.DoubleSide }));
    o.material = mats.get(src);
  });
  scene.add(gltf.scene);
  if (!dbg.freeze) player.setCollider(createBVH(buildCollisionGeometry(gltf.scene)));
  // Wait for textures to finish uploading before the first frame.
  render();
}

if (!dbg.freeze) {
  attachKeyboardMouse(mixer, renderer.domElement);
  // Render only when the view changed: a continuous loop starves software-GL environments (CI).
  let last = performance.now();
  const tick = (now) => {
    if (player.update((now - last) / 1000)) render();
    last = now;
    requestAnimationFrame(tick);
  };
  requestAnimationFrame(tick);
}

loadHouse().then(() => {
  render();
  markReady();
});
