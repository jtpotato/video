#version 300 es
precision highp float;
precision highp int;
in vec3 vWorldPos;
in vec3 vNormal;
in vec2 vUv;
uniform mat4 uView;
uniform vec3 uBaseColor;
uniform float uRoughness;
uniform float uMetalness;
uniform vec3 uEmissive;
uniform highp sampler2D uNormalMap;
uniform float uNormalStrength;
uniform float uUvScale;
layout(location = 0) out vec4 oAlbedoMetal;
layout(location = 1) out vec4 oNormalRough;
layout(location = 2) out vec4 oEmissive;
vec3 perturbNormal(vec3 N, vec3 worldPos, vec2 uv) {
  vec3 dpdx = dFdx(worldPos);
  vec3 dpdy = dFdy(worldPos);
  vec2 duvdx = dFdx(uv);
  vec2 duvdy = dFdy(uv);
  vec3 T = dpdx * duvdy.y - dpdy * duvdx.y;
  vec3 B = dpdy * duvdx.x - dpdx * duvdy.x;
  if (length(T) < 1e-8 || length(B) < 1e-8) {
    return N;
  }
  T = normalize(T - N * dot(N, T));
  B = normalize(B - N * dot(N, B) - T * dot(T, B));
  vec3 mapN = texture(uNormalMap, uv).xyz * 2.0 - 1.0;
  return normalize(T * mapN.x * uNormalStrength + B * mapN.y * uNormalStrength + N * mapN.z);
}
void main() {
  vec3 N = normalize(vNormal);
  vec2 uv = vUv * uUvScale;
  if (uNormalStrength > 0.0) {
    N = perturbNormal(N, vWorldPos, uv);
  }
  vec3 viewNormal = normalize(mat3(uView) * N);
  oAlbedoMetal = vec4(uBaseColor, clamp(uMetalness, 0.0, 1.0));
  oNormalRough = vec4(viewNormal * 0.5 + 0.5, clamp(uRoughness, 0.04, 1.0));
  oEmissive = vec4(uEmissive, 1.0);
}
