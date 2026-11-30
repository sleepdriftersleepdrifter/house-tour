// Matterport mesh texture atlases (P1.1). In `<prefix>_texture_jpg_high/`, each material `<prefix>_NNN.jpg` is not a
// whole texture but tile 0 of a pyramid of 512 px tiles: suffixes '' .1 .2 .3 = the 1024 px level (2 × 2), .4 … .19 =
// the 2048 px level (4 × 4), both column-major (tile k at column floor(k / n), row k % n). Found by matching every tile
// against the whole-atlas images in `_texture_jpg_low/` (errors 1.5-7.6 / 255 vs ~50 for unrelated images).
export const ATLAS_LEVELS = { '1k': { size: 1024, n: 2, first: 0 }, '2k': { size: 2048, n: 4, first: 4 } };

/** Tiles of one material at one level: [{ uri, x, y }] with x, y in pixels. `uri` = the material's tile-0 URI. */
export function atlasTiles(uri, level) {
  const { n, first } = ATLAS_LEVELS[level];
  const tiles = [];
  for (let k = 0; k < n * n; k++) {
    const s = first + k;
    tiles.push({ uri: s === 0 ? uri : uri.replace(/\.jpg$/, `.${s}.jpg`), x: Math.floor(k / n) * 512, y: (k % n) * 512 });
  }
  return tiles;
}
