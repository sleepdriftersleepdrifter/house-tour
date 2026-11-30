// Projection material (P4.1), fragment stage. Same idea as Matterport's pano shader: colour a surface point by the
// sweep's cube map in the direction from the sweep's camera to the point, expressed in the sweep's local frame.
// PANO_SLOTS is replaced by the preset's N in JS before compiling (three.js only unrolls loops with literal bounds, and
// GLSL ES 3.00 only indexes sampler arrays with constant expressions).
//   panoMat[i] = world -> sweep-local lookup frame, calibration (P3.3) included; panoWeight[i] = 0 disables slot i.
// With no active slot the fragment falls back to the baked mesh texture (meshMap).
uniform samplerCube panoMap[PANO_SLOTS];
uniform vec3 panoPos[PANO_SLOTS];
uniform mat3 panoMat[PANO_SLOTS];
uniform float panoWeight[PANO_SLOTS];
uniform sampler2D meshMap;
varying vec3 vWorld;
varying vec2 vUv;

void main() {
  vec4 acc = vec4(0.0);
  #pragma unroll_loop_start
  for ( int i = 0; i < PANO_SLOTS; i ++ ) {
    if ( panoWeight[ i ] > 0.0 ) {
      acc += panoWeight[ i ] * vec4( texture( panoMap[ i ], panoMat[ i ] * ( vWorld - panoPos[ i ] ) ).rgb, 1.0 );
    }
  }
  #pragma unroll_loop_end
  vec3 colour = acc.a > 1e-4 ? acc.rgb / acc.a : texture( meshMap, vUv ).rgb;
  gl_FragColor = vec4( colour, 1.0 );
  #include <colorspace_fragment>
}
