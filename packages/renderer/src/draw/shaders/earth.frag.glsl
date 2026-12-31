#version 300 es
precision highp float;
uniform vec2 uRes;
uniform vec2 uCenter;
uniform float uFocal;
uniform float uDist;
uniform float uCenterLon;
uniform vec2 uCenterLat;
uniform vec2 uTilt;
uniform vec3 uSun;
uniform vec3 uSunColor;
uniform vec3 uSunWarm;
uniform vec3 uAir;
uniform vec3 uNightTint;
uniform sampler2D uDay;
uniform sampler2D uNight;
uniform float uDayGain;
uniform float uNightGain;
uniform float uAmbient;
uniform float uAtmosphere;
uniform float uLimb;
uniform float uHalo;
uniform float uSoft;
uniform float uGlint;
uniform float uBloom;
out vec4 o;

vec2 earthUV(vec3 n) {
  float wx = uTilt.x * n.x + uTilt.y * n.y;
  float wy = -uTilt.y * n.x + uTilt.x * n.y;
  float sinPhi = uCenterLat.x * wy + uCenterLat.y * n.z;
  float cosDelta = -uCenterLat.y * wy + uCenterLat.x * n.z;
  float lat = asin(clamp(sinPhi, -1.0, 1.0));
  float lon = uCenterLon + atan(wx, cosDelta);
  return vec2(0.5 + lon / {{TAU}}, 0.5 - lat / {{PI}});
}

void main() {
  vec2 p = vec2(gl_FragCoord.x, uRes.y - gl_FragCoord.y);
  vec2 d = p - uCenter;
  float rho = length(d);
  float sil = uFocal / sqrt(uDist * uDist - 1.0);
  float haloW = max(sil * uHalo, {{HALO_MIN_WIDTH}});
  if (rho > sil + haloW + {{HALO_PAD}}) {
    o = vec4(0.0);
    return;
  }
  vec2 dc = rho > sil ? d * (sil * 0.999 / rho) : d;
  vec3 rd = normalize(vec3(dc.x / uFocal, -dc.y / uFocal, -1.0));
  float b = uDist * rd.z;
  float disc = b * b - (uDist * uDist - 1.0);
  float t = -b - sqrt(max(disc, 0.0));
  vec3 hit = vec3(0.0, 0.0, uDist) + t * rd;
  vec3 n = normalize(hit);
  vec2 uv = earthUV(n);
  vec2 dux = dFdx(uv);
  vec2 duy = dFdy(uv);
  dux.x = fract(dux.x + 0.5) - 0.5;
  duy.x = fract(duy.x + 0.5) - 0.5;
  vec3 day = textureGrad(uDay, uv, dux, duy).rgb;
  vec3 night = textureGrad(uNight, uv, dux, duy).rgb;
  vec3 glowTex = textureLod(uNight, uv, {{GLOW_LOD}}).rgb;
  float c = dot(n, uSun);
  float w = max(uSoft, 0.0005);
  float dayVis = smoothstep(-w, w * {{DAY_SOFT_END}}, c);
  float direct = pow(max(c, 0.0), {{DIRECT_POWER}});
  float nightVis = 1.0 - smoothstep(-w * {{NIGHT_SOFT_START}}, w * {{NIGHT_SOFT_END}}, c);
  float glowBump = dayVis * (1.0 - dayVis) * {{TWILIGHT_BUMP}};
  vec3 sunTint = mix(uSunWarm, uSunColor, smoothstep(0.0, w * {{WARM_SPAN}}, c));
  float sunlit = uAmbient + (1.0 - uAmbient) * direct;
  float dayScale = dayVis * sunlit * uDayGain;
  float warmScale = glowBump * {{TWILIGHT_GAIN}} * uDayGain;
  float nightScale = nightVis * uNightGain;
  float glowScale = nightScale * uBloom * {{GLOW_GAIN}};
  vec3 col = day * (dayScale * sunTint);
  col += day * (warmScale * vec3({{TWILIGHT_COLOR}}));
  col += night * (uNightTint * nightScale);
  col += glowTex * (uNightTint * glowScale);
  float mu = max(dot(n, -rd), 0.0);
  float haze = 1.0 - exp(-{{HAZE_TAU}} * (1.0 / (mu + {{HAZE_OFFSET}})) * uAtmosphere);
  float sunDotRd = max(dot(uSun, rd), 0.0);
  float phase = {{PHASE_GAIN}} * (1.0 + sunDotRd * sunDotRd);
  float atmoLit = smoothstep(-w * {{ATMO_SOFT_START}}, w * {{ATMO_SOFT_END}}, c);
  vec3 air = uAir * (haze * phase * atmoLit * {{HAZE_GAIN}});
  vec3 refl = 2.0 * c * n - uSun;
  float spec = pow(max(dot(refl, -rd), 0.0), {{GLINT_POWER}});
  float ocean = clamp((day.b - max(day.r, day.g)) * {{GLINT_OCEAN_GAIN}}, 0.0, 1.0);
  float glint = spec * ocean * uGlint * dayVis * smoothstep(0.0, {{GLINT_LOW}}, c);
  float darken = 1.0 - uLimb * pow(1.0 - max(n.z, 0.0), {{LIMB_POWER}});
  col = col * darken + air + vec3({{GLINT_GAIN}}) * glint;
  float cover = clamp(sil - rho + 0.5, 0.0, 1.0);
  float haloA = 0.0;
  if (rho > sil) {
    float falloff = clamp(1.0 - (rho - sil) / haloW, 0.0, 1.0);
    float sunLen = max(length(uSun.xy), {{SUN_DIR_MIN}});
    float facing = dot(d, vec2(uSun.x, -uSun.y)) / (max(rho, 0.0001) * sunLen);
    float gate = smoothstep({{HALO_GATE_LOW}}, {{HALO_GATE_HIGH}}, facing);
    float lit = {{HALO_LIT_LOW}} + {{HALO_LIT_HIGH}} * smoothstep({{HALO_SUN_LOW}}, {{HALO_SUN_HIGH}}, uSun.z);
    haloA = falloff * falloff * {{HALO_GAIN}} * gate * lit * uAtmosphere;
  }
  o = vec4(col * cover + uAir * haloA, max(cover, haloA));
}
