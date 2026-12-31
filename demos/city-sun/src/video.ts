/** @layout Demo: city-sun — Midtown Manhattan shot like a golden-hour drone film */

import {
  clamp01,
  createOffscreenSurface,
  defineScene,
  demoKit,
  easeInOutCubic,
  type Frame,
  type LonLat,
  type OffscreenSurface,
  timeline,
  video,
  worldUnitsPerMetre,
} from '@video/renderer';

import { drawCity, drawGroundShadows } from './city.ts';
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

const FILM_LOOK: Record<string, unknown> | undefined = undefined;
const FILM_LOOK_OPTIONS: Record<string, unknown> =
  FILM_LOOK === undefined ? {} : { look: FILM_LOOK };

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

const GRAIN_SIZE = 256;
const GRAIN_TILES = 4;
const GRAIN_CELL = 1.5;
const GRAIN_AMOUNT = 0.05;
const grainTiles: (OffscreenSurface | undefined)[] = [];

function noiseAt(x: number, y: number, seed: number): number {
  let h = (x * 374761393 + y * 668265263 + seed * 1442695041) | 0;
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  return ((h ^ (h >>> 16)) >>> 0) / 4294967295;
}

function grainTile(index: number): OffscreenSurface | undefined {
  const hit = grainTiles[index];
  if (hit !== undefined) {
    return hit;
  }
  const surface = createOffscreenSurface(GRAIN_SIZE, GRAIN_SIZE);
  if (surface === undefined) {
    return undefined;
  }
  const image = surface.ctx.createImageData(GRAIN_SIZE, GRAIN_SIZE);
  const data = image.data;
  const seed = 7 + index * 7919;
  for (let y = 0; y < GRAIN_SIZE; y++) {
    for (let x = 0; x < GRAIN_SIZE; x++) {
      const i = (y * GRAIN_SIZE + x) * 4;
      const v = Math.round(noiseAt(x, y, seed) * 255);
      data[i] = v;
      data[i + 1] = v;
      data[i + 2] = v;
      data[i + 3] = 255;
    }
  }
  surface.ctx.putImageData(image, 0, 0);
  grainTiles[index] = surface;
  return surface;
}

function drawGrainFast(f: Frame): void {
  const index = Math.floor(f.time * 24) % GRAIN_TILES;
  const tile = grainTile(index);
  if (tile === undefined) {
    return;
  }
  const ctx = f.ctx;
  const pattern = ctx.createPattern(tile.canvas, 'repeat');
  if (pattern === null) {
    return;
  }
  ctx.save();
  ctx.globalAlpha = GRAIN_AMOUNT;
  ctx.globalCompositeOperation = 'overlay';
  ctx.scale(GRAIN_CELL, GRAIN_CELL);
  ctx.fillStyle = pattern;
  ctx.fillRect(0, 0, f.width / GRAIN_CELL, f.height / GRAIN_CELL);
  ctx.restore();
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
  drawGroundShadows({ frame: f, model, look, roll });
  drawGreens(f, model.greens, look, roll);
  drawRoads(f, model, look, roll);
  drawCity({ frame: f, model, look, roll });
  drawHaze(f, look, horizon, roll);
  drawBloom(f, look, horizon, roll);
  f.vignette({ strength: 0.42 });
  drawGrainFast(f);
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
  const haze = ctx.createLinearGradient(0, 0, 1100, 0);
  haze.addColorStop(0, rgba('#060a14', 0.5 * alpha));
  haze.addColorStop(0.55, rgba('#060a14', 0.24 * alpha));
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
    drawLandmarkBox(f, landmark, box);
  });
}

function drawLandmarkBox(
  f: Frame,
  landmark: Landmark,
  box: [number, number, number, number],
): void {
  const [bx, by, boxW, boxH] = box;
  const margin = 44;
  const sprite = spriteFor(
    `landmark-box|${bx}|${by}`,
    [bx - margin, by - margin, boxW + margin * 2, boxH + margin * 2],
    (sctx) => {
      const proxy = f.child(sctx);
      proxy.plate(box, {
        radius: 18,
        blur: 22,
        tint: '#0a0d15',
        tintAlpha: 0.82,
        border: '#3a3340',
        shadowBlur: 30,
      });
      drawLandmarkText(f, sctx, landmark, [bx, by]);
    },
  );
  if (!blit(f.ctx, sprite, { alpha: 1 })) {
    drawLandmarkText(f, f.ctx, landmark, [bx, by]);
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

function renderFrame(f: Frame, model: CityModel): void {
  const look = lookAt(f.time);
  drawScene(f, model, look);
  const end = clamp01((f.time - cues.card) / 0.3);
  drawTitle(f, 1 - end);
  drawLandmark(f, model.landmark, f.time);
  drawEndCard(f, model, f.time);
  f.credit({
    text: '© OpenStreetMap contributors',
    url: 'https://www.openstreetmap.org/copyright',
    licence: 'ODbL',
  });
}

export default defineScene({
  name: 'city-sun',
  data: { city },
  build: ({ city: collection }) => {
    const model = prepare({ collection, centre: CENTRE, viewHeading: -57 });
    return video({
      ...FILM_LOOK_OPTIONS,
      name: 'city-sun',
      width: WIDTH,
      height: HEIGHT,
      fps: 30,
      markers: cues,
      duration: cues.end(0.6),
      attribution: {
        position: 'bottom-right',
        margin: 40,
        fontSize: 26,
        color: MUTED,
        outlineWidth: 0,
        showLicence: false,
      },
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
