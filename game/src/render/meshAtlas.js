// Mesh texture atlases (P1.1; O6: one texture array). house.json lists, per atlas layer, its whole atlas at 512 px (`low`)
// and the full-resolution atlas as 512 px tiles in the archive (`atlas[level]`). Every layer goes into ONE
// DataArrayTexture, so the whole house draws with one material. Tiles are uploaded straight from their ImageBitmaps into
// their place in the array (no canvas, no CPU-side copy of the 13 layers), then the mip chain is generated once.
import * as THREE from 'three';

const TILE = 512;

/** { size, tiles: [{ uri, x, y, layer }] } for a quality level: null = the 512 px whole atlases, '1k' | '2k' = the tile pyramid. */
export function atlasSources(layers, level) {
  const tiles = layers.flatMap((l, layer) => (level ? l.atlas[level] : [{ uri: l.low, x: 0, y: 0 }]).map((t) => ({ ...t, layer })));
  const size = Math.max(...tiles.map((t) => Math.max(t.x, t.y))) + TILE;
  return { size, tiles };
}

async function bitmap(url) {
  const r = await fetch(url);
  if (!r.ok) throw new Error(`atlas tile ${url}: HTTP ${r.status}`);
  return createImageBitmap(await r.blob(), { imageOrientation: 'none', premultiplyAlpha: 'none', colorSpaceConversion: 'none' });
}

/**
 * The atlas texture array for `level` (CONFIG.meshTexture[preset]). `baseUrl` = house.json's URL (tile URIs are relative
 * to it). Sampled like the glTF textures it replaces: sRGB, trilinear, clamped, V = 0 at the image top (no flip).
 * `pacer` (O9, render/pacer.js): the tile uploads go through its per-frame byte budget (priority 1 before `ready`, 2 after).
 */
export async function loadAtlasArray(renderer, layers, level, baseUrl, { pacer = null, priority = 1 } = {}) {
  const { size, tiles } = atlasSources(layers, level);
  const tex = new THREE.DataArrayTexture(null, size, size, layers.length);
  tex.name = `meshAtlas-${level ?? '512'}`;
  tex.source.dataReady = false; // three allocates the storage (texStorage3D); the tiles are uploaded below
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.wrapS = tex.wrapT = THREE.ClampToEdgeWrapping;
  tex.magFilter = THREE.LinearFilter;
  tex.minFilter = THREE.LinearMipmapLinearFilter;
  tex.generateMipmaps = true;
  tex.needsUpdate = true;
  renderer.initTexture(tex);
  const gl = renderer.getContext();
  const upload = (t, bmp) => {
    renderer.state.bindTexture(gl.TEXTURE_2D_ARRAY, renderer.properties.get(tex).__webglTexture);
    gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, false);
    gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, false);
    gl.pixelStorei(gl.UNPACK_COLORSPACE_CONVERSION_WEBGL, gl.NONE);
    gl.pixelStorei(gl.UNPACK_ALIGNMENT, 4);
    gl.texSubImage3D(gl.TEXTURE_2D_ARRAY, 0, t.x, t.y, t.layer, bmp.width, bmp.height, 1, gl.RGBA, gl.UNSIGNED_BYTE, bmp);
  };
  await Promise.all(tiles.map(async (t) => {
    const bmp = await bitmap(new URL(t.uri, baseUrl).href);
    const put = () => { upload(t, bmp); bmp.close(); };
    if (pacer) await pacer.upload(bmp.width * bmp.height * 4, put, priority);
    else put();
  }));
  renderer.state.bindTexture(gl.TEXTURE_2D_ARRAY, renderer.properties.get(tex).__webglTexture);
  gl.generateMipmap(gl.TEXTURE_2D_ARRAY);
  return tex;
}
