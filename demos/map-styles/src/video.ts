/** @layout Demo: map-styles — one Melbourne street crossfading through all five mapStylePresets */

import {
  basemapLayer,
  type Camera,
  clamp01,
  createOffscreenSurface,
  createTheme,
  defineScene,
  drawFrostedPlate,
  easeOutBack,
  easeOutCubic,
  type Frame,
  LABEL_GAP,
  type LonLat,
  lonLatToWorld,
  type MapStylePresetName,
  mapStylePresets,
  mixTheme,
  type OffscreenSurface,
  type OsmLayer,
  resolveTextStyle,
  smoothstep,
  type Theme,
  timeline,
  video,
} from '@video/renderer';

import { basemap, type BasemapData } from './data/basemap.ts';

const STAGE = 3.6;
const FADE = 0.62;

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

interface Look {
  theme: Theme;
  index: number;
  local: number;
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

function pinLabelStyles(look: Look): {
  primary: ReturnType<typeof resolveTextStyle>;
  secondary: ReturnType<typeof resolveTextStyle>;
} {
  const primary = {
    ...resolveTextStyle({
      fontSize: 40,
      weight: 800,
      fontFamily: '"Noto Sans KR", sans-serif',
      color: look.theme.foreground,
    }),
    ...resolveTextStyle({ fontSize: 44, weight: 700, font: SANS, color: look.theme.foreground }),
  };
  const secondary = {
    ...resolveTextStyle({
      fontSize: 22,
      weight: 500,
      fontFamily: look.theme.fontSans,
      color: look.theme.muted,
      letterSpacing: 2.6,
    }),
    ...resolveTextStyle({ fontSize: 28, weight: 500, font: SANS, color: look.theme.muted }),
  };
  return { primary, secondary };
}

function pinLabelPlateOptions(look: Look) {
  return {
    radius: 16,
    blur: 16,
    tint: look.theme.plate,
    border: look.theme.plateBorder,
    tintAlpha: 0.55,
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
  const { primary, secondary } = pinLabelStyles(look);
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
    pinLabelPlateOptions(look),
    () => {
      f.text('Collins Street', cx, cy - (secondarySize + gap) / 2, primary);
      f.text('Melbourne CBD', cx, cy + (primarySize + gap) / 2, secondary);
    },
  );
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

interface BasemapCache {
  surface: OffscreenSurface;
  key: string;
  width: number;
  height: number;
}

let basemapCache: BasemapCache | undefined;
let lastBasemapKey = '';

function styleKeyPart(style: Record<string, unknown> | undefined): string {
  return style ? JSON.stringify(style) : 'null';
}

function basemapKey(f: Frame, look: Look, pop: number): string {
  const styles = look.theme.mapStyles as Record<string, Record<string, unknown> | undefined>;
  const camera = f.camera;
  const parts = [
    f.width,
    f.height,
    camera.x,
    camera.y,
    camera.zoom,
    camera.rotation,
    pop,
    look.theme.mapVariant,
    ...BASE_LAYERS.map((layer) => styleKeyPart(styles[layer])),
    styleKeyPart(styles.building),
  ];
  return parts.join('|');
}

function drawBasemapLayers(f: Frame, map: BasemapData, look: Look, pop: number): void {
  const style = { variant: look.theme.mapVariant, styles: look.theme.mapStyles };
  basemapLayer(map, { ...style, layers: BASE_LAYERS })(f);
  basemapLayer(map, { ...style, layers: ['building'], alpha: pop })(f);
}

function ensureBasemapCache(f: Frame): BasemapCache | undefined {
  if (!basemapCache || basemapCache.width !== f.width || basemapCache.height !== f.height) {
    const surface = createOffscreenSurface(f.width, f.height);
    basemapCache = surface ? { surface, key: '', width: f.width, height: f.height } : undefined;
  }
  return basemapCache;
}

function drawBasemap(f: Frame, map: BasemapData, look: Look, pop: number): void {
  const key = basemapKey(f, look, pop);
  if (basemapCache && basemapCache.key === key) {
    f.ctx.drawImage(basemapCache.surface.canvas, 0, 0);
    lastBasemapKey = key;
    return;
  }
  if (key === lastBasemapKey) {
    const cache = ensureBasemapCache(f);
    if (cache) {
      const surface = cache.surface;
      surface.ctx.clearRect(0, 0, f.width, f.height);
      drawBasemapLayers(f.child(surface.ctx, f.camera, f.size), map, look, pop);
      cache.key = key;
      f.ctx.drawImage(surface.canvas, 0, 0);
      lastBasemapKey = key;
      return;
    }
  }
  drawBasemapLayers(f, map, look, pop);
  lastBasemapKey = key;
}

function drawMap(f: Frame, map: BasemapData, look: Look): void {
  const pop = 0.55 + 0.45 * easeOutCubic(clamp01(look.local / 0.55));
  drawBasemap(f, map, look, pop);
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
    topAlpha: 0.5,
    bottomAlpha: 0,
  });
}

function drawSlug(f: Frame, theme: Theme): void {
  f.rect([96, 54, 64, 5], { fill: theme.accent });
  f.text('COLLINS STREET · MELBOURNE', 96, 100, {
    font: MONO,
    size: 28,
    weight: 500,
    letterSpacing: 4,
    color: theme.foreground,
    align: 'left',
    baseline: 'middle',
    alpha: 0.92,
  });
}

function drawCredit(f: Frame, theme: Theme): void {
  f.text('MAP DATA © OPENSTREETMAP CONTRIBUTORS', 1824, 88, {
    font: MONO,
    size: 24,
    weight: 500,
    letterSpacing: 1.5,
    color: theme.muted,
    align: 'right',
    baseline: 'middle',
    strokeColor: theme.background,
    strokeWidth: 4,
    alpha: 0.95,
  });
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

function drawSwatchRow(f: Frame, palette: Theme, alpha: number): void {
  const right = 1824;
  const cy = 1012;
  f.withAlpha(alpha, () => {
    f.text('PALETTE', right - 5 * 38 - 14, cy, {
      font: MONO,
      size: 26,
      weight: 500,
      letterSpacing: 3,
      color: palette.muted,
      align: 'right',
      baseline: 'middle',
    });
    swatchPalette(palette).forEach(([fill, stroke], i) => {
      const cx = right - (4 - i) * 38 - 14;
      f.circle([cx, cy], 14, { fill, stroke: stroke ?? palette.border, lineWidth: 2 });
    });
  });
}

function drawChapter(f: Frame, look: Look, fadeOut: number): void {
  const entry = LOOKS[look.index]!;
  const enter = smoothstep(clamp01((look.local + 0.3) / 0.55));
  const exit = 1 - smoothstep(clamp01((look.local - (STAGE - FADE)) / (FADE * 0.7)));
  const alpha = enter * exit * fadeOut;
  if (alpha <= 0.001) {
    return;
  }
  const theme = look.theme;
  const rise = (1 - enter) * 26;
  const x = 96;
  f.withAlpha(alpha, () => {
    f.text(`0${look.index + 1} / 05`, x, 738 + rise, {
      font: MONO,
      size: 28,
      weight: 500,
      letterSpacing: 4,
      color: theme.accent,
      align: 'left',
      baseline: 'alphabetic',
    });
    f.text(entry.name, x - 4, 906 + rise, {
      font: DISPLAY,
      size: 176,
      color: theme.foreground,
      align: 'left',
      baseline: 'alphabetic',
    });
    f.text(entry.tagline, x + 2, 986 + rise, {
      font: SANS,
      size: 40,
      weight: 500,
      color: theme.muted,
      align: 'left',
      baseline: 'alphabetic',
    });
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
      camera: [
        [0, focus([144.95995, -37.8176], 24000)],
        ['midnight', focus([144.9602, -37.81755], 25600)],
        ['blueprint', focus([144.9606, -37.81745], 27200)],
        ['terracotta', focus([144.961, -37.81738], 28800)],
        ['neon', focus([144.9602, -37.81735], 31200)],
        ['outro', focus([144.95995, -37.8176], 24000)],
      ],
      render: [
        (f) => {
          const look = lookAt(f.time);
          const endFade = 1 - smoothstep(clamp01((f.time - cues.outro) / 0.45));
          f.clear(look.theme.background);
          drawMap(f, map, look);
          drawScrims(f, look.theme);
          drawSlug(f, look.theme);
          drawCredit(f, look.theme);
          drawChapter(f, look, endFade);
          drawSwatchRow(f, PALETTES[look.index]!, endFade * smoothstep(clamp01(look.local / 0.6)));
          drawEndCard(f, f.time);
        },
      ],
    }),
});
