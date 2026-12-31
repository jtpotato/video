#version 300 es
precision highp float;
precision highp int;
uniform sampler2D uSrc;
uniform highp sampler2D uDepth;
uniform vec2 uFull;
uniform vec2 uWeave;
uniform float uFocus;
uniform float uMaxBlur;
uniform float uTerm;
uniform float uMaxRadius;
uniform vec2 uPattern[{{DOF_SAMPLE_COUNT}}];
uniform vec2 uDirs[8];
out vec4 o;

float depthAt(vec2 p) {
  return texture(uDepth, p / uFull).r * uFocus;
}

float signedCoc(float d) {
  float dd = clamp(d, 0.0, 1e9);
  float rel = abs(dd - uFocus) / max(dd, 1e-6);
  float mag = min(uMaxBlur, uTerm * rel);
  return dd < uFocus ? -mag : mag;
}

vec3 srcAt(vec2 p) {
  return texture(uSrc, (p - uWeave) / uFull).rgb;
}

void main() {
  vec2 p = clamp(gl_FragCoord.xy * 2.0, vec2(0.5), uFull - 0.5);
  float d0 = depthAt(p);
  float c0 = signedCoc(d0);
  float maxAbs = abs(c0);
  float minNear = min(c0, 0.0);
  for (int i = 0; i < 8; i++) {
    float c = signedCoc(depthAt(p + uDirs[i] * uMaxRadius));
    maxAbs = max(maxAbs, abs(c));
    minNear = min(minNear, c);
  }
  float radius = min(uMaxRadius, maxAbs);
  float blend = clamp(max(abs(c0), -minNear), 0.0, 1.0);
  if (radius < 0.5) {
    o = vec4(srcAt(p), blend);
    return;
  }
  vec3 sum = vec3(0.0);
  float wsum = 0.0;
  for (int i = 0; i < {{DOF_SAMPLE_COUNT}}; i++) {
    vec2 off = uPattern[i] * radius;
    vec2 q = p + off;
    float r = length(off);
    float ds = depthAt(q);
    float cs = signedCoc(ds);
    float w = clamp(abs(cs) + 0.5 - r, 0.0, 1.0);
    if (ds > d0 && r > abs(c0) + 0.5) w = 0.0;
    if (w > 0.0) {
      sum += srcAt(q) * w;
      wsum += w;
    }
  }
  vec3 col = wsum > 1e-5 ? sum / wsum : srcAt(p);
  o = vec4(col, blend);
}
