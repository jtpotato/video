#version 300 es
precision highp float;
precision highp int;
uniform sampler2D uSrc;
uniform highp sampler2D uDepth;
uniform vec2 uSize;
uniform vec2 uWeave;
uniform float uDepthScale;
uniform float uMode;
uniform vec4 uMapA[{{SHUTTER_SAMPLE_COUNT}}];
uniform vec4 uMapT[{{SHUTTER_SAMPLE_COUNT}}];
uniform vec4 uCenterFwd;
uniform vec4 uCenterRight;
uniform vec4 uCenterUp;
uniform vec4 uCenterTarget;
uniform vec4 uSampFwd[{{SHUTTER_SAMPLE_COUNT}}];
uniform vec4 uSampRight[{{SHUTTER_SAMPLE_COUNT}}];
uniform vec4 uSampUp[{{SHUTTER_SAMPLE_COUNT}}];
uniform vec4 uSampTarget[{{SHUTTER_SAMPLE_COUNT}}];
out vec4 o;

float depthAt(vec2 p) {
  return min(texture(uDepth, p / uSize).r * uDepthScale, 1e9);
}

vec3 sampleSrc(vec2 p) {
  return texture(uSrc, (p - uWeave) / uSize).rgb;
}

void main() {
  vec2 q = gl_FragCoord.xy;
  vec3 sum = vec3(0.0);
  float wsum = 0.0;
  if (uMode < 0.5) {
    for (int i = 0; i < {{SHUTTER_SAMPLE_COUNT}}; i++) {
      vec4 a = uMapA[i];
      vec4 t = uMapT[i];
      vec2 ps = vec2(a.x * q.x + a.y * q.y + t.x, a.z * q.x + a.w * q.y + t.y);
      sum += sampleSrc(ps) * t.z;
      wsum += t.z;
    }
  } else {
    float d = clamp(depthAt(q), 0.0, 1e9);
    float ux = (q.x - uSize.x * 0.5) / uCenterFwd.w;
    float uy = (uSize.y * 0.5 - q.y) / uCenterFwd.w;
    vec3 dir = uCenterFwd.xyz + uCenterRight.xyz * ux + uCenterUp.xyz * uy;
    vec3 camPos = uCenterTarget.xyz - uCenterFwd.xyz * uCenterRight.w;
    vec3 P = camPos + (d * uCenterUp.w) * dir;
    for (int i = 0; i < {{SHUTTER_SAMPLE_COUNT}}; i++) {
      vec3 rx = P - uSampTarget[i].xyz;
      float depth = dot(rx, uSampFwd[i].xyz) + uSampRight[i].w;
      float weight = uSampUp[i].w;
      if (depth > 1e-4 && weight > 0.0) {
        float cx = dot(rx, uSampRight[i].xyz);
        float cy = dot(rx, uSampUp[i].xyz);
        float focal = uSampFwd[i].w;
        vec2 ps = vec2(uSize.x * 0.5 + focal * cx / depth, uSize.y * 0.5 - focal * cy / depth);
        sum += sampleSrc(ps) * weight;
        wsum += weight;
      }
    }
  }
  o = vec4(sum / max(wsum, 1e-4), 1.0);
}
