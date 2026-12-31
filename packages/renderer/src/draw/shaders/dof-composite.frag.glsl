#version 300 es
precision highp float;
uniform sampler2D uSrc;
uniform sampler2D uBokeh;
uniform vec2 uFull;
uniform vec2 uWeave;
out vec4 o;
void main() {
  vec2 q = gl_FragCoord.xy;
  vec3 sharp = texture(uSrc, (q - uWeave) / uFull).rgb;
  vec4 soft = texture(uBokeh, q / uFull);
  o = vec4(mix(sharp, soft.rgb, soft.a), 1.0);
}
