/** @layout Geology scene: 3D perspective tilt over Seoul's bedrock map with granite plutons highlighted */

import {
  type Camera3D,
  type Camera3DTimedKey,
  fitCamera3DBounds,
  type Frame,
  type GeologyHighlight,
  type LonLatBounds,
  video,
} from '@video/renderer';

import timeline from '../geology-timeline.json';
import {
  categoryForFeature,
  geologyAttributions,
  geologyCategories,
  GRANITE_EXTRUDE,
  type GraniteRegion,
  graniteRegion,
  legendEntries,
  lithology,
} from './geology-data.ts';
import { paper, theme } from './theme.ts';

export const DURATION = 18.6;
const VIEWPORT = { width: 1920, height: 1080 };
const LIFT_METRES = 950;
const HIGHLIGHT_DIM = 0.5;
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

/** Granite regions in story order (clockwise around Seoul), each with its time window. */
export const regionSchedule: RegionWindow[] = [
  { region: graniteRegion('bukhansan'), start: timeline.bukhansan, end: timeline.seoulgranite },
  { region: graniteRegion('seoulgranite'), start: timeline.seoulgranite, end: timeline.gwanaksan },
  { region: graniteRegion('gwanaksan'), start: timeline.gwanaksan, end: timeline.granites },
  { region: graniteRegion('granites'), start: timeline.granites, end: DURATION },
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
  [timeline.bukhansan - 0.05, view(BUKHANSAN, 55, -44)],
  [timeline.seoulgranite - 0.45, view(BUKHANSAN, 56, -22)],
  [timeline.seoulgranite + 0.05, view(SEOUL_GRANITE, 55, 4)],
  [timeline.gwanaksan - 0.45, view(SEOUL_GRANITE, 56, 26)],
  [timeline.gwanaksan + 0.05, view(GWANAKSAN, 54, 8)],
  [timeline.granites - 0.45, view(GWANAKSAN, 55, -14)],
  [timeline.granites + 0.2, view(GRANITES, 48, 10)],
  [DURATION, view(GRANITES, 42, 34)],
];

function highlightOption(state: GraniteHighlightState): GeologyHighlight {
  const { region, weight } = state;
  const weighted = {
    dim: 1 - (1 - HIGHLIGHT_DIM) * weight,
    lift: LIFT_METRES * weight,
  };
  return region.where
    ? { ...weighted, where: region.where }
    : { ...weighted, category: region.category };
}

/** Bokeh-composited bedrock map: base units dim and lift the active granite pluton. */
export function drawGeologyMap(f: Frame): void {
  const state = highlightAt(f.time);
  const focus = state ? { focus: state.region.focus } : {};
  f.bokeh({ ...focus, range: [0.32, 0.4], falloff: 0.75, maxBlur: 8 }, (scene) => {
    scene.clear(scene.theme.background);
    scene.geology(lithology, {
      categories: geologyCategories,
      category: categoryForFeature,
      highlight: state ? highlightOption(state) : undefined,
    });
  });
}

function drawSummit(f: Frame, region: GraniteRegion, weight: number): void {
  const top = GRANITE_EXTRUDE + LIFT_METRES * weight;
  for (const peak of region.peaks) {
    const projected = f.screen3d(peak.at, top);
    if (!projected.visible) {
      continue;
    }
    const at: [number, number] = [projected.x, projected.y];
    f.peakMarker(at, { alpha: weight, radius: peak.primary ? 13 : 10 });
    if (peak.primary) {
      f.placeLabel(
        at,
        { primary: peak.name, secondary: peak.details },
        {
          offset: [0, -132],
          alpha: weight,
        },
      );
    } else {
      f.text(peak.name, at[0], at[1] - 44, {
        fontSize: 26,
        weight: 700,
        color: f.theme.foreground,
        strokeColor: paper,
        strokeWidth: 6,
        align: 'center',
        alpha: weight,
      });
    }
  }
}

function drawTitle(f: Frame): void {
  const alpha = f.fade(0.15, timeline.bukhansan - 0.5, 0.6);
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

/** Screen-space layer: title, summit markers, place labels, and the granite ring caption. */
export function drawAnnotations(f: Frame): void {
  drawTitle(f);
  const state = highlightAt(f.time);
  if (!state || state.weight <= 0.01) {
    return;
  }
  if (state.region.key === 'granites') {
    drawRingTitle(f, state.weight);
  } else {
    drawSummit(f, state.region, state.weight);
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
  markers: timeline,
  theme,
  camera3d: camera3dKeys,
  render: [
    drawGeologyMap,
    drawAnnotations,
    drawLegend,
    (f) => f.attribution(...geologyAttributions, { maxWidth: 1160, margin: 24 }),
  ],
});
