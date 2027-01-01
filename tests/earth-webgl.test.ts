import { describe, expect, test } from 'bun:test';

import {
  EARTH_DEFAULT_GLINT,
  EARTH_FRAGMENT,
  EARTH_NIGHT_TINT,
  EARTH_VERTEX,
  type EarthGpuStyle,
  earthLighting,
  earthLonLatToNormal,
  earthNormalToLonLat,
  earthRayHit,
  type EarthView,
  type EarthViewOptions,
  type Frame,
  type LonLat,
  projectEarth,
  type RasterPixels,
  resolveEarthView,
  shadeEarthPixel,
  type Vec3,
} from '@video/renderer';

const FRAME = { width: 640, height: 360 } as Frame;
const DEG = Math.PI / 180;
const SOFT = Math.sin(6 * DEG);
const CENTER: [number, number] = [0, 0];

function wrapLon(lon: number): number {
  return ((((lon + 180) % 360) + 360) % 360) - 180;
}

function uniformRaster(r: number, g: number, b: number): RasterPixels {
  const width = 64;
  const height = 32;
  const data = new Uint8ClampedArray(width * height * 4);
  for (let i = 0; i < width * height; i++) {
    data[i * 4] = r;
    data[i * 4 + 1] = g;
    data[i * 4 + 2] = b;
    data[i * 4 + 3] = 255;
  }
  return { width, height, data };
}

function baseStyle(overrides: Partial<EarthGpuStyle> = {}): EarthGpuStyle {
  return {
    dayGain: 1,
    nightGain: 1,
    nightTint: [1, 1, 1],
    ambient: 0,
    atmosphere: 0,
    limb: 0,
    halo: 0.08,
    bloom: 0,
    glint: 0,
    soft: SOFT,
    ...overrides,
  };
}

function normalize(v: Vec3): Vec3 {
  const length = Math.hypot(v[0], v[1], v[2]);
  return [v[0] / length, v[1] / length, v[2] / length];
}

function dot(a: Vec3, b: Vec3): number {
  return a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
}

function viewAt(options: EarthViewOptions): EarthView {
  return resolveEarthView(FRAME, { center: CENTER, fov: 40, x: 320, y: 180, ...options });
}

function sampleLonLats(): LonLat[] {
  const list: LonLat[] = [];
  for (let lat = -60; lat <= 60; lat += 30) {
    for (let lon = -180; lon < 180; lon += 30) {
      list.push([lon, lat]);
    }
  }
  return list;
}

function checkVisiblePoint(view: EarthView, lonLat: LonLat): void {
  const point = projectEarth(lonLat, view);
  const hit = earthRayHit(view, point.x, point.y);
  const normal = earthLonLatToNormal(view, lonLat);
  if (!point.visible) {
    expect(hit.normal[2]).toBeGreaterThan(normal[2]);
    return;
  }
  expect(hit.cover).toBeGreaterThanOrEqual(0.5);
  expect(hit.normal[0]).toBeCloseTo(normal[0], 4);
  expect(hit.normal[1]).toBeCloseTo(normal[1], 4);
  expect(hit.normal[2]).toBeCloseTo(normal[2], 4);
  const roundTrip = earthNormalToLonLat(view, hit.normal);
  expect(wrapLon(roundTrip[0] - lonLat[0])).toBeCloseTo(0, 3);
  expect(roundTrip[1]).toBeCloseTo(lonLat[1], 3);
}

function checkProjection(view: EarthView): void {
  const eye: Vec3 = [0, 0, view.distance];
  for (const lonLat of sampleLonLats()) {
    const point = projectEarth(lonLat, view);
    const normal = earthLonLatToNormal(view, lonLat);
    const facing = dot(normal, [eye[0] - normal[0], eye[1] - normal[1], eye[2] - normal[2]]);
    expect(point.visible).toBe(facing > 0);
    checkVisiblePoint(view, lonLat);
  }
}

function checkDiscBoundary(): void {
  const view = viewAt({ distance: 4 });
  const sun = normalize([0.4, 0.2, 0.9]);
  const style = baseStyle({ atmosphere: 1, bloom: 0.4 });
  const input = {
    view,
    sun,
    style,
    day: uniformRaster(255, 80, 20),
    night: uniformRaster(40, 255, 40),
  };
  const sil = view.focal / Math.sqrt(view.distance ** 2 - 1);
  const haloW = Math.max(sil * style.halo, 1);
  const sunLen = Math.hypot(sun[0], sun[1]);
  let annulus = 0;
  let litAnnulus = 0;
  for (let y = 0; y < FRAME.height; y += 4) {
    for (let x = 0; x < FRAME.width; x += 4) {
      const dx = x + 0.5 - view.position[0];
      const dy = y + 0.5 - view.position[1];
      const rho = Math.hypot(dx, dy);
      const pixel = shadeEarthPixel(input, x + 0.5, y + 0.5);
      checkBoundaryPixel({ pixel, rho, sil, haloW, x, y });
      if (rho > sil + 1 && rho < sil + haloW - 1) {
        annulus++;
        const facing = (dx * sun[0] - dy * sun[1]) / (rho * sunLen);
        if (facing > 0.35 && pixel.a > 0) {
          litAnnulus++;
        }
      }
    }
  }
  expect(annulus).toBeGreaterThan(0);
  expect(litAnnulus).toBeGreaterThan(0);
}

interface BoundaryPixel {
  a: number;
  r: number;
  g: number;
  b: number;
  cover: number;
}

interface BoundaryCase {
  pixel: BoundaryPixel;
  rho: number;
  sil: number;
  haloW: number;
  x: number;
  y: number;
}

function checkBoundaryPixel(testCase: BoundaryCase): void {
  const { pixel, rho, sil, haloW, x, y } = testCase;
  if (rho > sil + haloW + 1.5) {
    expect({ a: pixel.a, r: pixel.r, g: pixel.g, b: pixel.b, x, y }).toEqual({
      a: 0,
      r: 0,
      g: 0,
      b: 0,
      x,
      y,
    });
  }
  if (rho > sil + 1) {
    expect(pixel.cover).toBe(0);
    expect(pixel.a).toBeLessThanOrEqual(0.2);
    expect(pixel.b).toBeGreaterThanOrEqual(pixel.r);
    expect(pixel.b).toBeGreaterThanOrEqual(pixel.g);
  }
  if (rho < sil - 1) {
    expect(pixel.cover).toBe(1);
    expect(pixel.a).toBe(1);
  }
}

function checkTerminatorCurve(): void {
  const view = viewAt({ distance: 6 });
  const sun: Vec3 = [1, 0, 0];
  const input = { view, sun, style: baseStyle(), day: uniformRaster(255, 255, 255) };
  const center = shadeEarthPixel(input, 320, 180);
  expect(center.cosSun).toBeCloseTo(0, 6);
  expect(center.dayVis).toBeCloseTo(earthLighting(0, SOFT).dayVis, 6);
  expect(center.dayVis).toBeGreaterThan(0.05);
  expect(center.dayVis).toBeLessThan(0.95);
  expect(center.nightVis).toBeGreaterThan(0.01);
  expect(center.nightVis).toBeLessThan(0.95);
  let previousDay = -1;
  let previousNight = 2;
  for (let x = 320; x <= 392; x += 4) {
    const pixel = shadeEarthPixel(input, x + 0.5, 180.5);
    const lighting = earthLighting(pixel.cosSun, SOFT);
    expect(pixel.dayVis).toBeCloseTo(lighting.dayVis, 6);
    expect(pixel.nightVis).toBeCloseTo(lighting.nightVis, 6);
    expect(pixel.dayVis).toBeGreaterThanOrEqual(previousDay - 1e-9);
    expect(pixel.nightVis).toBeLessThanOrEqual(previousNight + 1e-9);
    previousDay = pixel.dayVis;
    previousNight = pixel.nightVis;
  }
  expect(previousDay).toBeCloseTo(1, 3);
  expect(previousNight).toBeCloseTo(0, 3);
  const halfC = 0.4 * SOFT;
  const projected = projectEarth([Math.asin(halfC) / DEG, 0], view);
  const edge = shadeEarthPixel(input, projected.x, projected.y);
  expect(edge.cosSun).toBeCloseTo(halfC, 4);
  expect(edge.dayVis).toBeCloseTo(0.5, 2);
}

function checkNightLights(): void {
  const view = viewAt({ distance: 6 });
  const sun: Vec3 = [1, 0, 0];
  const night = uniformRaster(200, 100, 50);
  const style = baseStyle({ nightTint: EARTH_NIGHT_TINT, nightGain: 1.2 });
  const input = { view, sun, style, night };
  const dark = projectEarth([-60, 0], view);
  const darkPixel = shadeEarthPixel(input, dark.x, dark.y);
  expect(darkPixel.cosSun).toBeCloseTo(-Math.sin(60 * DEG), 3);
  expect(darkPixel.nightVis).toBeCloseTo(1, 5);
  expect(darkPixel.r).toBeCloseTo((200 / 255) * EARTH_NIGHT_TINT[0] * 1.2, 2);
  expect(darkPixel.g).toBeCloseTo((100 / 255) * EARTH_NIGHT_TINT[1] * 1.2, 2);
  expect(darkPixel.b).toBeCloseTo((50 / 255) * EARTH_NIGHT_TINT[2] * 1.2, 2);
  expect(darkPixel.r / darkPixel.g).toBeCloseTo(2 * (EARTH_NIGHT_TINT[0] / EARTH_NIGHT_TINT[1]), 2);
  expect(darkPixel.g / darkPixel.b).toBeCloseTo(2 * (EARTH_NIGHT_TINT[1] / EARTH_NIGHT_TINT[2]), 2);
  const terminator = shadeEarthPixel(input, 320, 180);
  expect(terminator.nightVis).toBeGreaterThan(0);
  expect(terminator.nightVis).toBeLessThan(0.2);
  expect(terminator.r).toBeGreaterThan(0);
  expect(terminator.r).toBeLessThan(darkPixel.r * 0.2);
  const lit = projectEarth([60, 0], view);
  const litPixel = shadeEarthPixel(input, lit.x, lit.y);
  expect(litPixel.nightVis).toBe(0);
  expect(litPixel.r).toBeLessThan(0.005);
}

function checkGlint(): void {
  const view = viewAt({ distance: 6 });
  const sun: Vec3 = [0, 0, 1];
  const ocean = uniformRaster(8, 40, 120);
  const land = uniformRaster(140, 120, 80);
  const style = baseStyle({ glint: EARTH_DEFAULT_GLINT });
  const plain = baseStyle({ glint: 0 });
  const oceanLit = shadeEarthPixel({ view, sun, style, day: ocean }, 320, 180);
  const oceanPlain = shadeEarthPixel({ view, sun, style: plain, day: ocean }, 320, 180);
  const landLit = shadeEarthPixel({ view, sun, style, day: land }, 320, 180);
  const landPlain = shadeEarthPixel({ view, sun, style: plain, day: land }, 320, 180);
  expect(oceanLit.r - oceanPlain.r).toBeGreaterThan(0.15);
  expect(Math.abs(landLit.r - landPlain.r)).toBeLessThan(0.001);
  const nightSide = shadeEarthPixel({ view, sun: [-1, 0, 0], style, day: ocean }, 320, 180);
  expect(nightSide.r).toBeLessThan(0.01);
}

function projectionMatches(): void {
  const views = [
    resolveEarthView(FRAME, {
      center: [24, 14],
      tilt: 12,
      distance: 6,
      radius: 160,
      x: 320,
      y: 180,
    }),
    resolveEarthView(FRAME, {
      center: [-100, -20],
      rotation: 35,
      tilt: -25,
      distance: 2.8,
      fov: 38,
      x: 400,
      y: 200,
    }),
    resolveEarthView(FRAME, {
      center: [170, 50],
      tilt: 40,
      distance: 4.2,
      zoom: 1.3,
      radius: 150,
      x: 320,
      y: 180,
    }),
  ];
  for (const view of views) {
    checkProjection(view);
  }
}

function cameraOptions(): void {
  const fovView = resolveEarthView(FRAME, { fov: 40, distance: 5 });
  const expectedFocal = FRAME.height / 2 / Math.tan((40 * DEG) / 2);
  expect(fovView.focal).toBeCloseTo(expectedFocal, 6);
  expect(fovView.fov).toBeCloseTo(40, 6);
  expect(fovView.radius).toBeCloseTo(expectedFocal / 5, 6);
  const radiusView = resolveEarthView(FRAME, { radius: 120, distance: 4 });
  expect(radiusView.focal).toBeCloseTo(480, 6);
  expect(radiusView.radius).toBeCloseTo(120, 6);
  const zoomed = resolveEarthView(FRAME, { radius: 120, distance: 4, zoom: 1.5 });
  expect(zoomed.focal).toBeCloseTo(720, 6);
  expect(zoomed.radius).toBeCloseTo(180, 6);
  expect(zoomed.distance).toBe(4);
  expect(zoomed.silhouette).toBeCloseTo(radiusView.silhouette, 8);
}

function cameraPerspective(): void {
  const near = viewAt({ distance: 2.5 });
  const far = viewAt({ distance: 6 });
  expect(near.focal).toBeCloseTo(far.focal, 6);
  expect(near.silhouette).toBeGreaterThan(far.silhouette);
  expect(projectEarth([70, 0], near).visible).toBe(false);
  expect(projectEarth([70, 0], far).visible).toBe(true);
  const nearSil = near.focal / Math.sqrt(near.distance ** 2 - 1);
  const farSil = far.focal / Math.sqrt(far.distance ** 2 - 1);
  const nearRatio = (projectEarth([60, 0], near).x - near.position[0]) / nearSil;
  const farRatio = (projectEarth([60, 0], far).x - far.position[0]) / farSil;
  expect(Math.abs(nearRatio - farRatio)).toBeGreaterThan(0.03);
  expect(nearSil / farSil).toBeCloseTo(Math.sqrt(35 / 5.25), 4);
}

function twilightBands(): void {
  const deepDay = earthLighting(0.6, SOFT);
  const day = earthLighting(0.15, SOFT);
  const civil = earthLighting(0.0, SOFT);
  const nautical = earthLighting(-0.18, SOFT);
  const astro = earthLighting(-0.28, SOFT);
  const night = earthLighting(-0.6, SOFT);
  expect(deepDay.dayVis).toBeCloseTo(1, 5);
  expect(day.dayVis).toBeGreaterThan(civil.dayVis);
  expect(civil.dayVis).toBeGreaterThan(nautical.dayVis);
  expect(nautical.dayVis).toBe(0);
  expect(astro.dayVis).toBe(0);
  expect(night.dayVis).toBe(0);
  expect(night.nightVis).toBeCloseTo(1, 5);
  expect(deepDay.nightVis).toBe(0);
  expect(day.nightVis).toBe(0);
  expect(civil.nightVis).toBeGreaterThan(0);
  expect(nautical.nightVis).toBeGreaterThan(civil.nightVis);
  expect(astro.nightVis).toBeGreaterThanOrEqual(nautical.nightVis);
  expect(astro.nightVis).toBeCloseTo(1, 5);
}

function deterministicShading(): void {
  const options = { center: [24, 14] as LonLat, tilt: 12, fov: 38, distance: 3.4, x: 320, y: 180 };
  const first = resolveEarthView(FRAME, options);
  const second = resolveEarthView(FRAME, options);
  expect(first).toEqual(second);
  const sun = normalize([0.4, 0.2, 0.9]);
  const input = {
    view: first,
    sun,
    style: baseStyle({ atmosphere: 1, bloom: 0.3 }),
    day: uniformRaster(90, 140, 200),
    night: uniformRaster(20, 18, 14),
  };
  for (const [x, y] of [
    [320, 180],
    [400, 120],
    [240, 240],
    [320, 60],
  ] as const) {
    expect(shadeEarthPixel(input, x, y)).toEqual(shadeEarthPixel(input, x, y));
  }
  expect(EARTH_FRAGMENT).toContain('#version 300 es');
  expect(EARTH_FRAGMENT).toContain('textureGrad');
  expect(EARTH_VERTEX).toContain('gl_VertexID');
}

function earthProjectionParity(): void {
  const frame = { width: 1920, height: 1080 } as Frame;
  const options = { center: CENTER, radius: 450, x: 960, y: 548, tilt: -13 };
  const view = resolveEarthView(frame, { ...options, center: [118, 6] as LonLat });
  const centre = projectEarth([118, 6], view);
  expect(centre.x).toBeCloseTo(960, 6);
  expect(centre.y).toBeCloseTo(548, 6);
  expect(projectEarth([128, 6], view).x).toBeGreaterThan(centre.x);
  expect(projectEarth([108, 6], view).x).toBeLessThan(centre.x);
  const input = {
    view,
    sun: normalize([0, 0, 1]),
    style: baseStyle(),
    day: uniformRaster(255, 255, 255),
  };
  for (const lonLat of [
    [100, -20],
    [130, 30],
    [150, 0],
    [118, 40],
  ] as LonLat[]) {
    const point = projectEarth(lonLat, view);
    const pixel = shadeEarthPixel(input, point.x, point.y);
    expect(wrapLon((pixel.uv[0] - 0.5) * 360 - lonLat[0])).toBeCloseTo(0, 3);
    expect((0.5 - pixel.uv[1]) * 180).toBeCloseTo(lonLat[1], 3);
  }
  const later = resolveEarthView(frame, { ...options, center: [128, 6] as LonLat });
  expect(projectEarth([118, 6], later).x).toBeLessThan(centre.x);
}

describe('earth projection and perspective camera', () => {
  test(
    'projectEarth matches the shader ray-sphere for visible and hidden points',
    projectionMatches,
  );
  test('fov, zoom, and radius map onto one pinhole camera', cameraOptions);
  test('moving the camera changes perspective, not just the disc scale', cameraPerspective);
  test(
    'projectEarth lands on the shader texture pixel and turns west as the view moves east',
    earthProjectionParity,
  );
});

describe('earth fragment shading mirror', () => {
  test('nothing textured is shaded outside the sphere disc', checkDiscBoundary);
  test('terminator and twilight follow N.L for a known sun vector', checkTerminatorCurve);
  test('twilight bands span civil to astronomical falloff continuously', twilightBands);
  test('night lights are attenuated through twilight and keep raster chroma', checkNightLights);
  test('glint appears on sunlit ocean and not on land or night', checkGlint);
  test('shading and view resolution are deterministic', deterministicShading);
});
