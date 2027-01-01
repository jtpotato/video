#version 300 es
precision highp float;
precision highp int;
in vec3 vWorldPos;
in vec3 vNormal;
in vec2 vUv;
out vec4 o;
uniform vec3 uCameraPos;
uniform vec3 uBaseColor;
uniform float uRoughness;
uniform float uMetalness;
uniform vec3 uEmissive;
uniform highp sampler2D uNormalMap;
uniform float uNormalStrength;
uniform float uUvScale;
uniform vec3 uLightDir[4];
uniform vec3 uLightColor[4];
uniform int uDirCount;
uniform vec3 uPointPos[4];
uniform vec3 uPointColor[4];
uniform int uPointCount;
uniform vec3 uEnvSky;
uniform vec3 uEnvGround;
uniform float uEnvIntensity;

const float PI = 3.14159265359;

float distributionGGX(float NdotH, float roughness) {
  float a = roughness * roughness;
  float a2 = a * a;
  float denom = NdotH * NdotH * (a2 - 1.0) + 1.0;
  return a2 / max(PI * denom * denom, 1e-6);
}

float geometrySchlickGGX(float NdotX, float roughness) {
  float r = roughness + 1.0;
  float k = (r * r) / 8.0;
  return NdotX / max(NdotX * (1.0 - k) + k, 1e-6);
}

float geometrySmith(float NdotV, float NdotL, float roughness) {
  return geometrySchlickGGX(NdotV, roughness) * geometrySchlickGGX(NdotL, roughness);
}

vec3 fresnelSchlick(float cosTheta, vec3 F0) {
  return F0 + (1.0 - F0) * pow(clamp(1.0 - cosTheta, 0.0, 1.0), 5.0);
}

vec3 fresnelSchlickRoughness(float cosTheta, vec3 F0, float roughness) {
  return F0 + (max(vec3(1.0 - roughness), F0) - F0) * pow(clamp(1.0 - cosTheta, 0.0, 1.0), 5.0);
}

vec3 perturbNormal(vec3 N, vec3 worldPos, vec2 uv) {
  vec3 dpdx = dFdx(worldPos);
  vec3 dpdy = dFdy(worldPos);
  vec2 duvdx = dFdx(uv);
  vec2 duvdy = dFdy(uv);
  vec3 T = dpdx * duvdy.y - dpdy * duvdx.y;
  float tLen = length(T);
  if (tLen < 1e-8) {
    return N;
  }
  T = T / tLen;
  vec3 B = normalize(cross(N, T));
  vec3 mapN = texture(uNormalMap, uv).xyz * 2.0 - 1.0;
  return normalize(T * mapN.x * uNormalStrength + B * mapN.y * uNormalStrength + N * mapN.z);
}

vec3 directLight(
  vec3 N,
  vec3 V,
  vec3 L,
  vec3 radiance,
  vec3 albedo,
  vec3 F0,
  float roughness,
  float metalness
) {
  float NdotL = max(dot(N, L), 0.0);
  if (NdotL <= 0.0) {
    return vec3(0.0);
  }
  float NdotV = max(dot(N, V), 0.001);
  vec3 H = normalize(V + L);
  float NdotH = max(dot(N, H), 0.0);
  float HdotV = max(dot(H, V), 0.0);
  float NDF = distributionGGX(NdotH, roughness);
  float G = geometrySmith(NdotV, NdotL, roughness);
  vec3 F = fresnelSchlick(HdotV, F0);
  vec3 specular = (NDF * G * F) / max(4.0 * NdotV * NdotL, 0.001);
  vec3 kD = (vec3(1.0) - F) * (1.0 - metalness);
  return (kD * albedo / PI + specular) * radiance * NdotL;
}

vec3 envColour(vec3 dir, vec3 sky, vec3 ground) {
  float t = clamp(dir.y * 0.5 + 0.5, 0.0, 1.0);
  return mix(ground, sky, t);
}

void main() {
  vec3 N = normalize(vNormal);
  vec2 uv = vUv * uUvScale;
  if (uNormalStrength > 0.0) {
    N = perturbNormal(N, vWorldPos, uv);
  }
  vec3 V = normalize(uCameraPos - vWorldPos);
  float roughness = clamp(uRoughness, 0.04, 1.0);
  float metalness = clamp(uMetalness, 0.0, 1.0);
  vec3 albedo = uBaseColor;
  vec3 F0 = mix(vec3(0.04), albedo, metalness);
  vec3 color = vec3(0.0);
  for (int i = 0; i < 4; i++) {
    if (i >= uDirCount) {
      break;
    }
    color += directLight(
      N,
      V,
      normalize(uLightDir[i]),
      uLightColor[i],
      albedo,
      F0,
      roughness,
      metalness
    );
  }
  for (int i = 0; i < 4; i++) {
    if (i >= uPointCount) {
      break;
    }
    vec3 toLight = uPointPos[i] - vWorldPos;
    float dist = length(toLight);
    vec3 L = toLight / max(dist, 1e-4);
    float atten = 1.0 / (1.0 + 0.09 * dist + 0.032 * dist * dist);
    color += directLight(
      N,
      V,
      L,
      uPointColor[i] * atten,
      albedo,
      F0,
      roughness,
      metalness
    );
  }
  vec3 R = reflect(-V, N);
  vec3 irradiance = envColour(N, uEnvSky, uEnvGround) * uEnvIntensity;
  vec3 diffuseEnv = irradiance * albedo * (1.0 - metalness);
  vec3 specEnv = envColour(R, uEnvSky, uEnvGround) * uEnvIntensity;
  vec3 Fenv = fresnelSchlickRoughness(max(dot(N, V), 0.0), F0, roughness);
  color += diffuseEnv + specEnv * Fenv * (1.0 - roughness * 0.7) + uEmissive;
  color = color / (color + vec3(1.0));
  color = pow(color, vec3(1.0 / 2.2));
  o = vec4(color, 1.0);
}
