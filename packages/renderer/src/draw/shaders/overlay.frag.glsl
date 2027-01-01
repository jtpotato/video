#version 300 es
precision highp float;
uniform sampler2D uSrc;
uniform vec2 uSize;
uniform vec2 uWeave;
uniform float uDistortion;
out vec4 o;
void main() {
  vec2 ip = floor(gl_FragCoord.xy);
  ip.y = uSize.y - 1.0 - ip.y;
  vec2 uvc = ip / uSize * 2.0 - 1.0;
  float factor = 1.0 + uDistortion * dot(uvc, uvc);
  vec2 raw = ((uvc * factor + 1.0) * 0.5) * uSize + vec2(-uWeave.x, uWeave.y);
  o = texture(uSrc, raw / uSize);
}
