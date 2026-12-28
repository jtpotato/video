/** @layout Geology scene: 3D perspective tilt over Seoul's bedrock map with granite plutons highlighted */

import {
  type Camera3D,
  type Camera3DTimedKey,
  fitCamera3DBounds,
  type Frame,
  type GeologyHighlight,
  type LonLat,
  type LonLatBounds,
  timeline,
  type Vec2,
  video,
} from '@video/renderer';

import {
  categoryForFeature,
  geologyAttributions,
  geologyCategories,
  type GraniteRegion,
  graniteRegion,
  legendEntries,
  lithology,
  type Mountain,
  mountains,
  type Town,
  towns,
} from './geology-data.ts';
import { paper, theme } from './theme.ts';

const cues = timeline({
  bukhansan: 1.8,
  seoulgranite: 6.4,
  gwanaksan: 11.0,
  granites: 15.4,
});

export const DURATION = 18.6;
const VIEWPORT = { width: 1920, height: 1080 };
const HIGHLIGHT_DIM = 0.5;
const HIGHLIGHT_STROKE = '#ffffff';
const HIGHLIGHT_GLOW = 'rgba(255, 255, 255, 0.9)';
const HIGHLIGHT_LINE_WIDTH = 4;
const DEFAULT_BOKEH_RANGE: [number, number] = [14000, 16000];
const BOKEH_FALLOFF = 8000;
const DIM_MOUNTAIN_ALPHA = 0.42;
const FADE_IN = 0.55;
const FADE_OUT = 0.5;

const OVERVIEW_BOUNDS: LonLatBounds = {
  west: 126.87,
  south: 37.4,
  east: 127.15,
  north: 37.74,
};

interface RegionWindow {
  region: GraniteRegion;
  start: number;
  end: number;
}

interface Anchor {
  at: Vec2;
  scale: number;
}

/** Granite regions in story order (clockwise around Seoul), each with its time window. */
export const regionSchedule: RegionWindow[] = [
  { region: graniteRegion('bukhansan'), start: cues.bukhansan, end: cues.seoulgranite },
  { region: graniteRegion('seoulgranite'), start: cues.seoulgranite, end: cues.gwanaksan },
  { region: graniteRegion('gwanaksan'), start: cues.gwanaksan, end: cues.granites },
  { region: graniteRegion('granites'), start: cues.granites, end: DURATION },
];

/** Highlight state at a moment: which granite region is up and how strongly (0..1). */
export interface GraniteHighlightState {
  region: GraniteRegion;
  weight: number;
}

function smoothstep(value: number): number {
  const t = Math.min(1, Math.max(0, value));
  return t * t * (3 - 2 * t);
}

/** Fade envelope for one scheduled region: 0 outside its window, 1 in the middle. */
function windowWeight(time: number, window: RegionWindow): number {
  if (time < window.start || time > window.end) {
    return 0;
  }
  const fadeIn = smoothstep((time - window.start) / FADE_IN);
  const fadeOut =
    window.end >= DURATION ? 1 : 1 - smoothstep((time - (window.end - FADE_OUT)) / FADE_OUT);
  return Math.min(fadeIn, fadeOut);
}

/**
 * Active granite highlight at `time`: the region in its scheduled window and its fade
 * weight, or `undefined` while the base map is shown alone (the intro).
 */
export function highlightAt(time: number): GraniteHighlightState | undefined {
  for (const window of regionSchedule) {
    const weight = windowWeight(time, window);
    if (weight > 0) {
      return { region: window.region, weight };
    }
  }
  return undefined;
}

function view(bounds: LonLatBounds, pitch: number, heading: number): Camera3D {
  return fitCamera3DBounds(bounds, VIEWPORT, { pitch, heading, padding: 0.1 });
}

const BUKHANSAN = graniteRegion('bukhansan').bounds;
const SEOUL_GRANITE = graniteRegion('seoulgranite').bounds;
const GWANAKSAN = graniteRegion('gwanaksan').bounds;
const GRANITES = graniteRegion('granites').bounds;

/** 3D camera flight: tilt in from the overview, orbit each highlighted pluton, zoom back out. */
export const camera3dKeys: Camera3DTimedKey[] = [
  [0, view(OVERVIEW_BOUNDS, 32, -56)],
  [cues.bukhansan - 0.05, view(BUKHANSAN, 55, -44)],
  [cues.seoulgranite - 0.45, view(BUKHANSAN, 56, -22)],
  [cues.seoulgranite + 0.05, view(SEOUL_GRANITE, 55, 4)],
  [cues.gwanaksan - 0.45, view(SEOUL_GRANITE, 56, 26)],
  [cues.gwanaksan + 0.05, view(GWANAKSAN, 54, 8)],
  [cues.granites - 0.45, view(GWANAKSAN, 55, -14)],
  [cues.granites + 0.2, view(GRANITES, 48, 10)],
  [DURATION, view(GRANITES, 42, 34)],
];

function highlightOption(state: GraniteHighlightState): GeologyHighlight {
  const { region, weight } = state;
  const weighted = {
    dim: 1 - (1 - HIGHLIGHT_DIM) * weight,
    stroke: HIGHLIGHT_STROKE,
    lineWidth: HIGHLIGHT_LINE_WIDTH * weight,
    glow: HIGHLIGHT_GLOW,
  };
  return region.where
    ? { ...weighted, where: region.where }
    : { ...weighted, category: region.category };
}

/** Project a ground anchor and its world-size screen factor (0 hides off-camera anchors). */
function groundAnchor(f: Frame, location: LonLat): Anchor | undefined {
  const projected = f.screen3d(location, 0);
  const scale = f.scale3d(location, 0);
  if (!projected.visible || !(scale > 0)) {
    return undefined;
  }
  return { at: [projected.x, projected.y], scale };
}

/** Bokeh-composited bedrock map: base units dim and the active granite gets a white edge. */
export function drawGeologyMap(f: Frame): void {
  const state = highlightAt(f.time);
  const focus = state ? { focus: state.region.focus } : {};
  const range = state ? state.region.bokehRange : DEFAULT_BOKEH_RANGE;
  f.bokeh({ ...focus, range, falloff: BOKEH_FALLOFF, maxBlur: 8 }, (scene) => {
    scene.clear(scene.theme.background);
    scene.geology(lithology, {
      categories: geologyCategories,
      category: categoryForFeature,
      highlight: state ? highlightOption(state) : undefined,
    });
  });
}

function drawPrimaryPeak(f: Frame, peak: Mountain, anchor: Anchor, weight: number): void {
  const { at, scale } = anchor;
  const [ox, oy] = peak.labelOffset ?? [0, -132];
  f.placeLabel(
    at,
    { primary: peak.name, secondary: peak.details },
    {
      offset: [ox * scale, oy * scale],
      alpha: weight,
      paddingX: 28 * scale,
      paddingY: 18 * scale,
      gap: 8 * scale,
      primaryStyle: { fontSize: 46 * scale },
      secondaryStyle: { fontSize: 24 * scale, letterSpacing: 2.6 * scale },
      plate: { radius: 16 * scale, shadowBlur: 16 * scale, shadowOffsetY: 5 * scale },
    },
  );
}

function drawSummitLabel(f: Frame, peak: Mountain, anchor: Anchor, style: MountainStyle): void {
  if (style.primary) {
    drawPrimaryPeak(f, peak, anchor, style.weight);
    return;
  }
  const { at, scale } = anchor;
  const [ox, oy] = peak.labelOffset ?? [0, -44];
  f.text(peak.name, at[0] + ox * scale, at[1] + oy * scale, {
    fontSize: 26 * scale,
    weight: 700,
    color: f.theme.foreground,
    strokeColor: paper,
    strokeWidth: 6,
    align: 'center',
    alpha: style.weight,
  });
}

interface MountainStyle {
  weight: number;
  active: boolean;
  primary: boolean;
}

function mountainStyle(mountain: Mountain, state?: GraniteHighlightState): MountainStyle {
  const active = state !== undefined && state.weight > 0.01 && mountain.region === state.region.key;
  if (!active) {
    return { weight: DIM_MOUNTAIN_ALPHA, active: false, primary: false };
  }
  return { weight: state.weight, active: true, primary: mountain.primary === true };
}

function drawMountain(f: Frame, mountain: Mountain, state?: GraniteHighlightState): void {
  const anchor = groundAnchor(f, mountain.at);
  if (!anchor) {
    return;
  }
  const style = mountainStyle(mountain, state);
  f.peakMarker(anchor.at, {
    alpha: style.weight,
    radius: (style.primary ? 13 : style.active ? 10 : 8) * anchor.scale,
  });
  drawSummitLabel(f, mountain, anchor, style);
}

function drawTown(f: Frame, town: Town): void {
  const anchor = groundAnchor(f, town.at);
  if (!anchor) {
    return;
  }
  const { at, scale } = anchor;
  f.circle(at, 4 * scale, { fill: f.theme.muted, alpha: 0.85 });
  f.text(`${town.name} ${town.detail}`, at[0], at[1] - 12 * scale, {
    fontSize: 21 * scale,
    weight: 500,
    color: f.theme.muted,
    strokeColor: paper,
    strokeWidth: 6,
    align: 'center',
    baseline: 'bottom',
  });
}

function drawTitle(f: Frame): void {
  const alpha = f.fade(0.15, cues.bukhansan - 0.5, 0.6);
  if (alpha <= 0) {
    return;
  }
  f.placeLabel(
    [f.width / 2, 118],
    { primary: '서울의 화강암 산맥', secondary: "SEOUL'S GRANITE MOUNTAINS" },
    { offset: [0, 0], alpha },
  );
}

function drawRingTitle(f: Frame, weight: number): void {
  f.placeLabel(
    [f.width / 2, 118],
    { primary: '쥐라기 화강암 관입', secondary: 'JURASSIC GRANITE PLUTONS AROUND SEOUL' },
    { offset: [0, 0], alpha: weight },
  );
}

/** Screen-space layer: title, town names, mountain labels, and ring caption. */
export function drawAnnotations(f: Frame): void {
  drawTitle(f);
  for (const town of towns) {
    drawTown(f, town);
  }
  const state = highlightAt(f.time);
  for (const mountain of mountains) {
    drawMountain(f, mountain, state);
  }
  if (state && state.weight > 0.01 && state.region.key === 'granites') {
    drawRingTitle(f, state.weight);
  }
}

/** Frosted legend in the corner, emphasizing whichever rock unit is highlighted. */
export function drawLegend(f: Frame): void {
  const state = highlightAt(f.time);
  const highlighted = state && state.weight > 0.5 ? state.region.legendKey : undefined;
  const alpha = f.fade(0.2, undefined, 0.6);
  f.geologyLegend(geologyCategories, {
    entries: legendEntries,
    highlight: highlighted,
    position: 'bottom-left',
    title: 'Bedrock geology',
    margin: 36,
    swatchSize: 16,
    fontSize: 21,
    alpha,
  });
}

export default video({
  name: 'south-korea-geology',
  duration: DURATION,
  markers: cues,
  theme,
  camera3d: camera3dKeys,
  render: [
    drawGeologyMap,
    drawAnnotations,
    drawLegend,
    (f) => f.attribution(...geologyAttributions, { maxWidth: 1160, margin: 24 }),
  ],
});
