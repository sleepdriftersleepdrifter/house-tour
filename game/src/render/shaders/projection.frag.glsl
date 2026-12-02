// Projection material (P4.1), fragment stage. Same idea as Matterport's pano shader: colour a surface point by the
// sweep's cube map in the direction from the sweep's camera to the point, expressed in the sweep's local frame.
// PANO_SLOTS is replaced by the preset's N in JS before compiling (three.js only unrolls loops with literal bounds, and
// GLSL ES 3.00 only indexes sampler arrays with constant expressions).
//   panoMat[i] = world -> sweep-local lookup frame, calibration (P3.3) included; panoWeight[i] = 0 disables slot i.
// Occlusion (P4.3): panoDepth[i] holds the linear distance from sweep i to the nearest surface in each WORLD direction
// (distance.glsl encoding). A point farther than that (+ bias) was hidden from the sweep's camera, so slot i skips it.
// Blending (P4.4): w_i = panoWeight[i] (fade x distance term, set in JS by blender.js) x visible_i x
// max(0, n . normalize(S_i - P))^normalPow, n = the flat face normal turned toward the viewer. The baked mesh texture
// (meshMap) enters with the fixed weight fallbackEps, so it only shows where no sweep sees the fragment (sum w ~ 0).
uniform samplerCube panoMap[PANO_SLOTS];
uniform samplerCube panoDepth[PANO_SLOTS];
uniform vec3 panoPos[PANO_SLOTS];
uniform mat3 panoMat[PANO_SLOTS];
uniform float panoWeight[PANO_SLOTS];
uniform float occlusion; // 1 = test visibility against panoDepth, 0 = off (P4.1 behaviour)
uniform float biasM;
uniform float biasPerM;
uniform float normalPow;
uniform float fallbackEps;
uniform sampler2DArray meshMap; // O6: one layer per atlas
varying vec3 vWorld;
varying vec2 vUv;
varying float vLayer;

void main() {
  vec4 acc = vec4( 0.0 );
  vec3 n = normalize( cross( dFdx( vWorld ), dFdy( vWorld ) ) );
  if ( dot( n, cameraPosition - vWorld ) < 0.0 ) n = - n;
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
      float facing = pow( max( 0.0, dot( n, - normalize( ray ) ) ), normalPow );
      float w = visible ? panoWeight[ i ] * facing : 0.0;
      if ( w > 0.0 ) acc += w * vec4( texture( panoMap[ i ], panoMat[ i ] * ray ).rgb, 1.0 );
    }
  }
  #pragma unroll_loop_end
  vec3 colour = ( acc.rgb + fallbackEps * texture( meshMap, vec3( vUv, vLayer ) ).rgb ) / ( acc.a + fallbackEps );
  gl_FragColor = vec4( colour, 1.0 );
  #include <colorspace_fragment>
}
