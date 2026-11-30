// Linear-distance encoding for the depth cube maps (P4.3), shared by the depth pass and the projection shader.
// Float targets store metres in .r. RGBA8 targets (no EXT_color_buffer_(half_)float) store distance / DEPTH_RANGE_M
// packed base-255 over four bytes (the classic packDepthToRGBA scheme). 0 means "no geometry here" (cleared texel).
// src/render/depthCubes.js mirrors packDistance/unpackDistance in JS for the unit test. Keep them identical.
vec4 packDistance( float metres ) {
  float v = clamp( metres / DEPTH_RANGE_M, 0.0, 0.99999 );
  vec4 enc = fract( v * vec4( 1.0, 255.0, 65025.0, 16581375.0 ) );
  enc -= enc.yzww * vec4( 1.0 / 255.0, 1.0 / 255.0, 1.0 / 255.0, 0.0 );
  return enc;
}
float unpackDistance( vec4 enc ) {
  return dot( enc, vec4( 1.0, 1.0 / 255.0, 1.0 / 65025.0, 1.0 / 16581375.0 ) ) * DEPTH_RANGE_M;
}
