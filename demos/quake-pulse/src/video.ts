/** @layout Demo: quake-pulse — 30 days of USGS earthquakes as glowing shockwaves on ink */

import { datasets, type EarthquakeRow } from '@video/data';
import {
  cameraForBounds,
  clamp01,
  createOffscreenSurface,
  darkMapPalette,
  defineScene,
  demoKit,
  demoTheme,
  fitText,
  type Frame,
  mixColor,
  type OffscreenSurface,
  timeline,
  type Vec2,
  video,
  worldLayer,
  type WorldMapData,
} from '@video/renderer';

import { quakes } from './data/quakes.ts';

const cues = timeline({
  intro: 0,
  quakes: 1.6,
  sweep: ['quakes', 10],
  top: ['sweep', 1.2],
  outro: ['top', 3.6],
});

const END = cues.end(1.8);
const WIDTH = 1920;
const HEIGHT = 1080;
const MARGIN = 72;
const RING_LIFE = 1.8;
const RING_DELAY = 0.3;
const MONTHS = ['JAN', 'FEB', 'MAR', 'APR', 'MAY', 'JUN', 'JUL', 'AUG', 'SEP', 'OCT', 'NOV', 'DEC'];

const INK = '#07080b';
const MAP = darkMapPalette({ water: INK, land: '#14161c', coast: '#3b4759' });
const LAND = MAP.land;
const COAST = MAP.coast;
const BORDERS = 'rgba(245, 240, 230, 0.08)';
const GRID = 'rgba(245, 240, 230, 0.055)';
const PAPER = demoKit.palette.paper;
const MUTED = demoKit.palette.muted;
const ACCENT = demoKit.palette.accent;
const WHITE_HOT = '#fff4da';
const DISPLAY = demoKit.fonts.display;
const MONO = demoKit.fonts.mono;
const SANS = demoKit.fonts.sans;

const WORLD_VIEW = [-180, -58, 180, 78, 0.05] as const;
const PACIFIC_VIEW = [108, -36, 178, 54, 0.05] as const;

interface QuakePulse {
  row: EarthquakeRow;
  born: number;
  dot: number;
  reach: number;
  heat: number;
  color: string;
}

interface QuakeLayout {
  pulses: QuakePulse[];
  top: EarthquakeRow[];
  firstTime: number;
  lastTime: number;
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

function quakeLayout(rows: EarthquakeRow[]): QuakeLayout {
  const sorted = rows.slice().sort((a, b) => timeMs(a) - timeMs(b));
  const firstTime = sorted.length > 0 ? timeMs(sorted[0]!) : Date.now() - 30 * 86_400_000;
  const lastTime = sorted.length > 0 ? timeMs(sorted[sorted.length - 1]!) : Date.now();
  const span = Math.max(1, lastTime - firstTime);
  const sweep = cues.sweep - cues.quakes;
  const maxMag = Math.max(5, ...sorted.map((row) => row.mag));
  const pulses = sorted.map((row) => {
    const excess = Math.max(0, row.mag - 4.5);
    const heat = clamp01(excess / Math.max(0.5, maxMag - 4.5));
    return {
      row,
      born: cues.quakes + ((timeMs(row) - firstTime) / span) * sweep,
      dot: 1.8 + excess * 1.5,
      reach: 16 + excess * 15,
      heat,
      color: mixColor(ACCENT, WHITE_HOT, heat),
    };
  });
  return { pulses, top: topRows(rows), firstTime, lastTime };
}

function dateLabel(ms: number): string {
  const date = new Date(ms);
  const day = String(date.getUTCDate()).padStart(2, '0');
  return `${day} ${MONTHS[date.getUTCMonth()]} ${date.getUTCFullYear()}`;
}

function shortPlace(place: string): string {
  return place.replace(/^\d+ km [A-Z]+ of /, '');
}

function drawRing(f: Frame, at: Vec2, pulse: QuakePulse, age: number): void {
  if (age < 0 || age > RING_LIFE) {
    return;
  }
  const k = age / RING_LIFE;
  const radius = pulse.dot + (1 - (1 - k) ** 3) * pulse.reach;
  const alpha = (1 - k) ** 2 * 0.85 * Math.min(1, age / 0.08);
  f.circle(at, radius, {
    stroke: pulse.color,
    lineWidth: 1 + (1 - k) * 1.7,
    alpha,
    shadowColor: pulse.color,
    shadowBlur: 4 + pulse.heat * 14,
  });
}

interface DotSprite {
  surface: OffscreenSurface;
  size: number;
}

const dotSprites = new Map<string, DotSprite>();

function dotSprite(radius: number, blur: number, color: string): DotSprite | undefined {
  const key = `${radius}|${blur}|${color}`;
  const hit = dotSprites.get(key);
  if (hit) {
    return hit;
  }
  const pad = Math.ceil(blur * 2) + 2;
  const size = Math.ceil((radius + pad) * 2);
  const surface = createOffscreenSurface(size, size);
  if (!surface) {
    return undefined;
  }
  const sctx = surface.ctx;
  sctx.shadowColor = color;
  sctx.shadowBlur = blur;
  sctx.fillStyle = color;
  sctx.beginPath();
  sctx.arc(size / 2, size / 2, radius, 0, Math.PI * 2);
  sctx.fill();
  const sprite = { surface, size };
  if (dotSprites.size >= 1024) {
    const oldest = dotSprites.keys().next().value;
    if (oldest !== undefined) {
      dotSprites.delete(oldest);
    }
  }
  dotSprites.set(key, sprite);
  return sprite;
}

function drawDot(f: Frame, at: Vec2, pulse: QuakePulse, appear: number): void {
  const blur = 4 + pulse.heat * 12;
  const sprite = appear >= 1 ? dotSprite(pulse.dot, blur, pulse.color) : undefined;
  if (!sprite) {
    f.circle(at, pulse.dot * (0.6 + 0.4 * appear), {
      fill: pulse.color,
      alpha: 0.95 * appear,
      shadowColor: pulse.color,
      shadowBlur: blur,
    });
    return;
  }
  const { ctx } = f;
  ctx.save();
  ctx.globalAlpha *= 0.95;
  ctx.drawImage(sprite.surface.canvas, at[0] - sprite.size / 2, at[1] - sprite.size / 2);
  ctx.restore();
}

const WORLD_CAMERA = cameraForBounds(
  { west: -180, south: -58, east: 180, north: 78 },
  { width: WIDTH, height: HEIGHT },
  0.05,
);

let settledSurface: OffscreenSurface | undefined;
let settledReady = false;
let counterReady = false;
let endCardReady = false;
let cacheLayout: QuakeLayout | undefined;

function syncLayout(layout: QuakeLayout): void {
  if (cacheLayout === layout) {
    return;
  }
  cacheLayout = layout;
  settledReady = false;
  counterReady = false;
  endCardReady = false;
}

function cameraMatches(f: Frame): boolean {
  const { x, y, zoom, rotation } = f.camera;
  return (
    Math.abs(x - WORLD_CAMERA.x) < 1e-6 &&
    Math.abs(y - WORLD_CAMERA.y) < 1e-6 &&
    Math.abs(zoom - WORLD_CAMERA.zoom) < 1e-6 &&
    rotation === WORLD_CAMERA.rotation
  );
}

function ensureSettledLayer(f: Frame, layout: QuakeLayout): void {
  syncLayout(layout);
  if (settledReady) {
    return;
  }
  if (!settledSurface) {
    settledSurface = createOffscreenSurface(WIDTH, HEIGHT);
  }
  if (!settledSurface) {
    return;
  }
  settledSurface.ctx.clearRect(0, 0, WIDTH, HEIGHT);
  const layer = f.child(settledSurface.ctx, WORLD_CAMERA, f.size);
  for (const pulse of layout.pulses) {
    drawDot(layer, layer.screen([pulse.row.lon, pulse.row.lat]), pulse, 1);
  }
  settledSurface.ctx.getImageData(0, 0, 1, 1);
  settledReady = true;
}

function settledLayer(f: Frame, layout: QuakeLayout): OffscreenSurface | undefined {
  ensureSettledLayer(f, layout);
  if (!settledReady || !cameraMatches(f)) {
    return undefined;
  }
  const last = layout.pulses[layout.pulses.length - 1];
  if (last && f.time < last.born + 0.2) {
    return undefined;
  }
  return settledSurface;
}

function drawLivePulse(f: Frame, pulse: QuakePulse): void {
  const age = f.time - pulse.born;
  if (age < 0) {
    return;
  }
  const at = f.screen([pulse.row.lon, pulse.row.lat]);
  drawDot(f, at, pulse, Math.min(1, age / 0.2));
  drawRing(f, at, pulse, age);
  drawRing(f, at, pulse, age - RING_DELAY);
}

function drawQuakes(f: Frame, layout: QuakeLayout): void {
  const layer = settledLayer(f, layout);
  if (layer) {
    f.ctx.drawImage(layer.canvas, 0, 0);
    for (const pulse of layout.pulses) {
      const age = f.time - pulse.born;
      if (age < 0 || age > RING_LIFE + RING_DELAY) {
        continue;
      }
      const at = f.screen([pulse.row.lon, pulse.row.lat]);
      drawRing(f, at, pulse, age);
      drawRing(f, at, pulse, age - RING_DELAY);
    }
    return;
  }
  for (const pulse of layout.pulses) {
    drawLivePulse(f, pulse);
  }
}

function sweepDate(layout: QuakeLayout, now: number): string {
  const k = Math.max(0, Math.min(1, (now - cues.quakes) / (cues.sweep - cues.quakes)));
  return dateLabel(layout.firstTime + k * (layout.lastTime - layout.firstTime));
}

interface KickerOptions {
  x: number;
  y: number;
  align?: CanvasTextAlign;
}

function kicker(f: Frame, text: string, at: KickerOptions): void {
  f.text(text, at.x, at.y, {
    font: MONO,
    size: 28,
    weight: 500,
    color: MUTED,
    align: at.align ?? 'left',
    baseline: 'alphabetic',
    letterSpacing: 3,
    outline: 5,
  });
}

function drawKicker(f: Frame): void {
  kicker(f, 'USGS EARTHQUAKE CATALOGUE · M4.5+', { x: MARGIN, y: 104 });
  kicker(f, 'THIRTY DAYS · 2026', { x: WIDTH - MARGIN, y: 104, align: 'right' });
}

function drawTitle(f: Frame): void {
  f.text('Thirty days of earthquakes', MARGIN - 4, 204, {
    font: DISPLAY,
    size: 100,
    color: PAPER,
    align: 'left',
    baseline: 'alphabetic',
    outline: 10,
  });
  f.text('Every quake of magnitude 4.5 or greater, in the order it struck', MARGIN, 250, {
    font: SANS,
    size: 27,
    color: MUTED,
    align: 'left',
    baseline: 'alphabetic',
    outline: 6,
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

function counterDates(f: Frame, layout: QuakeLayout): string {
  if (f.time >= cues.sweep) {
    return `${dateLabel(layout.firstTime)} — ${dateLabel(layout.lastTime)}`;
  }
  return sweepDate(layout, f.time);
}

function drawCounterContent(f: Frame, layout: QuakeLayout, seen: number, punch: number): void {
  const x = WIDTH - MARGIN;
  f.rect([x - 76, 680, 76, 5], { fill: ACCENT });
  kicker(f, 'EARTHQUAKES RECORDED · M4.5+', { x, y: 732, align: 'right' });
  f.text(String(seen), x + 4, 952, {
    font: DISPLAY,
    size: 220 + punch * 26,
    color: PAPER,
    align: 'right',
    baseline: 'alphabetic',
    outline: 12,
  });
  f.text(counterDates(f, layout), x, 1000, {
    font: MONO,
    size: 28,
    weight: 500,
    color: MUTED,
    align: 'right',
    baseline: 'alphabetic',
    letterSpacing: 2,
    outline: 5,
  });
}

const COUNTER_REGION = { x: WIDTH - 820, y: 660, width: 820, height: 380 };
let counterSurface: OffscreenSurface | undefined;

function drawCachedCounter(f: Frame, layout: QuakeLayout, seen: number): boolean {
  if (!counterSurface) {
    counterSurface = createOffscreenSurface(COUNTER_REGION.width, COUNTER_REGION.height);
  }
  if (!counterSurface) {
    return false;
  }
  if (!counterReady) {
    const sctx = counterSurface.ctx;
    sctx.setTransform(1, 0, 0, 1, 0, 0);
    sctx.clearRect(0, 0, COUNTER_REGION.width, COUNTER_REGION.height);
    sctx.setTransform(1, 0, 0, 1, -COUNTER_REGION.x, -COUNTER_REGION.y);
    drawCounterContent(f.child(sctx, f.camera, f.size), layout, seen, 0);
    sctx.setTransform(1, 0, 0, 1, 0, 0);
    counterReady = true;
  }
  f.ctx.drawImage(counterSurface.canvas, COUNTER_REGION.x, COUNTER_REGION.y);
  return true;
}

function drawCounter(f: Frame, layout: QuakeLayout): void {
  syncLayout(layout);
  const seen = layout.pulses.filter((pulse) => pulse.born <= f.time).length;
  const punch = recentPunch(f, layout.pulses);
  if (f.time >= cues.sweep && punch === 0 && drawCachedCounter(f, layout, seen)) {
    return;
  }
  drawCounterContent(f, layout, seen, punch);
}

function legendRadius(mag: number): number {
  return 1.8 + Math.max(0, mag - 4.5) * 1.5;
}

function drawLegend(f: Frame): void {
  const style = { font: MONO, size: 28, letterSpacing: 1, color: MUTED, align: 'left' as const };
  const values = [5, 6, 7];
  const widths = values.map(
    (mag) => legendRadius(mag) * 2 + 12 + f.measureText(String(mag), style) + 30,
  );
  const total = widths.reduce((sum, width) => sum + width, 0) - 30;
  const x0 = WIDTH - MARGIN - total;
  kicker(f, 'MAGNITUDE', { x: x0 - 20, y: 160, align: 'right' });
  let x = x0;
  values.forEach((mag, index) => {
    const radius = legendRadius(mag);
    const heat = clamp01((mag - 4.5) / 2.6);
    f.circle([x + radius, 152], radius, {
      fill: mixColor(ACCENT, WHITE_HOT, heat),
      shadowColor: mixColor(ACCENT, WHITE_HOT, heat),
      shadowBlur: 8,
    });
    f.text(String(mag), x + radius * 2 + 12, 160, { ...style, baseline: 'alphabetic', outline: 5 });
    x += widths[index]!;
  });
}

const TOP_REGION = { width: WIDTH, height: 300 };
let topChrome: OffscreenSurface | undefined;

function drawTopChrome(f: Frame): void {
  if (!topChrome) {
    topChrome = createOffscreenSurface(TOP_REGION.width, TOP_REGION.height);
    if (topChrome) {
      const layer = f.child(topChrome.ctx, f.camera, f.size);
      drawKicker(layer);
      drawTitle(layer);
      drawLegend(layer);
    }
  }
  if (topChrome) {
    f.ctx.drawImage(topChrome.canvas, 0, 0);
    return;
  }
  drawKicker(f);
  drawTitle(f);
  drawLegend(f);
}

interface CalloutBox {
  x: number;
  y: number;
  width: number;
  height: number;
}

function calloutBox(at: Vec2): CalloutBox {
  const width = 390;
  const height = 140;
  const right = at[0] > WIDTH / 2;
  const rawX = right ? at[0] - width - 100 : at[0] + 100;
  const rawY = at[1] - height - 60;
  return {
    x: Math.max(MARGIN, Math.min(WIDTH - MARGIN - width, rawX)),
    y: Math.max(290, Math.min(HEIGHT - 300 - height, rawY)),
    width,
    height,
  };
}

function boxAnchor(at: Vec2, box: CalloutBox): Vec2 {
  return [
    Math.max(box.x, Math.min(box.x + box.width, at[0])),
    Math.max(box.y, Math.min(box.y + box.height, at[1])),
  ];
}

const placeFits = new Map<string, ReturnType<typeof fitText>>();

function fittedPlace(f: Frame, place: string): ReturnType<typeof fitText> {
  const key = shortPlace(place);
  const cached = placeFits.get(key);
  if (cached !== undefined) {
    return cached;
  }
  const fitted = fitText(f, key, { style: { font: SANS, size: 28 }, maxWidth: 340 });
  placeFits.set(key, fitted);
  return fitted;
}

function calloutText(f: Frame, row: EarthquakeRow, index: number, box: CalloutBox): void {
  f.text(String(index + 1).padStart(2, '0'), box.x + 26, box.y + 46, {
    font: MONO,
    size: 24,
    color: ACCENT,
    letterSpacing: 1,
    align: 'left',
    baseline: 'alphabetic',
  });
  f.text(`M ${row.mag.toFixed(1)}`, box.x + 68, box.y + 52, {
    font: DISPLAY,
    size: 56,
    color: PAPER,
    align: 'left',
    baseline: 'alphabetic',
  });
  const fitted = fittedPlace(f, row.place);
  f.text(fitted.text, box.x + 26, box.y + 88, {
    ...fitted.style,
    color: PAPER,
    align: 'left',
    baseline: 'alphabetic',
  });
  f.text(
    `${dateLabel(timeMs(row))} · ${Math.round(row.depthKm)} km deep`,
    box.x + 26,
    box.y + 122,
    {
      font: MONO,
      size: 24,
      color: MUTED,
      align: 'left',
      baseline: 'alphabetic',
    },
  );
}

function drawCallout(f: Frame, row: EarthquakeRow, index: number): void {
  const alpha = f.tween(cues.top + index * 0.35, 0.55);
  if (alpha <= 0) {
    return;
  }
  const at = f.screen([row.lon, row.lat]);
  const box = calloutBox(at);
  const anchor = boxAnchor(at, box);
  f.withAlpha(alpha, () => {
    const ring = 26 + row.mag * 3 + Math.sin(f.time * 2.4 + index) * 2.5;
    f.circle(at, ring, { stroke: PAPER, lineWidth: 1.6, alpha: 0.85 });
    f.line(at, anchor, { stroke: 'rgba(245, 240, 230, 0.55)', lineWidth: 1.4 });
    f.plate(
      [box.x, box.y, box.width, box.height],
      {
        radius: 14,
        tint: demoKit.palette.ink,
        tintAlpha: 0.74,
        border: 'rgba(245, 240, 230, 0.24)',
      },
      () => calloutText(f, row, index, box),
    );
  });
}

function drawTopThree(f: Frame, layout: QuakeLayout): void {
  layout.top.forEach((row, index) => drawCallout(f, row, index));
}

function drawVignette(f: Frame): void {
  f.gradient({
    type: 'radial',
    center: [WIDTH / 2, HEIGHT / 2],
    radius: 1150,
    stops: [
      [0, 'rgba(7, 8, 11, 0)'],
      [0.72, 'rgba(7, 8, 11, 0.18)'],
      [1, 'rgba(7, 8, 11, 0.72)'],
    ],
  });
}

const END_REGION = { x: WIDTH / 2 - 620, y: 360, width: 1240, height: 420 };
let endCardSurface: OffscreenSurface | undefined;

function drawEndCardContent(f: Frame, layout: QuakeLayout): void {
  const cx = WIDTH / 2;
  f.rect([cx - 36, 388, 72, 5], { fill: ACCENT });
  kicker(f, 'USGS EARTHQUAKE CATALOGUE · M4.5+', { x: cx, y: 446, align: 'center' });
  f.text(`${layout.pulses.length} earthquakes`, cx, 600, {
    font: DISPLAY,
    size: 150,
    color: PAPER,
    align: 'center',
    baseline: 'alphabetic',
  });
  f.text('in thirty days, in the order they struck', cx, 672, {
    font: SANS,
    size: 34,
    color: MUTED,
    align: 'center',
    baseline: 'alphabetic',
  });
  f.text(`${dateLabel(layout.firstTime)} — ${dateLabel(layout.lastTime)}`, cx, 742, {
    font: MONO,
    size: 28,
    weight: 500,
    color: MUTED,
    align: 'center',
    baseline: 'alphabetic',
    letterSpacing: 2,
  });
}

function drawEndCard(f: Frame, layout: QuakeLayout): void {
  syncLayout(layout);
  const t = f.tween(cues.outro, 0.9);
  if (t <= 0) {
    return;
  }
  f.rect([0, 0, WIDTH, HEIGHT], { fill: INK, alpha: t * 0.95 });
  if (!endCardSurface) {
    endCardSurface = createOffscreenSurface(END_REGION.width, END_REGION.height);
  }
  if (!endCardSurface) {
    f.withAlpha(t, () => drawEndCardContent(f, layout));
    return;
  }
  if (!endCardReady) {
    const sctx = endCardSurface.ctx;
    sctx.setTransform(1, 0, 0, 1, 0, 0);
    sctx.clearRect(0, 0, END_REGION.width, END_REGION.height);
    sctx.setTransform(1, 0, 0, 1, -END_REGION.x, -END_REGION.y);
    drawEndCardContent(f.child(sctx, f.camera, f.size), layout);
    sctx.setTransform(1, 0, 0, 1, 0, 0);
    endCardReady = true;
  }
  f.ctx.save();
  f.ctx.globalAlpha *= t;
  f.ctx.drawImage(endCardSurface.canvas, END_REGION.x, END_REGION.y);
  f.ctx.restore();
}

function mapLayer(world: WorldMapData): (f: Frame) => void {
  return worldLayer(world, {
    grid: { step: 30, stroke: GRID, lineWidth: 1, alpha: 1, labels: false },
    land: { fill: LAND, stroke: COAST, lineWidth: 1.2 },
    borders: { stroke: BORDERS, lineWidth: 0.8 },
  });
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
      camera: [
        [0, [-184, -58, 184, 80, 0.05]],
        ['quakes', WORLD_VIEW],
        ['sweep', PACIFIC_VIEW],
        ['top', WORLD_VIEW],
      ],
      render: [
        (f) => f.clear(f.theme.water),
        mapLayer(world),
        drawVignette,
        (f) => f.credit(rows),
        ['quakes', (f) => drawQuakes(f, layout)],
        drawTopChrome,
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
