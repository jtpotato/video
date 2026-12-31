/** @layout Demo: Earth at night — NASA Black Marble night lights and Blue Marble day on the real terminator */

import { datasets, gibsRasterSpec, type Place } from '@video/data';
import {
  clamp01,
  createOffscreenSurface,
  defineScene,
  demoKit,
  demoTheme,
  earth,
  type EarthSunClock,
  type EarthView,
  type EarthViewOptions,
  easeInOutCubic,
  type Frame,
  labelPlate,
  lerp,
  loadRasterImage,
  type LonLat,
  projectEarth,
  resolveEarthView,
  subsolarPoint,
  terminatorDate,
  timeline,
  titleBlock,
  video,
  viewVector,
} from '@video/renderer';

const WIDTH = 1920;
const HEIGHT = 1080;

const data = datasets(import.meta.url);
const nightDataset = data.define(gibsRasterSpec({ layer: 'VIIRS_Black_Marble', width: 8192 }));
const dayDataset = data.define(
  gibsRasterSpec({ layer: 'BlueMarble_ShadedRelief_Bathymetry', width: 8192 }),
);
const placesDataset = data.places({ minPopulation: 200_000 });

const cues = timeline({
  intro: 0,
  title: 0.25,
  dusk: 2.2,
  orbit: 6.2,
  labels: 7.4,
  push: 11.4,
  card: 14.2,
  outro: 16.8,
});
const DURATION = cues.end(0.8);

const SUN: EarthSunClock = { at: '2026-12-30T07:30:00Z', speed: 3000 };

const { palette, fonts, type: typeScale } = demoKit;

interface Camera {
  center: LonLat;
  radius: number;
  distance: number;
  x: number;
  y: number;
  tilt: number;
}

interface Star {
  x: number;
  y: number;
  r: number;
  a: number;
  color: string;
}

interface CityLabel {
  place: Place;
  from: number;
  order: number;
}

function seeded(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
    return state / 4294967296;
  };
}

function makeStars(count: number): Star[] {
  const random = seeded(173);
  const tints = ['#e8f0ff', '#ffffff', '#ffe8c8', '#c8dcff'];
  const stars: Star[] = [];
  for (let index = 0; index < count; index++) {
    stars.push({
      x: random() * WIDTH,
      y: random() * HEIGHT,
      r: 0.5 + random() * random() * 1.9,
      a: 0.12 + random() * random() * 0.75,
      color: tints[Math.floor(random() * tints.length)]!,
    });
  }
  return stars;
}

const STARS = makeStars(560);

function phase(time: number, from: number, to: number): number {
  return easeInOutCubic(clamp01((time - from) / (to - from)));
}

function cameraAt(f: Frame): Camera {
  const t = f.time;
  const drift = phase(t, cues.intro, cues.orbit);
  const orbit = phase(t, cues.orbit, cues.push);
  const push = phase(t, cues.push, cues.card);
  const hold = clamp01((t - cues.card) / (DURATION - cues.card));
  const lon = lerp(lerp(lerp(26, 46, drift), 118, orbit), 127, push) + hold * 1.4;
  const lat = lerp(lerp(lerp(12, 16, drift), 26, orbit), 31, push);
  return {
    center: [lon, lat],
    radius: lerp(lerp(lerp(498, 508, drift), 560, orbit), 628, push) + hold * 6,
    distance: lerp(6, 2.0, push),
    x: lerp(1084, 1128, push),
    y: lerp(545, 558, push),
    tilt: lerp(18, 8, push),
  };
}

function viewOptions(f: Frame): EarthViewOptions {
  return cameraAt(f);
}

function tiltedVector(vector: [number, number, number], view: EarthView): [number, number, number] {
  return [
    vector[0] * view.cosTilt - vector[1] * view.sinTilt,
    vector[0] * view.sinTilt + vector[1] * view.cosTilt,
    vector[2],
  ];
}

function cosSunAt(f: Frame, lonLat: LonLat, view: EarthView): number {
  const sun = subsolarPoint(terminatorDate(SUN.at, f.time, SUN.speed ?? 3600));
  const sunVector = tiltedVector(viewVector(sun[0], sun[1], view.center), view);
  const point = tiltedVector(viewVector(lonLat[0], lonLat[1], view.center), view);
  return sunVector[0] * point[0] + sunVector[1] * point[1] + sunVector[2] * point[2];
}

let spaceLayer: { width: number; height: number; canvas: CanvasImageSource } | undefined;

function paintSpace(ctx: CanvasRenderingContext2D, width: number, height: number): void {
  ctx.fillStyle = '#020308';
  ctx.fillRect(0, 0, width, height);
  const glow = ctx.createRadialGradient(1140, 520, 120, 1140, 520, 1020);
  glow.addColorStop(0, 'rgba(22, 42, 88, 0.6)');
  glow.addColorStop(0.45, 'rgba(9, 18, 40, 0.38)');
  glow.addColorStop(1, 'rgba(2, 3, 8, 0)');
  ctx.fillStyle = glow;
  ctx.fillRect(0, 0, width, height);
  for (const star of STARS) {
    ctx.globalAlpha = star.a;
    ctx.fillStyle = star.color;
    ctx.beginPath();
    ctx.arc(star.x, star.y, star.r, 0, Math.PI * 2);
    ctx.fill();
  }
  ctx.globalAlpha = 1;
}

function drawSpace(f: Frame): void {
  if (!spaceLayer || spaceLayer.width !== f.width || spaceLayer.height !== f.height) {
    const surface = createOffscreenSurface(f.width, f.height);
    if (surface) {
      paintSpace(surface.ctx, f.width, f.height);
      spaceLayer = { width: f.width, height: f.height, canvas: surface.canvas };
    }
  }
  if (spaceLayer) {
    f.ctx.save();
    f.ctx.globalCompositeOperation = 'copy';
    f.ctx.drawImage(spaceLayer.canvas, 0, 0);
    f.ctx.restore();
    return;
  }
  paintSpace(f.ctx, f.width, f.height);
}

function onScreen(f: Frame, x: number, y: number, margin: number): boolean {
  return x >= margin && x <= f.width - margin && y >= margin && y <= f.height - margin;
}

const GLOW_STEP = 4;
const MAX_GLOW_SPRITES = 48;
const glowSprites = new Map<number, CanvasImageSource>();

function glowSprite(diameter: number): CanvasImageSource | undefined {
  const hit = glowSprites.get(diameter);
  if (hit) {
    return hit;
  }
  const surface = createOffscreenSurface(diameter, diameter);
  if (!surface) {
    return undefined;
  }
  const half = diameter / 2;
  const gradient = surface.ctx.createRadialGradient(half, half, 0, half, half, half);
  gradient.addColorStop(0, 'rgba(255, 199, 130, 0.2)');
  gradient.addColorStop(0.4, 'rgba(255, 163, 86, 0.09)');
  gradient.addColorStop(1, 'rgba(255, 140, 60, 0)');
  surface.ctx.fillStyle = gradient;
  surface.ctx.fillRect(0, 0, diameter, diameter);
  glowSprites.set(diameter, surface.canvas);
  if (glowSprites.size > MAX_GLOW_SPRITES) {
    const oldest = glowSprites.keys().next().value;
    if (oldest !== undefined) {
      glowSprites.delete(oldest);
    }
  }
  return surface.canvas;
}

function drawPlaceGlow(f: Frame, view: EarthView, place: Place, zoom: number): void {
  if (place.population < 2_000_000) {
    return;
  }
  const at: LonLat = [place.lon, place.lat];
  if (cosSunAt(f, at, view) > -0.02) {
    return;
  }
  const point = projectEarth(at, view);
  if (!point.visible || !onScreen(f, point.x, point.y, 30)) {
    return;
  }
  const radius = (2.2 + Math.sqrt(place.population) * 0.0038) * zoom;
  const diameter = Math.max(GLOW_STEP, Math.round((radius * 2) / GLOW_STEP) * GLOW_STEP);
  const sprite = glowSprite(diameter);
  if (!sprite) {
    return;
  }
  f.ctx.drawImage(sprite, Math.round(point.x - diameter / 2), Math.round(point.y - diameter / 2));
}

function drawCityGlow(f: Frame, places: readonly Place[]): void {
  const view = resolveEarthView(f, viewOptions(f));
  const zoom = 1 + 2.4 * phase(f.time, cues.push, cues.card);
  f.withBlend('lighter', () => {
    for (const place of places) {
      drawPlaceGlow(f, view, place, zoom);
    }
  });
}

const LABEL_PLAN: readonly (readonly [string, number])[] = [
  ['Cairo', 7.4],
  ['Istanbul', 7.4],
  ['Moscow', 7.4],
  ['Tehran', 7.4],
  ['Karachi', 7.6],
  ['Delhi', 8.4],
  ['Mumbai', 8.4],
  ['Kolkata', 8.4],
  ['Bangkok', 8.8],
  ['Beijing', 9.6],
  ['Shanghai', 9.6],
  ['Guangzhou', 9.6],
  ['Hong Kong', 9.6],
  ['Taipei', 10.0],
  ['Manila', 10.0],
  ['Seoul', 10.8],
  ['Osaka', 10.8],
  ['Tokyo', 10.8],
];

const MAX_LABELS = 6;

function buildLabels(places: readonly Place[]): CityLabel[] {
  const byName = new Map(places.map((place) => [place.name, place]));
  const labels: CityLabel[] = [];
  for (const [name, from] of LABEL_PLAN) {
    const place = byName.get(name);
    if (place) {
      labels.push({ place, from, order: labels.length });
    }
  }
  return labels;
}

interface Box {
  x: number;
  y: number;
  width: number;
  height: number;
}

function overlaps(box: Box, boxes: readonly Box[]): boolean {
  return boxes.some(
    (other) =>
      box.x < other.x + other.width &&
      box.x + box.width > other.x &&
      box.y < other.y + other.height &&
      box.y + box.height > other.y,
  );
}

interface LabelPlacement {
  label: CityLabel;
  point: [number, number];
  plate: [number, number];
  align: 'left' | 'right';
  width: number;
  alpha: number;
  text: string;
}

interface LabelCandidate {
  label: CityLabel;
  point: [number, number];
  alpha: number;
  text: string;
  width: number;
}

function labelText(place: Place): string {
  return `${place.name.toUpperCase()}  ${(place.population / 1_000_000).toFixed(1)}M`;
}

function labelCandidate(
  f: Frame,
  label: CityLabel,
  view: EarthView,
  size: number,
): LabelCandidate | undefined {
  const alpha = f.tween(label.from, 0.6) * (1 - f.tween(cues.card - 0.5, 0.55));
  if (alpha <= 0.01) {
    return undefined;
  }
  const at: LonLat = [label.place.lon, label.place.lat];
  if (cosSunAt(f, at, view) > -0.04) {
    return undefined;
  }
  const point = projectEarth(at, view);
  if (!point.visible || point.x < 180 || point.x > f.width - 220) {
    return undefined;
  }
  if (point.y < 150 || point.y > f.height - 190) {
    return undefined;
  }
  const text = labelText(label.place);
  const width =
    f.measureText(text, { font: fonts.mono, size, weight: 500, letterSpacing: 1.5 }) + size * 1.5;
  return { label, point: [point.x, point.y], alpha, text, width };
}

function layoutLabel(
  f: Frame,
  candidate: LabelCandidate,
  size: number,
  filled: Box[],
): LabelPlacement | undefined {
  const [x, y] = candidate.point;
  const align = x > f.width - 460 ? 'right' : 'left';
  const plateX = align === 'left' ? x + 52 : x - 52 - candidate.width;
  const box: Box = { x: plateX, y: y - 78, width: candidate.width, height: size * 2 };
  if (overlaps(box, filled)) {
    return undefined;
  }
  filled.push(box);
  return {
    label: candidate.label,
    point: candidate.point,
    plate: [align === 'left' ? plateX : plateX + candidate.width, y - 78 + size],
    align,
    width: candidate.width,
    alpha: candidate.alpha,
    text: candidate.text,
  };
}

function placeLabels(
  f: Frame,
  labels: readonly CityLabel[],
  view: EarthView,
  filled: Box[],
): LabelPlacement[] {
  const size = typeScale.label;
  const sorted = [...labels].sort((a, b) => b.place.population - a.place.population);
  const placements: LabelPlacement[] = [];
  for (const label of sorted) {
    if (placements.length >= MAX_LABELS) {
      break;
    }
    const candidate = labelCandidate(f, label, view, size);
    if (!candidate) {
      continue;
    }
    const placement = layoutLabel(f, candidate, size, filled);
    if (placement) {
      placements.push(placement);
    }
  }
  return placements;
}

function drawLeader(f: Frame, placement: LabelPlacement): void {
  const [px, py] = placement.point;
  const anchorX = placement.align === 'left' ? placement.plate[0] - 12 : placement.plate[0] + 12;
  const anchorY = placement.plate[1];
  f.line([px, py], [px + (placement.align === 'left' ? 26 : -26), py - 26], {
    stroke: 'rgba(255, 224, 170, 0.6)',
    width: 2,
    alpha: placement.alpha,
  });
  f.line([px + (placement.align === 'left' ? 26 : -26), py - 26], [anchorX, anchorY + 6], {
    stroke: 'rgba(255, 224, 170, 0.6)',
    width: 2,
    alpha: placement.alpha,
  });
  f.circle([px, py], 5, {
    fill: palette.accent,
    stroke: '#1a1206',
    width: 2,
    alpha: placement.alpha,
  });
}

function drawLabels(f: Frame, labels: readonly CityLabel[]): void {
  if (f.time < cues.labels - 0.1) {
    return;
  }
  const view = resolveEarthView(f, viewOptions(f));
  const filled: Box[] = [];
  for (const placement of placeLabels(f, labels, view, filled)) {
    drawLeader(f, placement);
    labelPlate(f, placement.text, placement.plate, {
      size: typeScale.label,
      align: placement.align,
      alpha: placement.alpha,
      color: palette.paper,
      border: 'rgba(255, 224, 170, 0.4)',
    });
  }
}

interface Scrim {
  width: number;
  height: number;
  canvas: CanvasImageSource;
}

let leftScrim: Scrim | undefined;
let bottomScrim: Scrim | undefined;

function scrimSurface(
  cached: Scrim | undefined,
  width: number,
  height: number,
  paint: (ctx: CanvasRenderingContext2D) => void,
): Scrim | undefined {
  if (cached && cached.width === width && cached.height === height) {
    return cached;
  }
  const surface = createOffscreenSurface(width, height);
  if (!surface) {
    return undefined;
  }
  paint(surface.ctx);
  return { width, height, canvas: surface.canvas };
}

function drawScrim(f: Frame, scrim: Scrim | undefined, at: [number, number], alpha: number): void {
  if (!scrim) {
    return;
  }
  f.ctx.save();
  f.ctx.globalAlpha = alpha;
  f.ctx.drawImage(scrim.canvas, at[0], at[1]);
  f.ctx.restore();
}

function scrimLeft(f: Frame, alpha: number): void {
  leftScrim = scrimSurface(leftScrim, 820, f.height, (ctx) => {
    const gradient = ctx.createLinearGradient(0, 0, 820, 0);
    gradient.addColorStop(0, 'rgba(3, 5, 11, 0.9)');
    gradient.addColorStop(0.6, 'rgba(3, 5, 11, 0.48)');
    gradient.addColorStop(1, 'rgba(3, 5, 11, 0)');
    ctx.fillStyle = gradient;
    ctx.fillRect(0, 0, 820, f.height);
  });
  drawScrim(f, leftScrim, [0, 0], alpha);
}

function drawOpening(f: Frame): void {
  const enter = f.tween(cues.title, 0.9);
  const exit = 1 - f.tween(cues.orbit, 0.7);
  const alpha = Math.min(enter, exit);
  if (alpha <= 0.005) {
    return;
  }
  scrimLeft(f, alpha);
  titleBlock(f, 'Earth at night', 'NASA Black Marble · VIIRS city lights', {
    x: 96,
    y: 268,
    titleSize: 96,
    subtitleSize: 32,
    alpha,
  });
}

function drawCaption(f: Frame): void {
  const alpha = f.tween(cues.dusk, 0.8) * (1 - f.tween(cues.push, 0.7));
  if (alpha <= 0.005) {
    return;
  }
  f.withAlpha(alpha, () => {
    f.text('THE TERMINATOR, 30 DECEMBER 2026', 100, 934, {
      font: fonts.mono,
      size: typeScale.label,
      color: palette.accent,
      letterSpacing: 3,
      align: 'left',
    });
    f.text('Twilight sweeps west and cities light up one by one.', 98, 992, {
      font: fonts.sans,
      size: 34,
      color: palette.paper,
      align: 'left',
    });
  });
}

function scrimBottom(f: Frame, alpha: number): void {
  const height = f.height - 520;
  bottomScrim = scrimSurface(bottomScrim, f.width, height, (ctx) => {
    const gradient = ctx.createLinearGradient(0, 0, 0, height);
    gradient.addColorStop(0, 'rgba(3, 5, 11, 0)');
    gradient.addColorStop(0.55, 'rgba(3, 5, 11, 0.62)');
    gradient.addColorStop(1, 'rgba(3, 5, 11, 0.9)');
    ctx.fillStyle = gradient;
    ctx.fillRect(0, 0, f.width, height);
  });
  drawScrim(f, bottomScrim, [0, 520], alpha);
}

function drawEndCard(f: Frame, placeCount: number): void {
  const alpha = f.tween(cues.card, 0.8);
  if (alpha <= 0.005) {
    return;
  }
  scrimLeft(f, alpha);
  scrimBottom(f, alpha);
  f.text(placeCount.toLocaleString('en-US'), 96, 772, {
    font: fonts.display,
    size: 132,
    color: palette.accent,
    align: 'left',
    baseline: 'alphabetic',
    alpha,
  });
  f.text('CITIES, LIT FROM SPACE', 100, 818, {
    font: fonts.mono,
    size: typeScale.label,
    color: palette.muted,
    align: 'left',
    letterSpacing: 3,
    alpha,
  });
  titleBlock(f, 'Earth at night', 'NASA Black Marble · VIIRS · Blue Marble', {
    x: 96,
    y: 966,
    titleSize: 96,
    subtitleSize: 32,
    ruleColor: palette.accent,
    alpha,
  });
}

function drawCredit(f: Frame): void {
  const alpha = 0.7 * f.tween(cues.title, 0.6);
  f.text(
    'NASA GIBS · VIIRS BLACK MARBLE + BLUE MARBLE · NATURAL EARTH',
    f.width - 64,
    f.height - 36,
    {
      font: fonts.mono,
      size: 24,
      color: palette.muted,
      align: 'right',
      letterSpacing: 1.4,
      alpha,
    },
  );
}

function drawGrade(f: Frame): void {
  f.vignette({ strength: 0.42 });
}

function drawBadge(f: Frame): void {
  const alpha = 0.85 * f.tween(cues.title, 0.7);
  labelPlate(f, 'EARTH AT NIGHT · 2026', [f.width - 64, 82], {
    align: 'right',
    alpha,
    color: palette.paper,
    border: 'rgba(245, 240, 230, 0.22)',
  });
}

export default defineScene({
  name: 'earth-at-night',
  data: {
    night: nightDataset,
    day: dayDataset,
    places: placesDataset,
    rasters: async () => {
      const [night, day] = await Promise.all([nightDataset(), dayDataset()]);
      return {
        night: await loadRasterImage(night.source),
        day: await loadRasterImage(day.source),
      };
    },
  },
  build: ({ rasters, places }) => {
    const labels = buildLabels(places.places);
    return video({
      name: 'earth-at-night',
      width: WIDTH,
      height: HEIGHT,
      markers: cues,
      duration: DURATION,
      theme: demoTheme(),
      attribution: false,
      render: [
        (f) => drawSpace(f),
        earth({
          day: rasters.day,
          night: rasters.night,
          sun: SUN,
          center: (f) => cameraAt(f).center,
          radius: (f) => cameraAt(f).radius,
          distance: (f) => cameraAt(f).distance,
          x: (f) => cameraAt(f).x,
          y: (f) => cameraAt(f).y,
          tilt: (f) => cameraAt(f).tilt,
          dayGain: 0.94,
          nightGain: 1.32,
          bloom: 1.6,
          atmosphere: 1,
        }),
        (f) => drawCityGlow(f, places.places),
        (f) => drawLabels(f, labels),
        (f) => drawOpening(f),
        (f) => drawCaption(f),
        (f) => drawEndCard(f, places.places.length),
        (f) => drawBadge(f),
        (f) => drawCredit(f),
        (f) => drawGrade(f),
      ],
    });
  },
});
