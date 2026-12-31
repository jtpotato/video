/** @layout De-collided night-city chips and leaders for earth-at-night */

import type { Place } from '@video/data';
import {
  clamp01,
  demoKit,
  type EarthSunClock,
  type EarthViewOptions,
  easeInOutCubic,
  type Frame,
  type LabelRect,
  layoutPlaceLabels,
  lerp,
  type LonLat,
  type PlaceLabelCandidate,
  type PlaceLabelPlacement,
  type PlaceLabelSide,
  projectEarth,
  resolveEarthSun,
  resolveEarthView,
  sunFacing,
  tween,
} from '@video/renderer';

const MAX_CITY_LABELS = 4;
const CHIP_FILL = 'rgba(11, 11, 14, 0.86)';
const CHIP_BORDER = 'rgba(255, 224, 170, 0.38)';
const FADE_IN = 0.45;
const FADE_OUT = 0.3;
const GLIDE = 0.36;
const GLIDE_STEP = 0.04;
const { palette, fonts, type: typeScale } = demoKit;

const LABEL_SIZE = typeScale.label;
const CHIP_HEIGHT = LABEL_SIZE * 2;
const CHIP_PAD = LABEL_SIZE * 1.5;
const LEADER_GAP = 52;

const LABEL_PLAN: readonly (readonly [string, number, number])[] = [
  ['Moscow', 7.4, 9.2],
  ['Tehran', 7.5, 9.2],
  ['Karachi', 7.6, 11.0],
  ['Delhi', 7.7, 13.7],
  ['Mumbai', 9.2, 13.7],
  ['Kolkata', 9.35, 11.0],
  ['Tokyo', 10.85, 13.7],
  ['Shanghai', 10.95, 13.7],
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
  until: number;
}

export interface LabelScene {
  cues: { labels: number; card: number };
  sun: EarthSunClock;
  view: (f: Frame) => EarthViewOptions;
}

interface LabelData {
  alpha: number;
  label: CityLabel;
}

interface Sample {
  anchor: [number, number];
  rect: LabelRect;
  side: PlaceLabelSide;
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
  for (const [name, from, until] of LABEL_PLAN) {
    const place = byName.get(name);
    if (place) {
      list.push({ place, from, until });
    }
  }
  return list;
}

function onBoard(f: Frame, point: { x: number; y: number; visible: boolean }): boolean {
  return (
    point.visible &&
    point.x >= INSET.left &&
    point.x <= f.width - INSET.right &&
    point.y >= INSET.top &&
    point.y <= f.height - INSET.bottom
  );
}

function atTime(f: Frame, time: number): Frame {
  const timed = Object.create(f) as Frame;
  Object.defineProperty(timed, 'time', { value: time });
  return timed;
}

function alphaAt(time: number, label: CityLabel): number {
  return tween(time, label.from, FADE_IN) * (1 - tween(time, label.until - FADE_OUT, FADE_OUT));
}

function candidateFor(
  f: Frame,
  label: CityLabel,
  scene: LabelScene,
  time: number,
): PlaceLabelCandidate<LabelData> | undefined {
  const alpha = alphaAt(time, label);
  if (alpha <= 0.01) {
    return undefined;
  }
  const timed = atTime(f, time);
  const view = resolveEarthView(timed, scene.view(timed));
  const at: LonLat = [label.place.lon, label.place.lat];
  if (sunFacing(at, view, resolveEarthSun(scene.sun, timed, view)) > -0.04) {
    return undefined;
  }
  const point = projectEarth(at, view);
  if (!onBoard(f, point)) {
    return undefined;
  }
  const text = labelText(label.place);
  return {
    text,
    at: [point.x, point.y],
    priority: label.place.population,
    width: chipWidth(f, text),
    height: CHIP_HEIGHT,
    data: { alpha, label },
  };
}

function sampleOf(placement: PlaceLabelPlacement<LabelData>): Sample | undefined {
  const data = placement.candidate.data;
  if (!data) {
    return undefined;
  }
  return {
    anchor: placement.anchor,
    rect: placement.rect,
    side: placement.side,
    alpha: data.alpha,
  };
}

function placementsAt(
  f: Frame,
  list: readonly CityLabel[],
  scene: LabelScene,
  time: number,
): Map<CityLabel, Sample> {
  const candidates: PlaceLabelCandidate<LabelData>[] = [];
  for (const label of list) {
    const candidate = candidateFor(f, label, scene, time);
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
  const samples = new Map<CityLabel, Sample>();
  for (const placement of placements) {
    const sample = sampleOf(placement);
    if (sample) {
      samples.set(placement.candidate.data!.label, sample);
    }
  }
  return samples;
}

function offsetOf(sample: Sample): [number, number] {
  return [sample.rect.x - sample.anchor[0], sample.rect.y - sample.anchor[1]];
}

function sameOffset(a: readonly [number, number], b: readonly [number, number]): boolean {
  return Math.abs(a[0] - b[0]) < 0.5 && Math.abs(a[1] - b[1]) < 0.5;
}

function glideFrom(sample: Sample, past: Sample, since: number): [number, number] {
  const target = offsetOf(sample);
  const from = offsetOf(past);
  const progress = easeInOutCubic(clamp01(since / GLIDE));
  return [lerp(from[0], target[0], progress), lerp(from[1], target[1], progress)];
}

function glideOffset(
  f: Frame,
  list: readonly CityLabel[],
  scene: LabelScene,
  entry: { label: CityLabel; sample: Sample },
): [number, number] {
  const target = offsetOf(entry.sample);
  const steps = Math.ceil(GLIDE / GLIDE_STEP);
  for (let step = 1; step <= steps; step++) {
    const past = placementsAt(f, list, scene, f.time - step * GLIDE_STEP).get(entry.label);
    if (!past) {
      break;
    }
    if (sameOffset(offsetOf(past), target)) {
      continue;
    }
    return glideFrom(entry.sample, past, (step - 1) * GLIDE_STEP);
  }
  return target;
}

function drawLeader(f: Frame, { anchor, rect, side }: Sample, alpha: number): void {
  if (side !== 'left' && side !== 'right') {
    return;
  }
  const edgeX = side === 'right' ? rect.x - 10 : rect.x + rect.width + 10;
  f.line(anchor, [edgeX, rect.y + rect.height / 2], {
    stroke: palette.accent,
    width: 2,
    alpha: alpha * 0.8,
  });
  f.circle(anchor, 5, { fill: palette.accent, stroke: palette.ink, width: 2, alpha });
}

export function drawCityLabels(f: Frame, list: readonly CityLabel[], scene: LabelScene): void {
  if (f.time < scene.cues.labels - 0.1) {
    return;
  }
  const samples = placementsAt(f, list, scene, f.time);
  for (const [label, sample] of samples) {
    if (sample.alpha <= 0.02) {
      continue;
    }
    const offset = glideOffset(f, list, scene, { label, sample });
    const rect: LabelRect = {
      x: sample.anchor[0] + offset[0],
      y: sample.anchor[1] + offset[1],
      width: sample.rect.width,
      height: sample.rect.height,
    };
    drawChip(f, labelText(label.place), rect, { alpha: sample.alpha });
    drawLeader(f, { ...sample, rect }, sample.alpha);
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
