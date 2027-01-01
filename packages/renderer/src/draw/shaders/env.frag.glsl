#version 300 es
precision highp float;
precision highp int;
uniform vec2 uSize;
uniform vec3 uSky;
uniform vec3 uGround;
uniform float uIntensity;
uniform vec3 uSunDir;
uniform vec3 uSunColor;
uniform float uRoughness;
uniform int uMode;
out vec4 o;
const float PI = 3.14159265359;
vec3 envBase(vec3 d) {
  float t = clamp(d.y * 0.5 + 0.5, 0.0, 1.0);
  vec3 c = mix(uGround, uSky, t) * uIntensity;
  float s = max(dot(d, uSunDir), 0.0);
  c += uSunColor * (pow(s, 512.0) * 3.0 + pow(s, 24.0) * 0.18);
  return c;
}
vec3 equirectDir(vec2 uv) {
  float phi = (uv.x - 0.5) * 2.0 * PI;
  float theta = (uv.y - 0.5) * PI;
  float ct = cos(theta);
  return vec3(ct * sin(phi), sin(theta), ct * cos(phi));
}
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
vec3 tangentFrame(vec3 n, vec2 xi) {
  vec3 up = abs(n.y) < 0.999 ? vec3(0.0, 1.0, 0.0) : vec3(1.0, 0.0, 0.0);
  vec3 tangent = normalize(cross(up, n));
  vec3 bitangent = cross(n, tangent);
  float r = sqrt(max(xi.x, 0.0));
  float phi = 2.0 * PI * xi.y;
  return normalize(tangent * (r * cos(phi)) + bitangent * (r * sin(phi)) + n * sqrt(max(1.0 - xi.x, 0.0)));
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
  vec3 N = equirectDir(uv);
  if (uMode == 0) {
    o = vec4(envBase(N), 1.0);
    return;
  }
  if (uMode == 1) {
    vec3 sum = vec3(0.0);
    for (int i = 0; i < 64; i++) {
      vec3 L = tangentFrame(N, hammersley(i, 64));
      sum += envBase(L);
    }
    o = vec4(sum / 64.0, 1.0);
    return;
  }
  vec3 R = N;
  vec3 sum = vec3(0.0);
  float weight = 0.0;
  for (int i = 0; i < 64; i++) {
    vec3 H = importanceGGX(R, uRoughness, hammersley(i, 64));
    vec3 L = normalize(2.0 * dot(R, H) * H - R);
    float NdotL = max(dot(R, L), 0.0);
    if (NdotL > 0.0) {
      sum += envBase(L) * NdotL;
      weight += NdotL;
    }
  }
  o = vec4(sum / max(weight, 1e-4), 1.0);
}
