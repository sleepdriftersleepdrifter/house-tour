// Projection material (P4.1), fragment stage. Same idea as Matterport's pano shader: colour a surface point by the
// sweep's cube map in the direction from the sweep's camera to the point, expressed in the sweep's local frame.
// PANO_SLOTS is replaced by the preset's N in JS before compiling (three.js only unrolls loops with literal bounds, and
// GLSL ES 3.00 only indexes sampler arrays with constant expressions).
//   panoMat[i] = world -> sweep-local lookup frame, calibration (P3.3) included; panoWeight[i] = 0 disables slot i.
// Occlusion (P4.3): panoDepth[i] holds the linear distance from sweep i to the nearest surface in each WORLD direction
// (distance.glsl encoding). A point farther than that (+ bias) was hidden from the sweep's camera, so slot i skips it.
// With no slot left the fragment falls back to the baked mesh texture (meshMap).
uniform samplerCube panoMap[PANO_SLOTS];
uniform samplerCube panoDepth[PANO_SLOTS];
uniform vec3 panoPos[PANO_SLOTS];
uniform mat3 panoMat[PANO_SLOTS];
uniform float panoWeight[PANO_SLOTS];
uniform float occlusion; // 1 = test visibility against panoDepth, 0 = off (P4.1 behaviour)
uniform float biasM;
uniform float biasPerM;
uniform sampler2D meshMap;
varying vec3 vWorld;
varying vec2 vUv;

void main() {
  vec4 acc = vec4( 0.0 );
  #pragma unroll_loop_start
  for ( int i = 0; i < PANO_SLOTS; i ++ ) {
    if ( panoWeight[ i ] > 0.0 ) {
      vec3 ray = vWorld - panoPos[ i ];
      bool visible = true;
      if ( occlusion > 0.5 ) {
        #ifdef DEPTH_PACKED
          float sd = unpackDistance( texture( panoDepth[ i ], ray ) );
        #else
          float sd = texture( panoDepth[ i ], ray ).r;
        #endif
        float dist = length( ray );
        // sd ~ 0: cleared texel (no geometry that way), never occludes.
        visible = sd < 1e-3 || dist <= sd + biasM + biasPerM * dist;
      }
      if ( visible ) acc += panoWeight[ i ] * vec4( texture( panoMap[ i ], panoMat[ i ] * ray ).rgb, 1.0 );
    }
  }
  #pragma unroll_loop_end
  vec3 colour = acc.a > 1e-4 ? acc.rgb / acc.a : texture( meshMap, vUv ).rgb;
  gl_FragColor = vec4( colour, 1.0 );
  #include <colorspace_fragment>
}
