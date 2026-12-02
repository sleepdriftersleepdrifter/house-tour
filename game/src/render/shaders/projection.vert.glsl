// House mesh vertex stage (O6), shared by the projection (P4.1), meshtex and depth (P4.3) materials. Attributes as stored
// in house.bin (render/houseFormat.js): position = int16 chunk-local grid steps (the mesh's modelMatrix carries the chunk
// origin and posStep), uv = uint16 steps of uvStep, layer = the atlas's layer in the mesh texture array.
attribute float layer;
uniform float uvStep;
varying vec3 vWorld;
varying vec2 vUv;
varying float vLayer;
void main() {
  vec4 w = modelMatrix * vec4(position, 1.0);
  vWorld = w.xyz;
  vUv = uv * uvStep;
  vLayer = layer;
  gl_Position = projectionMatrix * viewMatrix * w;
}
