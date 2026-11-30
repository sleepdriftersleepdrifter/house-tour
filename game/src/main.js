import * as THREE from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';
import { CONFIG } from './config.js';
import { parseDebug, installDebug } from './debug.js';

const dbg = parseDebug();
const renderer = new THREE.WebGLRenderer({ antialias: true, preserveDrawingBuffer: dbg.freeze });
renderer.setPixelRatio(Math.min(devicePixelRatio, 2));
document.body.appendChild(renderer.domElement);

const scene = new THREE.Scene();
scene.background = new THREE.Color(0x000000);
const camera = new THREE.PerspectiveCamera(CONFIG.camera.fov, 1, CONFIG.camera.near, CONFIG.camera.far);
camera.position.set(...CONFIG.viewer.startPos);
camera.lookAt(...CONFIG.viewer.startTarget);

const render = () => renderer.render(scene, camera);

function resize() {
  const w = dbg.w || innerWidth, h = dbg.h || innerHeight;
  renderer.setSize(w, h);
  camera.aspect = w / h;
  camera.updateProjectionMatrix();
  render();
}
addEventListener('resize', resize);

const markReady = installDebug({ renderer, camera, scene, render }, dbg);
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
  // Wait for textures to finish uploading before the first frame.
  render();
}

let controls = null;
if (!dbg.freeze) {
  controls = new OrbitControls(camera, renderer.domElement);
  controls.target.set(...CONFIG.viewer.startTarget);
  controls.update();
  // Render on demand: a continuous loop starves software-GL environments (CI) for no benefit.
  controls.addEventListener('change', render);
}

loadHouse().then(() => {
  render();
  markReady();
});
