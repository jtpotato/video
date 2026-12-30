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

interface CityModel {
  glows: Place[];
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

function buildModel(places: readonly Place[]): CityModel {
  const ranked = places.slice().sort((a, b) => b.population - a.population);
  const region = regionStats(places);
  return {
    glows: ranked.filter((place) => place.population >= GLOW_MIN_POP),
    labelled: ranked.filter(
      (place) => place.population >= LABEL_MIN_POP && place.name !== region.hero?.name,
    ),
    count: places.length,
    population: places.reduce((sum, place) => sum + place.population, 0),
    maxPopulation: ranked[0]?.population ?? 1,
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
  const alpha = 0.5 + 0.5 * f.tween(cues.night, 1.6);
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
  const grow = 0.62 + 0.38 * f.tween(0.1, 0.8);
  const alpha = grow * (1 - f.tween(cues.outro, 0.4));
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

function drawStatPlate(f: Frame, plate: StatPlate): void {
  const box: PlateBox = { x: 88, y: 764, width: 640, height: 224 };
  f.withAlpha(plate.alpha, () => {
    f.plate([box.x, box.y, box.width, box.height], {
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

function labelOrigins(at: Vec2, width: number): Vec2[] {
  return [
    [at[0] + 26, at[1] - 50],
    [at[0] + 26, at[1] + 16],
    [at[0] - 26 - width, at[1] - 50],
    [at[0] - 26 - width, at[1] + 16],
    [at[0] - width / 2, at[1] - 84],
    [at[0] - width / 2, at[1] + 36],
  ];
}

function placeLabel(f: Frame, place: Place, slot: LabelSlot): CityLabel | undefined {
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
    const blocked =
      LABEL_ZONES.some((zone) => intersects(box, zone)) ||
      (slot.avoid !== undefined && coversPoint(box, slot.avoid, 22));
    if (!onBoard(box) || blocked || slot.placed.some((other) => intersects(box, other))) {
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
  f.plate(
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
  f.plate([box.x, box.y, box.width, box.height], {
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
