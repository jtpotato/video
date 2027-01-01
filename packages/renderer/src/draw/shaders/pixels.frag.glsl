#version 300 es
precision highp float;
uniform sampler2D uSrc;
uniform vec2 uSize;
uniform float uDistortion;
uniform float uCA;
uniform float uSoft;
uniform float uCornerOn;
uniform float uSat;
uniform float uGrain;
uniform float uChroma;
uniform float uFlicker;
uniform float uScale;
uniform float uFlipY;
uniform uint uSeed;
out vec4 o;

uint hashU(uint x) {
  x ^= x >> 16; x *= 0x7feb352du; x ^= x >> 15; x *= 0x846ca68bu; x ^= x >> 16; return x;
}
float rnd(uint x, uint y, uint s) {
  return float(hashU(x + y * 8192u + s * 2654435761u)) / 4294967295.0;
}
vec3 sampleBilinear(vec2 pos) {
  vec2 base = floor(pos);
  vec2 f = pos - base;
  vec2 lo = clamp(base, vec2(0.0), uSize - 1.0);
  vec2 hi = clamp(base + 1.0, vec2(0.0), uSize - 1.0);
  vec3 p00 = texture(uSrc, (vec2(lo.x, lo.y) + 0.5) / uSize).rgb;
  vec3 p10 = texture(uSrc, (vec2(hi.x, lo.y) + 0.5) / uSize).rgb;
  vec3 p01 = texture(uSrc, (vec2(lo.x, hi.y) + 0.5) / uSize).rgb;
  vec3 p11 = texture(uSrc, (vec2(hi.x, hi.y) + 0.5) / uSize).rgb;
  return mix(mix(p00, p10, f.x), mix(p01, p11, f.x), f.y);
}

void main() {
  vec2 ip = floor(gl_FragCoord.xy);
  if (uFlipY > 0.5) ip.y = uSize.y - 1.0 - ip.y;
  vec2 uvc = ip / uSize * 2.0 - 1.0;
  float factor = 1.0 + uDistortion * dot(uvc, uvc);
  vec2 raw = ((uvc * factor + 1.0) * 0.5) * uSize;
  vec3 p = sampleBilinear(raw) * 255.0;
  vec2 qraw = raw + vec2(1.0, 0.0);
  if (qraw.x >= uSize.x) {
    qraw = raw.y < uSize.y - 1.0 ? vec2(0.0, raw.y + 1.0) : raw;
  }
  vec3 q = sampleBilinear(qraw) * 255.0;
  float halfDiag = length(uSize * 0.5);
  vec2 d2 = (ip - uSize * 0.5) / halfDiag;
  float r2 = dot(d2, d2);
  float w = uSoft;
  if (uCornerOn > 0.5 && r2 > 0.3) {
    w = max(w, round(min(1.0, (r2 - 0.3) * 2.4) * 255.0) / 256.0);
  }
  vec3 c = p;
  if (w > 0.0) {
    vec3 left = sampleBilinear(raw - vec2(1.0, 0.0)) * 255.0;
    vec3 right = sampleBilinear(raw + vec2(1.0, 0.0)) * 255.0;
    c = mix(p, (left + right) * 0.5, w);
  }
  float shift = round(uCA * uScale * ((ip.x - uSize.x * 0.5) / halfDiag) * 256.0) / 256.0;
  c.r += (q.r - c.r) * shift;
  c.b += (q.b - c.b) * -shift;
  float luma = floor((c.r * 54.0 + c.g * 183.0 + c.b * 19.0) / 256.0);
  c += (vec3(luma) - c) * uSat;
  float n = (rnd(uint(ip.x), uint(ip.y), uSeed) - 0.5) * 2.0 * uGrain;
  float cc = (rnd(uint(ip.x) + 7919u, uint(ip.y) + 104729u, uSeed) - 0.5) * 2.0 * uChroma;
  float gain = 1.0 + uFlicker;
  c.r = c.r * gain + n + cc;
  c.g = c.g * gain + n - floor(cc * 0.5);
  c.b = c.b * gain + n - cc;
  o = vec4(clamp(c / 255.0, 0.0, 1.0), 1.0);
}
