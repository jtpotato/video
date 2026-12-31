#version 300 es
precision highp float;
precision highp int;
in vec3 vWorld;
in vec3 vNormal;
in vec2 vFacade;
in vec4 vParams;
in vec2 vGrid;
in vec4 vPane;
in vec3 vWall;
in vec3 vGlass;
in vec3 vRoof;
uniform vec3 uSunDir;
uniform vec3 uSunColor;
uniform vec3 uSkyColor;
uniform vec3 uBounceColor;
uniform vec3 uHazeColor;
uniform vec3 uWarmColor;
uniform vec3 uWarmAlt;
uniform vec3 uWarmDim;
uniform vec3 uEye;
uniform float uAmbient;
uniform float uBounceAmount;
uniform float uSunGain;
uniform float uRoofLambert;
uniform float uFogNear;
uniform float uFogFar;
uniform float uFogStrength;
uniform mat4 uLightViewProjection;
uniform highp sampler2DShadow uShadowMap;
uniform float uShadowBias;
out vec4 fragColor;

float shadowAt(vec3 world, vec3 normal) {
  vec4 clip = uLightViewProjection * vec4(world + normal * 0.4, 1.0);
  vec3 ndc = clip.xyz / clip.w;
  vec3 uv = ndc * 0.5 + 0.5;
  if (any(lessThan(uv, vec3(0.0))) || any(greaterThan(uv, vec3(1.0)))) {
    return 0.0;
  }
  return 1.0 - texture(uShadowMap, vec3(uv.xy, uv.z - uShadowBias));
}

vec3 litColor(vec3 albedo, float lambert, float shadow) {
  vec3 ambient = uSkyColor * uAmbient + uBounceColor * (uBounceAmount * mix(1.0, 0.6, shadow));
  vec3 direct = uSunColor * (uSunGain * lambert * (1.0 - shadow));
  return albedo * (ambient + direct);
}

uint hashU(uint seed, uint row, uint col) {
  uint h = (seed + 1u) * 374761393u + (row + 1u) * 668265263u + (col + 1u) * 1274126177u;
  h = (h ^ (h >> 13u)) * 1274126177u;
  return h ^ (h >> 16u);
}

float hash2(float seed, float row, float col) {
  uint h = hashU(uint(max(seed, 0.0)), uint(max(row, 0.0)), uint(max(col, 0.0)));
  return float(h >> 8u) * (1.0 / 16777216.0);
}

float axisCoverage(float c, float lo, float hi, float w) {
  float wc = clamp(w, 1e-4, 1.0);
  float span = clamp(c + wc * 0.5, lo, hi) - clamp(c - wc * 0.5, lo, hi);
  return mix(span / wc, hi - lo, smoothstep(0.5, 1.0, w));
}

vec3 windowLight(float seed, float row, float col, float shadow) {
  float tone = hash2(seed, row + 1024.0, col + 1024.0);
  float glow = hash2(seed, row + 2048.0, col + 2048.0);
  vec3 base = mix(uWarmAlt, uWarmColor, step(tone, 0.62));
  vec3 warm = base * (0.82 + 0.36 * glow);
  return mix(warm, uWarmDim, shadow * 0.85);
}

vec3 facadeColor(vec3 normal, float shadow) {
  float lambert = max(dot(normal, uSunDir), 0.0);
  vec3 wall = litColor(vWall, lambert, shadow);
  vec3 glass = litColor(mix(vGlass, vWall, 0.32), lambert * 0.5, shadow);
  vec3 eyeDir = normalize(uEye - vWorld);
  vec3 hv = normalize(eyeDir + uSunDir);
  float shininess = mix(160.0, 12.0, vParams.y);
  float spec = pow(max(dot(normal, hv), 0.0), shininess) * (1.0 - vParams.y) * 0.35 * (1.0 - shadow);
  glass += uSunColor * spec;
  float coordU = vFacade.x / vGrid.y;
  float coordV = vWorld.z / vGrid.x;
  vec2 g = vec2(fwidth(coordU), fwidth(coordV));
  float detail = 1.0 - smoothstep(0.35, 0.95, max(g.x, g.y));
  float coverage = axisCoverage(fract(coordU), vPane.x, vPane.y, g.x) * axisCoverage(fract(coordV), vPane.z, vPane.w, g.y);
  float colIndex = floor(coordU);
  float rowIndex = max(floor(coordV), 0.0);
  float lit = step(hash2(vParams.z, rowIndex, colIndex), vParams.x);
  vec3 glow = windowLight(vParams.z, rowIndex, colIndex, shadow);
  vec3 pane = mix(glass, glow, mix(vParams.x, lit, detail));
  return mix(wall, pane, coverage);
}

void main() {
  vec3 normal = normalize(vNormal);
  float shadow = shadowAt(vWorld, normal);
  vec3 color;
  if (normal.z > 0.5) {
    color = litColor(vRoof, uRoofLambert, shadow * 0.66);
  } else if (vParams.w < 0.5) {
    color = litColor(vWall, max(dot(normal, uSunDir), 0.0), shadow);
  } else {
    color = facadeColor(normal, shadow);
  }
  float dist = length(vWorld.xy - uEye.xy);
  float fog = clamp((dist - uFogNear) / (uFogFar - uFogNear), 0.0, 1.0) * uFogStrength;
  fragColor = vec4(mix(color, uHazeColor, fog), 1.0);
}
