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
  type AttributionItem,
  clamp01,
  createOffscreenSurface,
  defineScene,
  demoKit,
  demoTheme,
  type Frame,
  lonLatToWorld,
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
const LABEL_LIMIT = 14;
const WORLD_MAX_LAT = 85.051129;
const BAND_DEG = 2;
const LABEL_NAME_SIZE = 32;
const LABEL_POP_SIZE = 24;
const LABEL_HEIGHT = 54;
const LABEL_PAD = 16;
const LABEL_GAP = 12;

const cues = timeline({
  night: 0.4,
  cities: 1.4,
  stats: 4.2,
  asia: 6.0,
  labels: 8.0,
  outro: 11.0,
});
const END = cues.end(1.0);
const CREDIT_OPTIONS = {
  position: 'bottom-right',
  fontSize: 24,
  color: '#9aa4b5',
  alpha: 0.85,
} as const;

interface CityModel {
  glows: Place[];
  labelled: Place[];
  count: number;
  population: number;
  maxPopulation: number;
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

interface ViewRect {
  left: number;
  right: number;
  top: number;
  bottom: number;
}

const TITLE_ZONE: PlateBox = { x: 40, y: 30, width: 1040, height: 320 };

function buildModel(places: readonly Place[]): CityModel {
  const ranked = places.slice().sort((a, b) => b.population - a.population);
  return {
    glows: ranked.filter((place) => place.population >= GLOW_MIN_POP),
    labelled: ranked.filter((place) => place.population >= LABEL_MIN_POP),
    count: places.length,
    population: places.reduce((sum, place) => sum + place.population, 0),
    maxPopulation: ranked[0]?.population ?? 1,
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

function drawBand(
  f: Frame,
  light: NightLights,
  lat: number,
  lons: readonly [number, number],
): void {
  const north = Math.min(WORLD_MAX_LAT, lat);
  const south = Math.max(-WORLD_MAX_LAT, lat - BAND_DEG);
  const sourceTop = ((90 - north) / 180) * light.height;
  const sourceHeight = ((north - south) / 180) * light.height;
  const sourceX = ((lons[0] + 180) / 360) * light.width;
  const sourceWidth = ((lons[1] - lons[0]) / 360) * light.width;
  const destX = ((lons[0] + 180) / 360) * WORLD_SIZE;
  const destWidth = ((lons[1] - lons[0]) / 360) * WORLD_SIZE;
  const worldTop = lonLatToWorld([0, north])[1];
  const worldBottom = lonLatToWorld([0, south])[1];
  f.ctx.drawImage(
    light.image,
    sourceX,
    sourceTop,
    sourceWidth,
    sourceHeight,
    destX,
    worldTop,
    destWidth,
    worldBottom - worldTop,
  );
}

function drawNightLights(f: Frame, light: NightLights): void {
  const alpha = f.tween(cues.night, 1.8);
  if (alpha <= 0) {
    return;
  }
  const view = viewWorldRect(f);
  const lons: [number, number] = [
    Math.max(-180, (view.left / WORLD_SIZE) * 360 - 182),
    Math.min(180, (view.right / WORLD_SIZE) * 360 + 178),
  ];
  if (lons[0] >= lons[1]) {
    return;
  }
  const latTop = Math.min(WORLD_MAX_LAT, mercatorLatAt(view.top) + BAND_DEG);
  const latBottom = Math.max(-WORLD_MAX_LAT, mercatorLatAt(view.bottom) - BAND_DEG);
  f.withCamera(f.camera, () => {
    const { ctx } = f;
    ctx.save();
    ctx.globalAlpha = alpha;
    for (let lat = latTop; lat > latBottom; lat -= BAND_DEG) {
      drawBand(f, light, lat, lons);
    }
    ctx.restore();
  });
}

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

let glowSpriteCache: CanvasImageSource | undefined;

function cityGlowRadius(f: Frame, place: Place, maxPopulation: number): number {
  const pixelsPerDegree = f.camera.zoom * (WORLD_SIZE / 360);
  return (0.16 + 0.74 * Math.sqrt(place.population / maxPopulation)) * pixelsPerDegree;
}

function drawGlow(f: Frame, model: CityModel): void {
  const sprite = glowSprite();
  const sweep = f.tween(cues.cities, 3);
  if (sprite === undefined || sweep <= 0) {
    return;
  }
  const reach = sweep * (model.glows.length + 24);
  const { ctx } = f;
  ctx.save();
  ctx.globalCompositeOperation = 'lighter';
  model.glows.forEach((place, index) => {
    const appear = clamp01((reach - index) / 24);
    if (appear <= 0) {
      return;
    }
    const at = f.screen(placeLocation(place));
    const radius = cityGlowRadius(f, place, model.maxPopulation);
    const weight = Math.min(1, 0.42 + 0.62 * Math.sqrt(place.population / model.maxPopulation));
    if (at[0] < -radius || at[0] > WIDTH + radius || at[1] < -radius || at[1] > HEIGHT + radius) {
      return;
    }
    ctx.globalAlpha = appear * weight;
    ctx.drawImage(sprite, at[0] - radius, at[1] - radius, radius * 2, radius * 2);
  });
  ctx.restore();
}

function drawVignette(f: Frame): void {
  const gradient = f.ctx.createRadialGradient(
    WIDTH * 0.5,
    HEIGHT * 0.5,
    HEIGHT * 0.3,
    WIDTH * 0.5,
    HEIGHT * 0.5,
    WIDTH * 0.72,
  );
  gradient.addColorStop(0, 'rgba(0,0,0,0)');
  gradient.addColorStop(1, 'rgba(0,0,0,0.42)');
  f.ctx.fillStyle = gradient;
  f.ctx.fillRect(0, 0, WIDTH, HEIGHT);
  const scrim = f.ctx.createLinearGradient(0, 0, 0, 380);
  scrim.addColorStop(0, 'rgba(3,5,10,0.58)');
  scrim.addColorStop(1, 'rgba(3,5,10,0)');
  f.ctx.fillStyle = scrim;
  f.ctx.fillRect(0, 0, WIDTH, 380);
}

function drawTitle(f: Frame, model: CityModel): void {
  const alpha = f.tween(0.15, 0.9) * (1 - f.tween(cues.outro, 0.4));
  if (alpha <= 0) {
    return;
  }
  titleBlock(
    f,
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
      alpha,
    },
  );
}

function drawStats(f: Frame, model: CityModel): void {
  const alpha = f.tween(cues.stats, 0.5) * (1 - f.tween(cues.asia + 0.2, 0.4));
  if (alpha <= 0) {
    return;
  }
  const cities = Math.round(model.count * f.tween(cues.stats, 1));
  const billions = (model.population / 1e9) * f.tween(cues.stats + 0.3, 1.6);
  const box: PlateBox = { x: 88, y: 764, width: 640, height: 224 };
  f.withAlpha(alpha, () => {
    f.plate([box.x, box.y, box.width, box.height], {
      radius: 18,
      tint: '#060910',
      tintAlpha: 0.82,
      border: 'rgba(245, 240, 230, 0.16)',
      shadowBlur: 24,
    });
    f.text('URBAN POPULATION MAPPED', box.x + 36, box.y + 52, {
      size: 24,
      weight: 600,
      letterSpacing: 4,
      color: GOLD,
      align: 'left',
    });
    f.text(`${billions.toFixed(2)} billion`, box.x + 30, box.y + 142, {
      font: demoKit.fonts.display,
      size: 96,
      color: PAPER,
      align: 'left',
    });
    f.text(`${cities.toLocaleString('en-US')} cities on the map`, box.x + 36, box.y + 194, {
      size: 28,
      color: MUTED,
      align: 'left',
    });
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

function labelOrigins(at: Vec2, width: number): Vec2[] {
  return [
    [at[0] + 24, at[1] - 46],
    [at[0] + 24, at[1] + 14],
    [at[0] - 24 - width, at[1] - 46],
    [at[0] - 24 - width, at[1] + 14],
    [at[0] - width / 2, at[1] - 78],
    [at[0] - width / 2, at[1] + 32],
  ];
}

function placeLabel(f: Frame, place: Place, placed: PlateBox[]): CityLabel | undefined {
  const at = f.screen(placeLocation(place));
  const pop = `${(place.population / 1_000_000).toFixed(1)}M`;
  const nameWidth = f.measureText(place.name, {
    font: demoKit.fonts.display,
    size: LABEL_NAME_SIZE,
  });
  const popWidth = f.measureText(pop, { font: demoKit.fonts.mono, size: LABEL_POP_SIZE });
  const width = nameWidth + LABEL_GAP + popWidth + LABEL_PAD * 2;
  for (const origin of labelOrigins(at, width)) {
    const box: PlateBox = { x: origin[0], y: origin[1], width, height: LABEL_HEIGHT };
    if (!onBoard(box) || intersects(box, TITLE_ZONE) || placed.some((o) => intersects(box, o))) {
      continue;
    }
    placed.push(box);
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
  f.line(at, plateEdge(box, at), { stroke: '#ffd28a', width: 1.6, alpha: 0.55 });
  f.circle(at, 4.5, { fill: GOLD, stroke: '#070a12', width: 2 });
  f.plate(
    [box.x, box.y, box.width, box.height],
    {
      radius: 12,
      tint: '#060910',
      tintAlpha: 0.82,
      border: 'rgba(245, 240, 230, 0.18)',
      shadowBlur: 18,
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
  const placed: PlateBox[] = [];
  const labels: CityLabel[] = [];
  for (const place of model.labelled) {
    if (labels.length >= LABEL_LIMIT) {
      break;
    }
    const label = placeLabel(f, place, placed);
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

function drawEndCard(f: Frame, model: CityModel): void {
  const alpha = f.tween(cues.outro, 0.6);
  if (alpha <= 0) {
    return;
  }
  f.ctx.fillStyle = `rgba(3,5,10,${0.68 * alpha})`;
  f.ctx.fillRect(0, 0, WIDTH, HEIGHT);
  f.withAlpha(alpha, () => {
    f.text(`${(model.population / 1e9).toFixed(2)} billion people`, WIDTH / 2, HEIGHT / 2 + 12, {
      font: demoKit.fonts.display,
      size: 140,
      color: PAPER,
      align: 'center',
    });
    f.text(
      `in ${model.count.toLocaleString('en-US')} cities, mapped from orbit`,
      WIDTH / 2,
      HEIGHT / 2 + 92,
      {
        size: 40,
        color: MUTED,
        align: 'center',
      },
    );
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
        alpha: 0.22 * f.tween(cues.night, 1.8),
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
    (f: Frame) => drawStats(f, model),
    (f: Frame) => drawLabels(f, model),
    (f: Frame) => drawEndCard(f, model),
  ];
}

function creditItems(
  places: WithAttribution<PlacesData>,
  lights: NightLights | undefined,
): AttributionItem[] {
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
  const sources: SceneSources = { model, world, lights };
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
      [cues.labels, [88, 2, 142, 44, 0.08]],
      [END, [92, 5, 140, 42, 0.08]],
    ],
    render: renderLayers(sources),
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
