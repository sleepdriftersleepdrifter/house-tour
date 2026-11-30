// Mesh texture atlases (P1.1). house.gltf ships each material with its whole atlas at 512 px; the full-resolution atlas
// is a set of 512 px tiles in the archive, listed per material in the glTF extras (material.userData.atlas[level]).
// This draws them into one canvas per material and swaps it in as the material's map.
import * as THREE from 'three';

const TILE = 512;

async function bitmap(url) {
  const r = await fetch(url);
  if (!r.ok) throw new Error(`atlas tile ${url}: HTTP ${r.status}`);
  return createImageBitmap(await r.blob(), { imageOrientation: 'none', premultiplyAlpha: 'none', colorSpaceConversion: 'none' });
}

/** Replaces `material.map` with the assembled atlas. `baseUrl` = the glTF's URL (tile URIs are relative to it). */
export async function loadAtlas(material, level, baseUrl) {
  const tiles = material.userData.atlas?.[level];
  if (!tiles || !material.map) return;
  const size = Math.max(...tiles.map((t) => Math.max(t.x, t.y))) + TILE;
  const canvas = new OffscreenCanvas(size, size);
  const ctx = canvas.getContext('2d');
  await Promise.all(tiles.map(async (t) => {
    const bmp = await bitmap(new URL(t.uri, baseUrl).href);
    ctx.drawImage(bmp, t.x, t.y);
    bmp.close();
  }));
  const old = material.map;
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = old.colorSpace;
  tex.flipY = false; // glTF convention, like the image it replaces
  tex.wrapS = old.wrapS; tex.wrapT = old.wrapT;
  tex.magFilter = old.magFilter; tex.minFilter = old.minFilter;
  tex.anisotropy = old.anisotropy;
  material.map = tex;
  material.needsUpdate = true;
  old.dispose();
}
