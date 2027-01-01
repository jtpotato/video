/** @layout Demo: map-styles — one Melbourne street crossfading through all five mapStylePresets */
import {
  basemapLayer,
  type Camera,
  clamp01,
  contrastRatio,
  createOffscreenSurface,
  createTheme,
  defineScene,
  easeOutBack,
  easeOutCubic,
  filmLook,
  type Frame,
  type LonLat,
  lonLatToWorld,
  type MapStylePresetName,
  mapStylePresets,
  mixColor,
  mixTheme,
  type OffscreenSurface,
  type OsmLayer,
  printDesign,
  relativeLuminance,
  smoothstep,
  type Theme,
  timeline,
  video,
} from '@video/renderer';

import { basemap, type BasemapData } from './data/basemap.ts';

const STAGE = 3.6;
const FADE = 0.62;
const CHAPTER_IN = 0.24;
const SWATCH_FADE = 0.3;
const CARD_ALPHA = 0.94;
const CARD_INK = 9;
const CARD_MUTED = 7.5;
const CARD_RADIUS = 18;
const CARD_BLEED = '#ffffff';
const MAP_LENS = { focal: 12, sensorHeight: 24, stop: 4 };
const STREET_REF_ZOOM = 24000;
const PIN_REF_ZOOM = 24000;
const HUD_REF_ZOOM = 33200;
const PIN_HEIGHT = 118;
const CARD_COUNTER_SIZE = 34;
const CARD_TITLE_SIZE = 176;
const CARD_TAGLINE_SIZE = 42;
const CARD_HEIGHT = 334;
const CARD_LEFT = 64;
const CARD_BOTTOM = 1030;
const PALETTE_SIZE = 34;
const PALETTE_RIGHT = 1850;
const PALETTE_BOTTOM = 1040;

const cues = timeline({
  print: 0,
  midnight: STAGE,
  blueprint: STAGE * 2,
  terracotta: STAGE * 3,
  neon: STAGE * 4,
  outro: STAGE * 5,
});

interface LookEntry {
  name: MapStylePresetName;
  tagline: string;
}

const LOOKS: LookEntry[] = [
  { name: 'print', tagline: 'Warm paper, ink linework' },
  { name: 'midnight', tagline: 'Deep navy for night sequences' },
  { name: 'blueprint', tagline: 'White linework on cyanotype' },
  { name: 'terracotta', tagline: 'Sun-baked southern light' },
  { name: 'neon', tagline: 'Arcade glow after dark' },
];

const PALETTES = LOOKS.map((look) => createTheme(mapStylePresets[look.name]));
const BASE_LAYERS: OsmLayer[] = ['green', 'water', 'road_major', 'road_minor', 'road_path', 'rail'];

const STREET: LonLat[] = [
  [144.9565, -37.81845],
  [144.95734, -37.81819],
  [144.959, -37.81761],
  [144.96045, -37.81719],
  [144.96164, -37.81684],
  [144.96337, -37.81634],
];
const PIN: LonLat = [144.9599, -37.81735];

const INK = '#0b0b0e';
const PAPER = '#f5f0e6';
const ACCENT = '#ffb703';
const DISPLAY = '"Instrument Serif", "Noto Sans", serif';
const MONO = '"Noto Sans Mono", monospace';
const SANS = '"Noto Sans", "Noto Sans KR", sans-serif';

function focus(center: LonLat, zoom: number): Partial<Camera> {
  const [x, y] = lonLatToWorld(center);
  return { x, y, zoom, rotation: 0 };
}

function readable(color: string, background: string, ratio: number): string {
  if (contrastRatio(color, background) >= ratio) {
    return color;
  }
  const dark = contrastRatio('#000000', background) >= contrastRatio('#ffffff', background);
  const pole = dark ? '#000000' : '#ffffff';
  let low = 0;
  let high = 1;
  for (let step = 0; step < 18; step += 1) {
    const mid = (low + high) / 2;
    if (contrastRatio(mixColor(color, pole, mid), background) >= ratio) {
      high = mid;
    } else {
      low = mid;
    }
  }
  return mixColor(color, pole, high);
}

function fade(color: string, alpha: number): string {
  const hex = /^#([0-9a-f]{3}|[0-9a-f]{6})$/i.exec(color.trim());
  if (hex) {
    const raw = hex[1]!.length === 3 ? [...hex[1]!].map((c) => c + c).join('') : hex[1]!;
    const [r, g, b] = [0, 2, 4].map((i) => Number.parseInt(raw.slice(i, i + 2), 16));
    return `rgba(${r}, ${g}, ${b}, ${alpha})`;
  }
  const rgb = /^rgba?\(([^)]+)\)$/i.exec(color);
  if (rgb) {
    const [r, g, b] = rgb[1]!.split(',').map((part) => part.trim());
    return `rgba(${r}, ${g}, ${b}, ${alpha})`;
  }
  return color;
}

interface CardPalette {
  tint: string;
  ink: string;
  muted: string;
  border: string;
}

function worstBackdrop(tint: string): string {
  return mixColor(tint, CARD_BLEED, 1 - CARD_ALPHA);
}

function cardPalette(theme: Theme): CardPalette {
  const light = relativeLuminance(theme.background) > 0.45;
  const tint = light ? theme.foreground : theme.plate;
  const bleed = worstBackdrop(tint);
  const primary = light ? theme.background : theme.foreground;
  const secondary = light ? mixColor(theme.background, theme.muted, 0.35) : theme.muted;
  const ink = readable(primary, bleed, CARD_INK);
  const muted = readable(secondary, bleed, CARD_MUTED);
  return { tint, ink, muted, border: fade(ink, 0.22) };
}

const CARD_PALETTES = PALETTES.map(cardPalette);

function blendCardPalette(a: CardPalette, b: CardPalette, blend: number): CardPalette {
  const tint = mixColor(a.tint, b.tint, blend);
  const bleed = worstBackdrop(tint);
  const ink = readable(mixColor(a.ink, b.ink, blend), bleed, CARD_INK);
  const muted = readable(mixColor(a.muted, b.muted, blend), bleed, CARD_MUTED);
  return { tint, ink, muted, border: fade(ink, 0.22) };
}

function cardForLook(look: Look): CardPalette {
  const current = CARD_PALETTES[look.index]!;
  if (look.blend <= 0) {
    return current;
  }
  const next = CARD_PALETTES[Math.min(look.index + 1, LOOKS.length - 1)]!;
  return blendCardPalette(current, next, look.blend);
}

function plateOpacity(alpha: number): number {
  return clamp01(alpha / 0.85);
}

function drawCard(
  f: Frame,
  rect: [number, number, number, number],
  card: CardPalette,
  style: { alpha: number; scale?: number },
): void {
  const scale = style.scale ?? 1;
  f.roundedRect(rect, CARD_RADIUS * scale, {
    fill: card.tint,
    stroke: card.border,
    lineWidth: 1.5 * scale,
    alpha: style.alpha * CARD_ALPHA,
  });
}

interface Look {
  theme: Theme;
  index: number;
  local: number;
  blend: number;
}

const mixedThemes = new Map<string, Theme>();

function lookTheme(index: number, next: number, blend: number): Theme {
  if (blend <= 0 || index === next) {
    return PALETTES[index]!;
  }
  if (blend >= 1) {
    return PALETTES[next]!;
  }
  const key = `${index}|${next}|${Math.round(blend * 1024)}`;
  const cached = mixedThemes.get(key);
  if (cached) {
    return cached;
  }
  const theme = mixTheme(
    mapStylePresets[LOOKS[index]!.name],
    mapStylePresets[LOOKS[next]!.name],
    blend,
  );
  mixedThemes.set(key, theme);
  if (mixedThemes.size > 64) {
    const oldest = mixedThemes.keys().next().value;
    if (oldest !== undefined) {
      mixedThemes.delete(oldest);
    }
  }
  return theme;
}

function lookAt(time: number): Look {
  const raw = Math.max(0, (time - cues.print) / STAGE);
  const index = Math.min(Math.floor(raw), LOOKS.length - 1);
  const local = time - cues.print - index * STAGE;
  const next = Math.min(index + 1, LOOKS.length - 1);
  const blend = smoothstep(clamp01((local - (STAGE - FADE)) / FADE));
  return {
    theme: lookTheme(index, next, blend),
    index,
    local,
    blend,
  };
}

function pinLabelOptions(card: CardPalette) {
  return {
    primaryStyle: {
      fontSize: 44,
      weight: 700,
      fontFamily: SANS,
      color: card.ink,
      strokeColor: card.tint,
      strokeWidth: 4,
    },
    secondaryStyle: {
      fontSize: 28,
      weight: 500,
      fontFamily: SANS,
      color: card.muted,
      letterSpacing: 2.6,
      strokeColor: card.tint,
      strokeWidth: 3,
    },
    gap: 6,
    paddingX: 26,
    paddingY: 16,
    plate: {
      blur: 16,
      tint: card.tint,
      tintAlpha: CARD_ALPHA,
      border: card.border,
      shadowColor: 'rgba(28, 36, 48, 0.18)',
    },
  };
}

const STREET_LABEL_SIZE = 26;
const STREET_LABEL_CARD_PAD = 12;
const STREET_EDGE_FADE = 140;

interface CrossStreet {
  text: string;
  at: LonLat;
  offset: number;
}

const CROSS_STREETS: CrossStreet[] = [
  { text: 'King Street', at: [144.95668, -37.81842], offset: 178 },
  { text: 'William Street', at: [144.95909, -37.81759], offset: -238 },
  { text: 'Queen Street', at: [144.96157, -37.81686], offset: 212 },
];

const STREET_NAMES: [number, number][] = [
  [144.9592, -46],
  [144.9624, 24],
];

function pointAlongStreet(lon: number): LonLat {
  for (let i = 0; i < STREET.length - 1; i += 1) {
    const a = STREET[i]!;
    const b = STREET[i + 1]!;
    if (lon <= b[0] || i === STREET.length - 2) {
      const t = clamp01((lon - a[0]) / (b[0] - a[0]));
      return [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t];
    }
  }
  return STREET[STREET.length - 1]!;
}

interface WorldLabelAnchor {
  text: string;
  world: [number, number];
  angle: number;
}

const STREET_START = lonLatToWorld(STREET[0]!);
const STREET_END = lonLatToWorld(STREET[STREET.length - 1]!);
const STREET_ANGLE = Math.atan2(STREET_END[1] - STREET_START[1], STREET_END[0] - STREET_START[0]);
const STREET_NORMAL: [number, number] = [-Math.sin(STREET_ANGLE), Math.cos(STREET_ANGLE)];
const CROSS_ANGLE = STREET_ANGLE + Math.PI / 2;
const CROSS_NORMAL: [number, number] = [-Math.sin(CROSS_ANGLE), Math.cos(CROSS_ANGLE)];

function offsetWorld(point: LonLat, normal: [number, number], offset: number): [number, number] {
  const world = lonLatToWorld(point);
  return [
    world[0] + (normal[0] * offset) / STREET_REF_ZOOM,
    world[1] + (normal[1] * offset) / STREET_REF_ZOOM,
  ];
}

const STREET_LABELS: WorldLabelAnchor[] = [
  ...STREET_NAMES.map(([lon, offset]) => ({
    text: 'Collins Street',
    world: offsetWorld(pointAlongStreet(lon), STREET_NORMAL, offset),
    angle: STREET_ANGLE,
  })),
  ...CROSS_STREETS.map((cross) => ({
    text: cross.text,
    world: offsetWorld(cross.at, CROSS_NORMAL, cross.offset),
    angle: CROSS_ANGLE,
  })),
];

function lightDetailWeight(look: Look): number {
  const weightFor = (i: number) => (i === 0 || i === 3 ? 1 : 0);
  const next = Math.min(look.index + 1, LOOKS.length - 1);
  if (look.blend <= 0 || look.index >= LOOKS.length - 1) {
    return weightFor(look.index);
  }
  return weightFor(look.index) * (1 - look.blend) + weightFor(next) * look.blend;
}

interface StreetLabelStyle {
  font: string;
  size: number;
  weight: number;
  letterSpacing: number;
  color: string;
  strokeColor: string;
  strokeWidth: number;
  align: 'center';
  baseline: 'middle';
}

function streetLabelStyle(card: CardPalette, factor: number): StreetLabelStyle {
  return {
    font: SANS,
    size: STREET_LABEL_SIZE * factor,
    weight: 600,
    letterSpacing: 1.6 * factor,
    color: card.ink,
    strokeColor: card.tint,
    strokeWidth: 3 * factor,
    align: 'center',
    baseline: 'middle',
  };
}

function rotatedExtents(width: number, height: number, angle: number): [number, number] {
  const cos = Math.abs(Math.cos(angle));
  const sin = Math.abs(Math.sin(angle));
  return [cos * (width / 2) + sin * (height / 2), sin * (width / 2) + cos * (height / 2)];
}

interface StreetPaint {
  style: StreetLabelStyle;
  card: CardPalette;
  factor: number;
}

function streetEdgeAlpha(f: Frame, at: [number, number], ex: number, ey: number): number {
  const margin = Math.min(at[0] - ex, f.width - at[0] - ex, at[1] - ey, f.height - at[1] - ey);
  return clamp01(margin / STREET_EDGE_FADE);
}

function drawStreetLabel(
  f: Frame,
  label: WorldLabelAnchor,
  paint: StreetPaint,
  alpha: number,
): void {
  const { style, card, factor } = paint;
  const at = f.worldToScreen(label.world);
  const width = f.measureText(label.text, style) + STREET_LABEL_CARD_PAD * 2 * factor;
  const height = (STREET_LABEL_SIZE + 16) * factor;
  const [ex, ey] = rotatedExtents(width, height, label.angle);
  const edge = streetEdgeAlpha(f, at, ex, ey);
  if (edge <= 0.001) {
    return;
  }
  const [x, y] = at;
  f.withAlpha(alpha * edge, () => {
    f.withTransform({ rotate: label.angle, origin: [x, y] }, () => {
      drawCard(f, [x - width / 2, y - height / 2, width, height], card, {
        alpha: 1,
        scale: factor,
      });
      f.text(label.text, x, y, style);
    });
  });
}

function drawStreetNames(f: Frame, look: Look, pop: number): void {
  const alpha = lightDetailWeight(look) * pop * 0.78;
  if (alpha <= 0.001) {
    return;
  }
  const card = cardForLook(look);
  const factor = f.mapLabelScale(0, STREET_REF_ZOOM);
  const paint: StreetPaint = { style: streetLabelStyle(card, factor), card, factor };
  for (const label of STREET_LABELS) {
    drawStreetLabel(f, label, paint, alpha);
  }
}

function drawPin(f: Frame, look: Look): void {
  const drop = 0.86 + 0.14 * easeOutBack(clamp01(look.local / 0.65));
  const card = cardForLook(look);
  f.pin(PIN, {
    location: PIN,
    size: PIN_HEIGHT * drop,
    mode: 'world',
    referenceZoom: PIN_REF_ZOOM,
    color: look.theme.accent,
    ring: look.theme.background,
    ringWidth: 5,
    pulse: (look.local % 1.7) / 1.7,
    shadow: { color: 'rgba(0, 0, 0, 0.35)', blur: 18, offsetY: 7 },
    label: { primary: 'Collins Street', secondary: 'Melbourne CBD' },
    labelOptions: pinLabelOptions(card),
  });
}

const SHADOW_OFFSET = 6;
const SHADOW_ALPHA = 0.1;
const SHADOW_SCALE = 33200;

type WorldRing = [number, number][];

interface ShadowMask {
  surface: OffscreenSurface;
  minX: number;
  minY: number;
  worldWidth: number;
  worldHeight: number;
  scale: number;
}

let buildingRingCache: { map: BasemapData; rings: WorldRing[] } | undefined;
let shadowMaskCache: { map: BasemapData; mask: ShadowMask | undefined } | undefined;

function polygonRings(geometry: BasemapData['features'][number]['geometry']): LonLat[][] {
  if (!geometry) {
    return [];
  }
  if (geometry.type === 'Polygon') {
    return geometry.coordinates as LonLat[][];
  }
  if (geometry.type === 'MultiPolygon') {
    return (geometry.coordinates as LonLat[][][]).flat();
  }
  return [];
}

function buildingRings(map: BasemapData): WorldRing[] {
  if (buildingRingCache?.map === map) {
    return buildingRingCache.rings;
  }
  const features = (map.features ?? []).filter((item) => item?.properties?.layer === 'building');
  const rings = features.flatMap((feature) =>
    polygonRings(feature.geometry).map((ring) => ring.map((point) => lonLatToWorld(point))),
  );
  buildingRingCache = { map, rings };
  return rings;
}

function ringBounds(rings: WorldRing[]): [number, number, number, number] {
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  for (const ring of rings) {
    for (const [x, y] of ring) {
      minX = Math.min(minX, x);
      minY = Math.min(minY, y);
      maxX = Math.max(maxX, x);
      maxY = Math.max(maxY, y);
    }
  }
  return [minX, minY, maxX, maxY];
}

function paintRings(
  ctx: CanvasRenderingContext2D,
  rings: WorldRing[],
  origin: [number, number],
  scale: number,
): void {
  ctx.beginPath();
  for (const ring of rings) {
    for (let i = 0; i < ring.length; i += 1) {
      const x = (ring[i]![0] - origin[0]) * scale;
      const y = (ring[i]![1] - origin[1]) * scale;
      if (i === 0) {
        ctx.moveTo(x, y);
      } else {
        ctx.lineTo(x, y);
      }
    }
    ctx.closePath();
  }
  ctx.fillStyle = '#000000';
  ctx.fill('evenodd');
}

function bakeShadowMask(map: BasemapData, rings: WorldRing[]): ShadowMask | undefined {
  const pad = 2 / SHADOW_SCALE;
  const [minX, minY, maxX, maxY] = ringBounds(rings);
  const origin: [number, number] = [minX - pad, minY - pad];
  const worldWidth = maxX - minX + pad * 2;
  const worldHeight = maxY - minY + pad * 2;
  const surface = createOffscreenSurface(
    Math.ceil(worldWidth * SHADOW_SCALE),
    Math.ceil(worldHeight * SHADOW_SCALE),
  );
  if (!surface) {
    return undefined;
  }
  paintRings(surface.ctx, rings, origin, SHADOW_SCALE);
  return {
    surface,
    minX: origin[0],
    minY: origin[1],
    worldWidth,
    worldHeight,
    scale: SHADOW_SCALE,
  };
}

function shadowMask(map: BasemapData): ShadowMask | undefined {
  if (shadowMaskCache?.map === map) {
    return shadowMaskCache.mask;
  }
  const rings = buildingRings(map);
  const mask = rings.length > 0 ? bakeShadowMask(map, rings) : undefined;
  shadowMaskCache = { map, mask };
  return mask;
}

function drawBuildingShadows(f: Frame, map: BasemapData, alpha: number): void {
  if (alpha <= 0) {
    return;
  }
  const mask = shadowMask(map);
  if (!mask) {
    return;
  }
  const { ctx, camera, width, height } = f;
  const scale = camera.zoom / mask.scale;
  const cos = Math.cos(camera.rotation);
  const sin = Math.sin(camera.rotation);
  const cx = (mask.minX - camera.x) * camera.zoom;
  const cy = (mask.minY - camera.y) * camera.zoom;
  ctx.save();
  ctx.globalAlpha = SHADOW_ALPHA * alpha;
  ctx.imageSmoothingEnabled = false;
  ctx.translate(width / 2 + SHADOW_OFFSET, height / 2 + SHADOW_OFFSET);
  if (camera.rotation !== 0) {
    ctx.rotate(camera.rotation);
  }
  ctx.drawImage(
    mask.surface.canvas,
    cx * cos - cy * sin,
    cx * sin + cy * cos,
    mask.worldWidth * mask.scale * scale,
    mask.worldHeight * mask.scale * scale,
  );
  ctx.restore();
}

function drawBasemapLayers(f: Frame, map: BasemapData, look: Look, pop: number): void {
  const style = { variant: look.theme.mapVariant, styles: look.theme.mapStyles };
  basemapLayer(map, { ...style, layers: BASE_LAYERS })(f);
  drawBuildingShadows(f, map, pop * lightDetailWeight(look));
  basemapLayer(map, { ...style, layers: ['building'], alpha: pop })(f);
}

function drawMap(f: Frame, map: BasemapData, look: Look): void {
  const pop = 0.55 + 0.45 * easeOutCubic(clamp01(look.local / 0.55));
  drawBasemapLayers(f, map, look, pop);
  drawStreetNames(f, look, pop);
  const progress = 0.3 + 0.7 * easeOutCubic(clamp01((look.local - 0.05) / 1.15));
  f.route(STREET, { color: look.theme.accent, width: 6, alpha: 0.95, progress, head: true });
  drawPin(f, look);
}

interface ScrimStrip {
  surface: OffscreenSurface;
  key: string;
  height: number;
}

interface ScrimSpec {
  slot: number;
  y: number;
  height: number;
  color: string;
  topAlpha: number;
  bottomAlpha: number;
}

const scrimStrips: (ScrimStrip | undefined)[] = [];

function scrimStrip(spec: ScrimSpec): OffscreenSurface | undefined {
  const key = `${spec.height}|${spec.color}|${spec.topAlpha}|${spec.bottomAlpha}`;
  let strip = scrimStrips[spec.slot];
  if (!strip || strip.height !== spec.height) {
    const surface = createOffscreenSurface(1, spec.height);
    if (!surface) {
      return undefined;
    }
    strip = { surface, key: '', height: spec.height };
    scrimStrips[spec.slot] = strip;
  }
  if (strip.key === key) {
    return strip.surface;
  }
  const { ctx } = strip.surface;
  ctx.clearRect(0, 0, 1, spec.height);
  const gradient = ctx.createLinearGradient(0, 0, 0, spec.height);
  gradient.addColorStop(0, fade(spec.color, spec.topAlpha));
  gradient.addColorStop(1, fade(spec.color, spec.bottomAlpha));
  ctx.fillStyle = gradient;
  ctx.fillRect(0, 0, 1, spec.height);
  strip.key = key;
  return strip.surface;
}

function drawScrimStrip(f: Frame, spec: ScrimSpec): void {
  const strip = scrimStrip(spec);
  if (!strip) {
    return;
  }
  const { ctx } = f;
  ctx.save();
  ctx.imageSmoothingEnabled = false;
  ctx.drawImage(strip.canvas, 0, 0, 1, spec.height, 0, spec.y, f.width, spec.height);
  ctx.restore();
}

function drawScrims(f: Frame, theme: Theme): void {
  drawScrimStrip(f, {
    slot: 0,
    y: f.height / 2,
    height: f.height / 2,
    color: theme.background,
    topAlpha: 0,
    bottomAlpha: 0.9,
  });
  drawScrimStrip(f, {
    slot: 1,
    y: 0,
    height: 190,
    color: theme.background,
    topAlpha: 0.6,
    bottomAlpha: 0,
  });
}

const SLUG_TEXT = 'COLLINS STREET · MELBOURNE';
const CREDIT_TEXT = 'MAP DATA © OPENSTREETMAP CONTRIBUTORS';

function slugStyle(card: CardPalette) {
  return {
    font: MONO,
    size: 28,
    weight: 500,
    letterSpacing: 4,
    color: card.ink,
    strokeColor: card.tint,
    strokeWidth: 3,
    align: 'left' as const,
    baseline: 'middle' as const,
  };
}

function drawSlug(f: Frame, look: Look): void {
  const card = cardForLook(look);
  const style = slugStyle(card);
  const width = f.measureText(SLUG_TEXT, style);
  f.rect([96, 54, 64, 5], { fill: look.theme.accent });
  drawCard(f, [72, 74, width + 48, 52], card, { alpha: 1 });
  f.text(SLUG_TEXT, 96, 100, style);
}

function creditStyle(card: CardPalette) {
  return {
    font: MONO,
    size: 24,
    weight: 500,
    letterSpacing: 1.5,
    color: card.muted,
    strokeColor: card.tint,
    strokeWidth: 3,
    align: 'right' as const,
    baseline: 'middle' as const,
  };
}

function drawCredit(f: Frame, look: Look): void {
  const card = cardForLook(look);
  const style = creditStyle(card);
  const width = f.measureText(CREDIT_TEXT, style);
  const right = 1824;
  drawCard(f, [right - width - 26, 62, width + 52, 52], card, { alpha: 1 });
  f.text(CREDIT_TEXT, right, 88, style);
}

function swatchPalette(palette: Theme): [string, string | undefined][] {
  return [
    [palette.background, palette.border],
    [palette.land, undefined],
    [palette.water, undefined],
    [palette.accent, undefined],
    [palette.foreground, undefined],
  ];
}

function paletteLabelStyle(card: CardPalette, factor: number) {
  return {
    font: MONO,
    size: PALETTE_SIZE * factor,
    weight: 500,
    letterSpacing: 3 * factor,
    color: card.muted,
    strokeColor: card.tint,
    strokeWidth: 3 * factor,
    align: 'right' as const,
    baseline: 'middle' as const,
  };
}

function drawSwatchRow(f: Frame, look: Look, alpha: number): void {
  if (alpha <= 0.001) {
    return;
  }
  const palette = PALETTES[look.index]!;
  const card = CARD_PALETTES[look.index]!;
  const factor = f.mapLabelScale(0, HUD_REF_ZOOM);
  const style = paletteLabelStyle(card, factor);
  const width = f.measureText('PALETTE', style);
  const cardWidth = width + 256 * factor;
  const cardHeight = 56 * factor;
  const cardX = PALETTE_RIGHT - cardWidth;
  const cardY = PALETTE_BOTTOM - cardHeight;
  const cy = cardY + 28 * factor;
  const textX = PALETTE_RIGHT - 230 * factor;
  drawCard(f, [cardX, cardY, cardWidth, cardHeight], card, {
    alpha: plateOpacity(alpha),
    scale: factor,
  });
  f.withAlpha(alpha, () => {
    f.text('PALETTE', textX, cy, style);
    swatchPalette(palette).forEach(([fill, stroke], i) => {
      const cx = PALETTE_RIGHT - 40 * factor - (4 - i) * 38 * factor;
      f.circle([cx, cy], 14 * factor, {
        fill,
        stroke: stroke ?? palette.border,
        lineWidth: 2 * factor,
      });
    });
  });
}

function swatchOpacity(local: number): number {
  const enter = smoothstep(clamp01(local / SWATCH_FADE));
  const exit = 1 - smoothstep(clamp01((local - (STAGE - SWATCH_FADE)) / SWATCH_FADE));
  return enter * exit;
}

function chapterStyles(card: CardPalette, factor: number) {
  return {
    counter: {
      font: MONO,
      size: CARD_COUNTER_SIZE * factor,
      weight: 500,
      letterSpacing: 4 * factor,
      color: card.ink,
      strokeColor: card.tint,
      strokeWidth: 3 * factor,
      align: 'left' as const,
      baseline: 'alphabetic' as const,
    },
    title: {
      font: DISPLAY,
      size: CARD_TITLE_SIZE * factor,
      color: card.ink,
      strokeColor: card.tint,
      strokeWidth: 4 * factor,
      align: 'left' as const,
      baseline: 'alphabetic' as const,
    },
    tagline: {
      font: SANS,
      size: CARD_TAGLINE_SIZE * factor,
      weight: 500,
      color: card.muted,
      strokeColor: card.tint,
      strokeWidth: 3 * factor,
      align: 'left' as const,
      baseline: 'alphabetic' as const,
    },
  };
}

function chapterLayout(
  f: Frame,
  entry: LookEntry,
  label: string,
  factor: number,
): {
  styles: ReturnType<typeof chapterStyles>;
  rect: [number, number, number, number];
} {
  const card = CARD_PALETTES[LOOKS.indexOf(entry)]!;
  const styles = chapterStyles(card, factor);
  const height = CARD_HEIGHT * factor;
  const top = CARD_BOTTOM - height;
  const right = Math.max(
    CARD_LEFT + 32 * factor + f.measureText(label, styles.counter),
    CARD_LEFT + 28 * factor + f.measureText(entry.name, styles.title),
    CARD_LEFT + 34 * factor + f.measureText(entry.tagline, styles.tagline),
  );
  return { styles, rect: [CARD_LEFT, top, right + 34 * factor - CARD_LEFT, height] };
}

function drawChapter(f: Frame, look: Look, fadeOut: number): void {
  const entry = LOOKS[look.index]!;
  const enter = smoothstep(clamp01(look.local / CHAPTER_IN));
  const exit = 1 - smoothstep(clamp01((look.local - (STAGE - FADE)) / (FADE * 0.7)));
  const alpha = enter * exit * fadeOut;
  if (alpha <= 0.001) {
    return;
  }
  const card = CARD_PALETTES[look.index]!;
  const label = `0${look.index + 1} / 05`;
  const factor = f.mapLabelScale(0, HUD_REF_ZOOM);
  const { styles, rect } = chapterLayout(f, entry, label, factor);
  const rise = (1 - enter) * 26 * factor;
  drawCard(f, rect, card, { alpha: plateOpacity(alpha), scale: factor });
  const top = rect[1];
  f.withAlpha(alpha, () => {
    f.text(label, CARD_LEFT + 32 * factor, top + 42 * factor + rise, styles.counter);
    f.text(entry.name, CARD_LEFT + 28 * factor, top + 210 * factor + rise, styles.title);
    f.text(entry.tagline, CARD_LEFT + 34 * factor, top + 290 * factor + rise, styles.tagline);
  });
}

function drawEndSwatches(f: Frame, time: number): void {
  PALETTES.forEach((palette, i) => {
    const reveal = smoothstep(clamp01((time - cues.outro - 0.35 - i * 0.07) / 0.45));
    if (reveal <= 0) {
      return;
    }
    const x = 96 + i * 346;
    const y = 800 + (1 - reveal) * 16;
    f.withAlpha(reveal, () => {
      swatchPalette(palette).forEach(([fill, stroke], j) => {
        f.circle([x + j * 38 + 14, y], 14, {
          fill,
          stroke: stroke ?? 'rgba(245, 240, 230, 0.28)',
          lineWidth: 2,
        });
      });
      f.text(LOOKS[i]!.name.toUpperCase(), x, y + 58, {
        font: MONO,
        size: 28,
        weight: 500,
        letterSpacing: 3,
        color: PAPER,
        align: 'left',
        baseline: 'middle',
        alpha: 0.86,
      });
    });
  });
}

function drawEndCard(f: Frame, time: number): void {
  const progress = smoothstep(clamp01((time - cues.outro) / 0.7));
  if (progress <= 0) {
    return;
  }
  const slide = (1 - progress) * 30;
  f.rect([0, 0, f.width, f.height], { fill: INK, alpha: 0.94 * progress });
  f.withAlpha(progress, () => {
    f.rect([96, 268 + slide, 72, 6], { fill: ACCENT });
    f.text('One street.', 92, 430 + slide, {
      font: DISPLAY,
      size: 160,
      color: PAPER,
      align: 'left',
      baseline: 'alphabetic',
    });
    f.text('Five ways.', 92, 588 + slide, {
      font: DISPLAY,
      size: 160,
      color: PAPER,
      align: 'left',
      baseline: 'alphabetic',
    });
    f.rect([96, 712, 1728, 2], { fill: PAPER, alpha: 0.16 });
  });
  drawEndSwatches(f, time);
}

const END = cues.end(3.2);

export default defineScene({
  name: 'map-styles',
  data: { basemap },
  build: ({ basemap: map }) =>
    video({
      design: printDesign,
      name: 'map-styles',
      width: 1920,
      height: 1080,
      duration: END,
      markers: cues,
      holds: [[18.7, END]],
      theme: mapStylePresets.print,
      attribution: false,
      look: filmLook({ bloomThreshold: 1.15, halationThreshold: 1.05, lens: MAP_LENS }),
      camera: [
        [0, focus([144.9597, -37.81768], 24000)],
        ['midnight', focus([144.96015, -37.81752], 26800)],
        ['blueprint', focus([144.9606, -37.81744], 29400)],
        ['terracotta', focus([144.961, -37.81736], 31400)],
        ['neon', focus([144.9602, -37.8173], 33200)],
        ['outro', focus([144.95995, -37.8176], 24600)],
      ],
      render: [
        (f) => {
          const look = lookAt(f.time);
          const endFade = 1 - smoothstep(clamp01((f.time - cues.outro) / 0.45));
          f.clear(look.theme.background);
          drawMap(f, map, look);
          drawScrims(f, look.theme);
          drawSlug(f, look);
          drawCredit(f, look);
          drawChapter(f, look, endFade);
          drawSwatchRow(f, look, endFade * swatchOpacity(look.local));
          drawEndCard(f, f.time);
        },
      ],
    }),
});
