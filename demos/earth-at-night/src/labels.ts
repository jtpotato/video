/** @layout De-collided night-city chips and leaders for earth-at-night */

import type { Place } from '@video/data';
import {
  demoKit,
  type EarthSunClock,
  type EarthView,
  type EarthViewOptions,
  type Frame,
  type LabelRect,
  layoutPlaceLabels,
  type LonLat,
  type PlaceLabelCandidate,
  projectEarth,
  resolveEarthSun,
  resolveEarthView,
  sunFacing,
} from '@video/renderer';

const MAX_CITY_LABELS = 4;
const CHIP_FILL = 'rgba(9, 11, 18, 0.86)';
const CHIP_BORDER = 'rgba(255, 224, 170, 0.38)';
const LEADER = 'rgba(255, 224, 170, 0.55)';
const { palette, fonts, type: typeScale } = demoKit;

const LABEL_SIZE = typeScale.label;
const CHIP_HEIGHT = LABEL_SIZE * 2;
const CHIP_PAD = LABEL_SIZE * 1.5;
const LEADER_GAP = 52;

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

const SLOTS = [
  { side: 'right' as const, gap: LEADER_GAP, shift: 0 },
  { side: 'left' as const, gap: LEADER_GAP, shift: 0 },
  { side: 'right' as const, gap: LEADER_GAP, shift: -CHIP_HEIGHT - 14 },
  { side: 'right' as const, gap: LEADER_GAP, shift: CHIP_HEIGHT + 14 },
  { side: 'left' as const, gap: LEADER_GAP, shift: -CHIP_HEIGHT - 14 },
  { side: 'left' as const, gap: LEADER_GAP, shift: CHIP_HEIGHT + 14 },
];

const LABEL_STYLE = {
  font: fonts.mono,
  fontSize: LABEL_SIZE,
  fontWeight: 500,
  letterSpacing: 1.5,
};

const INSET = { left: 180, right: 220, top: 150, bottom: 190 };

export interface CityLabel {
  place: Place;
  from: number;
}

export interface LabelScene {
  cues: { labels: number; card: number };
  sun: EarthSunClock;
  view: (f: Frame) => EarthViewOptions;
}

interface LabelData {
  alpha: number;
}

const widths = new Map<string, number>();

function chipWidth(f: Frame, text: string): number {
  const hit = widths.get(text);
  if (hit !== undefined) {
    return hit;
  }
  const width = f.measureText(text, LABEL_STYLE) + CHIP_PAD;
  widths.set(text, width);
  return width;
}

function labelText(place: Place): string {
  return `${place.name.toUpperCase()}  ${(place.population / 1_000_000).toFixed(1)}M`;
}

function cityList(places: readonly Place[]): CityLabel[] {
  const byName = new Map(places.map((place) => [place.name, place]));
  const list: CityLabel[] = [];
  for (const [name, from] of LABEL_PLAN) {
    const place = byName.get(name);
    if (place) {
      list.push({ place, from });
    }
  }
  return list;
}

function candidateFor(
  f: Frame,
  label: CityLabel,
  scene: LabelScene,
  view: EarthView,
): PlaceLabelCandidate<LabelData> | undefined {
  const alpha = f.tween(label.from, 0.6) * (1 - f.tween(scene.cues.card - 0.5, 0.55));
  if (alpha <= 0.01) {
    return undefined;
  }
  const at: LonLat = [label.place.lon, label.place.lat];
  if (sunFacing(at, view, resolveEarthSun(scene.sun, f, view)) > -0.04) {
    return undefined;
  }
  const point = projectEarth(at, view);
  if (!point.visible || point.x < INSET.left || point.x > f.width - INSET.right) {
    return undefined;
  }
  if (point.y < INSET.top || point.y > f.height - INSET.bottom) {
    return undefined;
  }
  const text = labelText(label.place);
  return {
    text,
    at: [point.x, point.y],
    priority: label.place.population,
    width: chipWidth(f, text),
    height: CHIP_HEIGHT,
    data: { alpha },
  };
}

function drawLeader(f: Frame, anchor: [number, number], rect: LabelRect, side: string): void {
  if (side !== 'left' && side !== 'right') {
    return;
  }
  const edgeX = side === 'right' ? rect.x - 10 : rect.x + rect.width + 10;
  f.line(anchor, [edgeX, rect.y + rect.height / 2], { stroke: LEADER, width: 2 });
  f.circle(anchor, 5, { fill: palette.accent, stroke: '#1a1206', width: 2 });
}

export function drawCityLabels(f: Frame, list: readonly CityLabel[], scene: LabelScene): void {
  if (f.time < scene.cues.labels - 0.1) {
    return;
  }
  const view = resolveEarthView(f, scene.view(f));
  const candidates: PlaceLabelCandidate<LabelData>[] = [];
  for (const label of list) {
    const candidate = candidateFor(f, label, scene, view);
    if (candidate) {
      candidates.push(candidate);
    }
  }
  const placements = layoutPlaceLabels(f, candidates, {
    style: LABEL_STYLE,
    slots: SLOTS,
    inset: INSET,
    gap: 14,
    limit: MAX_CITY_LABELS,
  });
  for (const placement of placements) {
    drawChip(f, placement.text, placement.rect, { alpha: placement.candidate.data?.alpha ?? 1 });
    drawLeader(f, placement.anchor, placement.rect, placement.side);
  }
}

export function tagRect(f: Frame, text: string, right: number, top: number): LabelRect {
  const width = chipWidth(f, text);
  return { x: right - width, y: top, width, height: CHIP_HEIGHT };
}

export interface ChipStyle {
  alpha: number;
  border?: string;
}

export function drawChip(f: Frame, text: string, rect: LabelRect, style: ChipStyle): void {
  f.roundedRect([rect.x, rect.y, rect.width, rect.height], rect.height / 2, {
    fill: CHIP_FILL,
    stroke: style.border ?? CHIP_BORDER,
    width: 1,
    alpha: style.alpha,
  });
  f.text(text, rect.x + rect.width / 2, rect.y + rect.height / 2, {
    ...LABEL_STYLE,
    color: palette.paper,
    align: 'center',
    baseline: 'middle',
    alpha: style.alpha,
  });
}

export function createCityLabels(places: readonly Place[], scene: LabelScene) {
  const list = cityList(places);
  return (f: Frame) => drawCityLabels(f, list, scene);
}
