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
  clamp01,
  createOffscreenSurface,
  defineScene,
  demoKit,
  demoTheme,
  drawFrostedPlate,
  type Frame,
  lonLatToWorld,
  type OffscreenSurface,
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

const data = datasets(import.meta.url);

const WIDTH = 1920;
const HEIGHT = 1080;
const INK = '#03050a';
const PAPER = '#f5f0e6';
const GOLD = '#ffb703';
const MUTED = '#8b93a1';
const GLOW_MIN_POP = 500_000;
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

const cues = timeline({
  night: 0,
  cities: 1.1,
  stats: 3.8,
  asia: 5.4,
  labels: 7.4,
  hero: 8.4,
  outro: 11.2,
});
const END = cues.end(1.0);
const CREDIT_OPTIONS = {
  position: 'bottom-right',
  fontSize: 28,
  color: '#9aa4b5',
  alpha: 0.85,
} as const;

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

interface CityLabel {
  at: Vec2;
  box: PlateBox;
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

const STAT_ZONE: PlateBox = { x: 64, y: 740, width: 700, height: 280 };
const TITLE_ZONE: PlateBox = { x: 40, y: 30, width: 1040, height: 320 };
const HERO_ZONE: PlateBox = { x: 1380, y: 380, width: 496, height: 280 };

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
      radius: (0.16 + 0.74 * ratio) * (WORLD_SIZE / 360),
      weight: Math.min(1, 0.42 + 0.62 * ratio),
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
  const alpha = 0.5 + 0.5 * f.tween(cues.night, 1.6);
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
  gradient.addColorStop(0, 'rgba(255, 248, 224, 1)');
  gradient.addColorStop(0.12, 'rgba(255, 226, 164, 0.82)');
  gradient.addColorStop(0.32, 'rgba(255, 178, 92, 0.32)');
  gradient.addColorStop(0.62, 'rgba(255, 142, 60, 0.1)');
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

let vignetteCache: CanvasImageSource | undefined;

function buildVignette(): CanvasImageSource | undefined {
  const surface = createOffscreenSurface(WIDTH, HEIGHT);
  if (!surface) {
    return undefined;
  }
  const { ctx } = surface;
  const gradient = ctx.createRadialGradient(
    WIDTH * 0.5,
    HEIGHT * 0.5,
    HEIGHT * 0.3,
    WIDTH * 0.5,
    HEIGHT * 0.5,
    HEIGHT * 0.72,
  );
  gradient.addColorStop(0, 'rgba(0,0,0,0)');
  gradient.addColorStop(1, 'rgba(0,0,0,0.42)');
  ctx.fillStyle = gradient;
  ctx.fillRect(0, 0, WIDTH, HEIGHT);
  const scrim = ctx.createLinearGradient(0, 0, 0, 380);
  scrim.addColorStop(0, 'rgba(3,5,10,0.58)');
  scrim.addColorStop(1, 'rgba(3,5,10,0)');
  ctx.fillStyle = scrim;
  ctx.fillRect(0, 0, WIDTH, 380);
  return surface.canvas;
}

function drawVignette(f: Frame): void {
  if (vignetteCache === undefined) {
    vignetteCache = buildVignette();
  }
  if (vignetteCache === undefined) {
    return;
  }
  f.ctx.drawImage(vignetteCache, 0, 0);
}

const TITLE_REGION = { x: 80, y: 80, width: 1120, height: 230 };
let titleSprite: CanvasImageSource | null | undefined;

function buildTitleSprite(f: Frame, model: CityModel): CanvasImageSource | undefined {
  const surface = createOffscreenSurface(TITLE_REGION.width, TITLE_REGION.height);
  if (!surface) {
    return undefined;
  }
  const child = f.child(surface.ctx, f.camera, f.size);
  child.ctx.translate(-TITLE_REGION.x, -TITLE_REGION.y);
  titleBlock(
    child,
    'Where the world lives',
    `NASA Black Marble night lights · ${model.count.toLocaleString('en-US')} cities, scaled by population`,
    {
      x: 96,
      y: 214,
      titleSize: 112,
      subtitleSize: 34,
      color: PAPER,
      subtitleColor: MUTED,
      ruleColor: GOLD,
    },
  );
  return surface.canvas;
}

function drawTitle(f: Frame, model: CityModel): void {
  const grow = 0.62 + 0.38 * f.tween(0.1, 0.8);
  const alpha = grow * (1 - f.tween(cues.outro, 0.4));
  if (alpha <= 0.001) {
    return;
  }
  if (titleSprite === undefined) {
    titleSprite = buildTitleSprite(f, model) ?? null;
  }
  if (!titleSprite) {
    return;
  }
  const { ctx } = f;
  ctx.save();
  ctx.globalAlpha *= alpha;
  ctx.drawImage(titleSprite, TITLE_REGION.x, TITLE_REGION.y);
  ctx.restore();
}

function drawStatPlate(f: Frame, plate: StatPlate): void {
  const box: PlateBox = { x: 88, y: 764, width: 640, height: 224 };
  f.withAlpha(plate.alpha, () => {
    drawFrostedPlate(f, [box.x, box.y, box.width, box.height], {
      radius: 18,
      tint: '#060910',
      tintAlpha: 0.82,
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
  const alpha = f.tween(cues.stats, 0.5) * (1 - f.tween(cues.asia - 0.2, 0.5));
  if (alpha <= 0) {
    return;
  }
  const cities = Math.round(model.count * f.tween(cues.stats, 1));
  const billions = (model.population / 1e9) * f.tween(cues.stats + 0.3, 1.6);
  drawStatPlate(f, {
    label: 'URBAN POPULATION MAPPED',
    big: `${billions.toFixed(2)} billion`,
    caption: `${cities.toLocaleString('en-US')} cities on the map`,
    alpha,
  });
}

function drawRegionStats(f: Frame, model: CityModel): void {
  const start = cues.labels + 0.15;
  const alpha = f.tween(start, 0.5) * (1 - f.tween(cues.outro, 0.4));
  if (alpha <= 0) {
    return;
  }
  const cities = Math.round(model.region.count * f.tween(start, 1.2));
  const millions = (model.region.population / 1e6) * f.tween(start + 0.2, 1.4);
  drawStatPlate(f, {
    label: 'ASIA IN VIEW',
    big: `${Math.round(millions).toLocaleString('en-US')} million`,
    caption: `${cities} cities inside the frame`,
    alpha,
  });
}

function intersects(a: PlateBox, b: PlateBox): boolean {
  return a.x < b.x + b.width && a.x + a.width > b.x && a.y < b.y + b.height && a.y + a.height > b.y;
}

function onBoard(box: PlateBox): boolean {
  return (
    box.x >= 64 &&
    box.x + box.width <= WIDTH - 64 &&
    box.y >= 48 &&
    box.y + box.height <= HEIGHT - 96
  );
}

const LABEL_ZONES: readonly PlateBox[] = [TITLE_ZONE, STAT_ZONE, HERO_ZONE];

interface LabelSlot {
  placed: PlateBox[];
  avoid: Vec2 | undefined;
}

function coversPoint(box: PlateBox, point: Vec2, margin: number): boolean {
  return (
    point[0] > box.x - margin &&
    point[0] < box.x + box.width + margin &&
    point[1] > box.y - margin &&
    point[1] < box.y + box.height + margin
  );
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

function labelBoxAllowed(box: PlateBox, slot: LabelSlot): boolean {
  if (!onBoard(box)) {
    return false;
  }
  if (LABEL_ZONES.some((zone) => intersects(box, zone))) {
    return false;
  }
  if (slot.avoid !== undefined && coversPoint(box, slot.avoid, 22)) {
    return false;
  }
  return !slot.placed.some((other) => intersects(box, other));
}

function placeLabel(f: Frame, place: Place, slot: LabelSlot): CityLabel | undefined {
  const at = f.screen(placeLocation(place));
  const metrics = metricsFor(f, place);
  const { pop, nameWidth, width } = metrics;
  const candidates: [number, number][] = [
    [at[0] + 26, at[1] - 50],
    [at[0] + 26, at[1] + 16],
    [at[0] - 26 - width, at[1] - 50],
    [at[0] - 26 - width, at[1] + 16],
    [at[0] - width / 2, at[1] - 84],
    [at[0] - width / 2, at[1] + 36],
  ];
  for (const origin of candidates) {
    const box: PlateBox = { x: origin[0], y: origin[1], width, height: LABEL_HEIGHT };
    if (!labelBoxAllowed(box, slot)) {
      continue;
    }
    slot.placed.push(box);
    return { at, box, name: place.name, pop, nameWidth };
  }
  return undefined;
}

function plateEdge(box: PlateBox, at: Vec2): Vec2 {
  return [
    Math.max(box.x, Math.min(box.x + box.width, at[0])),
    Math.max(box.y, Math.min(box.y + box.height, at[1])),
  ];
}

function drawCityLabel(f: Frame, label: CityLabel): void {
  const { at, box, name, pop, nameWidth } = label;
  const midY = box.y + LABEL_HEIGHT / 2;
  f.line(at, plateEdge(box, at), { stroke: '#ffd28a', width: 1.8, alpha: 0.6 });
  f.circle(at, 5, { fill: GOLD, stroke: '#070a12', width: 2 });
  drawFrostedPlate(
    f,
    [box.x, box.y, box.width, box.height],
    {
      radius: 14,
      tint: '#060910',
      tintAlpha: 0.84,
      border: 'rgba(245, 240, 230, 0.2)',
      shadowBlur: 20,
    },
    () => {
      f.text(name, box.x + LABEL_PAD, midY, {
        font: demoKit.fonts.display,
        size: LABEL_NAME_SIZE,
        color: PAPER,
        align: 'left',
        baseline: 'middle',
      });
      f.text(pop, box.x + LABEL_PAD + nameWidth + LABEL_GAP, midY + 1, {
        font: demoKit.fonts.mono,
        size: LABEL_POP_SIZE,
        color: GOLD,
        align: 'left',
        baseline: 'middle',
      });
    },
  );
}

function drawLabels(f: Frame, model: CityModel): void {
  const alpha = f.tween(cues.labels, 0.8) * (1 - f.tween(cues.outro, 0.4));
  if (alpha <= 0) {
    return;
  }
  const hero = model.region.hero;
  const slot: LabelSlot = {
    placed: [],
    avoid: hero === undefined ? undefined : f.screen(placeLocation(hero)),
  };
  const labels: CityLabel[] = [];
  for (const place of model.labelled) {
    if (labels.length >= LABEL_LIMIT) {
      break;
    }
    const label = placeLabel(f, place, slot);
    if (label) {
      labels.push(label);
    }
  }
  f.withAlpha(alpha, () => {
    for (const label of labels) {
      drawCityLabel(f, label);
    }
  });
}

function drawHeroCard(f: Frame, hero: Place, box: PlateBox): void {
  drawFrostedPlate(f, [box.x, box.y, box.width, box.height], {
    radius: 16,
    tint: '#060910',
    tintAlpha: 0.84,
    border: 'rgba(255, 210, 138, 0.32)',
    shadowBlur: 26,
  });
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
  const box: PlateBox = { x: 1404, y: 404, width: 452, height: 236 };
  const pulse = clamp01((f.time - cues.hero) / 1.1);
  if (pulse > 0 && pulse < 1) {
    f.circle(at, 16 + pulse * 48, { stroke: GOLD, width: 2, alpha: (1 - pulse) * 0.8 * alpha });
  }
  f.withAlpha(alpha, () => {
    f.line(at, plateEdge(box, at), { stroke: GOLD, width: 2, alpha: 0.7 });
    f.circle(at, 8, { fill: GOLD, stroke: '#070a12', width: 2.5 });
    drawHeroCard(f, hero, box);
  });
}

const END_REGION = { x: 160, y: 420, width: 1600, height: 240 };
let endSprite: CanvasImageSource | null | undefined;

function buildEndSprite(f: Frame, model: CityModel): CanvasImageSource | undefined {
  const surface = createOffscreenSurface(END_REGION.width, END_REGION.height);
  if (!surface) {
    return undefined;
  }
  const child = f.child(surface.ctx, f.camera, f.size);
  child.ctx.translate(-END_REGION.x, -END_REGION.y);
  child.text(`${(model.population / 1e9).toFixed(2)} billion people`, WIDTH / 2, HEIGHT / 2 + 12, {
    font: demoKit.fonts.display,
    size: 140,
    color: PAPER,
    align: 'center',
  });
  child.text(
    `in ${model.count.toLocaleString('en-US')} cities, mapped from orbit`,
    WIDTH / 2,
    HEIGHT / 2 + 92,
    {
      size: 40,
      color: MUTED,
      align: 'center',
    },
  );
  return surface.canvas;
}

let endDim: CanvasImageSource | undefined;

function endDimSprite(): CanvasImageSource | undefined {
  if (endDim !== undefined) {
    return endDim;
  }
  const surface = createOffscreenSurface(1, 1);
  if (!surface) {
    return undefined;
  }
  surface.ctx.fillStyle = 'rgba(3,5,10,0.68)';
  surface.ctx.fillRect(0, 0, 1, 1);
  endDim = surface.canvas;
  return endDim;
}

function drawEndCard(f: Frame, model: CityModel): void {
  const alpha = f.tween(cues.outro, 0.6);
  if (alpha <= 0) {
    return;
  }
  const dim = endDimSprite();
  if (dim) {
    const { ctx } = f;
    ctx.save();
    ctx.imageSmoothingEnabled = false;
    ctx.globalAlpha *= alpha;
    ctx.drawImage(dim, 0, 0, WIDTH, HEIGHT);
    ctx.restore();
  }
  if (endSprite === undefined) {
    endSprite = buildEndSprite(f, model) ?? null;
  }
  if (!endSprite) {
    return;
  }
  const { ctx } = f;
  ctx.save();
  ctx.globalAlpha *= alpha;
  ctx.drawImage(endSprite, END_REGION.x, END_REGION.y);
  ctx.restore();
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
    land: { fill: '#0b1524' },
    borders: { stroke: '#31517a', width: 1, alpha: 0.6 },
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
        alpha: 0.22 * (0.6 + 0.4 * f.tween(cues.night, 1.6)),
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
    drawVignette,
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
    camera: [
      [0, [-172, -58, 172, 74, 0.02]],
      [cues.asia, [-178, -58, 178, 76, 0.02]],
      [cues.labels, ASIA_VIEW],
      [END, [92, 5, 140, 42, 0.08]],
    ],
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
