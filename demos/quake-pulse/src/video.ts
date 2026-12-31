/** @layout Demo: quake-pulse — 30 days of USGS earthquakes as light on a dark planet */

import { datasets, type EarthquakeRow } from '@video/data';
import {
  type Camera,
  cameraForBounds,
  clamp01,
  createOffscreenSurface,
  darkMapPalette,
  defineScene,
  demoKit,
  demoTheme,
  easeInCubic,
  easeOutCubic,
  type Easing,
  filmLook,
  fitText,
  type Frame,
  isAttributed,
  lonLatToWorld,
  mixColor,
  type OffscreenSurface,
  timeline,
  type Vec2,
  video,
  type WorldMapData,
  worldToScreen,
} from '@video/renderer';

import { quakes } from './data/quakes.ts';

const cues = timeline({
  intro: 0,
  quakes: 1.6,
  sweep: ['quakes', 10],
  top: ['sweep', 1.2],
  outro: ['top', 3.8],
});
const END = cues.end(2.3);
const WIDTH = 1920;
const HEIGHT = 1080;
const MARGIN = 72;
const RING_LIFE = 1.8;
const RING_DELAY = 0.3;
const FLASH_LIFE = 0.34;
const IGNITE = 0.22;
const ROLL_TIME = 1.4;
const END_FADE_AT = 1.9;
const END_FADE_TIME = 0.4;
const END_VEIL = 0.82;
const MONTHS = ['JAN', 'FEB', 'MAR', 'APR', 'MAY', 'JUN', 'JUL', 'AUG', 'SEP', 'OCT', 'NOV', 'DEC'];

const INK = '#05060a';
const MAP = darkMapPalette({ water: INK, land: '#222834', coast: '#4c5d7a' });
const LAND = MAP.land;
const COAST = MAP.coast;
const COAST_HALO = 'rgba(92, 118, 160, 0.3)';
const BORDERS = 'rgba(226, 234, 250, 0.10)';
const GRID = 'rgba(214, 226, 248, 0.055)';
const PAPER = demoKit.palette.paper;
const MUTED = demoKit.palette.muted;
const CAPTION = 'rgba(245, 240, 230, 0.82)';
const ACCENT = demoKit.palette.accent;
const WHITE_HOT = '#fff4da';
const DISPLAY = demoKit.fonts.display;
const MONO = demoKit.fonts.mono;
const SANS = demoKit.fonts.sans;

const WORLD_VIEW = [-180, -58, 180, 78, 0.05] as const;
const WORLD_CAMERA: Camera = cameraForBounds(
  { west: WORLD_VIEW[0], south: WORLD_VIEW[1], east: WORLD_VIEW[2], north: WORLD_VIEW[3] },
  { width: WIDTH, height: HEIGHT },
  WORLD_VIEW[4],
);
const PLATE_W = 2060;
const PLATE_H = 1184;
const PLATE_OFFSET: Vec2 = [(PLATE_W - WIDTH) / 2, (PLATE_H - HEIGHT) / 2];
const DRIFT_FROM: Vec2 = [PLATE_W - WIDTH, PLATE_H - HEIGHT];
const DRIFT_TO: Vec2 = [8, 12];
const DRIFT_SPAN = END + 6;
const TOP_REGION = { x: 0, y: 0, width: WIDTH, height: 300 };
const COUNTER_REGION = { x: 1000, y: 140, width: 920, height: 940 };
const COUNTER_AVOID = { x: 1230, y: 596 };
const CARD_W = 404;
const CARD_H = 146;
const CARD_PAD = 26;
const CARD_STAGGER = 0.35;
const CARD_ENTER = 0.55;
const BEAT_PERIOD = 1.9;
const EMPTY_EPOCH = Date.UTC(2026, 10, 30);

interface QuakePulse {
  row: EarthquakeRow;
  born: number;
  dot: number;
  reach: number;
  heat: number;
  at: Vec2;
}

interface QuakeCluster {
  at: Vec2;
  radius: number;
  strength: number;
}

interface QuakeLayout {
  pulses: QuakePulse[];
  top: QuakePulse[];
  clusters: QuakeCluster[];
  firstTime: number;
  lastTime: number;
}

interface GlowSprite {
  surface: OffscreenSurface;
  size: number;
}

interface CalloutBox {
  x: number;
  y: number;
  width: number;
  height: number;
}

interface Region {
  x: number;
  y: number;
  width: number;
  height: number;
}

function bezierAxis(t: number, p1: number, p2: number): number {
  const inv = 1 - t;
  return 3 * inv * inv * t * p1 + 3 * inv * t * t * p2 + t * t * t;
}

function cubicBezier(x1: number, y1: number, x2: number, y2: number): Easing {
  return (t: number) => {
    let u = t;
    for (let i = 0; i < 8; i++) {
      const x = bezierAxis(u, x1, x2) - t;
      const dx = 3 * (1 - u) * (1 - u) * x1 + 6 * (1 - u) * u * (x2 - x1) + 3 * u * u * (1 - x2);
      if (Math.abs(x) < 1e-4 || Math.abs(dx) < 1e-6) {
        break;
      }
      u -= x / dx;
    }
    return bezierAxis(Math.max(0, Math.min(1, u)), y1, y2);
  };
}

const DRIFT_EASE = cubicBezier(0.33, 0.02, 0.3, 1);

function driftOffset(f: Frame): Vec2 {
  const k = DRIFT_EASE(clamp01(f.time / DRIFT_SPAN));
  return [
    Math.round(DRIFT_FROM[0] + (DRIFT_TO[0] - DRIFT_FROM[0]) * k),
    Math.round(DRIFT_FROM[1] + (DRIFT_TO[1] - DRIFT_FROM[1]) * k),
  ];
}

function timeMs(row: EarthquakeRow): number {
  return Date.parse(row.time);
}

function topRows(rows: EarthquakeRow[]): EarthquakeRow[] {
  return rows
    .slice()
    .sort((a, b) => b.mag - a.mag || timeMs(a) - timeMs(b))
    .slice(0, 3);
}

function platePoint(lon: number, lat: number): Vec2 {
  const at = worldToScreen(lonLatToWorld([lon, lat]), WORLD_CAMERA, {
    width: WIDTH,
    height: HEIGHT,
  });
  return [at[0] + PLATE_OFFSET[0], at[1] + PLATE_OFFSET[1]];
}

function quakeClusters(rows: EarthquakeRow[]): QuakeCluster[] {
  const cells = new Map<string, { lon: number; lat: number; count: number }>();
  for (const row of rows) {
    const key = `${Math.floor(row.lon / 12)}|${Math.floor(row.lat / 12)}`;
    const hit = cells.get(key);
    if (hit) {
      hit.lon += row.lon;
      hit.lat += row.lat;
      hit.count++;
    } else {
      cells.set(key, { lon: row.lon, lat: row.lat, count: 1 });
    }
  }
  const dense = [...cells.values()]
    .filter((cell) => cell.count >= 6)
    .sort((a, b) => b.count - a.count)
    .slice(0, 12);
  const max = Math.max(1, ...dense.map((cell) => cell.count));
  return dense.map((cell) => {
    const share = cell.count / max;
    return {
      at: platePoint(cell.lon / cell.count, cell.lat / cell.count),
      radius: 150 + 150 * share,
      strength: 0.55 + 0.45 * share,
    };
  });
}

function quakeLayout(rows: EarthquakeRow[]): QuakeLayout {
  const sorted = rows.slice().sort((a, b) => timeMs(a) - timeMs(b));
  const firstTime = sorted.length > 0 ? timeMs(sorted[0]!) : EMPTY_EPOCH;
  const lastTime =
    sorted.length > 0 ? timeMs(sorted[sorted.length - 1]!) : EMPTY_EPOCH + 86_400_000;
  const span = Math.max(1, lastTime - firstTime);
  const sweep = cues.sweep - cues.quakes;
  const maxMag = Math.max(5, ...sorted.map((row) => row.mag));
  const pulses = sorted.map((row) => {
    const excess = Math.max(0, row.mag - 4.5);
    const heat = clamp01(excess / Math.max(0.5, maxMag - 4.5));
    return {
      row,
      born: cues.quakes + ((timeMs(row) - firstTime) / span) * sweep,
      dot: 1.9 + excess * 1.55,
      reach: 16 + excess * 15,
      heat,
      at: platePoint(row.lon, row.lat),
    };
  });
  const byId = new Map(pulses.map((pulse) => [pulse.row.id, pulse]));
  const top = topRows(rows).flatMap((row) => {
    const pulse = byId.get(row.id);
    return pulse ? [pulse] : [];
  });
  return { pulses, top, clusters: quakeClusters(rows), firstTime, lastTime };
}

function dateLabel(ms: number): string {
  const date = new Date(ms);
  const day = String(date.getUTCDate()).padStart(2, '0');
  return `${day} ${MONTHS[date.getUTCMonth()]} ${date.getUTCFullYear()}`;
}

function shortPlace(place: string): string {
  return place.replace(/^\d+ km [A-Z]+ of /, '');
}

function rgbOf(color: string): [number, number, number] {
  const value = color.trim();
  if (value.startsWith('#')) {
    const raw = value.slice(1);
    const full = raw.length === 3 ? raw.replace(/./g, '$&$&') : raw;
    return [0, 2, 4].map((at) => parseInt(full.slice(at, at + 2), 16)) as [number, number, number];
  }
  const parts = (value.match(/[\d.]+/g) ?? []).slice(0, 3).map(Number);
  return [parts[0] ?? 0, parts[1] ?? 0, parts[2] ?? 0];
}

function rgbaOf(color: string, alpha: number): string {
  const [r, g, b] = rgbOf(color);
  return `rgba(${r}, ${g}, ${b}, ${alpha.toFixed(3)})`;
}

function hotOf(color: string, lift: number): string {
  const [r, g, b] = rgbOf(color);
  const up = (c: number): number => Math.round(c + (255 - c) * lift);
  return `rgb(${up(r)}, ${up(g)}, ${up(b)})`;
}

const glowSprites = new Map<string, GlowSprite>();

function glowSprite(radius: number, heat: number): GlowSprite | undefined {
  const bucket = Math.max(1, Math.round(radius * 2) / 2);
  const step = Math.round(clamp01(heat) * 16) / 16;
  const key = `${bucket.toFixed(1)}|${step.toFixed(3)}`;
  const hit = glowSprites.get(key);
  if (hit) {
    return hit;
  }
  const halo = bucket * 4.4 + 7;
  const size = Math.ceil(halo * 2);
  const surface = createOffscreenSurface(size, size);
  if (!surface) {
    return undefined;
  }
  const c = size / 2;
  const sctx = surface.ctx;
  const color = mixColor(ACCENT, WHITE_HOT, step);
  const hot = hotOf(color, 0.72);
  const grad = sctx.createRadialGradient(c, c, 0, c, c, halo);
  const core = Math.max(0.05, Math.min(0.82, bucket / halo));
  grad.addColorStop(0, rgbaOf(hot, 1));
  grad.addColorStop(core * 0.55, rgbaOf(hot, 0.98));
  grad.addColorStop(core, rgbaOf(color, 0.95));
  grad.addColorStop(Math.min(0.94, core + 0.12), rgbaOf(color, 0.42));
  grad.addColorStop(0.55, rgbaOf(color, 0.13));
  grad.addColorStop(1, rgbaOf(color, 0));
  sctx.fillStyle = grad;
  sctx.fillRect(0, 0, size, size);
  if (glowSprites.size >= 256) {
    const oldest = glowSprites.keys().next().value;
    if (oldest !== undefined) {
      glowSprites.delete(oldest);
    }
  }
  const sprite = { surface, size };
  glowSprites.set(key, sprite);
  return sprite;
}

interface GlowDraw {
  radius: number;
  alpha: number;
  scale?: number;
}

function drawGlowAt(
  ctx: CanvasRenderingContext2D,
  at: Vec2,
  pulse: QuakePulse,
  glow: GlowDraw,
): void {
  if (glow.alpha <= 0) {
    return;
  }
  const sprite = glowSprite(glow.radius, pulse.heat);
  ctx.globalAlpha = glow.alpha;
  if (!sprite) {
    const color = mixColor(ACCENT, WHITE_HOT, Math.round(clamp01(pulse.heat) * 16) / 16);
    ctx.save();
    ctx.fillStyle = hotOf(color, 0.5);
    ctx.shadowColor = color;
    ctx.shadowBlur = glow.radius * 3;
    ctx.beginPath();
    ctx.arc(at[0], at[1], Math.max(0.8, glow.radius * (glow.scale ?? 1)), 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();
    return;
  }
  const size = sprite.size * (glow.scale ?? 1);
  ctx.drawImage(sprite.surface.canvas, at[0] - size / 2, at[1] - size / 2, size, size);
}

let mapPlate: OffscreenSurface | undefined;
let scenePlate: OffscreenSurface | undefined;
let plateReady = false;
let plateFailed = false;
let bakedCount = 0;
let cacheLayout: QuakeLayout | undefined;
let topChrome: OffscreenSurface | undefined;
let counterChrome: OffscreenSurface | undefined;
let chromeTried = false;
let counterStatic: OffscreenSurface | undefined;
let counterStaticReady = false;
let counterStaticFailed = false;
let endCard: OffscreenSurface | undefined;
let endCardReady = false;
let endCardFailed = false;
let endNumberRight = WIDTH / 2;
const cardSurfaces: (OffscreenSurface | undefined)[] = [];
const cardFailed: boolean[] = [];
const placeFits = new Map<string, ReturnType<typeof fitText>>();

function syncLayout(layout: QuakeLayout): void {
  if (cacheLayout === layout) {
    return;
  }
  cacheLayout = layout;
  plateReady = false;
  plateFailed = false;
  bakedCount = 0;
  chromeTried = false;
  counterStaticReady = false;
  counterStaticFailed = false;
  endCardReady = false;
  endCardFailed = false;
  cardSurfaces.length = 0;
  cardFailed.length = 0;
}

function drawBasemap(layer: Frame, world: WorldMapData): void {
  layer.grid({ step: 30, stroke: GRID, lineWidth: 1, alpha: 1, labels: false });
  if (world.land) {
    layer.geo(world.land, { fill: LAND, stroke: COAST_HALO, lineWidth: 4.2 });
    layer.geo(world.land, { fill: LAND, stroke: COAST, lineWidth: 1.4 });
  } else {
    layer.geo(world.countries, { fill: LAND, stroke: COAST, lineWidth: 1.4 });
  }
  layer.geo(world.borders, { stroke: BORDERS, lineWidth: 0.8 });
}

function shadeClusters(ctx: CanvasRenderingContext2D, clusters: QuakeCluster[]): void {
  ctx.save();
  ctx.globalCompositeOperation = 'lighter';
  for (const cluster of clusters) {
    const [x, y] = cluster.at;
    const grad = ctx.createRadialGradient(x, y, 0, x, y, cluster.radius);
    grad.addColorStop(0, `rgba(255, 150, 66, ${(0.12 * cluster.strength).toFixed(3)})`);
    grad.addColorStop(0.5, `rgba(255, 120, 44, ${(0.05 * cluster.strength).toFixed(3)})`);
    grad.addColorStop(1, 'rgba(255, 110, 40, 0)');
    ctx.fillStyle = grad;
    const r = Math.ceil(cluster.radius);
    ctx.fillRect(x - r, y - r, r * 2, r * 2);
  }
  ctx.restore();
}

function shadeKey(ctx: CanvasRenderingContext2D): void {
  const cx = PLATE_W / 2;
  const cy = PLATE_H / 2;
  ctx.save();
  ctx.globalCompositeOperation = 'overlay';
  const key = ctx.createRadialGradient(cx - 260, cy - 190, 30, cx - 260, cy - 190, 1040);
  key.addColorStop(0, 'rgba(206, 220, 246, 0.46)');
  key.addColorStop(0.36, 'rgba(150, 176, 216, 0.24)');
  key.addColorStop(0.62, 'rgba(0, 0, 0, 0)');
  key.addColorStop(0.84, 'rgba(0, 0, 0, 0.34)');
  key.addColorStop(1, 'rgba(0, 0, 0, 0.66)');
  ctx.fillStyle = key;
  ctx.fillRect(0, 0, PLATE_W, PLATE_H);
  ctx.restore();
}

function shadeRim(ctx: CanvasRenderingContext2D): void {
  const cx = PLATE_W / 2;
  const cy = PLATE_H / 2;
  ctx.save();
  ctx.globalCompositeOperation = 'lighter';
  const rim = ctx.createLinearGradient(PLATE_W, PLATE_H, PLATE_W - 780, PLATE_H - 520);
  rim.addColorStop(0, 'rgba(110, 150, 215, 0.10)');
  rim.addColorStop(1, 'rgba(110, 150, 215, 0)');
  ctx.fillStyle = rim;
  ctx.fillRect(0, 0, PLATE_W, PLATE_H);
  ctx.restore();
  const limb = ctx.createRadialGradient(cx, cy, 430, cx, cy, 1160);
  limb.addColorStop(0, 'rgba(3, 4, 8, 0)');
  limb.addColorStop(0.62, 'rgba(3, 4, 8, 0.22)');
  limb.addColorStop(1, 'rgba(3, 4, 8, 0.7)');
  ctx.fillStyle = limb;
  ctx.fillRect(0, 0, PLATE_W, PLATE_H);
}

function copyMapPlate(): boolean {
  if (!mapPlate || !scenePlate) {
    return false;
  }
  const ctx = scenePlate.ctx;
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  ctx.globalAlpha = 1;
  ctx.globalCompositeOperation = 'source-over';
  ctx.shadowBlur = 0;
  ctx.drawImage(mapPlate.canvas, 0, 0);
  bakedCount = 0;
  return true;
}

function bakePlate(f: Frame, layout: QuakeLayout, world: WorldMapData): void {
  if (!mapPlate) {
    mapPlate = createOffscreenSurface(PLATE_W, PLATE_H);
  }
  if (!scenePlate) {
    scenePlate = createOffscreenSurface(PLATE_W, PLATE_H);
  }
  if (!mapPlate || !scenePlate) {
    plateFailed = true;
    return;
  }
  const ctx = mapPlate.ctx;
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  ctx.globalAlpha = 1;
  ctx.globalCompositeOperation = 'source-over';
  ctx.shadowBlur = 0;
  const layer = f.child(ctx, WORLD_CAMERA, { width: PLATE_W, height: PLATE_H });
  layer.rect([0, 0, PLATE_W, PLATE_H], { fill: INK });
  drawBasemap(layer, world);
  shadeClusters(ctx, layout.clusters);
  shadeKey(ctx);
  shadeRim(ctx);
  plateReady = copyMapPlate();
}

function countBorn(pulses: QuakePulse[], time: number): number {
  let count = 0;
  while (count < pulses.length && pulses[count]!.born <= time) {
    count++;
  }
  return count;
}

function bakeDots(
  ctx: CanvasRenderingContext2D,
  pulses: QuakePulse[],
  from: number,
  to: number,
): void {
  ctx.save();
  ctx.globalCompositeOperation = 'lighter';
  for (let i = from; i < to; i++) {
    const pulse = pulses[i]!;
    drawGlowAt(ctx, pulse.at, pulse, { radius: pulse.dot, alpha: 1 });
  }
  ctx.restore();
}

function syncScene(
  f: Frame,
  layout: QuakeLayout,
  world: WorldMapData,
): OffscreenSurface | undefined {
  if (!plateReady && !plateFailed) {
    bakePlate(f, layout, world);
  }
  if (!plateReady || !scenePlate) {
    return undefined;
  }
  const count = countBorn(layout.pulses, f.time - IGNITE);
  if (count < bakedCount && !copyMapPlate()) {
    return undefined;
  }
  if (count > bakedCount) {
    bakeDots(scenePlate.ctx, layout.pulses, bakedCount, count);
    bakedCount = count;
  }
  return scenePlate;
}

function drawPlate(f: Frame, layout: QuakeLayout, world: WorldMapData): void {
  syncLayout(layout);
  const plate = syncScene(f, layout, world);
  if (!plate) {
    drawBasemap(f, world);
    return;
  }
  const [sx, sy] = driftOffset(f);
  f.ctx.drawImage(plate.canvas, -sx, -sy);
}

function ringLife(pulse: QuakePulse): number {
  return RING_LIFE * 0.5 + pulse.heat * RING_LIFE * 0.55;
}

function drawRing(ctx: CanvasRenderingContext2D, at: Vec2, pulse: QuakePulse, age: number): void {
  const life = ringLife(pulse);
  if (age < 0 || age > life) {
    return;
  }
  const k = age / life;
  const radius = pulse.dot + (1 - (1 - k) ** 3) * pulse.reach;
  ctx.globalAlpha = (1 - k) ** 2 * 0.8 * Math.min(1, age / 0.08);
  ctx.lineWidth = 1.1 + (1 - k) * 1.7;
  ctx.beginPath();
  ctx.arc(at[0], at[1], radius, 0, Math.PI * 2);
  ctx.stroke();
}

function drawIgnite(ctx: CanvasRenderingContext2D, at: Vec2, pulse: QuakePulse, age: number): void {
  if (age < IGNITE) {
    const grow = easeOutCubic(clamp01(age / IGNITE));
    drawGlowAt(ctx, at, pulse, {
      radius: pulse.dot,
      alpha: clamp01(age / 0.14),
      scale: 0.55 + 0.45 * grow,
    });
  }
  if (age < FLASH_LIFE) {
    const k = age / FLASH_LIFE;
    drawGlowAt(ctx, at, pulse, {
      radius: pulse.dot * 2.6,
      alpha: (1 - k) ** 2 * 0.9,
      scale: 0.7 + k * 0.9,
    });
  }
}

function drawRings(ctx: CanvasRenderingContext2D, at: Vec2, pulse: QuakePulse, age: number): void {
  if (age > ringLife(pulse) + RING_DELAY) {
    return;
  }
  const color = mixColor(ACCENT, WHITE_HOT, Math.round(clamp01(pulse.heat) * 16) / 16);
  ctx.strokeStyle = color;
  drawRing(ctx, at, pulse, age);
  if (pulse.heat > 0.25) {
    drawRing(ctx, at, pulse, age - RING_DELAY);
  }
}

function drawQuakes(f: Frame, layout: QuakeLayout, liveDots: boolean): void {
  const [sx, sy] = driftOffset(f);
  const { ctx } = f;
  ctx.save();
  ctx.globalCompositeOperation = 'lighter';
  ctx.lineCap = 'round';
  for (const pulse of layout.pulses) {
    const age = f.time - pulse.born;
    if (age < 0) {
      continue;
    }
    if (!liveDots && age > FLASH_LIFE + ringLife(pulse) + RING_DELAY) {
      continue;
    }
    const at: Vec2 = [pulse.at[0] - sx, pulse.at[1] - sy];
    if (age < FLASH_LIFE) {
      drawIgnite(ctx, at, pulse, age);
    } else if (liveDots) {
      drawGlowAt(ctx, at, pulse, { radius: pulse.dot, alpha: 1 });
    }
    drawRings(ctx, at, pulse, age);
  }
  ctx.restore();
}

interface KickerOptions {
  x: number;
  y: number;
  align?: CanvasTextAlign;
  color?: string;
}

function kicker(f: Frame, text: string, at: KickerOptions): void {
  f.text(text, at.x, at.y, {
    font: MONO,
    size: 28,
    weight: 500,
    color: at.color ?? CAPTION,
    align: at.align ?? 'left',
    baseline: 'alphabetic',
    letterSpacing: 3,
    outline: 5,
  });
}

function legendRadius(mag: number): number {
  return 1.9 + Math.max(0, mag - 4.5) * 1.55;
}

function drawLegend(f: Frame): void {
  const style = {
    font: MONO,
    size: 28,
    letterSpacing: 1,
    color: CAPTION,
    align: 'left' as const,
    baseline: 'alphabetic' as const,
    outline: 5,
  };
  const values = [5, 6, 7];
  const widths = values.map(
    (mag) => legendRadius(mag) * 2 + 18 + f.measureText(String(mag), style) + 34,
  );
  const total = widths.reduce((sum, width) => sum + width, 0) - 34;
  const x0 = WIDTH - MARGIN - total;
  kicker(f, 'MAGNITUDE', { x: x0 - 42, y: 160, align: 'right' });
  let x = x0;
  values.forEach((mag, index) => {
    const radius = legendRadius(mag);
    const heat = clamp01((mag - 4.5) / 2.6);
    const sprite = glowSprite(radius, heat);
    if (sprite) {
      f.ctx.drawImage(sprite.surface.canvas, x + radius - sprite.size / 2, 152 - sprite.size / 2);
    } else {
      f.circle([x + radius, 152], radius, {
        fill: mixColor(ACCENT, WHITE_HOT, Math.round(heat * 16) / 16),
        shadowColor: ACCENT,
        shadowBlur: 8,
      });
    }
    f.text(String(mag), x + radius * 2 + 18, 160, style);
    x += widths[index]!;
  });
}

function drawTopChromeContent(f: Frame): void {
  kicker(f, 'USGS EARTHQUAKE CATALOGUE · M4.5+', { x: MARGIN, y: 104, color: MUTED });
  kicker(f, 'THIRTY DAYS · 2026', { x: WIDTH - MARGIN, y: 104, align: 'right', color: MUTED });
  f.text('Thirty days of earthquakes', MARGIN - 4, 204, {
    font: DISPLAY,
    size: 100,
    color: PAPER,
    align: 'left',
    baseline: 'alphabetic',
    outline: 10,
  });
  f.text('Every quake of magnitude 4.5 or greater, in the order it struck', MARGIN, 252, {
    font: SANS,
    size: 30,
    color: CAPTION,
    align: 'left',
    baseline: 'alphabetic',
    outline: 6,
  });
  drawLegend(f);
}

function drawCounterScrim(f: Frame): void {
  const r = COUNTER_REGION;
  const scrim = f.ctx.createRadialGradient(1700, 840, 60, 1700, 840, 700);
  scrim.addColorStop(0, 'rgba(5, 6, 10, 0.92)');
  scrim.addColorStop(0.55, 'rgba(5, 6, 10, 0.78)');
  scrim.addColorStop(1, 'rgba(5, 6, 10, 0)');
  f.ctx.fillStyle = scrim;
  f.ctx.fillRect(r.x, r.y, r.width, r.height);
}

function drawCounterChromeContent(f: Frame): void {
  drawCounterScrim(f);
  const x = WIDTH - MARGIN;
  f.rect([x - 76, 680, 76, 5], { fill: ACCENT });
  kicker(f, 'EARTHQUAKES RECORDED · M4.5+', { x, y: 732, align: 'right', color: CAPTION });
}

function bakeRegion(
  f: Frame,
  surface: OffscreenSurface,
  region: Region,
  draw: (layer: Frame) => void,
): void {
  const ctx = surface.ctx;
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  ctx.globalAlpha = 1;
  ctx.globalCompositeOperation = 'source-over';
  ctx.clearRect(0, 0, region.width, region.height);
  ctx.setTransform(1, 0, 0, 1, -region.x, -region.y);
  draw(f.child(ctx, f.camera, f.size));
  ctx.setTransform(1, 0, 0, 1, 0, 0);
}

function ensureChrome(f: Frame): void {
  if (chromeTried) {
    return;
  }
  chromeTried = true;
  if (!topChrome) {
    topChrome = createOffscreenSurface(TOP_REGION.width, TOP_REGION.height);
  }
  if (!counterChrome) {
    counterChrome = createOffscreenSurface(COUNTER_REGION.width, COUNTER_REGION.height);
  }
  if (topChrome) {
    bakeRegion(f, topChrome, TOP_REGION, drawTopChromeContent);
  }
  if (counterChrome) {
    bakeRegion(f, counterChrome, COUNTER_REGION, drawCounterChromeContent);
  }
}

function uiFade(f: Frame): number {
  return 1 - f.tween(cues.outro - 0.35, 0.45, easeInCubic);
}

function drawChrome(f: Frame, layout: QuakeLayout): void {
  syncLayout(layout);
  ensureChrome(f);
  const alpha = f.tween(cues.intro, 0.9) * uiFade(f);
  if (alpha <= 0) {
    return;
  }
  f.withAlpha(alpha, () => {
    if (topChrome) {
      f.ctx.drawImage(topChrome.canvas, 0, 0);
    } else {
      drawTopChromeContent(f);
    }
  });
}

function recentPunch(f: Frame, pulses: QuakePulse[]): number {
  let best = 0;
  for (const pulse of pulses) {
    const age = f.time - pulse.born;
    if (age < 0 || age > 0.45) {
      continue;
    }
    const value = (1 - age / 0.45) * (0.22 + pulse.heat * 0.78);
    if (value > best) {
      best = value;
    }
  }
  return best;
}

function sweepDate(layout: QuakeLayout, now: number): string {
  const k = clamp01((now - cues.quakes) / (cues.sweep - cues.quakes));
  return dateLabel(layout.firstTime + k * (layout.lastTime - layout.firstTime));
}

function counterDates(f: Frame, layout: QuakeLayout): string {
  if (f.time >= cues.sweep) {
    return `${dateLabel(layout.firstTime)} — ${dateLabel(layout.lastTime)}`;
  }
  return sweepDate(layout, f.time);
}

function drawCounterNumber(f: Frame, seen: number, punch: number): void {
  f.text(String(seen), WIDTH - MARGIN + 4, 952, {
    font: DISPLAY,
    size: 220 + punch * 26,
    color: PAPER,
    align: 'right',
    baseline: 'alphabetic',
    outline: 12,
  });
}

function drawCounterDate(f: Frame, layout: QuakeLayout): void {
  f.text(counterDates(f, layout), WIDTH - MARGIN, 1000, {
    font: MONO,
    size: 28,
    weight: 500,
    color: CAPTION,
    align: 'right',
    baseline: 'alphabetic',
    letterSpacing: 2,
    outline: 5,
  });
}

function drawCounterStaticContent(f: Frame, layout: QuakeLayout, seen: number): void {
  drawCounterChromeContent(f);
  drawCounterNumber(f, seen, 0);
  drawCounterDate(f, layout);
}

function ensureCounterStatic(f: Frame, layout: QuakeLayout, seen: number): boolean {
  if (counterStaticReady && counterStatic) {
    return true;
  }
  if (counterStaticFailed) {
    return false;
  }
  if (!counterStatic) {
    counterStatic = createOffscreenSurface(COUNTER_REGION.width, COUNTER_REGION.height);
  }
  if (!counterStatic) {
    counterStaticFailed = true;
    return false;
  }
  bakeRegion(f, counterStatic, COUNTER_REGION, (layer) =>
    drawCounterStaticContent(layer, layout, seen),
  );
  counterStaticReady = true;
  return true;
}

function blitAlpha(f: Frame, surface: OffscreenSurface, region: Region, alpha: number): void {
  f.ctx.save();
  f.ctx.globalAlpha *= alpha;
  f.ctx.drawImage(surface.canvas, region.x, region.y);
  f.ctx.restore();
}

function drawCounter(f: Frame, layout: QuakeLayout): void {
  syncLayout(layout);
  ensureChrome(f);
  const alpha = f.tween(cues.quakes, 0.7) * uiFade(f);
  if (alpha <= 0) {
    return;
  }
  const seen = countBorn(layout.pulses, f.time);
  const punch = recentPunch(f, layout.pulses);
  if (f.time >= cues.sweep && punch <= 0 && ensureCounterStatic(f, layout, seen)) {
    blitAlpha(f, counterStatic!, COUNTER_REGION, alpha);
    return;
  }
  f.withAlpha(alpha, () => {
    if (counterChrome) {
      f.ctx.drawImage(counterChrome.canvas, COUNTER_REGION.x, COUNTER_REGION.y);
    } else {
      drawCounterChromeContent(f);
    }
    drawCounterNumber(f, seen, punch);
    drawCounterDate(f, layout);
  });
}

function calloutBox(at: Vec2): CalloutBox {
  const right = at[0] > WIDTH / 2;
  const rawX = right ? at[0] - CARD_W - 104 : at[0] + 104;
  const rawY = at[1] - CARD_H - 64;
  const x = Math.max(MARGIN, Math.min(WIDTH - MARGIN - CARD_W, rawX));
  let y = Math.max(290, Math.min(HEIGHT - 300 - CARD_H, rawY));
  if (x + CARD_W > COUNTER_AVOID.x && y + CARD_H > COUNTER_AVOID.y) {
    y = COUNTER_AVOID.y - CARD_H - 12;
  }
  return { x, y, width: CARD_W, height: CARD_H };
}

function boxAnchor(at: Vec2, box: CalloutBox): Vec2 {
  return [
    Math.max(box.x, Math.min(box.x + box.width, at[0])),
    Math.max(box.y, Math.min(box.y + box.height, at[1])),
  ];
}

function fittedPlace(f: Frame, place: string): ReturnType<typeof fitText> {
  const key = shortPlace(place);
  const cached = placeFits.get(key);
  if (cached !== undefined) {
    return cached;
  }
  const fitted = fitText(f, key, {
    style: { font: SANS, size: 30 },
    maxWidth: CARD_W - 56,
    minSize: 24,
  });
  placeFits.set(key, fitted);
  return fitted;
}

function drawCardHead(f: Frame, pulse: QuakePulse, index: number): void {
  f.roundedRect([0, 0, CARD_W, CARD_H], 14, {
    fill: 'rgba(9, 11, 17, 0.9)',
    stroke: 'rgba(245, 240, 230, 0.24)',
    lineWidth: 1,
    shadowColor: 'rgba(0, 0, 0, 0.55)',
    shadowBlur: 26,
    shadowOffsetY: 10,
  });
  f.text(String(index + 1).padStart(2, '0'), 28, 46, {
    font: MONO,
    size: 24,
    color: ACCENT,
    align: 'left',
    baseline: 'alphabetic',
    letterSpacing: 1,
  });
  f.text(`M ${pulse.row.mag.toFixed(1)}`, 72, 54, {
    font: DISPLAY,
    size: 58,
    color: PAPER,
    align: 'left',
    baseline: 'alphabetic',
  });
}

function drawCardFace(f: Frame, pulse: QuakePulse, index: number): void {
  const row = pulse.row;
  drawCardHead(f, pulse, index);
  const fitted = fittedPlace(f, row.place);
  f.text(fitted.text, 28, 92, {
    ...fitted.style,
    color: PAPER,
    align: 'left',
    baseline: 'alphabetic',
  });
  f.text(`${dateLabel(timeMs(row))} · ${Math.round(row.depthKm)} km deep`, 28, 126, {
    font: MONO,
    size: 24,
    color: CAPTION,
    align: 'left',
    baseline: 'alphabetic',
  });
}

function bakeCard(f: Frame, pulse: QuakePulse, index: number): OffscreenSurface | undefined {
  const surface = createOffscreenSurface(CARD_W + CARD_PAD * 2, CARD_H + CARD_PAD * 2);
  if (!surface) {
    return undefined;
  }
  const ctx = surface.ctx;
  ctx.clearRect(0, 0, CARD_W + CARD_PAD * 2, CARD_H + CARD_PAD * 2);
  ctx.translate(CARD_PAD, CARD_PAD);
  drawCardFace(f.child(ctx, f.camera, f.size), pulse, index);
  return surface;
}

function cardSurface(f: Frame, pulse: QuakePulse, index: number): OffscreenSurface | undefined {
  if (cardSurfaces[index] || cardFailed[index]) {
    return cardSurfaces[index];
  }
  const surface = bakeCard(f, pulse, index);
  if (surface) {
    cardSurfaces[index] = surface;
  } else {
    cardFailed[index] = true;
  }
  return surface;
}

function drawCallout(f: Frame, pulse: QuakePulse, index: number, offset: Vec2): void {
  const enter = f.tween(cues.top + index * CARD_STAGGER, CARD_ENTER, easeOutCubic);
  const alpha = enter * uiFade(f);
  if (alpha <= 0) {
    return;
  }
  const at: Vec2 = [pulse.at[0] - offset[0], pulse.at[1] - offset[1]];
  const box = calloutBox(at);
  box.y = Math.round(box.y + (1 - enter) * 12);
  const anchor = boxAnchor(at, box);
  const surface = cardSurface(f, pulse, index);
  f.withAlpha(alpha, () => {
    const ring = 26 + pulse.row.mag * 3 + Math.sin(f.time * 2.4 + index) * 2.5;
    f.circle(at, ring, { stroke: PAPER, lineWidth: 1.6, alpha: 0.85 });
    const beat = ((((f.time - cues.top) / BEAT_PERIOD) % 1) + 1) % 1;
    f.circle(at, 24 + beat * 88, { stroke: PAPER, lineWidth: 1.4, alpha: (1 - beat) ** 2 * 0.5 });
    f.line(at, anchor, { stroke: 'rgba(245, 240, 230, 0.55)', lineWidth: 1.4 });
    f.circle(at, 3.5, { fill: PAPER, alpha: 0.9 });
    if (surface) {
      f.ctx.drawImage(surface.canvas, box.x - CARD_PAD, box.y - CARD_PAD);
      return;
    }
    f.ctx.save();
    f.ctx.translate(box.x, box.y);
    drawCardFace(f, pulse, index);
    f.ctx.restore();
  });
}

function drawTopThree(f: Frame, layout: QuakeLayout): void {
  const offset = driftOffset(f);
  layout.top.forEach((pulse, index) => drawCallout(f, pulse, index, offset));
}

function drawEndCardStatic(f: Frame, layout: QuakeLayout): number {
  const cx = WIDTH / 2;
  f.rect([0, 0, WIDTH, HEIGHT], { fill: INK });
  f.rect([cx - 36, 388, 72, 5], { fill: ACCENT });
  kicker(f, 'USGS EARTHQUAKE CATALOGUE · M4.5+', { x: cx, y: 446, align: 'center', color: MUTED });
  const numberStyle = {
    font: DISPLAY,
    size: 150,
    color: PAPER,
    align: 'right' as const,
    baseline: 'alphabetic' as const,
  };
  const wordStyle = { ...numberStyle, align: 'left' as const };
  const numW = f.measureText(String(layout.pulses.length), numberStyle);
  const wordW = f.measureText(' earthquakes', wordStyle);
  const left = cx - (numW + wordW) / 2;
  f.text(' earthquakes', left + numW, 600, wordStyle);
  f.text('in thirty days, in the order they struck', cx, 672, {
    font: SANS,
    size: 36,
    color: CAPTION,
    align: 'center',
    baseline: 'alphabetic',
  });
  f.text(`${dateLabel(layout.firstTime)} — ${dateLabel(layout.lastTime)}`, cx, 742, {
    font: MONO,
    size: 28,
    weight: 500,
    color: CAPTION,
    align: 'center',
    baseline: 'alphabetic',
    letterSpacing: 2,
  });
  return left + numW;
}

function ensureEndCard(f: Frame, layout: QuakeLayout): boolean {
  if (endCardReady && endCard) {
    return true;
  }
  if (endCardFailed) {
    return false;
  }
  if (!endCard) {
    endCard = createOffscreenSurface(WIDTH, HEIGHT);
  }
  if (!endCard) {
    endCardFailed = true;
    return false;
  }
  const ctx = endCard.ctx;
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  ctx.globalAlpha = 1;
  ctx.globalCompositeOperation = 'source-over';
  endNumberRight = drawEndCardStatic(f.child(ctx, f.camera, f.size), layout);
  endCardReady = true;
  return true;
}

function drawEndCard(f: Frame, layout: QuakeLayout): void {
  syncLayout(layout);
  const start = cues.outro;
  const fadeIn = f.tween(start, 0.5, easeOutCubic);
  if (fadeIn <= 0) {
    return;
  }
  const roll = easeOutCubic(clamp01((f.time - start) / ROLL_TIME));
  const seen = Math.round(layout.pulses.length * roll);
  const alpha = fadeIn * END_VEIL;
  if (ensureEndCard(f, layout)) {
    blitAlpha(f, endCard!, { x: 0, y: 0, width: WIDTH, height: HEIGHT }, alpha);
  } else {
    f.withAlpha(alpha, () => {
      endNumberRight = drawEndCardStatic(f, layout);
    });
  }
  f.withAlpha(alpha, () => {
    f.text(String(seen), endNumberRight, 600, {
      font: DISPLAY,
      size: 150,
      color: PAPER,
      align: 'right',
      baseline: 'alphabetic',
    });
  });
  const fadeOut = f.tween(start + END_FADE_AT, END_FADE_TIME, easeInCubic);
  if (fadeOut > 0) {
    f.rect([0, 0, WIDTH, HEIGHT], { fill: '#000000', alpha: fadeOut });
  }
}

function plateTheme() {
  return demoTheme({
    background: INK,
    foreground: PAPER,
    muted: MUTED,
    accent: ACCENT,
    water: INK,
    land: LAND,
    border: BORDERS,
    grid: GRID,
    plate: demoKit.palette.ink,
    plateBorder: 'rgba(245, 240, 230, 0.22)',
    fontSans: DISPLAY,
    fontMono: MONO,
    fontSize: { title: 100, heading: 60, body: 34, label: 26 },
  });
}

export default defineScene({
  name: 'quake-pulse',
  data: {
    quakes,
    world: datasets(import.meta.url).worldMap({ resolution: '50m' }),
  },
  build: ({ quakes: rows, world }) => {
    const layout = quakeLayout(rows);
    return video({
      name: 'quake-pulse',
      width: WIDTH,
      height: HEIGHT,
      markers: cues,
      duration: END,
      theme: plateTheme(),
      look: filmLook({ mtfSoftness: 0, logContrast: 1 }),
      camera: [[cues.intro, WORLD_CAMERA]],
      render: [
        (f) => {
          if (isAttributed(world)) {
            f.credit(world);
          }
          f.credit(rows);
        },
        (f) => drawPlate(f, layout, world),
        (f) => drawQuakes(f, layout, !plateReady),
        (f) => drawChrome(f, layout),
        (f) => drawCounter(f, layout),
        ['top', (f) => drawTopThree(f, layout)],
        ['outro', (f) => drawEndCard(f, layout)],
      ],
      attribution: {
        position: 'bottom-left',
        margin: MARGIN,
        fontSize: 24,
        color: MUTED,
        outlineWidth: 0,
        showLicence: false,
      },
    });
  },
});
