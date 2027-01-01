#version 300 es
precision highp float;
precision highp int;
uniform sampler2D uAlbedoMetal;
uniform sampler2D uNormalRough;
uniform sampler2D uEmissiveTex;
uniform highp sampler2D uDepth;
uniform vec2 uResolution;
uniform vec3 uCameraPos;
uniform mat4 uInvViewProjection;
uniform mat4 uViewInverse;
uniform vec3 uLightDir[4];
uniform vec3 uLightColor[4];
uniform int uDirCount;
uniform vec3 uPointPos[4];
uniform vec3 uPointColor[4];
uniform int uPointCount;
uniform mat4 uShadowViewProjection[2];
uniform highp sampler2D uShadowMap0;
uniform highp sampler2D uShadowMap1;
uniform int uShadowCount;
uniform float uShadowTexel;
uniform float uShadowNormalOffset;
uniform sampler2D uIrradiance;
uniform float uEnvIntensity;
out vec4 o;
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
vec3 worldFromDepth(vec2 uv, float depth) {
  vec4 ndc = vec4(uv * 2.0 - 1.0, depth * 2.0 - 1.0, 1.0);
  vec4 w = uInvViewProjection * ndc;
  return w.xyz / w.w;
}
vec2 dirToEquirect(vec3 d) {
  float phi = atan(d.x, d.z);
  float theta = asin(clamp(d.y, -1.0, 1.0));
  return vec2(phi / (2.0 * PI) + 0.5, theta / PI + 0.5);
}
float shadowTap(vec3 worldPos, mat4 svp, highp sampler2D map, float bias) {
  vec4 clip = svp * vec4(worldPos, 1.0);
  vec3 p = clip.xyz / clip.w * 0.5 + 0.5;
  if (p.x < 0.0 || p.x > 1.0 || p.y < 0.0 || p.y > 1.0 || p.z > 1.0 || p.z < 0.0) {
    return 1.0;
  }
  float lit = 0.0;
  for (int y = -1; y <= 1; y++) {
    for (int x = -1; x <= 1; x++) {
      vec2 q = p.xy + vec2(float(x), float(y)) * uShadowTexel;
      float d = texture(map, q).r;
      lit += p.z - bias <= d ? 1.0 : 0.0;
    }
  }
  return lit / 9.0;
}
vec3 directLight(vec3 N, vec3 V, vec3 L, vec3 radiance, vec3 albedo, vec3 F0, float roughness, float metalness) {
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
void main() {
  vec2 uv = gl_FragCoord.xy / uResolution;
  float depth = texture(uDepth, uv).r;
  vec4 albedoMetal = texture(uAlbedoMetal, uv);
  vec4 normalRough = texture(uNormalRough, uv);
  vec3 emissive = texture(uEmissiveTex, uv).rgb;
  vec3 worldPos = worldFromDepth(uv, depth);
  vec3 albedo = albedoMetal.rgb;
  float metalness = albedoMetal.a;
  float roughness = normalRough.a;
  vec3 viewNormal = normalize(normalRough.xyz * 2.0 - 1.0);
  vec3 N = normalize(mat3(uViewInverse) * viewNormal);
  vec3 V = normalize(uCameraPos - worldPos);
  vec3 F0 = mix(vec3(0.04), albedo, metalness);
  vec3 color = vec3(0.0);
  for (int i = 0; i < 4; i++) {
    if (i >= uDirCount) {
      break;
    }
    vec3 L = normalize(-uLightDir[i]);
    float shadow = 1.0;
    if (i < uShadowCount) {
      float bias = max(0.0016 * (1.0 - max(dot(N, L), 0.0)), 0.0005);
      vec3 shadowPos = worldPos + N * uShadowNormalOffset;
      if (i == 0) {
        shadow = shadowTap(shadowPos, uShadowViewProjection[0], uShadowMap0, bias);
      } else {
        shadow = shadowTap(shadowPos, uShadowViewProjection[1], uShadowMap1, bias);
      }
    }
    color += directLight(N, V, L, uLightColor[i] * shadow, albedo, F0, roughness, metalness);
  }
  for (int i = 0; i < 4; i++) {
    if (i >= uPointCount) {
      break;
    }
    vec3 toLight = uPointPos[i] - worldPos;
    float dist = length(toLight);
    vec3 L = toLight / max(dist, 1e-4);
    float atten = 1.0 / (1.0 + 0.09 * dist + 0.032 * dist * dist);
    color += directLight(N, V, L, uPointColor[i] * atten, albedo, F0, roughness, metalness);
  }
  vec3 irradiance = texture(uIrradiance, dirToEquirect(N)).rgb * uEnvIntensity;
  vec3 Fenv = fresnelSchlickRoughness(max(dot(N, V), 0.0), F0, roughness);
  vec3 kD = (vec3(1.0) - Fenv) * (1.0 - metalness);
  color += kD * albedo * irradiance + emissive;
  o = vec4(color, 1.0);
}
