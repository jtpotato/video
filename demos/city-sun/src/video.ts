/** @layout Demo: city-sun — Midtown Manhattan footprints under a sweeping low sun, shadows, and haze */

import { buildingHeight } from '@video/data';
import {
  type Camera3D,
  clamp01,
  defineScene,
  drawExtrude,
  type Frame,
  type GeoJSONFeature,
  type LonLat,
  timeline,
  video,
} from '@video/renderer';

import { city } from './data/city.ts';

const WIDTH = 1920;
const HEIGHT = 1080;
const STOREY_M = 3.2;

interface Building {
  feature: GeoJSONFeature;
  height: number;
  floors: number;
  at: LonLat;
}

interface Road {
  points: LonLat[];
  major: boolean;
}

interface Landmark {
  at: LonLat;
  height: number;
  floors: number;
}

interface CityModel {
  features: GeoJSONFeature[];
  heights: Map<GeoJSONFeature, number>;
  bands: Map<GeoJSONFeature, number>;
  tones: Map<GeoJSONFeature, number>;
  roads: Road[];
  count: number;
  landmark: Landmark;
}

interface Palette {
  top: string;
  horizon: string;
  fog: string;
  wall: string;
  roofLow: string;
  roofMid: string;
  roofHigh: string;
  glow: string;
  ground: string;
}

interface Look {
  palette: Palette;
  sunAzimuth: number;
  sunElevation: number;
}

const cues = timeline({
  intro: 0,
  plate: 5.6,
  card: 12.6,
  outro: 16.4,
});

const SPAN = cues.outro;
const INK = '#06080f';
const CREAM = '#f6ead7';
const GOLD = '#ffb057';
const MUTED = '#c9b8a8';

const DAWN_PALETTE: Palette = {
  top: '#0a1426',
  horizon: '#cf6f4d',
  fog: '#8c6b78',
  wall: '#878090',
  roofLow: '#262c3a',
  roofMid: '#2c3444',
  roofHigh: '#364052',
  glow: '#ffb27a',
  ground: '#2e3442',
};

const NOON_PALETTE: Palette = {
  top: '#12203a',
  horizon: '#e6ac74',
  fog: '#cf986c',
  wall: '#c7a17c',
  roofLow: '#2c3342',
  roofMid: '#333b4c',
  roofHigh: '#3f495c',
  glow: '#ffd7a0',
  ground: '#3d4552',
};

const GOLD_PALETTE: Palette = {
  top: '#0b1224',
  horizon: '#f08a3c',
  fog: '#dd8448',
  wall: '#f3b678',
  roofLow: '#2f313d',
  roofMid: '#383945',
  roofHigh: '#48454c',
  glow: '#ffd08a',
  ground: '#454044',
};

function channel(hex: string): [number, number, number] {
  const raw = hex.startsWith('#') ? hex.slice(1) : hex;
  const full = raw.length === 3 ? [...raw].map((c) => c + c).join('') : raw;
  return [0, 2, 4].map((i) => Number.parseInt(full.slice(i, i + 2), 16)) as [
    number,
    number,
    number,
  ];
}

function mixHex(a: string, b: string, t: number): string {
  const from = channel(a);
  const to = channel(b);
  const k = clamp01(t);
  const out = from.map((value, index) => Math.round(value + (to[index]! - value) * k));
  return `#${out.map((value) => value.toString(16).padStart(2, '0')).join('')}`;
}

function mixPalette(a: Palette, b: Palette, t: number): Palette {
  const keys = Object.keys(a) as (keyof Palette)[];
  const out = {} as Palette;
  for (const key of keys) {
    out[key] = mixHex(a[key], b[key], t);
  }
  return out;
}

function paletteAt(u: number): Palette {
  if (u < 0.5) {
    return mixPalette(DAWN_PALETTE, NOON_PALETTE, u * 2);
  }
  return mixPalette(NOON_PALETTE, GOLD_PALETTE, (u - 0.5) * 2);
}

function lookAt(time: number): Look {
  const u = clamp01(time / SPAN);
  return {
    palette: paletteAt(u),
    sunAzimuth: 108 + 182 * u,
    sunElevation: 7 + 19 * Math.sin(Math.PI * u),
  };
}

function ringOf(feature: GeoJSONFeature): LonLat[] {
  const geometry = feature.geometry;
  if (geometry === null || geometry.type !== 'Polygon') {
    return [];
  }
  return geometry.coordinates[0] as LonLat[];
}

function centroid(ring: LonLat[]): LonLat {
  let x = 0;
  let y = 0;
  for (const point of ring) {
    x += point[0];
    y += point[1];
  }
  return [x / ring.length, y / ring.length];
}

function tagValue(feature: GeoJSONFeature, key: string): number | undefined {
  const tags = feature.properties?.tags as Record<string, string> | undefined;
  const parsed = Number.parseFloat(tags?.[key] ?? '');
  return Number.isFinite(parsed) && parsed > 0 ? parsed : undefined;
}

function toBuilding(feature: GeoJSONFeature): Building {
  const ring = ringOf(feature);
  const height = buildingHeight(feature);
  return {
    feature,
    height,
    floors: tagValue(feature, 'building:levels') ?? Math.round(height / STOREY_M),
    at: centroid(ring),
  };
}

function toRoad(feature: GeoJSONFeature): Road | undefined {
  const geometry = feature.geometry;
  if (geometry === null || geometry.type !== 'LineString') {
    return undefined;
  }
  return {
    points: geometry.coordinates as LonLat[],
    major: feature.properties?.layer === 'road_major',
  };
}

function bandOf(height: number): number {
  if (height < 24) {
    return 0;
  }
  return height < 90 ? 1 : 2;
}

function prepare(collection: { features: GeoJSONFeature[] }): CityModel {
  const buildings: Building[] = [];
  const roads: Road[] = [];
  for (const feature of collection.features) {
    const layer = feature.properties?.layer;
    if (layer === 'building') {
      buildings.push(toBuilding(feature));
    } else if (layer === 'road_major' || layer === 'road_minor') {
      const road = toRoad(feature);
      if (road) {
        roads.push(road);
      }
    }
  }
  const tallest = buildings.reduce((best, item) => (item.height > best.height ? item : best));
  return {
    features: buildings.map((item) => item.feature),
    heights: new Map(buildings.map((item) => [item.feature, item.height])),
    bands: new Map(buildings.map((item) => [item.feature, bandOf(item.height)])),
    tones: new Map(buildings.map((item, index) => [item.feature, ((index * 37) % 11) / 10])),
    roads,
    count: buildings.length,
    landmark: { at: tallest.at, height: tallest.height, floors: tallest.floors },
  };
}

function focalOf(f: Frame): number {
  return f.height / 2 / Math.tan((f.camera3d.fov * Math.PI) / 360);
}

function horizonAt(f: Frame): number {
  const depression = ((90 - f.camera3d.pitch) * Math.PI) / 180;
  return f.height / 2 - focalOf(f) * Math.tan(depression);
}

function sunPoint(f: Frame, look: Look): [number, number] | undefined {
  const camera = f.camera3d as Camera3D;
  const relative = ((look.sunAzimuth - camera.heading) * Math.PI) / 180;
  if (Math.cos(relative) < 0.12) {
    return undefined;
  }
  const focal = focalOf(f);
  const x = f.width / 2 + focal * Math.tan(relative);
  const y = horizonAt(f) - focal * Math.tan((look.sunElevation * Math.PI) / 180);
  return [x, y];
}

function drawSky(f: Frame, look: Look, horizon: number): void {
  if (horizon <= 0) {
    return;
  }
  const gradient = f.ctx.createLinearGradient(0, 0, 0, horizon);
  gradient.addColorStop(0, look.palette.top);
  gradient.addColorStop(0.6, mixHex(look.palette.top, look.palette.horizon, 0.45));
  gradient.addColorStop(1, look.palette.horizon);
  f.ctx.fillStyle = gradient;
  f.ctx.fillRect(0, 0, f.width, Math.ceil(horizon) + 1);
}

function drawSun(f: Frame, look: Look, horizon: number): void {
  const point = sunPoint(f, look);
  if (point === undefined) {
    return;
  }
  const [x, y] = point;
  if (x < -700 || x > f.width + 700 || y > horizon + 40) {
    return;
  }
  const glow = look.palette.glow;
  const radius = 680;
  const gradient = f.ctx.createRadialGradient(x, y, 0, x, y, radius);
  gradient.addColorStop(0, glow);
  gradient.addColorStop(0.08, glow);
  gradient.addColorStop(0.28, `${glow}55`);
  gradient.addColorStop(1, `${glow}00`);
  f.ctx.save();
  f.ctx.globalAlpha = 0.85;
  f.ctx.fillStyle = gradient;
  f.ctx.fillRect(x - radius, y - radius, radius * 2, radius * 2);
  f.ctx.globalAlpha = 0.95;
  f.ctx.fillStyle = '#fff1d6';
  f.ctx.beginPath();
  f.ctx.arc(x, y, 30, 0, Math.PI * 2);
  f.ctx.fill();
  f.ctx.restore();
}

function drawGround(f: Frame, look: Look, horizon: number): void {
  const top = Math.max(0, horizon);
  if (top >= f.height) {
    return;
  }
  const ground = look.palette.ground;
  const gradient = f.ctx.createLinearGradient(0, horizon, 0, f.height);
  gradient.addColorStop(0, mixHex(ground, look.palette.fog, 0.8));
  gradient.addColorStop(0.14, mixHex(ground, look.palette.fog, 0.3));
  gradient.addColorStop(0.45, ground);
  gradient.addColorStop(1, mixHex(ground, '#04060b', 0.28));
  f.ctx.fillStyle = gradient;
  f.ctx.fillRect(0, top, f.width, f.height - top);
}

function strokeRoad(f: Frame, road: Road, palette: Palette): void {
  const { ctx } = f;
  const base = palette.ground;
  ctx.beginPath();
  let open = false;
  for (const point of road.points) {
    const p = f.screen3d(point);
    if (!p.visible) {
      open = false;
      continue;
    }
    if (open) {
      ctx.lineTo(p.x, p.y);
    } else {
      ctx.moveTo(p.x, p.y);
      open = true;
    }
  }
  ctx.strokeStyle = mixHex(base, palette.fog, road.major ? 0.72 : 0.46);
  ctx.globalAlpha = road.major ? 0.85 : 0.65;
  ctx.lineWidth = road.major ? 4 : 2.2;
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';
  ctx.stroke();
  ctx.globalAlpha = 1;
}

function drawRoads(f: Frame, roads: Road[], look: Look): void {
  for (const road of roads) {
    strokeRoad(f, road, look.palette);
  }
}

function wallFor(feature: GeoJSONFeature, model: CityModel, palette: Palette): string {
  const tone = model.tones.get(feature) ?? 0.5;
  const dark = mixHex(palette.wall, '#1c2030', 0.34);
  const light = mixHex(palette.wall, '#fff3e0', 0.18);
  return mixHex(dark, light, tone);
}

function drawCity(f: Frame, model: CityModel, look: Look): void {
  const palette = look.palette;
  const roofs = [palette.roofLow, palette.roofMid, palette.roofHigh];
  drawExtrude(
    f,
    { type: 'FeatureCollection', features: model.features },
    {
      height: (feature) => model.heights.get(feature) ?? 12,
      roof: (feature) => roofs[model.bands.get(feature) ?? 0]!,
      wall: (feature) => wallFor(feature, model, palette),
      lineWidth: 1,
      shadows: {
        azimuth: look.sunAzimuth,
        elevation: look.sunElevation,
        color: '#05070e',
        alpha: 0.68,
      },
      fog: { color: palette.fog, near: 160, far: 950, strength: 0.92 },
    },
  );
}

function drawHaze(f: Frame, look: Look, horizon: number): void {
  const fog = look.palette.fog;
  const top = horizon - 220;
  const bottom = horizon + 90;
  const gradient = f.ctx.createLinearGradient(0, top, 0, bottom);
  gradient.addColorStop(0, `${fog}00`);
  gradient.addColorStop(0.72, `${fog}30`);
  gradient.addColorStop(1, `${fog}66`);
  f.ctx.save();
  f.ctx.fillStyle = gradient;
  f.ctx.fillRect(0, Math.max(0, top), f.width, bottom - Math.max(0, top));
  f.ctx.restore();
}

function drawVignette(f: Frame): void {
  const gradient = f.ctx.createRadialGradient(
    f.width * 0.52,
    f.height * 0.5,
    f.height * 0.35,
    f.width * 0.52,
    f.height * 0.5,
    f.width * 0.72,
  );
  gradient.addColorStop(0, 'rgba(0,0,0,0)');
  gradient.addColorStop(1, 'rgba(0,0,0,0.55)');
  f.ctx.fillStyle = gradient;
  f.ctx.fillRect(0, 0, f.width, f.height);
}

function drawTitle(f: Frame, alpha: number): void {
  if (alpha <= 0) {
    return;
  }
  f.withAlpha(alpha, () => {
    f.text('MIDTOWN MANHATTAN', 94, 112, {
      size: 30,
      weight: 700,
      letterSpacing: 8,
      color: GOLD,
      align: 'left',
    });
    f.text('CITY SUN', 88, 252, {
      size: 132,
      weight: 800,
      letterSpacing: 2,
      color: CREAM,
      align: 'left',
    });
    f.text('One square kilometre, one sweeping sun', 94, 314, {
      size: 32,
      color: MUTED,
      align: 'left',
    });
  });
}

function platePoint(f: Frame, landmark: Landmark): [number, number] | undefined {
  const top = f.screen3d(landmark.at, landmark.height);
  if (!top.visible) {
    return undefined;
  }
  return [top.x, Math.max(150, top.y)];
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
  const box: [number, number, number, number] = [1328, 250, 480, 214];
  const [bx, by, bw, bh] = box;
  const edgeX = anchor[0] < bx ? bx : bx + bw;
  const edgeY = Math.max(by + 36, Math.min(by + bh - 36, anchor[1]));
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
    drawLandmarkText(f, landmark, [bx, by]);
  });
}

function drawLandmarkText(f: Frame, landmark: Landmark, [bx, by]: [number, number]): void {
  f.text('LANDMARK', bx + 36, by + 58, {
    size: 28,
    weight: 700,
    letterSpacing: 6,
    color: GOLD,
    align: 'left',
  });
  f.text(`${Math.round(landmark.height)} m`, bx + 32, by + 142, {
    size: 92,
    weight: 800,
    color: CREAM,
    align: 'left',
  });
  f.text(`${landmark.floors} floors above the street`, bx + 36, by + 190, {
    size: 30,
    color: MUTED,
    align: 'left',
  });
}

function drawScrim(f: Frame, alpha: number): void {
  const scrim = f.ctx.createLinearGradient(0, 0, 1180, 0);
  scrim.addColorStop(0, `rgba(5,7,13,${0.94 * alpha})`);
  scrim.addColorStop(0.55, `rgba(5,7,13,${0.72 * alpha})`);
  scrim.addColorStop(1, 'rgba(5,7,13,0)');
  f.ctx.fillStyle = scrim;
  f.ctx.fillRect(0, 0, 1180, f.height);
}

function drawEndCard(f: Frame, model: CityModel, time: number): void {
  const alpha = clamp01((time - cues.card - 0.22) / 0.72);
  if (alpha <= 0) {
    return;
  }
  drawScrim(f, alpha);
  const x = 90 - 42 * (1 - alpha);
  const sub = `${Math.round(model.landmark.height)} m · ${model.landmark.floors} floors at the top`;
  f.withAlpha(alpha, () => {
    f.text('ONE SQUARE KILOMETRE', x + 6, 388, {
      size: 32,
      weight: 700,
      letterSpacing: 7,
      color: GOLD,
      align: 'left',
    });
    f.text(`${model.count} buildings`, x, 534, {
      size: 120,
      weight: 800,
      color: CREAM,
      align: 'left',
    });
    f.text('one sun', x, 664, { size: 120, weight: 800, color: GOLD, align: 'left' });
    f.text(sub, x + 6, 748, { size: 34, color: MUTED, align: 'left' });
  });
}

function renderFrame(f: Frame, model: CityModel): void {
  const look = lookAt(f.time);
  const horizon = horizonAt(f);
  drawSky(f, look, horizon);
  drawSun(f, look, horizon);
  drawGround(f, look, horizon);
  drawRoads(f, model.roads, look);
  drawCity(f, model, look);
  drawHaze(f, look, horizon);
  drawVignette(f);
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
    const model = prepare(collection);
    return video({
      name: 'city-sun',
      width: WIDTH,
      height: HEIGHT,
      fps: 30,
      markers: cues,
      duration: cues.end(0.6),
      theme: {
        background: INK,
        foreground: CREAM,
        muted: MUTED,
        accent: GOLD,
        grid: '#1a2030',
      },
      camera3d: [
        [0, { lon: -73.9855, lat: 40.7482, zoom: 12800, pitch: 76, heading: 12, fov: 42 }],
        ['plate', { lon: -73.9855, lat: 40.7484, zoom: 12200, pitch: 72, heading: 0 }],
        ['card', { lon: -73.9855, lat: 40.7483, zoom: 12800, pitch: 74, heading: -14 }],
        ['outro', { lon: -73.9855, lat: 40.7481, zoom: 13200, pitch: 76, heading: -28 }],
      ],
      render: [(f) => renderFrame(f, model)],
    });
  },
});
