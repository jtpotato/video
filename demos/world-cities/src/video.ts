/** @layout Demo: world-cities — NASA Black Marble night lights with population-scaled glow and city plates */

import {
  datasets,
  type Place,
  placeLocation,
  type PlacesData,
  type WithAttribution,
  type WorldMap,
} from '@video/data';
import {
  type Camera,
  clamp01,
  createOffscreenSurface,
  darkMapPalette,
  defineScene,
  demoKit,
  demoTheme,
  easeInOutQuad,
  easeOutQuad,
  filmLook,
  fitBounds,
  Frame,
  type Frame as FrameType,
  layoutPlaceLabels,
  lerpCamera,
  linear,
  lonLatToBounds,
  lonLatToWorld,
  type OffscreenSurface,
  photograph,
  photoMapCamera,
  type PlaceLabelCandidate,
  type PlaceLabelPlacement,
  type PlaceLabelSlot,
  type Size,
  timeline,
  titleBlock,
  type Vec2,
  video,
  WORLD_SIZE,
  worldLayer,
  type WorldMapData,
  worldToLonLat,
} from '@video/renderer';

import {
  loadNightLights,
  NIGHT_LIGHTS_ATTRIBUTION,
  type NightLights,
} from './data/night-lights.ts';
import { drawPlate } from './plates.ts';

const data = datasets(import.meta.url);

const WIDTH = 1920;
const HEIGHT = 1080;
const INK = '#03050a';
const PAPER = '#f5f0e6';
const GOLD = '#ffb703';
const MUTED = '#8b93a1';
const SUBTITLE = '#aab4c4';
const GLOW_MIN_POP = 1_000_000;
const LABEL_MIN_POP = 5_000_000;
const LABEL_LIMIT = 8;
const WORLD_MAX_LAT = 85.051129;
const BAND_DEG = 2;
const LABEL_NAME_SIZE = 34;
const LABEL_POP_SIZE = 28;
const LABEL_HEIGHT = 60;
const LABEL_PAD = 18;
const LABEL_GAP = 14;
const ASIA_VIEW: [number, number, number, number, number] = [88, 2, 142, 44, 0.08];
const WORLD_VIEW: [number, number, number, number, number] = [-172, -58, 172, 74, 0.02];
const FALLBACK_MAP = darkMapPalette({ water: INK, land: '#0b1524', coast: '#31517a' });
const FRAME: Size = { width: WIDTH, height: HEIGHT };
const LENS = { focal: 105, sensorHeight: 24, stop: 4 } as const;
const WORLD_TARGET = lonLatToWorld([0, 8]);
const WORLD_SOUTH = lonLatToWorld([0, WORLD_VIEW[1]])[1];
const ASIA_TARGET = lonLatToWorld([115, 23]);
const END_TARGET = lonLatToWorld([123, 15]);
const WORLD_ZOOM = fitBounds(
  lonLatToBounds({
    west: WORLD_VIEW[0],
    south: WORLD_VIEW[1],
    east: WORLD_VIEW[2],
    north: WORLD_VIEW[3],
  }),
  FRAME,
  WORLD_VIEW[4],
).zoom;
const ASIA_ZOOM = fitBounds(
  lonLatToBounds({
    west: ASIA_VIEW[0],
    south: ASIA_VIEW[1],
    east: ASIA_VIEW[2],
    north: ASIA_VIEW[3],
  }),
  FRAME,
  ASIA_VIEW[4],
).zoom;
const END_ZOOM = ASIA_ZOOM * 1.14;

const LOOK = filmLook({
  bloomThreshold: 0.78,
  bloomIntensity: 0.024,
  halationThreshold: 0.68,
  halationIntensity: 0.038,
  diffusion: 0.045,
  vignette: 0.16,
  grain: 0.02,
  printWarmth: 0.12,
  toeWarmth: 0.18,
  logContrast: 1.07,
  shutterAngle: 0,
});

const cues = timeline({
  night: 0,
  cities: 1.1,
  stats: 3.6,
  asia: 5.4,
  labels: 7.4,
  hero: 8.4,
  outro: 11.2,
});
const END = cues.end(2.4);
const CREDIT_OPTIONS = {
  position: 'bottom-right',
  fontSize: 28,
  color: '#9aa4b5',
  alpha: 0.85,
} as const;
const TITLE_FADE = 0.28;
const SUBTITLE_X = 96;
const SUBTITLE_Y = 250;
const SUBTITLE_SIZE = 34;
const SUBTITLE_PREFIX = 'NASA Black Marble night lights · ';
const SUBTITLE_SUFFIX = ' cities, scaled by population';
const SUBTITLE_COUNT_START = 0.35;
const SUBTITLE_COUNT_END = cues.stats - 0.05;
const REGION_START_LEAD = 0.7;

interface GlowField {
  wx: number;
  wy: number;
  radius: number;
  weight: number;
}

interface CityModel {
  glows: GlowField[];
  labelled: Place[];
  count: number;
  population: number;
  maxPopulation: number;
  region: RegionStats;
}

interface RegionStats {
  count: number;
  population: number;
  hero: Place | undefined;
}

interface PlateBox {
  x: number;
  y: number;
  width: number;
  height: number;
}

interface CityLabelData {
  name: string;
  pop: string;
  nameWidth: number;
}

interface StatPlate {
  label: string;
  big: string;
  caption: string;
  alpha: number;
}

interface ViewRect {
  left: number;
  right: number;
  top: number;
  bottom: number;
}

const STAT_BOX: PlateBox = { x: 88, y: 764, width: 640, height: 224 };
const STAT_ZONE: PlateBox = { x: 64, y: 740, width: 700, height: 280 };
const TITLE_ZONE: PlateBox = { x: 60, y: 40, width: 880, height: 190 };
const SUBTITLE_ZONE: PlateBox = { x: 84, y: 214, width: 1100, height: 58 };
const HERO_CARD: PlateBox = { x: 1404, y: 404, width: 452, height: 236 };
const HERO_ZONE: PlateBox = { x: 1380, y: 380, width: 496, height: 280 };
const LABEL_ZONES: readonly PlateBox[] = [TITLE_ZONE, SUBTITLE_ZONE, STAT_ZONE, HERO_ZONE];
const LABEL_INSET = { left: 64, top: 48, right: 64, bottom: 96 };
const PROTECTED_ANCHORS = 10;
const LABEL_SLOTS: readonly PlaceLabelSlot[] = [
  { side: 'right', gap: 26, shift: -20 },
  { side: 'right', gap: 26, shift: 46 },
  { side: 'left', gap: 26, shift: -20 },
  { side: 'left', gap: 26, shift: 46 },
  { side: 'top', gap: 84 },
  { side: 'bottom', gap: 36 },
  { side: 'top', gap: 104 },
  { side: 'left', gap: 26, shift: 96 },
];
const PLATE_CHIP = {
  radius: 14,
  tint: '#060910',
  tintAlpha: 0.78,
  border: 'rgba(245, 240, 230, 0.18)',
  shadowBlur: 20,
} as const;
const PLATE_CARD = {
  radius: 16,
  tint: '#060910',
  tintAlpha: 0.82,
  border: 'rgba(255, 210, 138, 0.32)',
  shadowBlur: 26,
} as const;

function regionStats(places: readonly Place[]): RegionStats {
  const inView = places
    .filter(
      (place) =>
        place.lon >= ASIA_VIEW[0] &&
        place.lon <= ASIA_VIEW[2] &&
        place.lat >= ASIA_VIEW[1] &&
        place.lat <= ASIA_VIEW[3],
    )
    .sort((a, b) => b.population - a.population);
  return {
    count: inView.length,
    population: inView.reduce((sum, place) => sum + place.population, 0),
    hero: inView[0],
  };
}

function buildGlows(ranked: readonly Place[], maxPopulation: number): GlowField[] {
  const fields: GlowField[] = [];
  for (const place of ranked) {
    if (place.population < GLOW_MIN_POP) {
      continue;
    }
    const [lon, lat] = placeLocation(place);
    const [wx, wy] = lonLatToWorld([lon, lat]);
    const ratio = Math.sqrt(place.population / maxPopulation);
    fields.push({
      wx,
      wy,
      radius: (0.24 + 1.0 * ratio) * (WORLD_SIZE / 360),
      weight: Math.min(0.75, 0.3 + 0.45 * ratio),
    });
  }
  return fields;
}

function buildModel(places: readonly Place[]): CityModel {
  const ranked = places.slice().sort((a, b) => b.population - a.population);
  const region = regionStats(places);
  const maxPopulation = ranked[0]?.population ?? 1;
  return {
    glows: buildGlows(ranked, maxPopulation),
    labelled: ranked.filter(
      (place) => place.population >= LABEL_MIN_POP && place.name !== region.hero?.name,
    ),
    count: places.length,
    population: places.reduce((sum, place) => sum + place.population, 0),
    maxPopulation,
    region,
  };
}

function altitudeFor(zoom: number): number {
  return (HEIGHT * LENS.focal) / (zoom * LENS.sensorHeight);
}

function rig(target: Vec2, zoom: number): Camera {
  const photo = photograph({
    eye: [target[0], target[1], altitudeFor(zoom)],
    target: [target[0], target[1], 0],
    ...LENS,
  });
  return photoMapCamera(photo, FRAME);
}

function worldRig(zoom: number): Camera {
  return rig([WORLD_TARGET[0], WORLD_SOUTH - HEIGHT / (2 * zoom)], zoom);
}

const PUSH_START = 3.4;
const HOLD_GAIN = 0.12;

function cameraAtTime(time: number): Camera {
  const world = worldRig(WORLD_ZOOM * (0.95 + 0.09 * clamp01(time / cues.asia)));
  const hold = clamp01((time - cues.labels) / (cues.outro - cues.labels));
  const asia = rig(ASIA_TARGET, ASIA_ZOOM * (0.99 + HOLD_GAIN * hold));
  const push = easeInOutQuad(clamp01((time - PUSH_START) / (cues.labels - PUSH_START)));
  const end = rig(END_TARGET, END_ZOOM);
  const outro = easeInOutQuad(clamp01((time - cues.outro) / (END - cues.outro)));
  return lerpCamera(lerpCamera(world, asia, push), end, outro);
}

function cameraAt(f: FrameType): Camera {
  return cameraAtTime(f.time);
}

function viewWorldRect(f: Frame): ViewRect {
  const halfWidth = f.width / (2 * f.camera.zoom);
  const halfHeight = f.height / (2 * f.camera.zoom);
  return {
    left: f.camera.x - halfWidth,
    right: f.camera.x + halfWidth,
    top: f.camera.y - halfHeight,
    bottom: f.camera.y + halfHeight,
  };
}

function mercatorLatAt(worldY: number): number {
  return worldToLonLat([0, worldY])[1];
}

interface LightLevel {
  image: CanvasImageSource;
  width: number;
  height: number;
}

interface ProjectedLights {
  levels: LightLevel[];
  yMin: number;
  yMax: number;
}

const LIGHT_WIDTH = 4096;
const LIGHT_MIN_LAT = -85;
const LIGHT_MAX_LAT = 85;
const MAX_LIGHT_SCALE = 1.6;
const MIN_LEVEL_WIDTH = 512;
const projectedLights = new WeakMap<object, ProjectedLights>();

function gradeLightSurface(ctx: CanvasRenderingContext2D, width: number, height: number): void {
  const canvas = ctx.canvas;
  ctx.save();
  ctx.imageSmoothingEnabled = false;
  ctx.globalCompositeOperation = 'screen';
  ctx.globalAlpha = 0.45;
  ctx.drawImage(canvas, 0, 0, width, height);
  ctx.globalCompositeOperation = 'multiply';
  ctx.globalAlpha = 0.5;
  ctx.fillStyle = '#ffe4c0';
  ctx.fillRect(0, 0, width, height);
  ctx.restore();
}

function buildLightSurface(
  light: NightLights,
  yMin: number,
  yMax: number,
  height: number,
): OffscreenSurface | undefined {
  const surface = createOffscreenSurface(LIGHT_WIDTH, height);
  if (!surface) {
    return undefined;
  }
  const { ctx } = surface;
  ctx.imageSmoothingEnabled = true;
  for (let lat = LIGHT_MAX_LAT; lat > LIGHT_MIN_LAT; lat -= BAND_DEG) {
    const north = Math.min(WORLD_MAX_LAT, lat);
    const south = Math.max(WORLD_MAX_LAT * -1, lat - BAND_DEG);
    const sourceTop = ((90 - north) / 180) * light.height;
    const sourceHeight = ((north - south) / 180) * light.height;
    const worldTop = lonLatToWorld([0, north])[1];
    const worldBottom = lonLatToWorld([0, south])[1];
    const destTop = ((worldTop - yMin) / (yMax - yMin)) * height;
    const destBottom = ((worldBottom - yMin) / (yMax - yMin)) * height;
    ctx.drawImage(
      light.image,
      0,
      sourceTop,
      light.width,
      sourceHeight,
      0,
      destTop,
      LIGHT_WIDTH,
      destBottom - destTop,
    );
  }
  gradeLightSurface(ctx, LIGHT_WIDTH, height);
  return surface;
}

function mipLightLevels(base: LightLevel): LightLevel[] {
  const levels: LightLevel[] = [base];
  let source = base;
  while (source.width > MIN_LEVEL_WIDTH) {
    const width = Math.round(source.width / 2);
    const levelHeight = Math.round(source.height / 2);
    const level = createOffscreenSurface(width, levelHeight);
    if (!level) {
      break;
    }
    level.ctx.imageSmoothingEnabled = true;
    level.ctx.drawImage(source.image, 0, 0, source.width, source.height, 0, 0, width, levelHeight);
    source = { image: level.canvas, width, height: levelHeight };
    levels.push(source);
  }
  return levels;
}

function projectLights(light: NightLights): ProjectedLights {
  const yMin = lonLatToWorld([0, LIGHT_MAX_LAT])[1];
  const yMax = lonLatToWorld([0, LIGHT_MIN_LAT])[1];
  const height = Math.round(((yMax - yMin) / WORLD_SIZE) * LIGHT_WIDTH);
  const surface = buildLightSurface(light, yMin, yMax, height);
  if (!surface) {
    return {
      levels: [{ image: light.image, width: light.width, height: light.height }],
      yMin: 0,
      yMax: WORLD_SIZE,
    };
  }
  return {
    levels: mipLightLevels({ image: surface.canvas, width: LIGHT_WIDTH, height }),
    yMin,
    yMax,
  };
}

function lightLevels(light: NightLights): ProjectedLights {
  const existing = projectedLights.get(light.image as unknown as object);
  if (existing) {
    return existing;
  }
  const built = projectLights(light);
  projectedLights.set(light.image as unknown as object, built);
  return built;
}

function selectLightLevel(projected: ProjectedLights, zoom: number): LightLevel {
  const { levels } = projected;
  for (let index = levels.length - 1; index >= 0; index--) {
    const level = levels[index]!;
    const scale = (zoom * WORLD_SIZE) / level.width;
    if (scale <= MAX_LIGHT_SCALE) {
      return level;
    }
  }
  return levels[0]!;
}

interface LightDrawRect {
  x0: number;
  x1: number;
  worldTop: number;
  worldBottom: number;
  sourceX: number;
  sourceY: number;
  sourceWidth: number;
  sourceHeight: number;
}

function lightDrawRect(
  f: Frame,
  projected: ProjectedLights,
  level: LightLevel,
): LightDrawRect | undefined {
  const view = viewWorldRect(f);
  const lons: [number, number] = [
    Math.max(-180, (view.left / WORLD_SIZE) * 360 - 180 - BAND_DEG),
    Math.min(180, (view.right / WORLD_SIZE) * 360 - 180 + BAND_DEG),
  ];
  if (lons[0] >= lons[1]) {
    return undefined;
  }
  const latTop = Math.min(WORLD_MAX_LAT, mercatorLatAt(view.top) + BAND_DEG);
  const latBottom = Math.max(WORLD_MAX_LAT * -1, mercatorLatAt(view.bottom) - BAND_DEG);
  const x0 = ((lons[0] + 180) / 360) * WORLD_SIZE;
  const x1 = ((lons[1] + 180) / 360) * WORLD_SIZE;
  const worldTop = Math.max(projected.yMin, lonLatToWorld([0, latTop])[1]);
  const worldBottom = Math.min(projected.yMax, lonLatToWorld([0, latBottom])[1]);
  if (worldBottom <= worldTop) {
    return undefined;
  }
  const span = projected.yMax - projected.yMin;
  return {
    x0,
    x1,
    worldTop,
    worldBottom,
    sourceX: (x0 / WORLD_SIZE) * level.width,
    sourceY: ((worldTop - projected.yMin) / span) * level.height,
    sourceWidth: ((x1 - x0) / WORLD_SIZE) * level.width,
    sourceHeight: ((worldBottom - worldTop) / span) * level.height,
  };
}

function drawNightLights(f: Frame, light: NightLights): void {
  const alpha = 0.78 + 0.22 * f.tween(cues.night, 1.5);
  const projected = lightLevels(light);
  const level = selectLightLevel(projected, f.camera.zoom);
  const rect = lightDrawRect(f, projected, level);
  if (!rect) {
    return;
  }
  f.withCamera(f.camera, () => {
    const { ctx } = f;
    ctx.save();
    ctx.globalAlpha = alpha;
    ctx.imageSmoothingEnabled = false;
    ctx.drawImage(
      level.image,
      rect.sourceX,
      rect.sourceY,
      rect.sourceWidth,
      rect.sourceHeight,
      rect.x0,
      rect.worldTop,
      rect.x1 - rect.x0,
      rect.worldBottom - rect.worldTop,
    );
    ctx.restore();
  });
}

let glowSpriteCache: CanvasImageSource | undefined;

function glowSprite(): CanvasImageSource | undefined {
  const existing = glowSpriteCache;
  if (existing) {
    return existing;
  }
  const surface = createOffscreenSurface(256, 256);
  if (!surface) {
    return undefined;
  }
  const gradient = surface.ctx.createRadialGradient(128, 128, 0, 128, 128, 128);
  gradient.addColorStop(0, 'rgba(255, 238, 200, 0.3)');
  gradient.addColorStop(0.16, 'rgba(255, 216, 150, 0.24)');
  gradient.addColorStop(0.4, 'rgba(255, 172, 88, 0.12)');
  gradient.addColorStop(0.7, 'rgba(255, 140, 60, 0.04)');
  gradient.addColorStop(1, 'rgba(255, 130, 50, 0)');
  surface.ctx.fillStyle = gradient;
  surface.ctx.fillRect(0, 0, 256, 256);
  glowSpriteCache = surface.canvas;
  return glowSpriteCache;
}

function drawGlow(f: Frame, model: CityModel): void {
  const sprite = glowSprite();
  const sweep = f.tween(cues.cities, 3);
  if (sprite === undefined || sweep <= 0) {
    return;
  }
  const reach = sweep * (model.glows.length + 24);
  const { ctx } = f;
  const camera = f.camera;
  const cos = Math.cos(camera.rotation);
  const sin = Math.sin(camera.rotation);
  const halfWidth = f.width / 2;
  const halfHeight = f.height / 2;
  ctx.save();
  ctx.globalCompositeOperation = 'lighter';
  model.glows.forEach((field, index) => {
    const appear = clamp01((reach - index) / 24);
    if (appear <= 0) {
      return;
    }
    const dx = field.wx - camera.x;
    const dy = field.wy - camera.y;
    const sx = halfWidth + camera.zoom * (dx * cos - dy * sin);
    const radius = field.radius * camera.zoom;
    if (sx < -radius || sx > f.width + radius) {
      return;
    }
    const sy = halfHeight + camera.zoom * (dx * sin + dy * cos);
    if (sy < -radius || sy > f.height + radius) {
      return;
    }
    ctx.globalAlpha = appear * field.weight;
    ctx.drawImage(sprite, sx - radius, sy - radius, radius * 2, radius * 2);
  });
  ctx.restore();
}

let scrimCache: CanvasImageSource | undefined;

function buildScrim(): CanvasImageSource | undefined {
  const height = 320;
  const surface = createOffscreenSurface(WIDTH, height);
  if (!surface) {
    return undefined;
  }
  const { ctx } = surface;
  const vertical = ctx.createLinearGradient(0, 0, 0, height);
  vertical.addColorStop(0, 'rgba(3,5,10,0.62)');
  vertical.addColorStop(0.55, 'rgba(3,5,10,0.34)');
  vertical.addColorStop(1, 'rgba(3,5,10,0)');
  ctx.fillStyle = vertical;
  ctx.fillRect(0, 0, WIDTH, height);
  ctx.globalCompositeOperation = 'destination-in';
  const horizontal = ctx.createLinearGradient(0, 0, 1360, 0);
  horizontal.addColorStop(0, 'rgba(0,0,0,1)');
  horizontal.addColorStop(0.62, 'rgba(0,0,0,1)');
  horizontal.addColorStop(1, 'rgba(0,0,0,0)');
  ctx.fillStyle = horizontal;
  ctx.fillRect(0, 0, WIDTH, height);
  return surface.canvas;
}

function drawScrim(f: Frame): void {
  if (scrimCache === undefined) {
    scrimCache = buildScrim();
  }
  if (scrimCache === undefined) {
    return;
  }
  const alpha = f.tween(0.1, 0.8) * (1 - f.tween(cues.outro, 0.4));
  if (alpha <= 0.001) {
    return;
  }
  f.ctx.save();
  f.ctx.globalAlpha *= alpha;
  f.ctx.drawImage(scrimCache, 0, 0);
  f.ctx.restore();
}

const TITLE_REGION = { x: 80, y: 80, width: 1120, height: 230 };
let titleSprite: CanvasImageSource | null | undefined;

interface SubtitleMetrics {
  prefix: number;
  slot: number;
}

let subtitleMetrics: SubtitleMetrics | undefined;
const SUBTITLE_STYLE = { size: SUBTITLE_SIZE, color: SUBTITLE, align: 'left' } as const;

function subtitleMetricsFor(f: Frame): SubtitleMetrics {
  if (subtitleMetrics === undefined) {
    subtitleMetrics = {
      prefix: f.measureText(SUBTITLE_PREFIX, { size: SUBTITLE_SIZE }),
      slot: f.measureText('0,000', { size: SUBTITLE_SIZE }),
    };
  }
  return subtitleMetrics;
}

function buildTitleSprite(f: Frame): CanvasImageSource | undefined {
  const surface = createOffscreenSurface(TITLE_REGION.width, TITLE_REGION.height);
  if (!surface) {
    return undefined;
  }
  const metrics = subtitleMetricsFor(f);
  const child = f.child(surface.ctx, f.camera, f.size);
  child.ctx.translate(-TITLE_REGION.x, -TITLE_REGION.y);
  titleBlock(child, 'Where the world lives', undefined, {
    x: 96,
    y: 214,
    titleSize: 112,
    color: PAPER,
    ruleColor: GOLD,
  });
  child.text(SUBTITLE_PREFIX, SUBTITLE_X, SUBTITLE_Y, SUBTITLE_STYLE);
  child.text(
    SUBTITLE_SUFFIX,
    SUBTITLE_X + metrics.prefix + metrics.slot,
    SUBTITLE_Y,
    SUBTITLE_STYLE,
  );
  return surface.canvas;
}

function subtitleCount(time: number, count: number): number {
  const progress = clamp01(
    (time - SUBTITLE_COUNT_START) / (SUBTITLE_COUNT_END - SUBTITLE_COUNT_START),
  );
  return Math.round(count * progress);
}

function drawSubtitleCount(f: Frame, model: CityModel): void {
  const metrics = subtitleMetricsFor(f);
  const label = subtitleCount(f.time, model.count).toLocaleString('en-US');
  const countRight = SUBTITLE_X + metrics.prefix + metrics.slot;
  const countX = countRight - f.measureText(label, { size: SUBTITLE_SIZE });
  f.text(label, countX, SUBTITLE_Y, SUBTITLE_STYLE);
}

function drawTitle(f: Frame, model: CityModel): void {
  const alpha = f.tween(0, TITLE_FADE) * (1 - f.tween(cues.outro, 0.4));
  if (alpha <= 0.001) {
    return;
  }
  if (titleSprite === undefined) {
    titleSprite = buildTitleSprite(f) ?? null;
  }
  const sprite = titleSprite;
  f.withAlpha(alpha, () => {
    if (sprite) {
      f.ctx.drawImage(sprite, TITLE_REGION.x, TITLE_REGION.y);
    }
    drawSubtitleCount(f, model);
  });
}

function drawStatPlate(f: Frame, plate: StatPlate): void {
  const box = STAT_BOX;
  f.withAlpha(plate.alpha, () => {
    drawPlate(f, [box.x, box.y, box.width, box.height], {
      radius: 18,
      tint: '#060910',
      tintAlpha: 0.86,
      border: 'rgba(245, 240, 230, 0.16)',
      shadowBlur: 24,
    });
    f.text(plate.label, box.x + 36, box.y + 54, {
      font: demoKit.fonts.mono,
      size: 28,
      weight: 600,
      letterSpacing: 3,
      color: GOLD,
      align: 'left',
    });
    f.text(plate.big, box.x + 30, box.y + 142, {
      font: demoKit.fonts.display,
      size: 96,
      color: PAPER,
      align: 'left',
    });
    f.text(plate.caption, box.x + 36, box.y + 196, {
      size: 28,
      color: MUTED,
      align: 'left',
    });
  });
}

function drawWorldStats(f: Frame, model: CityModel): void {
  const alpha = f.tween(cues.stats, 0.5) * (1 - f.tween(cues.asia, 0.4));
  if (alpha <= 0) {
    return;
  }
  const cities = Math.round(model.count * f.tween(cues.stats, 1.5, linear));
  const billions = (model.population / 1e9) * f.tween(cues.stats + 0.1, 1.5, linear);
  drawStatPlate(f, {
    label: 'URBAN POPULATION MAPPED',
    big: `${billions.toFixed(2)} billion`,
    caption: `${cities.toLocaleString('en-US')} cities on the map`,
    alpha,
  });
}

function drawRegionStats(f: Frame, model: CityModel): void {
  const start = cues.labels - REGION_START_LEAD;
  const alpha = f.tween(start, 0.4) * (1 - f.tween(cues.outro, 0.4));
  if (alpha <= 0) {
    return;
  }
  const cities = Math.round(model.region.count * f.tween(start, 1.5, linear));
  const millionsStart = start + 0.05;
  const millionsEnd = cues.outro - 0.15;
  const millions =
    (model.region.population / 1e6) * f.tween(millionsStart, millionsEnd - millionsStart, linear);
  drawStatPlate(f, {
    label: 'ASIA IN VIEW',
    big: `${Math.round(millions).toLocaleString('en-US')} million`,
    caption: `${cities} cities inside the frame`,
    alpha,
  });
}

interface LabelMetrics {
  pop: string;
  nameWidth: number;
  width: number;
}

const labelMetrics = new Map<string, LabelMetrics>();

function metricsFor(f: Frame, place: Place): LabelMetrics {
  const cached = labelMetrics.get(place.name);
  if (cached) {
    return cached;
  }
  const pop = `${(place.population / 1_000_000).toFixed(1)}M`;
  const nameWidth = f.measureText(place.name, {
    font: demoKit.fonts.display,
    size: LABEL_NAME_SIZE,
  });
  const popWidth = f.measureText(pop, { font: demoKit.fonts.mono, size: LABEL_POP_SIZE });
  const metrics = { pop, nameWidth, width: nameWidth + LABEL_GAP + popWidth + LABEL_PAD * 2 };
  labelMetrics.set(place.name, metrics);
  return metrics;
}

function plateEdge(box: PlateBox, at: Vec2): Vec2 {
  return [
    Math.max(box.x, Math.min(box.x + box.width, at[0])),
    Math.max(box.y, Math.min(box.y + box.height, at[1])),
  ];
}

function cityCandidates(f: Frame, model: CityModel): PlaceLabelCandidate<CityLabelData>[] {
  return model.labelled.map((place) => {
    const metrics = metricsFor(f, place);
    return {
      text: place.name,
      at: f.screen(placeLocation(place)),
      priority: place.population,
      width: metrics.width,
      data: { name: place.name, pop: metrics.pop, nameWidth: metrics.nameWidth },
    };
  });
}

interface ChipPlacement {
  place: Place;
  data: CityLabelData;
  rect: PlateBox;
  anchor: Vec2;
}

const LABEL_REF = cues.labels + 0.05;
let chipLayout: ChipPlacement[] | null = null;

function referenceFrame(f: Frame): Frame {
  return new Frame(f.ctx, {
    width: f.width,
    height: f.height,
    time: LABEL_REF,
    theme: f.theme,
    markers: f.markers,
    safe: f.safe,
    camera: cameraAtTime(LABEL_REF),
  });
}

function cityLabelAvoid(f: Frame, model: CityModel): PlateBox[] {
  const zones: PlateBox[] = [...LABEL_ZONES];
  for (const place of model.labelled.slice(0, PROTECTED_ANCHORS)) {
    zones.push(anchorBox(f.screen(placeLocation(place)), 10));
  }
  const hero = model.region.hero;
  if (hero !== undefined) {
    const at = f.screen(placeLocation(hero));
    zones.push(anchorBox(at, 22));
    zones.push(segmentBox(at, plateEdge(HERO_CARD, at), 18));
  }
  return zones;
}

function chipPlacements(f: Frame, model: CityModel): ChipPlacement[] {
  if (chipLayout !== null) {
    return chipLayout;
  }
  const ref = referenceFrame(f);
  const placements = layoutPlaceLabels(ref, cityCandidates(ref, model), {
    height: LABEL_HEIGHT,
    gap: 14,
    slots: LABEL_SLOTS,
    inset: LABEL_INSET,
    avoid: cityLabelAvoid(ref, model),
    limit: LABEL_LIMIT,
  });
  const byName = new Map(model.labelled.map((place) => [place.name, place] as const));
  chipLayout = placements.map((placement) => ({
    place: byName.get(placement.text)!,
    data: placement.candidate.data!,
    rect: placement.rect,
    anchor: placement.anchor,
  }));
  return chipLayout;
}

function shiftedRect(chip: ChipPlacement, anchor: Vec2): PlateBox {
  return {
    x: chip.rect.x + anchor[0] - chip.anchor[0],
    y: chip.rect.y + anchor[1] - chip.anchor[1],
    width: chip.rect.width,
    height: chip.rect.height,
  };
}

function drawCityLabel(f: Frame, chip: ChipPlacement, rect: PlateBox, anchor: Vec2): void {
  const { name, pop, nameWidth } = chip.data;
  const midY = rect.y + LABEL_HEIGHT / 2;
  f.line(anchor, plateEdge(rect, anchor), { stroke: '#ffd28a', width: 1.8, alpha: 0.6 });
  f.circle(anchor, 5, { fill: GOLD, stroke: '#070a12', width: 2 });
  drawPlate(f, [rect.x, rect.y, rect.width, rect.height], PLATE_CHIP);
  f.text(name, rect.x + LABEL_PAD, midY, {
    font: demoKit.fonts.display,
    size: LABEL_NAME_SIZE,
    color: PAPER,
    align: 'left',
    baseline: 'middle',
  });
  f.text(pop, rect.x + LABEL_PAD + nameWidth + LABEL_GAP, midY + 1, {
    font: demoKit.fonts.mono,
    size: LABEL_POP_SIZE,
    color: GOLD,
    align: 'left',
    baseline: 'middle',
  });
}

function segmentBox(a: Vec2, b: Vec2, margin: number): PlateBox {
  return {
    x: Math.min(a[0], b[0]) - margin,
    y: Math.min(a[1], b[1]) - margin,
    width: Math.abs(a[0] - b[0]) + margin * 2,
    height: Math.abs(a[1] - b[1]) + margin * 2,
  };
}

function anchorBox(at: Vec2, radius: number): PlateBox {
  return { x: at[0] - radius, y: at[1] - radius, width: radius * 2, height: radius * 2 };
}

function drawLabels(f: Frame, model: CityModel): void {
  const alpha = f.tween(cues.labels, 0.8) * (1 - f.tween(cues.outro, 0.4));
  if (alpha <= 0) {
    return;
  }
  f.withAlpha(alpha, () => {
    for (const chip of chipPlacements(f, model)) {
      const anchor = f.screen(placeLocation(chip.place));
      drawCityLabel(f, chip, shiftedRect(chip, anchor), anchor);
    }
  });
}

function drawHeroCard(f: Frame, hero: Place, box: PlateBox): void {
  drawPlate(f, [box.x, box.y, box.width, box.height], PLATE_CARD);
  f.text('LARGEST CITY IN VIEW', box.x + 32, box.y + 52, {
    font: demoKit.fonts.mono,
    size: 28,
    weight: 600,
    letterSpacing: 3,
    color: GOLD,
    align: 'left',
  });
  f.text(hero.name, box.x + 28, box.y + 138, {
    font: demoKit.fonts.display,
    size: 88,
    color: PAPER,
    align: 'left',
  });
  f.text(`${(hero.population / 1_000_000).toFixed(1)} million people`, box.x + 32, box.y + 192, {
    size: 32,
    color: MUTED,
    align: 'left',
  });
}

function drawHero(f: Frame, model: CityModel): void {
  const alpha = f.tween(cues.hero, 0.55) * (1 - f.tween(cues.outro, 0.4));
  const hero = model.region.hero;
  if (alpha <= 0 || hero === undefined) {
    return;
  }
  const at = f.screen(placeLocation(hero));
  const box = HERO_CARD;
  const pulse = clamp01((f.time - cues.hero) / 1.1);
  if (pulse > 0 && pulse < 1) {
    f.circle(at, 16 + pulse * 32, { stroke: GOLD, width: 2, alpha: (1 - pulse) * 0.8 * alpha });
  }
  f.withAlpha(alpha, () => {
    f.line(at, plateEdge(box, at), { stroke: GOLD, width: 2, alpha: 0.7 });
    f.circle(at, 8, { fill: GOLD, stroke: '#070a12', width: 2.5 });
    drawHeroCard(f, hero, box);
  });
}

const END_REGION = { x: 160, y: 410, width: 1600, height: 260 };
const END_SUBTITLE_PREFIX = 'in ';
const END_SUBTITLE_SUFFIX = ' cities, mapped from orbit';
const END_SUBTITLE_SIZE = 42;
const END_SUBTITLE_Y = HEIGHT / 2 + 110;
const END_COUNT_START = cues.outro + 0.45;
const END_COUNT_END = END - 0.3;
const END_SUBTITLE_STYLE = { size: END_SUBTITLE_SIZE, color: SUBTITLE, align: 'left' } as const;
let endSprite: CanvasImageSource | null | undefined;
let endSubtitleMetrics: SubtitleMetrics | undefined;

function buildEndSprite(f: Frame, model: CityModel): CanvasImageSource | undefined {
  const surface = createOffscreenSurface(END_REGION.width, END_REGION.height);
  if (!surface) {
    return undefined;
  }
  const child = f.child(surface.ctx, f.camera, f.size);
  child.ctx.translate(-END_REGION.x, -END_REGION.y);
  child.text(`${(model.population / 1e9).toFixed(2)} billion people`, WIDTH / 2, HEIGHT / 2 + 4, {
    font: demoKit.fonts.display,
    size: 140,
    color: PAPER,
    align: 'center',
  });
  return surface.canvas;
}

function endSubtitleMetricsFor(f: Frame): SubtitleMetrics {
  if (endSubtitleMetrics === undefined) {
    endSubtitleMetrics = {
      prefix: f.measureText(END_SUBTITLE_PREFIX, { size: END_SUBTITLE_SIZE }),
      slot: f.measureText('0,000', { size: END_SUBTITLE_SIZE }),
    };
  }
  return endSubtitleMetrics;
}

function endCityCount(time: number, count: number): number {
  const progress = clamp01((time - END_COUNT_START) / (END_COUNT_END - END_COUNT_START));
  return Math.round(count * easeOutQuad(progress));
}

function drawEndSubtitle(f: Frame, model: CityModel): void {
  const metrics = endSubtitleMetricsFor(f);
  const suffix = f.measureText(END_SUBTITLE_SUFFIX, { size: END_SUBTITLE_SIZE });
  const left = WIDTH / 2 - (metrics.prefix + metrics.slot + suffix) / 2;
  const countRight = left + metrics.prefix + metrics.slot;
  const label = endCityCount(f.time, model.count).toLocaleString('en-US');
  f.text(END_SUBTITLE_PREFIX, left, END_SUBTITLE_Y, END_SUBTITLE_STYLE);
  f.text(
    label,
    countRight - f.measureText(label, { size: END_SUBTITLE_SIZE }),
    END_SUBTITLE_Y,
    END_SUBTITLE_STYLE,
  );
  f.text(END_SUBTITLE_SUFFIX, countRight, END_SUBTITLE_Y, END_SUBTITLE_STYLE);
}

function drawEndCard(f: Frame, model: CityModel): void {
  const dim = f.tween(cues.outro + 0.05, 0.4);
  if (dim > 0) {
    f.rect([0, 0, WIDTH, HEIGHT], { fill: '#02040a', alpha: 0.55 * dim });
  }
  const alpha = f.tween(cues.outro + 0.45, 0.5);
  if (alpha <= 0) {
    return;
  }
  if (endSprite === undefined) {
    endSprite = buildEndSprite(f, model) ?? null;
  }
  const sprite = endSprite;
  f.withAlpha(alpha, () => {
    if (sprite) {
      f.ctx.drawImage(sprite, END_REGION.x, END_REGION.y);
    }
    drawEndSubtitle(f, model);
  });
}

interface SceneSources {
  model: CityModel;
  world: WorldMapData;
  lights: NightLights | undefined;
}

function baseLayer({ world, lights }: SceneSources) {
  if (lights !== undefined) {
    return (f: Frame) => drawNightLights(f, lights);
  }
  return worldLayer(world, {
    grid: false,
    land: { fill: FALLBACK_MAP.land },
    borders: { stroke: FALLBACK_MAP.coast, width: 1, alpha: 0.6 },
  });
}

function borderLayer({ world, lights }: SceneSources) {
  if (lights === undefined) {
    return [];
  }
  return [
    worldLayer(world, {
      grid: false,
      land: false,
      countries: false,
      borders: (f) => ({
        stroke: '#9cc2ec',
        width: 1,
        alpha: 0.24 * (0.6 + 0.4 * f.tween(cues.night, 1.5)),
      }),
    }),
  ];
}

function renderLayers(sources: SceneSources) {
  const { model } = sources;
  return [
    (f: Frame) => f.clear(INK),
    baseLayer(sources),
    ...borderLayer(sources),
    (f: Frame) => drawGlow(f, model),
    drawScrim,
    (f: Frame) => drawTitle(f, model),
    (f: Frame) => drawWorldStats(f, model),
    (f: Frame) => drawRegionStats(f, model),
    (f: Frame) => drawLabels(f, model),
    (f: Frame) => drawHero(f, model),
    (f: Frame) => drawEndCard(f, model),
  ];
}

function creditItems(places: WithAttribution<PlacesData>, lights: NightLights | undefined) {
  if (lights === undefined) {
    return [places.attribution, CREDIT_OPTIONS];
  }
  return [places.attribution, NIGHT_LIGHTS_ATTRIBUTION, CREDIT_OPTIONS];
}

function buildVideo(
  world: WorldMap,
  places: WithAttribution<PlacesData>,
  lights: NightLights | undefined,
) {
  const model = buildModel(places.places);
  return video({
    name: 'world-cities',
    width: WIDTH,
    height: HEIGHT,
    markers: cues,
    duration: END,
    attribution: creditItems(places, lights),
    look: LOOK,
    theme: demoTheme({
      background: INK,
      foreground: PAPER,
      muted: MUTED,
      accent: GOLD,
      water: '#04070e',
      land: '#0a1322',
      border: '#1b2f4a',
      fontSans: demoKit.fonts.sans,
    }),
    camera: cameraAt,
    render: renderLayers({ model, world, lights }),
  });
}

export default defineScene({
  name: 'world-cities',
  data: {
    world: data.worldMap({ resolution: '50m' }),
    places: data.places({ resolution: '50m' }),
    lights: loadNightLights,
  },
  build: ({ world, places, lights }) => buildVideo(world, places, lights),
});
