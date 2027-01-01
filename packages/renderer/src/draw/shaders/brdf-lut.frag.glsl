#version 300 es
precision highp float;
precision highp int;
uniform vec2 uSize;
out vec4 o;
const float PI = 3.14159265359;
float radicalInverse(uint bits) {
  bits = (bits << 16u) | (bits >> 16u);
  bits = ((bits & 0x55555555u) << 1u) | ((bits & 0xAAAAAAAAu) >> 1u);
  bits = ((bits & 0x33333333u) << 2u) | ((bits & 0xCCCCCCCCu) >> 2u);
  bits = ((bits & 0x0F0F0F0Fu) << 4u) | ((bits & 0xF0F0F0F0u) >> 4u);
  bits = ((bits & 0x00FF00FFu) << 8u) | ((bits & 0xFF00FF00u) >> 8u);
  return float(bits) * 2.3283064365386963e-10;
}
vec2 hammersley(int i, int n) {
  return vec2(float(i) / float(n), radicalInverse(uint(i)));
}
vec3 importanceGGX(vec3 n, float roughness, vec2 xi) {
  float a = roughness * roughness;
  float phi = 2.0 * PI * xi.x;
  float cosTheta = sqrt((1.0 - xi.y) / (1.0 + (a * a - 1.0) * xi.y));
  float sinTheta = sqrt(max(1.0 - cosTheta * cosTheta, 0.0));
  vec3 h = vec3(cos(phi) * sinTheta, sin(phi) * sinTheta, cosTheta);
  vec3 up = abs(n.y) < 0.999 ? vec3(0.0, 1.0, 0.0) : vec3(1.0, 0.0, 0.0);
  vec3 tangent = normalize(cross(up, n));
  vec3 bitangent = cross(n, tangent);
  return normalize(tangent * h.x + bitangent * h.y + n * h.z);
}
void main() {
  vec2 uv = gl_FragCoord.xy / uSize;
  float NdotV = max(uv.x, 1e-4);
  float roughness = clamp(uv.y, 0.04, 1.0);
  vec3 V = vec3(sqrt(max(1.0 - NdotV * NdotV, 0.0)), 0.0, NdotV);
  vec3 N = vec3(0.0, 0.0, 1.0);
  float A = 0.0;
  float B = 0.0;
  for (int i = 0; i < 64; i++) {
    vec3 H = importanceGGX(N, roughness, hammersley(i, 64));
    vec3 L = normalize(2.0 * dot(V, H) * H - V);
    float NdotL = max(L.z, 0.0);
    float NdotH = max(H.z, 0.0);
    float VdotH = max(dot(V, H), 0.0);
    if (NdotL > 0.0) {
      float a = roughness * roughness;
      float a2 = a * a;
      float d = NdotH * NdotH * (a2 - 1.0) + 1.0;
      float D = a2 / (PI * d * d + 1e-6);
      float k = (roughness + 1.0) * (roughness + 1.0) / 8.0;
      float G = (NdotV / (NdotV * (1.0 - k) + k)) * (NdotL / (NdotL * (1.0 - k) + k));
      float gVis = G * VdotH / max(NdotH * NdotV, 1e-4);
      float Fc = pow(1.0 - VdotH, 5.0);
      A += (1.0 - Fc) * gVis;
      B += Fc * gVis;
    }
  }
  o = vec4(A / 64.0, B / 64.0, 0.0, 1.0);
}
