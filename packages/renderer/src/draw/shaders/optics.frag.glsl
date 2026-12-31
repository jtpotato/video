#version 300 es
precision highp float;
uniform sampler2D uSrc;
uniform sampler2D uGlow;
uniform vec2 uSize;
uniform vec2 uMid;
uniform vec2 uWeave;
uniform float uContrastAmt;
uniform float uVignette;
uniform float uLift;
uniform vec3 uTint;
out vec4 o;

void main() {
  vec3 c = texture(uSrc, (gl_FragCoord.xy - uWeave) / uSize).rgb;
  vec2 mp = floor(gl_FragCoord.xy * uMid / uSize);
  c = min(vec3(1.0), c + texture(uGlow, (mp + 0.5) / uMid).rgb);
  float a = min(1.0, uContrastAmt);
  vec3 ov = mix(2.0 * c * c, 1.0 - 2.0 * (1.0 - c) * (1.0 - c), step(0.5, c));
  c = mix(c, ov, a);
  vec2 h = uSize * 0.5;
  vec2 d = gl_FragCoord.xy - h;
  float falloff = min(1.0, dot(d, d) / dot(h, h));
  float alpha = min(1.0, clamp(uVignette * falloff * falloff, 0.0, 1.0) + uLift);
  o = vec4(c * (1.0 - alpha) + uTint * uLift, 1.0);
}
