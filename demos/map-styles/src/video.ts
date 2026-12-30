/** @layout Demo: map-styles — one Melbourne street crossfading through all five mapStylePresets */

import {
  basemapLayer,
  createTheme,
  defineScene,
  type Frame,
  type MapStylePresetName,
  mapStylePresets,
  mixTheme,
  type Theme,
  timeline,
  video,
} from '@video/renderer';

import { basemap, type BasemapData, STREET_BBOX } from './data/basemap.ts';

const cues = timeline({
  print: 0.6,
  midnight: 4.2,
  blueprint: 7.8,
  terracotta: 11.4,
  neon: 15.0,
  outro: 18.6,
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
const STAGE = 3.6;
const FADE = 0.7;

const STREET: [number, number][] = [
  [144.9565, -37.81845],
  [144.95734, -37.81819],
  [144.959, -37.81761],
  [144.96045, -37.81719],
  [144.96164, -37.81684],
  [144.96337, -37.81634],
];
const PIN: [number, number] = [144.9599, -37.81735];

function clamp01(value: number): number {
  return Math.max(0, Math.min(1, value));
}

function smooth(value: number): number {
  return value * value * (3 - 2 * value);
}

interface Look {
  theme: Theme;
  active: number;
  stageTime: number;
}

function lookAt(time: number): Look {
  const position = Math.max(0, Math.min(LOOKS.length - 1, (time - cues.print) / STAGE));
  const index = Math.min(Math.floor(position), LOOKS.length - 2);
  const local = position - index;
  const blend = clamp01((local - (1 - FADE / STAGE)) / (FADE / STAGE));
  const theme = mixTheme(
    mapStylePresets[LOOKS[index]!.name],
    mapStylePresets[LOOKS[index + 1]!.name],
    smooth(blend),
  );
  const active = Math.min(Math.floor(position), LOOKS.length - 1);
  return { theme, active, stageTime: time - cues.print - active * STAGE };
}

function plateAlpha(stageTime: number): number {
  return smooth(clamp01((STAGE - stageTime) / 0.35));
}

function drawSwatches(f: Frame, palette: Theme, x: number, y: number): void {
  const swatches: [string, string | undefined][] = [
    [palette.background, palette.border],
    [palette.land, undefined],
    [palette.water, undefined],
    [palette.accent, undefined],
    [palette.foreground, undefined],
  ];
  swatches.forEach(([fill, stroke], i) => {
    f.circle([x + i * 28, y], 11, { fill, stroke, lineWidth: 2 });
  });
}

function drawTitle(f: Frame, look: Look): void {
  const entry = LOOKS[look.active]!;
  const palette = PALETTES[look.active]!;
  const slide = 36 * (1 - smooth(clamp01(look.stageTime / 0.4)));
  const x = 64 - slide;
  f.withAlpha(plateAlpha(look.stageTime), () => {
    f.plate([x, 60, 680, 220], {
      tint: palette.plate,
      border: palette.plateBorder,
      radius: 18,
      blur: 18,
    });
    f.text('ONE STREET · FIVE THEMES', x + 40, 108, {
      size: 21,
      weight: 700,
      letterSpacing: 4,
      align: 'left',
      color: palette.accent,
    });
    f.text(entry.name, x + 38, 180, {
      size: 76,
      weight: 800,
      align: 'left',
      color: palette.foreground,
    });
    f.text(entry.tagline, x + 40, 236, {
      size: 26,
      align: 'left',
      color: palette.muted,
    });
    drawSwatches(f, palette, x + 520, 174);
  });
}

function drawChip(f: Frame, index: number, look: Look): void {
  const palette = PALETTES[index]!;
  const active = index === look.active;
  const x = 100 + index * 348;
  const y = active ? 892 : 902;
  f.withAlpha(active ? 1 : 0.6, () => {
    f.roundedRect([x, y, 328, 88], 16, {
      fill: palette.background,
      stroke: active ? palette.accent : palette.border,
      lineWidth: active ? 3 : 1.5,
    });
    f.text(LOOKS[index]!.name, x + 26, y + 56, {
      size: 27,
      weight: 700,
      align: 'left',
      color: palette.foreground,
    });
    drawSwatches(f, palette, x + 250, y + 44);
  });
}

function drawChips(f: Frame, look: Look): void {
  LOOKS.forEach((_, index) => drawChip(f, index, look));
}

function drawPin(f: Frame, theme: Theme): void {
  f.pin(PIN, {
    location: PIN,
    size: 72,
    color: theme.accent,
    ring: theme.background,
    ringWidth: 5,
    glow: false,
    shadow: { color: 'rgba(0, 0, 0, 0.32)', blur: 16, offsetY: 6 },
    label: { primary: 'Collins Street', secondary: 'Melbourne CBD' },
    labelOptions: {
      primaryStyle: { color: theme.foreground },
      secondaryStyle: { color: theme.muted },
      plate: { tint: theme.plate, border: theme.plateBorder },
    },
  });
}

function drawMap(f: Frame, theme: Theme, map: BasemapData): void {
  f.clear(theme.background);
  basemapLayer(map, { variant: theme.mapVariant, styles: theme.mapStyles })(f);
  f.route(STREET, {
    color: theme.accent,
    width: 6,
    alpha: 0.95,
    progress: f.tween('print', 1.2),
    head: true,
  });
  drawPin(f, theme);
}

export default defineScene({
  name: 'map-styles',
  data: { basemap },
  build: ({ basemap: map }) =>
    video({
      name: 'map-styles',
      width: 1920,
      height: 1080,
      duration: cues.end(1.0),
      markers: cues,
      theme: mapStylePresets.print,
      camera: [
        [0, [...STREET_BBOX, 0.08]],
        ['outro', [144.9578, -37.8196, 144.9638, -37.8159, 0.03]],
      ],
      render: [
        (f) => {
          const look = lookAt(f.time);
          drawMap(f, look.theme, map);
          drawTitle(f, look);
          drawChips(f, look);
        },
      ],
    }),
});
