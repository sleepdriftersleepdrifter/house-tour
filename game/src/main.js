import * as THREE from 'three';
import { CONFIG } from './config.js';
import { parseDebug, installDebug } from './debug.js';

const dbg = parseDebug();
const renderer = new THREE.WebGLRenderer({ antialias: true, preserveDrawingBuffer: dbg.freeze });
renderer.setPixelRatio(Math.min(devicePixelRatio, 2));
document.body.appendChild(renderer.domElement);

const scene = new THREE.Scene();
scene.background = new THREE.Color(0x203040);
const camera = new THREE.PerspectiveCamera(CONFIG.camera.fov, 1, CONFIG.camera.near, CONFIG.camera.far);
camera.position.set(0, 0, 3);
scene.add(new THREE.AmbientLight(0xffffff, 0.6));
const sun = new THREE.DirectionalLight(0xffffff, 2);
sun.position.set(2, 3, 4);
scene.add(sun);
const cube = new THREE.Mesh(new THREE.BoxGeometry(1, 1, 1), new THREE.MeshStandardMaterial({ color: 0xe0a040 }));
scene.add(cube);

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

if (dbg.freeze) {
  cube.rotation.set(0.5, 0.7, 0); // deterministic frame, no animation loop
  render();
} else {
  renderer.setAnimationLoop((t) => {
    cube.rotation.set(t / 1000, t / 1500, 0);
    render();
  });
}
markReady();
