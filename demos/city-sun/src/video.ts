/** @layout Demo: city-sun — Midtown Manhattan shot like a golden-hour drone film */

import {
  clamp01,
  createOffscreenSurface,
  defineScene,
  demoKit,
  drawExtrude,
  easeInOutCubic,
  type Frame,
  type GeoJSONFeature,
  type LonLat,
  type OffscreenSurface,
  timeline,
  video,
  worldUnitsPerMetre,
} from '@video/renderer';

import { rgba } from './color.ts';
import { city } from './data/city.ts';
import { type CityModel, type Landmark, prepare } from './model.ts';
import {
  drawBloom,
  drawClouds,
  drawGreens,
  drawGroundGradient,
  drawHaze,
  drawRoads,
  drawSkyGlow,
  drawSkyGradient,
  drawSkyline,
  drawSunDisc,
  horizonAt,
  type Look,
  lookAt,
} from './sky.ts';

const WIDTH = 1920;
const HEIGHT = 1080;
const FOV = 50;
const FOCAL = HEIGHT / 2 / Math.tan((FOV * Math.PI) / 360);
const METRES_LAT = 110574;
const CENTRE: LonLat = [-73.9855, 40.74825];

const cues = timeline({ intro: 0, plate: 5.6, card: 12.6, outro: 16.4 });

const GOLD = demoKit.palette.accent;
const CREAM = demoKit.palette.paper;
const MUTED = '#cdbbae';

function moveMetres(from: LonLat, heading: number, metres: number): LonLat {
  const rad = (heading * Math.PI) / 180;
  const dx = Math.sin(rad) * metres;
  const dy = -Math.cos(rad) * metres;
  const mLon = 111320 * Math.cos((from[1] * Math.PI) / 180);
  return [from[0] + dx / mLon, from[1] - dy / METRES_LAT];
}

function zoomForAltitude(altitude: number, pitch: number): number {
  const upm = worldUnitsPerMetre(CENTRE[1]);
  return (Math.cos((pitch * Math.PI) / 180) * FOCAL) / (upm * altitude);
}

interface ShotKey {
  distance: number;
  heading: number;
  pitch: number;
  altitude: number;
}

function cameraKey(shot: ShotKey) {
  const [lon, lat] = moveMetres(CENTRE, -60, shot.distance);
  return {
    lon,
    lat,
    zoom: zoomForAltitude(shot.altitude, shot.pitch),
    pitch: shot.pitch,
    heading: shot.heading,
    fov: FOV,
  };
}

const CAMERA_KEYS: [number, ReturnType<typeof cameraKey>, typeof easeInOutCubic][] = [
  [0, cameraKey({ distance: 130, heading: -58, pitch: 82.6, altitude: 122 }), easeInOutCubic],
  [
    cues.plate,
    cameraKey({ distance: 155, heading: -56.5, pitch: 82, altitude: 116 }),
    easeInOutCubic,
  ],
  [
    cues.card,
    cameraKey({ distance: 185, heading: -55, pitch: 81.6, altitude: 110 }),
    easeInOutCubic,
  ],
  [
    cues.outro,
    cameraKey({ distance: 210, heading: -54, pitch: 81.4, altitude: 106 }),
    easeInOutCubic,
  ],
];

function rollAt(time: number): number {
  return 0.75 * Math.sin(time * 0.52 + 0.35) + 0.35 * Math.sin(time * 0.21 + 1.1);
}

function cityStyle(look: Look) {
  const pal = look.palette;
  return {
    shadows: {
      azimuth: look.sunHeading,
      elevation: look.sunElevation,
      color: pal.shadow,
      alpha: 0.56,
      blur: 3,
    },
    fog: { color: pal.haze, near: 140, far: 1400, strength: 0.95 },
    lighting: {
      sunHeading: look.sunHeading,
      sunElevation: look.sunElevation,
      sun: pal.lightSun,
      sky: pal.lightSky,
      bounce: pal.haze,
      ambient: 0.68,
      bounceAmount: 0.24,
      sunGain: 1.55,
      ao: 0.3,
    },
    facade: {
      floorHeight: 3.3,
      bayWidth: 3.0,
      glass: '#0f1b2e',
      lit: '#ffc777',
      litAlt: '#ff9f52',
      litAmount: look.lit,
      seed: 11,
      pane: [0.12, 0.88, 0.28, 0.82] as const,
    },
  };
}

function drawCity(f: Frame, model: CityModel, look: Look, roll: number): void {
  const shadow = model.field.shadow({ heading: look.sunHeading, elevation: look.sunElevation });
  drawExtrude(
    f,
    { type: 'FeatureCollection', features: model.features as GeoJSONFeature[] },
    {
      ...cityStyle(look),
      roll,
      height: (feature) => model.heights.get(feature) ?? 12,
      base: (feature) => model.bases.get(feature) ?? 0,
      roof: (feature) => model.roofs.get(feature) ?? '#4a4e56',
      wall: (feature) => model.walls.get(feature) ?? '#b5aa98',
      lineWidth: 0.8,
      occlusion: shadow,
    },
  );
}

function drawScene(f: Frame, model: CityModel, look: Look): void {
  const horizon = horizonAt(f);
  const roll = (rollAt(f.time) * Math.PI) / 180;
  drawSkyGradient(f, look, horizon, roll);
  drawSkyGlow(f, look, horizon, roll);
  drawClouds(f, look, horizon, roll);
  drawSunDisc(f, look, horizon, roll);
  drawGroundGradient(f, look, horizon, roll);
  drawSkyline(f, model.far, look, roll);
  drawGreens(f, model.greens, look, roll);
  drawRoads(f, model.roads, look, roll);
  drawCity(f, model, look, roll);
  drawHaze(f, look, horizon, roll);
  drawBloom(f, look, horizon, roll);
  f.vignette({ strength: 0.42 });
  f.grain({ amount: 0.05 });
}

interface Sprite {
  surface: OffscreenSurface;
  x: number;
  y: number;
  width: number;
  height: number;
}

const sprites = new Map<string, Sprite | undefined>();

function spriteFor(
  key: string,
  box: [number, number, number, number],
  paint: (ctx: CanvasRenderingContext2D) => void,
): Sprite | undefined {
  if (sprites.has(key)) {
    return sprites.get(key);
  }
  const [x, y, width, height] = box;
  const surface = createOffscreenSurface(Math.ceil(width), Math.ceil(height));
  if (surface === undefined) {
    sprites.set(key, undefined);
    return undefined;
  }
  surface.ctx.translate(-x, -y);
  paint(surface.ctx);
  const sprite: Sprite = { surface, x, y, width, height };
  sprites.set(key, sprite);
  return sprite;
}

interface BlitOptions {
  alpha: number;
  dx?: number;
}

function blit(
  ctx: CanvasRenderingContext2D,
  sprite: Sprite | undefined,
  options: BlitOptions,
): boolean {
  if (sprite === undefined) {
    return false;
  }
  const previous = ctx.globalAlpha;
  ctx.globalAlpha = previous * options.alpha;
  ctx.drawImage(sprite.surface.canvas, sprite.x + (options.dx ?? 0), sprite.y);
  ctx.globalAlpha = previous;
  return true;
}

function drawTitleScrim(ctx: CanvasRenderingContext2D, alpha: number): void {
  const haze = ctx.createLinearGradient(0, 0, 980, 520);
  haze.addColorStop(0, rgba('#060a14', 0.55 * alpha));
  haze.addColorStop(1, rgba('#060a14', 0));
  ctx.fillStyle = haze;
  ctx.fillRect(0, 0, 1100, 560);
}

function drawTitleText(f: Frame, ctx: CanvasRenderingContext2D): void {
  const proxy = f.child(ctx);
  proxy.text('MIDTOWN MANHATTAN', 96, 132, {
    font: demoKit.fonts.mono,
    size: 30,
    weight: 700,
    letterSpacing: 7,
    color: GOLD,
    align: 'left',
  });
  proxy.text('CITY SUN', 92, 268, {
    font: demoKit.fonts.display,
    size: 140,
    color: CREAM,
    align: 'left',
  });
  proxy.text('One square kilometre, one setting sun', 96, 328, {
    font: demoKit.fonts.sans,
    size: 32,
    color: MUTED,
    align: 'left',
  });
}

function drawTitle(f: Frame, alpha: number): void {
  if (alpha <= 0) {
    return;
  }
  const ctx = f.ctx;
  const scrim = spriteFor('title-scrim', [0, 0, 1100, 560], (sctx) => drawTitleScrim(sctx, 1));
  const text = spriteFor('title-text', [60, 70, 700, 290], (sctx) => drawTitleText(f, sctx));
  if (scrim === undefined || text === undefined) {
    drawTitleScrim(ctx, alpha);
    const previous = ctx.globalAlpha;
    ctx.globalAlpha = previous * alpha;
    drawTitleText(f, ctx);
    ctx.globalAlpha = previous;
    return;
  }
  blit(ctx, scrim, { alpha });
  blit(ctx, text, { alpha });
}

function platePoint(f: Frame, landmark: Landmark): [number, number] | undefined {
  const top = f.screen3d(landmark.at, landmark.height);
  if (!top.visible) {
    return undefined;
  }
  return [top.x, Math.max(150, top.y)];
}

function drawLandmarkText(
  f: Frame,
  ctx: CanvasRenderingContext2D,
  landmark: Landmark,
  corner: [number, number],
): void {
  const [bx, by] = corner;
  const proxy = f.child(ctx);
  proxy.text('LANDMARK', bx + 36, by + 58, {
    font: demoKit.fonts.mono,
    size: 28,
    weight: 700,
    letterSpacing: 6,
    color: GOLD,
    align: 'left',
  });
  proxy.text(`${Math.round(landmark.height)} m`, bx + 32, by + 142, {
    font: demoKit.fonts.display,
    size: 92,
    color: CREAM,
    align: 'left',
  });
  proxy.text(`${landmark.floors} floors above the street`, bx + 36, by + 190, {
    font: demoKit.fonts.sans,
    size: 30,
    color: MUTED,
    align: 'left',
  });
}

function drawLandmark(f: Frame, landmark: Landmark, time: number): void {
  const appear = clamp01((time - (cues.plate - 0.4)) / 0.6);
  const leave = clamp01((cues.card - time) / 0.35);
  const alpha = Math.min(appear, leave);
  if (alpha <= 0) {
    return;
  }
  const anchor = platePoint(f, landmark);
  if (anchor === undefined) {
    return;
  }
  const boxW = 480;
  const boxH = 214;
  const onLeft = anchor[0] > f.width * 0.52;
  const bx = onLeft ? 96 : f.width - boxW - 96;
  const by = onLeft ? 430 : 250;
  const box: [number, number, number, number] = [bx, by, boxW, boxH];
  const edgeX = anchor[0] < bx ? bx : bx + boxW;
  const edgeY = Math.max(by + 36, Math.min(by + boxH - 36, anchor[1]));
  f.withAlpha(alpha, () => {
    f.withAlpha(0.85, () => {
      f.line(anchor, [edgeX, edgeY], { stroke: GOLD, width: 2.5 });
    });
    f.circle(anchor, 10, { fill: GOLD, stroke: '#0a0d14', width: 3 });
    f.plate(box, {
      radius: 18,
      blur: 22,
      tint: '#0a0d15',
      tintAlpha: 0.82,
      border: '#3a3340',
      shadowBlur: 30,
    });
    drawLandmarkLabel(f, landmark, box);
  });
}

function drawLandmarkLabel(
  f: Frame,
  landmark: Landmark,
  box: [number, number, number, number],
): void {
  const [bx, by, boxW, boxH] = box;
  const corner: [number, number] = [bx, by];
  const text = spriteFor(`landmark-text|${bx}|${by}`, [bx, by, boxW, boxH], (sctx) =>
    drawLandmarkText(f, sctx, landmark, corner),
  );
  if (!blit(f.ctx, text, { alpha: 1 })) {
    drawLandmarkText(f, f.ctx, landmark, corner);
  }
}

function drawScrim(ctx: CanvasRenderingContext2D, alpha: number): void {
  const scrim = ctx.createLinearGradient(0, 0, 1220, 0);
  scrim.addColorStop(0, rgba('#05070d', 0.94 * alpha));
  scrim.addColorStop(0.55, rgba('#05070d', 0.72 * alpha));
  scrim.addColorStop(1, rgba('#05070d', 0));
  ctx.fillStyle = scrim;
  ctx.fillRect(0, 0, 1220, HEIGHT);
}

function drawEndCardText(
  f: Frame,
  ctx: CanvasRenderingContext2D,
  model: CityModel,
  x: number,
): void {
  const proxy = f.child(ctx);
  const { height, floors } = model.landmark;
  const sub = `${Math.round(height)} m · ${floors} floors at the top`;
  proxy.text('ONE SQUARE KILOMETRE', x + 6, 388, {
    font: demoKit.fonts.mono,
    size: 30,
    weight: 700,
    letterSpacing: 7,
    color: GOLD,
    align: 'left',
  });
  proxy.text(`${model.count} buildings`, x, 534, {
    font: demoKit.fonts.display,
    size: 120,
    color: CREAM,
    align: 'left',
  });
  proxy.text('one sun', x, 664, {
    font: demoKit.fonts.display,
    size: 120,
    color: GOLD,
    align: 'left',
  });
  proxy.text(sub, x + 6, 748, {
    font: demoKit.fonts.sans,
    size: 34,
    color: MUTED,
    align: 'left',
  });
}

function drawEndCard(f: Frame, model: CityModel, time: number): void {
  const alpha = clamp01((time - cues.card - 0.22) / 0.72);
  if (alpha <= 0) {
    return;
  }
  const ctx = f.ctx;
  const scrim = spriteFor('end-scrim', [0, 0, 1220, HEIGHT], (sctx) => drawScrim(sctx, 1));
  const text = spriteFor('end-text', [80, 370, 1000, 430], (sctx) =>
    drawEndCardText(f, sctx, model, 90),
  );
  if (scrim === undefined || text === undefined) {
    drawScrim(ctx, alpha);
    const x = 90 - 42 * (1 - alpha);
    const previous = ctx.globalAlpha;
    ctx.globalAlpha = previous * alpha;
    drawEndCardText(f, ctx, model, x);
    ctx.globalAlpha = previous;
    return;
  }
  const dx = Math.round(-42 * (1 - alpha));
  blit(ctx, scrim, { alpha });
  blit(ctx, text, { alpha, dx });
}

let creditSink: OffscreenSurface | undefined;

function drawCreditsCached(f: Frame): void {
  f.credit({
    text: '© OpenStreetMap contributors',
    url: 'https://www.openstreetmap.org/copyright',
    licence: 'ODbL',
  });
  const key = `credit|${f.width}x${f.height}`;
  const x = f.width - 900;
  const y = f.height - 80;
  const sprite = spriteFor(key, [x, y, 900, 80], (sctx) => {
    f.child(sctx).drawCredits({ fontSize: 26 });
  });
  if (sprite === undefined) {
    f.drawCredits({ fontSize: 26 });
    return;
  }
  if (creditSink === undefined) {
    creditSink = createOffscreenSurface(1, 1);
  }
  if (creditSink !== undefined) {
    f.child(creditSink.ctx).drawCredits({ fontSize: 26 });
  }
  f.ctx.drawImage(sprite.surface.canvas, sprite.x, sprite.y);
}

function renderFrame(f: Frame, model: CityModel): void {
  const look = lookAt(f.time);
  drawScene(f, model, look);
  const end = clamp01((f.time - cues.card) / 0.3);
  drawTitle(f, 1 - end);
  drawLandmark(f, model.landmark, f.time);
  drawEndCard(f, model, f.time);
  drawCreditsCached(f);
}

export default defineScene({
  name: 'city-sun',
  data: { city },
  build: ({ city: collection }) => {
    const model = prepare({ collection, centre: CENTRE });
    return video({
      name: 'city-sun',
      width: WIDTH,
      height: HEIGHT,
      fps: 30,
      markers: cues,
      duration: cues.end(0.6),
      theme: {
        background: '#070a12',
        foreground: CREAM,
        muted: MUTED,
        accent: GOLD,
        grid: '#1a2030',
      },
      camera3d: CAMERA_KEYS,
      render: [(f) => renderFrame(f, model)],
    });
  },
});
