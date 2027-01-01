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
    float nd = max(dot(N, delta / max(dist, 1e-4)) - 0.12, 0.0);
    float w = nd * clamp(1.0 - dist / 2.4, 0.0, 1.0);
    sum += texture(uLit, q).rgb * w;
    weight += w;
  }
  return weight > 0.02 ? sum / weight : vec3(0.0);
}
vec3 screenReflection(vec2 uv, vec3 P, vec3 N, float roughness, vec3 envSpec, vec3 F0, float brdfA, float brdfB) {
  vec3 V = normalize(-P);
  vec3 R = reflect(-V, N);
  float roughFade = 1.0 - smoothstep(0.18, 0.58, roughness);
  if (roughFade <= 0.001 || uSsrStrength <= 0.0) {
    return envSpec;
  }
  vec3 origin = P + N * 0.025;
  float t = 0.02;
  vec3 prevPos = origin;
  bool prevFront = true;
  bool found = false;
  vec2 hitUv = uv;
  for (int i = 0; i < 28; i++) {
    float stepLen = 0.05 + t * 0.11;
    vec3 pos = origin + R * t;
    t += stepLen;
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
      prevPos = pos;
      prevFront = true;
      continue;
    }
    vec3 S = viewFromDepth(q, d);
    if (pos.z <= S.z) {
      if (prevFront) {
        vec3 lo = prevPos;
        vec3 hi = pos;
        for (int j = 0; j < 5; j++) {
          vec3 mid = (lo + hi) * 0.5;
          vec4 mc = uProjection * vec4(mid, 1.0);
          vec2 mq = mc.xy / mc.w * 0.5 + 0.5;
          float md = texture(uDepth, mq).r;
          if (md >= 1.0) {
            lo = mid;
          } else {
            vec3 ms = viewFromDepth(mq, md);
            if (mid.z > ms.z) {
              lo = mid;
            } else {
              hi = mid;
            }
          }
        }
        vec4 hc = uProjection * vec4((lo + hi) * 0.5, 1.0);
        hitUv = hc.xy / hc.w * 0.5 + 0.5;
        found = true;
        break;
      }
      prevFront = false;
    } else {
      prevFront = true;
    }
    prevPos = pos;
  }
  if (!found) {
    return envSpec;
  }
  float edge = min(min(hitUv.x, 1.0 - hitUv.x), min(hitUv.y, 1.0 - hitUv.y));
  float fade = smoothstep(0.0, 0.06, edge) * roughFade * uSsrStrength;
  vec2 off = vec2(roughness) * 0.004;
  vec3 c0 = texture(uLit, hitUv).rgb;
  vec3 c1 = texture(uLit, hitUv + vec2(off.x, 0.0)).rgb;
  vec3 c2 = texture(uLit, hitUv + vec2(0.0, off.y)).rgb;
  return mix(envSpec, (c0 + c1 + c2) / 3.0 * (F0 * brdfA + brdfB), fade);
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
