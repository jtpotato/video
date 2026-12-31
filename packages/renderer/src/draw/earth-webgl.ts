/** @layout GPU Earth: perspective ray-sphere WebGL2 globe with twilight lighting, atmosphere, and a JS shader mirror */

import type { Vec3 } from '../core/camera3d.ts';
import type { Frame } from '../core/frame.ts';
import type { RasterPixels } from '../core/raster.ts';
import type { LonLat } from '../map/projection.ts';
import type { EarthSource, EarthView } from './earth.ts';
import { viewVector } from './globe.ts';

const DEG = Math.PI / 180;
const PI_LITERAL = '3.141592653589793';
const TAU_LITERAL = '6.283185307179586';
const GLOW_SHIFT = 4;
const GLOW_LOD = 4;
const MAX_TEXTURE_WIDTH = 4096;
const HALO_PAD = 1.5;
const HALO_MIN_WIDTH = 1;
const SUN_DIR_MIN = 0.001;

const DIRECT_POWER = 0.78;
const DAY_SOFT_END = 1.8;
const NIGHT_SOFT_START = 2.2;
const NIGHT_SOFT_END = 0.4;
const WARM_SPAN = 3;
const TWILIGHT_BUMP = 4;
const TWILIGHT_GAIN = 0.14;
const TWILIGHT_COLOR: readonly [number, number, number] = [1.15, 0.55, 0.32];
const GLOW_GAIN = 0.85;
const HAZE_TAU = 0.085;
const HAZE_OFFSET = 0.12;
const HAZE_GAIN = 0.5;
const PHASE_GAIN = 0.75;
const ATMO_SOFT_START = 2;
const ATMO_SOFT_END = 2.4;
const GLINT_POWER = 48;
const GLINT_OCEAN_GAIN = 3;
const GLINT_LOW = 0.12;
const GLINT_GAIN: readonly [number, number, number] = [1.25, 1.16, 0.98];
const HALO_GAIN = 0.2;
const HALO_GATE_LOW = -0.2;
const HALO_GATE_HIGH = 0.35;
const HALO_LIT_LOW = 0.35;
const HALO_LIT_HIGH = 0.65;
const HALO_SUN_LOW = -0.35;
const HALO_SUN_HIGH = 0.25;
const LIMB_POWER = 2;

export const EARTH_SUN_COLOR: readonly [number, number, number] = [1.3, 1.27, 1.22];
export const EARTH_SUN_WARM: readonly [number, number, number] = [1.3, 0.86, 0.58];
export const EARTH_AIR_COLOR: readonly [number, number, number] = [0.36, 0.56, 0.95];
export const EARTH_NIGHT_TINT: readonly [number, number, number] = [1, 244 / 255, 230 / 255];
export const EARTH_DEFAULT_SOFTNESS = 6;
export const EARTH_DEFAULT_GLINT = 0.3;

export interface EarthGpuStyle {
  dayGain: number;
  nightGain: number;
  nightTint: readonly [number, number, number];
  ambient: number;
  atmosphere: number;
  limb: number;
  halo: number;
  bloom: number;
  glint: number;
  soft: number;
}

export interface EarthGpuBox {
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface EarthGpuScene {
  width: number;
  height: number;
  view: EarthView;
  sun: Vec3;
  day?: EarthSource;
  night?: EarthSource;
  style: EarthGpuStyle;
  box: EarthGpuBox;
}

export interface EarthRayHit {
  normal: Vec3;
  ray: Vec3;
  rho: number;
  silhouette: number;
  cover: number;
}

export interface EarthLighting {
  dayVis: number;
  direct: number;
  nightVis: number;
  glow: number;
}

export interface EarthShadeInputs {
  view: EarthView;
  sun: Vec3;
  style: EarthGpuStyle;
  day?: RasterPixels;
  night?: RasterPixels;
}

export interface EarthPixel {
  r: number;
  g: number;
  b: number;
  a: number;
  cover: number;
  cosSun: number;
  dayVis: number;
  nightVis: number;
  uv: [number, number];
}

export interface EarthRenderer {
  render(scene: EarthGpuScene): boolean;
  readPixels(): Uint8Array;
  dispose(): void;
}

export function earthFocalLength(view: EarthView): number {
  return view.focal ?? view.radius * view.distance;
}

export function earthRayHit(view: EarthView, x: number, y: number): EarthRayHit {
  const dx = x - view.position[0];
  const dy = y - view.position[1];
  const rho = Math.hypot(dx, dy);
  const focal = earthFocalLength(view);
  const distance = view.distance;
  const sil = focal / Math.sqrt(distance * distance - 1);
  const clamp = rho > sil ? (sil * 0.999) / (rho || 1e-12) : 1;
  const rx = (dx * clamp) / focal;
  const ry = -(dy * clamp) / focal;
  const inv = 1 / Math.hypot(rx, ry, 1);
  const ray: Vec3 = [rx * inv, ry * inv, -inv];
  const b = distance * ray[2];
  const disc = Math.max(0, b * b - (distance * distance - 1));
  const t = -b - Math.sqrt(disc);
  const hx = t * ray[0];
  const hy = t * ray[1];
  const hz = distance + t * ray[2];
  const length = Math.hypot(hx, hy, hz) || 1;
  return {
    normal: [hx / length, hy / length, hz / length],
    ray,
    rho,
    silhouette: sil,
    cover: clamp01(sil - rho + 0.5),
  };
}

export function earthLonLatToNormal(view: EarthView, lonLat: LonLat): Vec3 {
  const vector = viewVector(lonLat[0], lonLat[1], view.center);
  return [
    vector[0] * view.cosTilt - vector[1] * view.sinTilt,
    vector[0] * view.sinTilt + vector[1] * view.cosTilt,
    vector[2],
  ];
}

export function earthNormalToLonLat(view: EarthView, normal: Vec3): LonLat {
  const wx = view.cosTilt * normal[0] + view.sinTilt * normal[1];
  const wy = -view.sinTilt * normal[0] + view.cosTilt * normal[1];
  const sinPhi = view.cosLat0 * wy + view.sinLat0 * normal[2];
  const cosDelta = -view.sinLat0 * wy + view.cosLat0 * normal[2];
  const lon = view.center[0] + Math.atan2(wx, cosDelta) / DEG;
  const lat = Math.asin(Math.max(-1, Math.min(1, sinPhi))) / DEG;
  return [lon, lat];
}

export function earthLighting(cosSun: number, soft: number): EarthLighting {
  const w = Math.max(soft, 0.0005);
  const dayVis = smooth(-w, w * DAY_SOFT_END, cosSun);
  const direct = Math.pow(Math.max(cosSun, 0), DIRECT_POWER);
  const nightVis = 1 - smooth(-w * NIGHT_SOFT_START, w * NIGHT_SOFT_END, cosSun);
  return { dayVis, direct, nightVis, glow: dayVis * (1 - dayVis) * TWILIGHT_BUMP };
}

export function shadeEarthPixel(input: EarthShadeInputs, x: number, y: number): EarthPixel {
  const { view, sun, style } = input;
  const hit = earthRayHit(view, x, y);
  const haloW = Math.max(hit.silhouette * style.halo, HALO_MIN_WIDTH);
  if (hit.rho > hit.silhouette + haloW + HALO_PAD) {
    return zeroPixel();
  }
  const frame = shadeFrame(input, hit, x, y);
  const surface = surfaceColor(frame);
  const air = airColor(frame);
  const glint = glintColor(frame);
  const darken = 1 - style.limb * (1 - Math.max(hit.normal[2], 0)) ** LIMB_POWER;
  const haloA = haloAlpha(frame, haloW);
  const r = (surface[0] * darken + air[0] + glint[0]) * hit.cover + EARTH_AIR_COLOR[0] * haloA;
  const g = (surface[1] * darken + air[1] + glint[1]) * hit.cover + EARTH_AIR_COLOR[1] * haloA;
  const b = (surface[2] * darken + air[2] + glint[2]) * hit.cover + EARTH_AIR_COLOR[2] * haloA;
  return {
    r,
    g,
    b,
    a: Math.max(hit.cover, haloA),
    cover: hit.cover,
    cosSun: frame.cosSun,
    dayVis: frame.lighting.dayVis,
    nightVis: frame.lighting.nightVis,
    uv: frame.uv,
  };
}

interface ShadeFrame {
  view: EarthView;
  sun: Vec3;
  style: EarthGpuStyle;
  hit: EarthRayHit;
  uv: [number, number];
  dx: number;
  dy: number;
  day: Rgb3;
  night: Rgb3;
  glow: Rgb3;
  cosSun: number;
  lighting: EarthLighting;
}

type Rgb3 = [number, number, number];

function zeroPixel(): EarthPixel {
  return {
    r: 0,
    g: 0,
    b: 0,
    a: 0,
    cover: 0,
    cosSun: 0,
    dayVis: 0,
    nightVis: 0,
    uv: [0, 0],
  };
}

function clamp01(value: number): number {
  if (value < 0) {
    return 0;
  }
  return value > 1 ? 1 : value;
}

function smooth(edge0: number, edge1: number, value: number): number {
  const t = clamp01((value - edge0) / (edge1 - edge0));
  return t * t * (3 - 2 * t);
}

function mix(a: number, b: number, t: number): number {
  return a + (b - a) * t;
}

function dot3(a: Vec3, b: Vec3): number {
  return a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
}

function earthUV(view: EarthView, normal: Vec3): [number, number] {
  const lonLat = earthNormalToLonLat(view, normal);
  return [0.5 + lonLat[0] / 360, 0.5 - lonLat[1] / 180];
}

function shadeFrame(input: EarthShadeInputs, hit: EarthRayHit, x: number, y: number): ShadeFrame {
  const { view, sun, style } = input;
  const uv = earthUV(view, hit.normal);
  const cosSun = dot3(hit.normal, sun);
  const nightGlow = input.night ? glowRaster(input.night) : undefined;
  return {
    view,
    sun,
    style,
    hit,
    uv,
    dx: x - view.position[0],
    dy: y - view.position[1],
    day: sampleRaster(input.day, uv[0], uv[1]),
    night: sampleRaster(input.night, uv[0], uv[1]),
    glow: sampleRaster(nightGlow, uv[0], uv[1]),
    cosSun,
    lighting: earthLighting(cosSun, style.soft),
  };
}

function tintColor(cosSun: number, soft: number): Rgb3 {
  const t = smooth(0, soft * WARM_SPAN, cosSun);
  return [
    mix(EARTH_SUN_WARM[0], EARTH_SUN_COLOR[0], t),
    mix(EARTH_SUN_WARM[1], EARTH_SUN_COLOR[1], t),
    mix(EARTH_SUN_WARM[2], EARTH_SUN_COLOR[2], t),
  ];
}

function surfaceColor(frame: ShadeFrame): Rgb3 {
  const { style, day, night, glow, lighting } = frame;
  const tint = tintColor(frame.cosSun, style.soft);
  const sunlit = style.ambient + (1 - style.ambient) * lighting.direct;
  const dayScale = lighting.dayVis * sunlit * style.dayGain;
  const warmScale = lighting.glow * TWILIGHT_GAIN * style.dayGain;
  const nightScale = lighting.nightVis * style.nightGain;
  const glowScale = nightScale * style.bloom * GLOW_GAIN;
  const tint3 = style.nightTint;
  return [
    day[0] * dayScale * tint[0] +
      day[0] * warmScale * TWILIGHT_COLOR[0] +
      night[0] * tint3[0] * nightScale +
      glow[0] * tint3[0] * glowScale,
    day[1] * dayScale * tint[1] +
      day[1] * warmScale * TWILIGHT_COLOR[1] +
      night[1] * tint3[1] * nightScale +
      glow[1] * tint3[1] * glowScale,
    day[2] * dayScale * tint[2] +
      day[2] * warmScale * TWILIGHT_COLOR[2] +
      night[2] * tint3[2] * nightScale +
      glow[2] * tint3[2] * glowScale,
  ];
}

function airColor(frame: ShadeFrame): Rgb3 {
  const { style, hit, sun, cosSun } = frame;
  const w = Math.max(style.soft, 0.0005);
  const mu = Math.max(-dot3(hit.normal, hit.ray), 0);
  const path = 1 / (mu + HAZE_OFFSET);
  const haze = 1 - Math.exp(-HAZE_TAU * path * style.atmosphere);
  const sunDotRd = Math.max(dot3(sun, hit.ray), 0);
  const phase = PHASE_GAIN * (1 + sunDotRd * sunDotRd);
  const lit = smooth(-w * ATMO_SOFT_START, w * ATMO_SOFT_END, cosSun);
  const scale = haze * phase * lit * HAZE_GAIN;
  return [EARTH_AIR_COLOR[0] * scale, EARTH_AIR_COLOR[1] * scale, EARTH_AIR_COLOR[2] * scale];
}

function glintColor(frame: ShadeFrame): Rgb3 {
  const { style, hit, sun, day, cosSun, lighting } = frame;
  const c = cosSun;
  const refl: Vec3 = [
    2 * c * hit.normal[0] - sun[0],
    2 * c * hit.normal[1] - sun[1],
    2 * c * hit.normal[2] - sun[2],
  ];
  const toward = Math.max(-dot3(refl, hit.ray), 0);
  const spec = Math.pow(toward, GLINT_POWER);
  const ocean = clamp01((day[2] - Math.max(day[0], day[1])) * GLINT_OCEAN_GAIN);
  const scale = spec * ocean * style.glint * lighting.dayVis * smooth(0, GLINT_LOW, c);
  return [GLINT_GAIN[0] * scale, GLINT_GAIN[1] * scale, GLINT_GAIN[2] * scale];
}

function haloAlpha(frame: ShadeFrame, haloW: number): number {
  const { style, hit, sun } = frame;
  if (hit.rho <= hit.silhouette) {
    return 0;
  }
  const falloff = clamp01(1 - (hit.rho - hit.silhouette) / haloW);
  const sunLen = Math.max(Math.hypot(sun[0], sun[1]), SUN_DIR_MIN);
  const facing = (frame.dx * sun[0] - frame.dy * sun[1]) / (Math.max(hit.rho, 0.0001) * sunLen);
  const gate = smooth(HALO_GATE_LOW, HALO_GATE_HIGH, facing);
  const lit = HALO_LIT_LOW + HALO_LIT_HIGH * smooth(HALO_SUN_LOW, HALO_SUN_HIGH, sun[2]);
  return falloff * falloff * HALO_GAIN * gate * lit * style.atmosphere;
}

function wrapIndex(value: number, size: number): number {
  return ((value % size) + size) % size;
}

function clampIndex(value: number, size: number): number {
  if (value < 0) {
    return 0;
  }
  return value >= size ? size - 1 : value;
}

function texel(data: Uint8ClampedArray, raster: RasterPixels, x: number, y: number): number {
  const tx = wrapIndex(x, raster.width);
  const ty = clampIndex(y, raster.height);
  return (ty * raster.width + tx) * 4;
}

function sampleRaster(raster: RasterPixels | undefined, u: number, v: number): Rgb3 {
  if (!raster) {
    return [0, 0, 0];
  }
  const { width, height, data } = raster;
  const fx = u * width - 0.5;
  const fy = Math.min(Math.max(v, 0), 1) * height - 0.5;
  const x0 = Math.floor(fx);
  const y0 = Math.floor(fy);
  const tx = fx - x0;
  const ty = fy - y0;
  const a = texel(data, raster, x0, y0);
  const b = texel(data, raster, x0 + 1, y0);
  const c = texel(data, raster, x0, y0 + 1);
  const d = texel(data, raster, x0 + 1, y0 + 1);
  const top = 1 - ty;
  const left = 1 - tx;
  const out: Rgb3 = [0, 0, 0];
  for (let channel = 0; channel < 3; channel++) {
    const value =
      data[a + channel]! * left * top +
      data[b + channel]! * tx * top +
      data[c + channel]! * left * ty +
      data[d + channel]! * tx * ty;
    out[channel] = value / 255;
  }
  return out;
}

const glowCache = new WeakMap<RasterPixels, RasterPixels>();

interface Block {
  x0: number;
  y0: number;
  x1: number;
  y1: number;
}

function averageBlock(raster: RasterPixels, block: Block): Rgb3 {
  const sum: Rgb3 = [0, 0, 0];
  let count = 0;
  for (let y = block.y0; y < block.y1; y++) {
    for (let x = block.x0; x < block.x1; x++) {
      const offset = (y * raster.width + x) * 4;
      sum[0] += raster.data[offset]!;
      sum[1] += raster.data[offset + 1]!;
      sum[2] += raster.data[offset + 2]!;
      count++;
    }
  }
  return [sum[0] / count, sum[1] / count, sum[2] / count];
}

function glowRaster(raster: RasterPixels): RasterPixels {
  const hit = glowCache.get(raster);
  if (hit) {
    return hit;
  }
  const width = Math.max(1, raster.width >> GLOW_SHIFT);
  const height = Math.max(1, raster.height >> GLOW_SHIFT);
  const data = new Uint8ClampedArray(width * height * 4);
  const sx = raster.width / width;
  const sy = raster.height / height;
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const block = averageBlock(raster, {
        x0: Math.floor(x * sx),
        y0: Math.floor(y * sy),
        x1: Math.min(raster.width, Math.floor((x + 1) * sx)),
        y1: Math.min(raster.height, Math.floor((y + 1) * sy)),
      });
      const offset = (y * width + x) * 4;
      data[offset] = block[0];
      data[offset + 1] = block[1];
      data[offset + 2] = block[2];
      data[offset + 3] = 255;
    }
  }
  const glow: RasterPixels = { width, height, data };
  glowCache.set(raster, glow);
  return glow;
}

export const EARTH_VERTEX = `#version 300 es
void main() {
  vec2 p = vec2((gl_VertexID << 1) & 2, gl_VertexID & 2);
  gl_Position = vec4(p * 2.0 - 1.0, 0.0, 1.0);
}`;

function glslNumber(value: number): string {
  return Number.isInteger(value) ? `${value}.0` : `${value}`;
}

export const EARTH_FRAGMENT = `#version 300 es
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
  return vec2(0.5 + lon / ${TAU_LITERAL}, 0.5 - lat / ${PI_LITERAL});
}

void main() {
  vec2 p = vec2(gl_FragCoord.x, uRes.y - gl_FragCoord.y);
  vec2 d = p - uCenter;
  float rho = length(d);
  float sil = uFocal / sqrt(uDist * uDist - 1.0);
  float haloW = max(sil * uHalo, ${glslNumber(HALO_MIN_WIDTH)});
  if (rho > sil + haloW + ${glslNumber(HALO_PAD)}) {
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
  vec3 glowTex = textureLod(uNight, uv, ${glslNumber(GLOW_LOD)}).rgb;
  float c = dot(n, uSun);
  float w = max(uSoft, 0.0005);
  float dayVis = smoothstep(-w, w * ${glslNumber(DAY_SOFT_END)}, c);
  float direct = pow(max(c, 0.0), ${glslNumber(DIRECT_POWER)});
  float nightVis = 1.0 - smoothstep(-w * ${glslNumber(NIGHT_SOFT_START)}, w * ${glslNumber(NIGHT_SOFT_END)}, c);
  float glowBump = dayVis * (1.0 - dayVis) * ${glslNumber(TWILIGHT_BUMP)};
  vec3 sunTint = mix(uSunWarm, uSunColor, smoothstep(0.0, w * ${glslNumber(WARM_SPAN)}, c));
  float sunlit = uAmbient + (1.0 - uAmbient) * direct;
  float dayScale = dayVis * sunlit * uDayGain;
  float warmScale = glowBump * ${glslNumber(TWILIGHT_GAIN)} * uDayGain;
  float nightScale = nightVis * uNightGain;
  float glowScale = nightScale * uBloom * ${glslNumber(GLOW_GAIN)};
  vec3 col = day * (dayScale * sunTint);
  col += day * (warmScale * vec3(${TWILIGHT_COLOR[0]}, ${TWILIGHT_COLOR[1]}, ${TWILIGHT_COLOR[2]}));
  col += night * (uNightTint * nightScale);
  col += glowTex * (uNightTint * glowScale);
  float mu = max(dot(n, -rd), 0.0);
  float haze = 1.0 - exp(-${glslNumber(HAZE_TAU)} * (1.0 / (mu + ${glslNumber(HAZE_OFFSET)})) * uAtmosphere);
  float sunDotRd = max(dot(uSun, rd), 0.0);
  float phase = ${glslNumber(PHASE_GAIN)} * (1.0 + sunDotRd * sunDotRd);
  float atmoLit = smoothstep(-w * ${glslNumber(ATMO_SOFT_START)}, w * ${glslNumber(ATMO_SOFT_END)}, c);
  vec3 air = uAir * (haze * phase * atmoLit * ${glslNumber(HAZE_GAIN)});
  vec3 refl = 2.0 * c * n - uSun;
  float spec = pow(max(dot(refl, -rd), 0.0), ${glslNumber(GLINT_POWER)});
  float ocean = clamp((day.b - max(day.r, day.g)) * ${glslNumber(GLINT_OCEAN_GAIN)}, 0.0, 1.0);
  float glint = spec * ocean * uGlint * dayVis * smoothstep(0.0, ${glslNumber(GLINT_LOW)}, c);
  float darken = 1.0 - uLimb * pow(1.0 - max(n.z, 0.0), ${glslNumber(LIMB_POWER)});
  col = col * darken + air + vec3(${GLINT_GAIN[0]}, ${GLINT_GAIN[1]}, ${GLINT_GAIN[2]}) * glint;
  float cover = clamp(sil - rho + 0.5, 0.0, 1.0);
  float haloA = 0.0;
  if (rho > sil) {
    float falloff = clamp(1.0 - (rho - sil) / haloW, 0.0, 1.0);
    float sunLen = max(length(uSun.xy), ${glslNumber(SUN_DIR_MIN)});
    float facing = dot(d, vec2(uSun.x, -uSun.y)) / (max(rho, 0.0001) * sunLen);
    float gate = smoothstep(${glslNumber(HALO_GATE_LOW)}, ${glslNumber(HALO_GATE_HIGH)}, facing);
    float lit = ${glslNumber(HALO_LIT_LOW)} + ${glslNumber(HALO_LIT_HIGH)} * smoothstep(${glslNumber(HALO_SUN_LOW)}, ${glslNumber(HALO_SUN_HIGH)}, uSun.z);
    haloA = falloff * falloff * ${glslNumber(HALO_GAIN)} * gate * lit * uAtmosphere;
  }
  o = vec4(col * cover + uAir * haloA, max(cover, haloA));
}`;

interface EarthGpuState {
  gl: WebGL2RenderingContext;
  program: WebGLProgram;
  vao: WebGLVertexArrayObject;
  uniforms: Map<string, WebGLUniformLocation | null>;
  textures: WeakMap<object, WebGLTexture>;
  textureList: WebGLTexture[];
  black: WebGLTexture;
  canvas: HTMLCanvasElement;
  scratch?: HTMLCanvasElement;
  aniso?: EXT_texture_filter_anisotropic;
  disposed: boolean;
}

const UNIFORM_NAMES = [
  'uRes',
  'uCenter',
  'uFocal',
  'uDist',
  'uCenterLon',
  'uCenterLat',
  'uTilt',
  'uSun',
  'uSunColor',
  'uSunWarm',
  'uAir',
  'uNightTint',
  'uDay',
  'uNight',
  'uDayGain',
  'uNightGain',
  'uAmbient',
  'uAtmosphere',
  'uLimb',
  'uHalo',
  'uSoft',
  'uGlint',
  'uBloom',
];

function compileShader(gl: WebGL2RenderingContext, type: number, source: string): WebGLShader {
  const shader = gl.createShader(type);
  if (!shader) {
    throw new Error('earth-webgl: shader allocation failed');
  }
  gl.shaderSource(shader, source);
  gl.compileShader(shader);
  if (gl.getShaderParameter(shader, gl.COMPILE_STATUS)) {
    return shader;
  }
  const log = gl.getShaderInfoLog(shader) ?? '';
  gl.deleteShader(shader);
  throw new Error(`earth-webgl: shader compile failed: ${log}`);
}

function createProgram(gl: WebGL2RenderingContext): WebGLProgram {
  const vertex = compileShader(gl, gl.VERTEX_SHADER, EARTH_VERTEX);
  const fragment = compileShader(gl, gl.FRAGMENT_SHADER, EARTH_FRAGMENT);
  const program = gl.createProgram();
  if (!program) {
    throw new Error('earth-webgl: program allocation failed');
  }
  gl.attachShader(program, vertex);
  gl.attachShader(program, fragment);
  gl.linkProgram(program);
  gl.deleteShader(vertex);
  gl.deleteShader(fragment);
  if (gl.getProgramParameter(program, gl.LINK_STATUS)) {
    return program;
  }
  const log = gl.getProgramInfoLog(program) ?? '';
  gl.deleteProgram(program);
  throw new Error(`earth-webgl: program link failed: ${log}`);
}

function createBlackTexture(gl: WebGL2RenderingContext): WebGLTexture {
  const texture = gl.createTexture();
  if (!texture) {
    throw new Error('earth-webgl: texture allocation failed');
  }
  gl.bindTexture(gl.TEXTURE_2D, texture);
  gl.texImage2D(
    gl.TEXTURE_2D,
    0,
    gl.RGBA8,
    1,
    1,
    0,
    gl.RGBA,
    gl.UNSIGNED_BYTE,
    new Uint8Array([0, 0, 0, 0]),
  );
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
  gl.generateMipmap(gl.TEXTURE_2D);
  gl.bindTexture(gl.TEXTURE_2D, null);
  return texture;
}

function createGpuState(canvas: HTMLCanvasElement): EarthGpuState {
  const gl = canvas.getContext('webgl2', {
    alpha: true,
    antialias: false,
    depth: false,
    stencil: false,
    premultipliedAlpha: true,
    preserveDrawingBuffer: true,
    powerPreference: 'high-performance',
  });
  if (!gl || gl.isContextLost()) {
    throw new Error('earth-webgl: WebGL2 context unavailable');
  }
  const program = createProgram(gl);
  const vao = gl.createVertexArray();
  if (!vao) {
    throw new Error('earth-webgl: vertex array allocation failed');
  }
  const uniforms = new Map<string, WebGLUniformLocation | null>();
  for (const name of UNIFORM_NAMES) {
    uniforms.set(name, gl.getUniformLocation(program, name));
  }
  const aniso = gl.getExtension('EXT_texture_filter_anisotropic') ?? undefined;
  return {
    gl,
    program,
    vao,
    uniforms,
    textures: new WeakMap(),
    textureList: [],
    black: createBlackTexture(gl),
    canvas,
    aniso,
    disposed: false,
  };
}

function capSize(width: number, height: number): { width: number; height: number } {
  if (width <= MAX_TEXTURE_WIDTH) {
    return { width, height };
  }
  const scale = MAX_TEXTURE_WIDTH / width;
  return { width: MAX_TEXTURE_WIDTH, height: Math.max(1, Math.round(height * scale)) };
}

function scratchFor(state: EarthGpuState, width: number, height: number): HTMLCanvasElement {
  const canvas = state.scratch ?? document.createElement('canvas');
  state.scratch = canvas;
  if (canvas.width !== width || canvas.height !== height) {
    canvas.width = width;
    canvas.height = height;
  }
  const ctx = canvas.getContext('2d');
  if (!ctx) {
    throw new Error('earth-webgl: raster scaling needs a 2D canvas');
  }
  ctx.clearRect(0, 0, width, height);
  return canvas;
}

function uploadImage(
  state: EarthGpuState,
  image: CanvasImageSource,
  width: number,
  height: number,
): void {
  const { gl } = state;
  const cap = capSize(width, height);
  if (cap.width === width && cap.height === height) {
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, gl.RGBA, gl.UNSIGNED_BYTE, image as TexImageSource);
    return;
  }
  const canvas = scratchFor(state, cap.width, cap.height);
  const ctx = canvas.getContext('2d');
  if (!ctx) {
    throw new Error('earth-webgl: raster scaling needs a 2D canvas');
  }
  ctx.drawImage(image, 0, 0, cap.width, cap.height);
  gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, gl.RGBA, gl.UNSIGNED_BYTE, canvas);
}

function oversizedPixels(state: EarthGpuState, raster: RasterPixels): HTMLCanvasElement {
  const source = document.createElement('canvas');
  source.width = raster.width;
  source.height = raster.height;
  const ctx = source.getContext('2d');
  if (!ctx) {
    throw new Error('earth-webgl: raster scaling needs a 2D canvas');
  }
  const image = ctx.createImageData(raster.width, raster.height);
  image.data.set(raster.data);
  ctx.putImageData(image, 0, 0);
  const cap = capSize(raster.width, raster.height);
  const canvas = scratchFor(state, cap.width, cap.height);
  const target = canvas.getContext('2d');
  if (!target) {
    throw new Error('earth-webgl: raster scaling needs a 2D canvas');
  }
  target.drawImage(source, 0, 0, cap.width, cap.height);
  return canvas;
}

function uploadPixels(state: EarthGpuState, raster: RasterPixels): void {
  const { gl } = state;
  const cap = capSize(raster.width, raster.height);
  if (cap.width === raster.width && cap.height === raster.height) {
    const bytes = new Uint8Array(
      raster.data.buffer,
      raster.data.byteOffset,
      raster.data.byteLength,
    );
    gl.texImage2D(
      gl.TEXTURE_2D,
      0,
      gl.RGBA8,
      raster.width,
      raster.height,
      0,
      gl.RGBA,
      gl.UNSIGNED_BYTE,
      bytes,
    );
    return;
  }
  gl.texImage2D(
    gl.TEXTURE_2D,
    0,
    gl.RGBA8,
    gl.RGBA,
    gl.UNSIGNED_BYTE,
    oversizedPixels(state, raster),
  );
}

function uploadSource(state: EarthGpuState, source: EarthSource): void {
  if ('data' in source) {
    uploadPixels(state, source);
    return;
  }
  uploadImage(state, source.image, source.width, source.height);
}

function applyAniso(state: EarthGpuState): void {
  const ext = state.aniso;
  if (!ext) {
    return;
  }
  const { gl } = state;
  const max = gl.getParameter(ext.MAX_TEXTURE_MAX_ANISOTROPY_EXT) as number;
  gl.texParameterf(gl.TEXTURE_2D, ext.TEXTURE_MAX_ANISOTROPY_EXT, Math.min(4, max));
}

function uploadRaster(state: EarthGpuState, source: EarthSource): WebGLTexture {
  const { gl } = state;
  const texture = gl.createTexture();
  if (!texture) {
    throw new Error('earth-webgl: texture allocation failed');
  }
  gl.bindTexture(gl.TEXTURE_2D, texture);
  gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, false);
  gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, false);
  uploadSource(state, source);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.REPEAT);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
  applyAniso(state);
  gl.generateMipmap(gl.TEXTURE_2D);
  gl.bindTexture(gl.TEXTURE_2D, null);
  state.textures.set(source, texture);
  state.textureList.push(texture);
  return texture;
}

function textureFor(state: EarthGpuState, source: EarthSource): WebGLTexture {
  const hit = state.textures.get(source);
  if (hit) {
    return hit;
  }
  return uploadRaster(state, source);
}

function uniformOf(state: EarthGpuState, name: string): WebGLUniformLocation | null {
  return state.uniforms.get(name) ?? null;
}

function bindTextures(state: EarthGpuState, scene: EarthGpuScene): void {
  const { gl } = state;
  const day = scene.day ? textureFor(state, scene.day) : state.black;
  const night = scene.night ? textureFor(state, scene.night) : state.black;
  gl.activeTexture(gl.TEXTURE0);
  gl.bindTexture(gl.TEXTURE_2D, day);
  gl.activeTexture(gl.TEXTURE1);
  gl.bindTexture(gl.TEXTURE_2D, night);
  gl.uniform1i(uniformOf(state, 'uDay'), 0);
  gl.uniform1i(uniformOf(state, 'uNight'), 1);
}

function setCameraUniforms(state: EarthGpuState, scene: EarthGpuScene): void {
  const { gl } = state;
  const { view, sun } = scene;
  gl.uniform2f(uniformOf(state, 'uRes'), scene.width, scene.height);
  gl.uniform2f(uniformOf(state, 'uCenter'), view.position[0], view.position[1]);
  gl.uniform1f(uniformOf(state, 'uFocal'), earthFocalLength(view));
  gl.uniform1f(uniformOf(state, 'uDist'), view.distance);
  gl.uniform1f(uniformOf(state, 'uCenterLon'), view.center[0] * DEG);
  gl.uniform2f(uniformOf(state, 'uCenterLat'), view.cosLat0, view.sinLat0);
  gl.uniform2f(uniformOf(state, 'uTilt'), view.cosTilt, view.sinTilt);
  gl.uniform3f(uniformOf(state, 'uSun'), sun[0], sun[1], sun[2]);
}

function setColorUniform(
  gl: WebGL2RenderingContext,
  location: WebGLUniformLocation | null,
  color: readonly [number, number, number],
): void {
  gl.uniform3f(location, color[0], color[1], color[2]);
}

function setStyleUniforms(state: EarthGpuState, scene: EarthGpuScene): void {
  const { gl } = state;
  const { style } = scene;
  setColorUniform(gl, uniformOf(state, 'uSunColor'), EARTH_SUN_COLOR);
  setColorUniform(gl, uniformOf(state, 'uSunWarm'), EARTH_SUN_WARM);
  setColorUniform(gl, uniformOf(state, 'uAir'), EARTH_AIR_COLOR);
  setColorUniform(gl, uniformOf(state, 'uNightTint'), style.nightTint);
  gl.uniform1f(uniformOf(state, 'uDayGain'), style.dayGain);
  gl.uniform1f(uniformOf(state, 'uNightGain'), style.nightGain);
  gl.uniform1f(uniformOf(state, 'uAmbient'), style.ambient);
  gl.uniform1f(uniformOf(state, 'uAtmosphere'), style.atmosphere);
  gl.uniform1f(uniformOf(state, 'uLimb'), style.limb);
  gl.uniform1f(uniformOf(state, 'uHalo'), style.halo);
  gl.uniform1f(uniformOf(state, 'uSoft'), style.soft);
  gl.uniform1f(uniformOf(state, 'uGlint'), style.glint);
  gl.uniform1f(uniformOf(state, 'uBloom'), style.bloom);
}

function renderEarthGpu(state: EarthGpuState, scene: EarthGpuScene): boolean {
  if (state.disposed) {
    return false;
  }
  const { gl } = state;
  if (gl.isContextLost()) {
    return false;
  }
  gl.viewport(0, 0, scene.width, scene.height);
  gl.disable(gl.DEPTH_TEST);
  gl.disable(gl.BLEND);
  gl.disable(gl.CULL_FACE);
  gl.clearColor(0, 0, 0, 0);
  gl.clear(gl.COLOR_BUFFER_BIT);
  gl.useProgram(state.program);
  gl.bindVertexArray(state.vao);
  bindTextures(state, scene);
  setCameraUniforms(state, scene);
  setStyleUniforms(state, scene);
  gl.drawArrays(gl.TRIANGLES, 0, 3);
  gl.bindVertexArray(null);
  gl.flush();
  return true;
}

function readEarthPixels(state: EarthGpuState): Uint8Array {
  const { gl, canvas } = state;
  const out = new Uint8Array(canvas.width * canvas.height * 4);
  gl.readPixels(0, 0, canvas.width, canvas.height, gl.RGBA, gl.UNSIGNED_BYTE, out);
  return out;
}

function disposeEarthGpu(state: EarthGpuState): void {
  if (state.disposed) {
    return;
  }
  state.disposed = true;
  const { gl } = state;
  for (const texture of state.textureList) {
    gl.deleteTexture(texture);
  }
  gl.deleteTexture(state.black);
  gl.deleteProgram(state.program);
  gl.deleteVertexArray(state.vao);
  gl.getExtension('WEBGL_lose_context')?.loseContext();
}

export function createEarthRenderer(canvas: HTMLCanvasElement): EarthRenderer {
  const state = createGpuState(canvas);
  return {
    render: (scene) => renderEarthGpu(state, scene),
    readPixels: () => readEarthPixels(state),
    dispose: () => disposeEarthGpu(state),
  };
}

interface EarthTarget {
  canvas: HTMLCanvasElement;
  renderer: EarthRenderer;
}

let sharedTarget: EarthTarget | undefined;
let sharedUnavailable = false;

function earthTarget(): EarthTarget | undefined {
  if (sharedTarget) {
    return sharedTarget;
  }
  if (sharedUnavailable || typeof document === 'undefined') {
    sharedUnavailable = true;
    return undefined;
  }
  const canvas = document.createElement('canvas');
  try {
    sharedTarget = { canvas, renderer: createEarthRenderer(canvas) };
    return sharedTarget;
  } catch (error) {
    if (error instanceof Error && error.message.includes('WebGL2')) {
      sharedUnavailable = true;
      return undefined;
    }
    throw error;
  }
}

export function drawEarthWebgl(frame: Frame, scene: EarthGpuScene): boolean {
  const target = earthTarget();
  if (!target) {
    return false;
  }
  const { canvas } = target;
  if (canvas.width !== scene.width || canvas.height !== scene.height) {
    canvas.width = scene.width;
    canvas.height = scene.height;
  }
  if (!target.renderer.render(scene)) {
    return false;
  }
  const { ctx } = frame;
  const { box } = scene;
  ctx.save();
  ctx.drawImage(canvas, box.x, box.y, box.width, box.height, box.x, box.y, box.width, box.height);
  ctx.restore();
  return true;
}
