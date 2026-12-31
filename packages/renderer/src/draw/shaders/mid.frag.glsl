#version 300 es
precision highp float;
uniform sampler2D uGlow;
uniform vec2 uMid;
out vec4 o;
void main() {
  o = vec4(texture(uGlow, gl_FragCoord.xy / uMid).rgb, 1.0);
}
