#version 300 es
precision highp float;
precision highp int;
uniform sampler2D uLit;
uniform sampler2D uAlbedoMetal;
uniform sampler2D uNormalRough;
uniform highp sampler2D uDepth;
uniform sampler2D uPrefilter;
uniform sampler2D uBrdfLut;
uniform vec2 uResolution;
uniform mat4 uProjection;
uniform mat4 uInvProjection;
uniform mat4 uCameraToWorld;
uniform float uEnvMaxLod;
uniform float uSsrStrength;
uniform float uSsgiStrength;
uniform float uAoStrength;
out vec4 o;
const float PI = 3.14159265359;
vec3 viewFromDepth(vec2 uv, float depth) {
  vec4 ndc = vec4(uv * 2.0 - 1.0, depth * 2.0 - 1.0, 1.0);
  vec4 v = uInvProjection * ndc;
  return v.xyz / v.w;
}
vec2 dirToEquirect(vec3 d) {
  float phi = atan(d.x, d.z);
  float theta = asin(clamp(d.y, -1.0, 1.0));
  return vec2(phi / (2.0 * PI) + 0.5, theta / PI + 0.5);
}
float hash12(vec2 p) {
  vec3 p3 = fract(vec3(p.xyx) * 0.1031);
  p3 += dot(p3, p3.yzx + 33.33);
  return fract((p3.x + p3.y) * p3.z);
}
float ambientOcclusion(vec2 uv, vec3 P, vec3 N) {
  float sum = 0.0;
  float radius = 26.0 / uResolution.x;
  for (int i = 0; i < 8; i++) {
    float a = (float(i) + 0.5) * 0.7853981634;
    vec2 dir = vec2(cos(a), sin(a));
    for (int j = 0; j < 2; j++) {
      float r = radius * (j == 0 ? 0.45 : 1.0);
      vec2 q = uv + dir * r;
      if (q.x < 0.0 || q.x > 1.0 || q.y < 0.0 || q.y > 1.0) {
        continue;
      }
      float d = texture(uDepth, q).r;
      if (d >= 1.0) {
        continue;
      }
      vec3 S = viewFromDepth(q, d);
      vec3 delta = S - P;
      float dist = length(delta);
      float nd = dot(N, delta / max(dist, 1e-4));
      sum += max(nd - 0.15, 0.0) * clamp(1.0 - dist / 1.8, 0.0, 1.0);
    }
  }
  return clamp(1.0 - sum * 0.16 * uAoStrength, 0.0, 1.0);
}
vec3 screenBounce(vec2 uv, vec3 P, vec3 N) {
  vec3 sum = vec3(0.0);
  float weight = 0.0;
  float radius = 42.0 / uResolution.x;
  for (int i = 0; i < 6; i++) {
    float fi = float(i);
    float a = fi * 2.3999632297 + 0.7;
    float r = radius * sqrt((fi + 0.5) / 6.0);
    vec2 q = uv + vec2(cos(a), sin(a)) * r;
    if (q.x < 0.0 || q.x > 1.0 || q.y < 0.0 || q.y > 1.0) {
      continue;
    }
    float d = texture(uDepth, q).r;
    if (d >= 1.0) {
      continue;
    }
    vec3 S = viewFromDepth(q, d);
    vec3 delta = S - P;
    float dist = length(delta);
    float nd = max(dot(N, delta / max(dist, 1e-4)), 0.0);
    float w = nd * clamp(1.0 - dist / 2.4, 0.0, 1.0);
    sum += texture(uLit, q).rgb * w;
    weight += w;
  }
  return weight > 1e-4 ? sum / weight : vec3(0.0);
}
vec3 screenReflection(vec2 uv, vec3 P, vec3 N, float roughness, vec3 envSpec, vec3 F0, float brdfA, float brdfB) {
  vec3 V = normalize(-P);
  vec3 R = reflect(-V, N);
  if (roughness > 0.55 || uSsrStrength <= 0.0) {
    return envSpec;
  }
  float t = 0.18;
  vec3 hit = envSpec;
  for (int i = 0; i < 28; i++) {
    t += 0.1 + t * 0.075;
    vec3 pos = P + R * t;
    vec4 clip = uProjection * vec4(pos, 1.0);
    if (clip.w <= 0.0) {
      break;
    }
    vec2 q = clip.xy / clip.w * 0.5 + 0.5;
    if (q.x < 0.0 || q.x > 1.0 || q.y < 0.0 || q.y > 1.0) {
      break;
    }
    float d = texture(uDepth, q).r;
    if (d >= 1.0) {
      continue;
    }
    vec3 S = viewFromDepth(q, d);
    float thickness = 0.35 + t * 0.12;
    if (pos.z < S.z + 0.02 && pos.z > S.z - thickness) {
      float edge = min(min(q.x, 1.0 - q.x), min(q.y, 1.0 - q.y));
      float roughFade = clamp(1.0 - roughness / 0.55, 0.0, 1.0);
      float fade = smoothstep(0.0, 0.06, edge) * roughFade * uSsrStrength;
      vec2 off = vec2(roughness) * 0.004;
      vec3 c0 = texture(uLit, q).rgb;
      vec3 c1 = texture(uLit, q + vec2(off.x, 0.0)).rgb;
      vec3 c2 = texture(uLit, q + vec2(0.0, off.y)).rgb;
      hit = mix(envSpec, (c0 + c1 + c2) / 3.0 * (F0 * brdfA + brdfB), fade);
      break;
    }
  }
  return hit;
}
void main() {
  vec2 uv = gl_FragCoord.xy / uResolution;
  float depth = texture(uDepth, uv).r;
  vec4 albedoMetal = texture(uAlbedoMetal, uv);
  vec4 normalRough = texture(uNormalRough, uv);
  vec3 lit = texture(uLit, uv).rgb;
  if (depth >= 1.0) {
    o = vec4(0.0);
    return;
  }
  vec3 albedo = albedoMetal.rgb;
  float metalness = albedoMetal.a;
  float roughness = normalRough.a;
  vec3 N = normalize(normalRough.xyz * 2.0 - 1.0);
  vec3 P = viewFromDepth(uv, depth);
  vec3 V = normalize(-P);
  float NdotV = max(dot(N, V), 0.001);
  vec3 F0 = mix(vec3(0.04), albedo, metalness);
  vec3 Rview = reflect(-V, N);
  vec3 Rworld = normalize(mat3(uCameraToWorld) * Rview);
  vec3 prefiltered = textureLod(uPrefilter, dirToEquirect(Rworld), roughness * uEnvMaxLod).rgb;
  vec2 brdf = texture(uBrdfLut, vec2(NdotV, roughness)).rg;
  vec3 envSpec = prefiltered * (F0 * brdf.x + brdf.y);
  vec3 reflection = screenReflection(uv, P, N, roughness, envSpec, F0, brdf.x, brdf.y);
  float ao = ambientOcclusion(uv, P, N);
  vec3 bounce = screenBounce(uv, P, N) * albedo * (1.0 - metalness) * uSsgiStrength * ao;
  vec3 color = lit * mix(1.0, ao, 0.35) + reflection + bounce;
  color = color / (color + vec3(1.0));
  color = pow(color, vec3(1.0 / 2.2));
  o = vec4(color, 1.0);
}
