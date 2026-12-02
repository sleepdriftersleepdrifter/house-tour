// Meshtex material (O6): the baked mesh texture, unlit (the photos already contain the lighting). One material for the
// whole house: every atlas is a layer of the meshMap texture array (the GPU rounds vLayer to the nearest layer).
uniform sampler2DArray meshMap;
varying vec2 vUv;
varying float vLayer;
void main() {
  gl_FragColor = vec4( texture( meshMap, vec3( vUv, vLayer ) ).rgb, 1.0 );
  #include <colorspace_fragment>
}
