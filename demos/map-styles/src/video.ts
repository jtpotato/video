/** @layout Demo: map-styles — one Melbourne street crossfading through all five mapStylePresets */

import {
  basemapLayer,
  type Camera,
  clamp01,
  contrastRatio,
  createOffscreenSurface,
  createTheme,
  defineScene,
  drawFrostedPlate,
  easeOutBack,
  easeOutCubic,
  filmLook,
  type Frame,
  LABEL_GAP,
  type LonLat,
  lonLatToWorld,
  type MapStylePresetName,
  mapStylePresets,
  mixColor,
  mixTheme,
  type OffscreenSurface,
  type OsmLayer,
  relativeLuminance,
  resolveTextStyle,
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
  alpha: number,
): void {
  f.roundedRect(rect, CARD_RADIUS, {
    fill: card.tint,
    stroke: card.border,
    lineWidth: 1.5,
    alpha: alpha * CARD_ALPHA,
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

function clampLabelCentre(
  f: Frame,
  centre: [number, number],
  width: number,
  height: number,
): [number, number] {
  const { safe } = f;
  const clamp = (value: number, lo: number, hi: number) =>
    lo > hi ? (lo + hi) / 2 : Math.min(hi, Math.max(lo, value));
  return [
    clamp(centre[0], safe.left + width / 2, f.width - safe.right - width / 2),
    clamp(centre[1], safe.top + height / 2, f.height - safe.bottom - height / 2),
  ];
}

function pinLabelStyles(card: CardPalette): {
  primary: ReturnType<typeof resolveTextStyle>;
  secondary: ReturnType<typeof resolveTextStyle>;
} {
  const primary = resolveTextStyle({
    fontSize: 44,
    weight: 700,
    font: SANS,
    color: card.ink,
    strokeColor: card.tint,
    strokeWidth: 4,
  });
  const secondary = resolveTextStyle({
    fontSize: 28,
    weight: 500,
    font: SANS,
    color: card.muted,
    letterSpacing: 2.6,
    strokeColor: card.tint,
    strokeWidth: 3,
  });
  return { primary, secondary };
}

function pinLabelPlateOptions(card: CardPalette) {
  return {
    radius: 16,
    blur: 16,
    tint: card.tint,
    border: card.border,
    tintAlpha: CARD_ALPHA,
    shadowColor: 'rgba(28, 36, 48, 0.18)',
    shadowBlur: 16,
    shadowOffsetY: 5,
    sharedBackdrop: false,
  };
}

function drawPinLabel(f: Frame, tip: [number, number], height: number, look: Look): void {
  const anchor: [number, number] = [tip[0], tip[1] - height];
  if (anchor[0] < 0 || anchor[0] > f.width || anchor[1] < 0 || anchor[1] > f.height) {
    return;
  }
  const card = cardForLook(look);
  const { primary, secondary } = pinLabelStyles(card);
  const gap = 6;
  const primarySize = 44;
  const secondarySize = 28;
  const width =
    Math.max(f.measureText('Collins Street', primary), f.measureText('Melbourne CBD', secondary)) +
    52;
  const heightBox = primarySize + gap + secondarySize + 32;
  const [cx, cy] = clampLabelCentre(
    f,
    [anchor[0], anchor[1] - LABEL_GAP - heightBox / 2],
    width,
    heightBox,
  );
  f.noteLabel({
    text: 'Collins Street · Melbourne CBD',
    kind: 'plate',
    rect: { x: cx - width / 2, y: cy - heightBox / 2, width, height: heightBox },
  });
  drawFrostedPlate(
    f,
    [cx - width / 2, cy - heightBox / 2, width, heightBox],
    pinLabelPlateOptions(card),
    () => {
      f.text('Collins Street', cx, cy - (secondarySize + gap) / 2, primary);
      f.text('Melbourne CBD', cx, cy + (primarySize + gap) / 2, secondary);
    },
  );
}

const STREET_LABEL_SIZE = 24;

interface CrossStreet {
  text: string;
  at: LonLat;
  offset: number;
}

const CROSS_STREETS: CrossStreet[] = [
  { text: 'King Street', at: [144.95668, -37.81842], offset: 178 },
  { text: 'William Street', at: [144.95909, -37.81759], offset: -218 },
  { text: 'Queen Street', at: [144.96157, -37.81686], offset: 212 },
];

const STREET_NAMES: [number, number][] = [
  [144.9592, -26],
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

function streetLabelStyle(card: CardPalette): StreetLabelStyle {
  return {
    font: SANS,
    size: STREET_LABEL_SIZE,
    weight: 600,
    letterSpacing: 1.6,
    color: card.ink,
    strokeColor: card.tint,
    strokeWidth: 3,
    align: 'center',
    baseline: 'middle',
  };
}

interface RotatedLabel {
  text: string;
  at: [number, number];
  angle: number;
}

function drawRotatedLabel(
  f: Frame,
  label: RotatedLabel,
  style: StreetLabelStyle,
  card: CardPalette,
): void {
  const [x, y] = label.at;
  if (x < -120 || x > f.width + 120 || y < -60 || y > f.height + 60) {
    return;
  }
  const width = f.measureText(label.text, style);
  const height = STREET_LABEL_SIZE + 16;
  f.withTransform({ rotate: label.angle, origin: [x, y] }, () => {
    drawCard(f, [x - width / 2 - 12, y - height / 2, width + 24, height], card, 1);
    f.text(label.text, x, y, style);
  });
}

function offsetPoint(
  at: [number, number],
  normal: [number, number],
  distance: number,
): [number, number] {
  return [at[0] + normal[0] * distance, at[1] + normal[1] * distance];
}

function streetNormal(angle: number): [number, number] {
  return [-Math.sin(angle), Math.cos(angle)];
}

function drawStreetNames(f: Frame, look: Look, pop: number): void {
  const alpha = lightDetailWeight(look) * pop;
  if (alpha <= 0.001) {
    return;
  }
  const card = cardForLook(look);
  const style = streetLabelStyle(card);
  const start = f.screen(STREET[0]!);
  const end = f.screen(STREET[STREET.length - 1]!);
  const angle = Math.atan2(end[1] - start[1], end[0] - start[0]);
  const normal = streetNormal(angle);
  const crossAngle = angle + Math.PI / 2;
  const crossNormal = streetNormal(crossAngle);
  f.withAlpha(alpha * 0.78, () => {
    for (const [lon, offset] of STREET_NAMES) {
      const at = offsetPoint(f.screen(pointAlongStreet(lon)), normal, offset);
      drawRotatedLabel(f, { text: 'Collins Street', at, angle }, style, card);
    }
    for (const cross of CROSS_STREETS) {
      const at = offsetPoint(f.screen(cross.at), crossNormal, cross.offset);
      drawRotatedLabel(f, { text: cross.text, at, angle: crossAngle }, style, card);
    }
  });
}

function drawPin(f: Frame, look: Look): void {
  const drop = 0.86 + 0.14 * easeOutBack(clamp01(look.local / 0.65));
  const height = 78 * drop;
  const tip = f.pin(PIN, {
    location: PIN,
    size: height,
    color: look.theme.accent,
    ring: look.theme.background,
    ringWidth: 5,
    pulse: (look.local % 1.7) / 1.7,
    shadow: { color: 'rgba(0, 0, 0, 0.35)', blur: 18, offsetY: 7 },
  });
  drawPinLabel(f, tip, height, look);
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
  drawCard(f, [72, 74, width + 48, 52], card, 1);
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
  drawCard(f, [right - width - 26, 62, width + 52, 52], card, 1);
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

function paletteLabelStyle(card: CardPalette) {
  return {
    font: MONO,
    size: 32,
    weight: 500,
    letterSpacing: 3,
    color: card.muted,
    strokeColor: card.tint,
    strokeWidth: 3,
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
  const right = 1824;
  const cy = 1012;
  const textX = right - 5 * 38 - 14;
  const style = paletteLabelStyle(card);
  const width = f.measureText('PALETTE', style);
  drawCard(f, [textX - width - 26, cy - 28, width + 256, 56], card, plateOpacity(alpha));
  f.withAlpha(alpha, () => {
    f.text('PALETTE', textX, cy, style);
    swatchPalette(palette).forEach(([fill, stroke], i) => {
      const cx = right - (4 - i) * 38 - 14;
      f.circle([cx, cy], 14, { fill, stroke: stroke ?? palette.border, lineWidth: 2 });
    });
  });
}

function swatchOpacity(local: number): number {
  const enter = smoothstep(clamp01(local / SWATCH_FADE));
  const exit = 1 - smoothstep(clamp01((local - (STAGE - SWATCH_FADE)) / SWATCH_FADE));
  return enter * exit;
}

function chapterStyles(card: CardPalette) {
  return {
    counter: {
      font: MONO,
      size: 28,
      weight: 500,
      letterSpacing: 4,
      color: card.ink,
      strokeColor: card.tint,
      strokeWidth: 3,
      align: 'left' as const,
      baseline: 'alphabetic' as const,
    },
    title: {
      font: DISPLAY,
      size: 176,
      color: card.ink,
      strokeColor: card.tint,
      strokeWidth: 4,
      align: 'left' as const,
      baseline: 'alphabetic' as const,
    },
    tagline: {
      font: SANS,
      size: 40,
      weight: 500,
      color: card.muted,
      strokeColor: card.tint,
      strokeWidth: 3,
      align: 'left' as const,
      baseline: 'alphabetic' as const,
    },
  };
}

function chapterCardRect(
  f: Frame,
  entry: LookEntry,
  label: string,
  styles: ReturnType<typeof chapterStyles>,
): [number, number, number, number] {
  const right = Math.max(
    96 + f.measureText(label, styles.counter),
    92 + f.measureText(entry.name, styles.title),
    98 + f.measureText(entry.tagline, styles.tagline),
  );
  return [64, 696, right + 34 - 64, 334];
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
  const styles = chapterStyles(card);
  const rise = (1 - enter) * 26;
  drawCard(f, chapterCardRect(f, entry, label, styles), card, plateOpacity(alpha));
  f.withAlpha(alpha, () => {
    f.text(label, 96, 738 + rise, styles.counter);
    f.text(entry.name, 92, 906 + rise, styles.title);
    f.text(entry.tagline, 98, 986 + rise, styles.tagline);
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

export default defineScene({
  name: 'map-styles',
  data: { basemap },
  build: ({ basemap: map }) =>
    video({
      name: 'map-styles',
      width: 1920,
      height: 1080,
      duration: cues.end(3.2),
      markers: cues,
      theme: mapStylePresets.print,
      attribution: false,
      look: filmLook({ bloomThreshold: 1.15, halationThreshold: 1.05 }),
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
