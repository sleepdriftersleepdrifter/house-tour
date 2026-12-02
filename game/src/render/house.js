// The house mesh at runtime (O6): house.json + house.bin (render/houseFormat.js) arrive pre-chunked, so each chunk is
// one mesh straight from its typed arrays (frustum culling works per chunk, and there is no chunking pass at load).
// Every chunk shares one material: the meshtex material here, or the projection material (render/projectionMaterial.js).
import * as THREE from 'three';
import { decodeHouse } from './houseFormat.js';
import vertexShader from './shaders/projection.vert.glsl?raw';
import fragmentShader from './shaders/meshtex.frag.glsl?raw';

/** Fetches and decodes the house. `url` = house.json (absolute); the bin is resolved relative to it. */
export async function fetchHouse(url) {
  const get = async (u) => {
    const r = await fetch(u);
    if (!r.ok) throw new Error(`house: ${u}: HTTP ${r.status}`);
    return r;
  };
  const manifest = await (await get(url)).json();
  const bin = await (await get(new URL(manifest.bin, url).href)).arrayBuffer();
  return decodeHouse(manifest, bin);
}

/** One mesh per chunk. The chunk origin and the position grid step are the mesh transform (the GPU dequantizes). */
export function buildHouseMeshes(house, material) {
  return house.chunks.map((c) => {
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(c.position, 3));
    g.setAttribute('uv', new THREE.BufferAttribute(c.uv, 2));
    g.setAttribute('layer', new THREE.BufferAttribute(c.layer, 1));
    g.setIndex(new THREE.BufferAttribute(c.index, 1));
    g.computeBoundingBox();
    g.computeBoundingSphere();
    const m = new THREE.Mesh(g, material);
    m.name = `house#${c.key}`;
    m.position.fromArray(c.origin).multiplyScalar(house.posStep);
    m.scale.setScalar(house.posStep);
    return m;
  });
}

/** The unlit baked mesh texture (mode=meshtex, and the projection's fallback colour). */
export function createMeshTexMaterial({ map, uvStep }) {
  return new THREE.ShaderMaterial({
    name: 'MeshTexMaterial', vertexShader, fragmentShader, side: THREE.DoubleSide,
    uniforms: { meshMap: { value: map }, uvStep: { value: uvStep } },
  });
}
