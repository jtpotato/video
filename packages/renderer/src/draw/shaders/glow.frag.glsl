#version 300 es
precision highp float;
uniform sampler2D uSrc;
uniform vec2 uSmall;
uniform float uBloomThreshold;
uniform float uHalationThreshold;
uniform float uBloomAmt;
uniform float uHalationAmt;
uniform float uDiffusion;
out vec4 o;

float weight(float v, float t) {
  if (!(v > t)) return 0.0;
  float x = (v - t) / max(1e-6, 1.0 - t);
  return x * x;
}

void main() {
  vec3 c = texture(uSrc, gl_FragCoord.xy / uSmall).rgb;
  float peak = max(c.r, max(c.g, c.b));
  float bw = weight(peak, uBloomThreshold) * uBloomAmt;
  float hw = weight(peak, uHalationThreshold) * uHalationAmt;
  vec3 halo = vec3(1.0, 104.0 / 255.0, 52.0 / 255.0);
  o = vec4(min(vec3(1.0), c * (bw + uDiffusion) + halo * hw), 1.0);
}
