// Depth pass (P4.3): linear distance from the sweep (origin) to the surface, not NDC depth.
uniform vec3 origin;
varying vec3 vWorld;
void main() {
  float d = length( vWorld - origin );
  #ifdef DEPTH_PACKED
    gl_FragColor = packDistance( d );
  #else
    gl_FragColor = vec4( d, 0.0, 0.0, 1.0 );
  #endif
}
