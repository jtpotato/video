/** @layout Example: GPU ray-sphere Earth with a perspective camera, twilight, atmosphere, and shader parity check */

import {
  createEarthRenderer,
  earth,
  EARTH_DEFAULT_GLINT,
  EARTH_NIGHT_TINT,
  type EarthGpuScene,
  type EarthGpuStyle,
  type EarthViewOptions,
  type Frame,
  projectEarth,
  type RasterPixels,
  resolveEarthSun,
  resolveEarthView,
  shadeEarthPixel,
  timeline,
  video,
} from '@video/renderer';

export const title = 'GPU ray-sphere Earth';
export const summary =
  'earth() casts one camera ray per pixel against the unit sphere in WebGL2: a perspective camera (distance/fov/zoom) moves the eye so zoom changes foreshortening, labels project with projectEarth(), lighting and twilight are continuous functions of N.L, the atmosphere is analytic, and nothing shades outside the silhouette disc. The JS mirror shadeEarthPixel() is checked against the GPU readback in browsers.';

const WIDTH = 960;
const HEIGHT = 540;
const TEX_W = 256;
const TEX_H = 128;
const CHECK_W = 320;
const CHECK_H = 180;
const DEG = Math.PI / 180;
const CENTER: [number, number] = [24, 14];
const TILT = 12;
const FOV = 34;
const SUN = { at: '2026-06-21T13:04:00Z', speed: -120 };

function shadeDay(lon: number, lat: number): [number, number, number] {
  const wave = Math.sin(lon * 0.05) * Math.cos(lat * 0.07) + Math.cos(lon * 0.03 + lat * 0.06);
  if (wave > 0.3) {
    return [176, 128, 74];
  }
  return [8, 38, 96 + (wave + 1) * 14];
}

function shadeNight(lon: number, lat: number): [number, number, number] {
  const random = Math.sin(lon * 12.9898 + lat * 78.233) * 43758.5453;
  const spark = random - Math.floor(random);
  if (spark > 0.982 && Math.abs(lat) < 64) {
    const glow = 0.55 + (spark - 0.982) * 25;
    return [Math.min(255, 12 + glow * 250), Math.min(255, 10 + glow * 180), 28];
  }
  return [3, 5, 12];
}

function makeRaster(shade: (lon: number, lat: number) => [number, number, number]): RasterPixels {
  const data = new Uint8ClampedArray(TEX_W * TEX_H * 4);
  for (let y = 0; y < TEX_H; y++) {
    for (let x = 0; x < TEX_W; x++) {
      const lon = (x / TEX_W) * 360 - 180;
      const lat = 90 - (y / TEX_H) * 180;
      const [r, g, b] = shade(lon, lat);
      const offset = (y * TEX_W + x) * 4;
      data[offset] = r;
      data[offset + 1] = g;
      data[offset + 2] = b;
      data[offset + 3] = 255;
    }
  }
  return { width: TEX_W, height: TEX_H, data };
}

const DAY = makeRaster(shadeDay);
const NIGHT = makeRaster(shadeNight);

const cues = timeline({ intro: 0, push: 0, settle: 3.4, outro: 3.9 });

function push(f: Frame): number {
  return f.tween('push', 3.1);
}

function spin(f: Frame): number {
  return push(f) * 8;
}

function distanceAt(f: Frame): number {
  return 5.6 - 2.7 * push(f);
}

function viewOptions(f: Frame): EarthViewOptions {
  return {
    center: CENTER,
    rotation: spin(f),
    tilt: TILT,
    fov: FOV,
    distance: distanceAt(f),
    x: WIDTH / 2,
    y: HEIGHT / 2,
  };
}

function drawCity(f: Frame): void {
  const alpha = f.tween('settle', 0.7);
  if (alpha <= 0) {
    return;
  }
  const view = resolveEarthView(f, viewOptions(f));
  const point = projectEarth([18.5, 22], view);
  if (!point.visible) {
    return;
  }
  f.circle([point.x, point.y], 6, { fill: '#ffb703', stroke: '#05060a', width: 2, alpha });
  f.text('Synthetic city', point.x + 18, point.y, {
    size: 26,
    color: '#f5f0e6',
    align: 'left',
    baseline: 'middle',
    alpha,
  });
}

export default video({
  name: 'earth-webgl',
  width: WIDTH,
  height: HEIGHT,
  markers: cues,
  duration: cues.end(0.6),
  render: [
    (f) => f.clear('#020308'),
    earth({
      day: DAY,
      night: NIGHT,
      center: CENTER,
      rotation: spin,
      tilt: TILT,
      fov: FOV,
      distance: distanceAt,
      x: WIDTH / 2,
      y: HEIGHT / 2,
      sun: SUN,
      nightGain: 1.15,
      bloom: 0.35,
      glint: EARTH_DEFAULT_GLINT,
    }),
    drawCity,
  ],
});

export interface EarthShaderCheck {
  browser: boolean;
  maxDiff: number;
  checked: number;
}

function checkStyle(): EarthGpuStyle {
  return {
    dayGain: 1,
    nightGain: 1.15,
    nightTint: EARTH_NIGHT_TINT,
    ambient: 0,
    atmosphere: 1,
    limb: 0.3,
    halo: 0.08,
    bloom: 0.35,
    glint: EARTH_DEFAULT_GLINT,
    soft: Math.sin(6 * DEG),
  };
}

function checkScene(): EarthGpuScene {
  const frame = { width: CHECK_W, height: CHECK_H } as Frame;
  const view = resolveEarthView(frame, {
    center: CENTER,
    tilt: TILT,
    fov: 40,
    distance: 3.4,
    x: CHECK_W / 2,
    y: CHECK_H / 2,
  });
  const sun = resolveEarthSun([-16, 23.44], frame, view);
  return {
    width: CHECK_W,
    height: CHECK_H,
    view,
    sun,
    day: DAY,
    night: NIGHT,
    style: checkStyle(),
    box: { x: 0, y: 0, width: CHECK_W, height: CHECK_H },
  };
}

function sameBytes(a: Uint8Array, b: Uint8Array): boolean {
  if (a.length !== b.length) {
    return false;
  }
  for (let i = 0; i < a.length; i++) {
    if (a[i] !== b[i]) {
      return false;
    }
  }
  return true;
}

function channelDiff(
  gpu: Uint8Array,
  offset: number,
  ref: { r: number; g: number; b: number; a: number },
): number {
  const dr = Math.abs(gpu[offset]! / 255 - ref.r);
  const dg = Math.abs(gpu[offset + 1]! / 255 - ref.g);
  const db = Math.abs(gpu[offset + 2]! / 255 - ref.b);
  const da = Math.abs(gpu[offset + 3]! / 255 - ref.a);
  return Math.max(dr, dg, db, da);
}

function checkOutsideDisc(scene: EarthGpuScene, pixels: Uint8Array): void {
  const { view, style } = scene;
  const sil = view.focal / Math.sqrt(view.distance * view.distance - 1);
  const haloW = Math.max(sil * style.halo, 1);
  for (let py = 0; py < CHECK_H; py++) {
    for (let px = 0; px < CHECK_W; px++) {
      const rho = Math.hypot(px + 0.5 - view.position[0], py + 0.5 - view.position[1]);
      const offset = ((CHECK_H - 1 - py) * CHECK_W + px) * 4;
      if (rho > sil + haloW + 2 && pixels[offset + 3] !== 0) {
        throw new Error(`earth-webgl: pixel drawn outside the globe halo at ${px},${py}`);
      }
      if (rho > sil + 1 && pixels[offset + 3]! > 0 && pixels[offset + 2]! < pixels[offset]!) {
        throw new Error(`earth-webgl: textured colour outside the sphere disc at ${px},${py}`);
      }
    }
  }
}

interface ParityResult {
  maxDiff: number;
  checked: number;
  worst: string;
}

function checkParity(scene: EarthGpuScene, pixels: Uint8Array): ParityResult {
  const { view, sun, style } = scene;
  const sil = view.focal / Math.sqrt(view.distance * view.distance - 1);
  let maxDiff = 0;
  let checked = 0;
  let worst = '';
  for (let py = 0; py < CHECK_H; py += 3) {
    for (let px = 0; px < CHECK_W; px += 3) {
      const rho = Math.hypot(px + 0.5 - view.position[0], py + 0.5 - view.position[1]);
      if (rho > sil - 12 && rho < sil + 1) {
        continue;
      }
      const offset = ((CHECK_H - 1 - py) * CHECK_W + px) * 4;
      const ref = shadeEarthPixel({ view, sun, style, day: DAY, night: NIGHT }, px + 0.5, py + 0.5);
      const diff = channelDiff(pixels, offset, ref) * 255;
      if (diff > maxDiff) {
        maxDiff = diff;
        const gpu = [0, 1, 2, 3].map((i) => (pixels[offset + i]! / 255).toFixed(3)).join(',');
        const js = [ref.r, ref.g, ref.b, ref.a].map((v) => v.toFixed(3)).join(',');
        worst = `at ${px},${py} rho ${rho.toFixed(1)} gpu [${gpu}] js [${js}]`;
      }
      checked++;
    }
  }
  return { maxDiff, checked, worst };
}

export function verifyEarthRenderer(): EarthShaderCheck {
  if (typeof document === 'undefined') {
    return { browser: false, maxDiff: 0, checked: 0 };
  }
  const canvas = document.createElement('canvas');
  canvas.width = CHECK_W;
  canvas.height = CHECK_H;
  const renderer = createEarthRenderer(canvas);
  try {
    const scene = checkScene();
    if (!renderer.render(scene)) {
      throw new Error('earth-webgl: GPU render failed');
    }
    const first = renderer.readPixels();
    renderer.render(scene);
    const second = renderer.readPixels();
    if (!sameBytes(first, second)) {
      throw new Error('earth-webgl: shader is not deterministic across frames');
    }
    checkOutsideDisc(scene, first);
    const parity = checkParity(scene, first);
    if (parity.maxDiff > 16) {
      throw new Error(
        `earth-webgl: GPU/JS shader mismatch (max diff ${parity.maxDiff.toFixed(1)}/255 ${parity.worst})`,
      );
    }
    return { browser: true, maxDiff: parity.maxDiff, checked: parity.checked };
  } finally {
    renderer.dispose();
  }
}

if (typeof document !== 'undefined') {
  verifyEarthRenderer();
}
