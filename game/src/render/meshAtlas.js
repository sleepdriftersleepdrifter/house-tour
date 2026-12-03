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
 * The (empty) atlas array for `level`, its storage allocated with the full mip chain. `touch` (O9) writes a pixel to every
 * level of every layer, so the driver's clear of the new storage (~290 MB for 2k) happens now (before `ready`), not in
 * the frame of the first tile upload.
 */
export function createAtlasArray(renderer, layers, level, { touch = true } = {}) {
  const { size } = atlasSources(layers, level);
  const tex = new THREE.DataArrayTexture(null, size, size, layers.length);
  tex.name = `meshAtlas-${level ?? '512'}`;
  tex.source.dataReady = false; // three allocates the storage (texStorage3D); the tiles are uploaded below
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.wrapS = tex.wrapT = THREE.ClampToEdgeWrapping;
  tex.magFilter = THREE.LinearFilter;
  tex.minFilter = THREE.LinearMipmapLinearFilter;
  tex.generateMipmaps = true; // three allocates the full mip chain
  tex.mipmapsAutoUpdate = false; // ... but must not generate it from the empty storage at init (O9)
  tex.needsUpdate = true;
  renderer.initTexture(tex);
  if (touch) {
    const gl = renderer.getContext(), px = new Uint8Array(4);
    renderer.state.bindTexture(gl.TEXTURE_2D_ARRAY, renderer.properties.get(tex).__webglTexture);
    gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, false);
    gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, false);
    for (let mip = 0; size >> mip >= 1; mip++) for (let l = 0; l < layers.length; l++) gl.texSubImage3D(gl.TEXTURE_2D_ARRAY, mip, 0, 0, l, 1, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, px);
  }
  return tex;
}

/**
 * The atlas texture array for `level` (CONFIG.meshTexture[preset]). `baseUrl` = house.json's URL (tile URIs are relative
 * to it). Sampled like the glTF textures it replaces: sRGB, trilinear, clamped, V = 0 at the image top (no flip).
 * `pacer` (O9, render/pacer.js): the uploads go through its per-frame byte budget (priority 1 before `ready`, 2 after).
 * With a pacer, a full-resolution array also gets its mip chain uploaded level by level instead of one generateMipmap
 * (a 2k array's is ~330 ms of GPU time in one frame under software GL): the levels above 512 px are the tiles scaled
 * down, and 512 px and below are the layer's own 512 px whole atlas (the same image) scaled down.
 */
export async function loadAtlasArray(renderer, layers, level, baseUrl, { pacer = null, priority = 1, tex = createAtlasArray(renderer, layers, level, { touch: false }) } = {}) {
  const { size, tiles } = atlasSources(layers, level);
  const gl = renderer.getContext();
  const upload = (t, bmp, mip = 0) => {
    renderer.state.bindTexture(gl.TEXTURE_2D_ARRAY, renderer.properties.get(tex).__webglTexture);
    gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, false);
    gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, false);
    gl.pixelStorei(gl.UNPACK_COLORSPACE_CONVERSION_WEBGL, gl.NONE);
    gl.pixelStorei(gl.UNPACK_ALIGNMENT, 4);
    gl.texSubImage3D(gl.TEXTURE_2D_ARRAY, mip, t.x >> mip, t.y >> mip, t.layer, bmp.width, bmp.height, 1, gl.RGBA, gl.UNSIGNED_BYTE, bmp);
  };
  const put = (t, bmp, mip = 0) => (pacer
    ? pacer.upload(bmp.width * bmp.height * 4, () => { upload(t, bmp, mip); bmp.close(); }, priority)
    : (upload(t, bmp, mip), bmp.close()));
  const scaled = (bmp, px) => createImageBitmap(bmp, { resizeWidth: px, resizeHeight: px, resizeQuality: 'medium', premultiplyAlpha: 'none', colorSpaceConversion: 'none' });
  const manual = !!(pacer && level);
  const top = Math.log2(size / TILE); // mip levels above 512 px: 1 for 1k, 2 for 2k
  await Promise.all(tiles.map(async (t) => {
    const bmp = await bitmap(new URL(t.uri, baseUrl).href);
    if (manual) for (let mip = 1; mip < top; mip++) await put(t, await scaled(bmp, TILE >> mip), mip);
    await put(t, bmp);
  }));
  if (manual) {
    const levels = Math.log2(size) + 1;
    await Promise.all(layers.map(async (l, layer) => {
      const low = await bitmap(new URL(l.low, baseUrl).href);
      for (let mip = levels - 1; mip > top; mip--) await put({ x: 0, y: 0, layer }, await scaled(low, size >> mip), mip);
      await put({ x: 0, y: 0, layer }, low, top);
    }));
    return tex;
  }
  renderer.state.bindTexture(gl.TEXTURE_2D_ARRAY, renderer.properties.get(tex).__webglTexture);
  gl.generateMipmap(gl.TEXTURE_2D_ARRAY);
  return tex;
}
