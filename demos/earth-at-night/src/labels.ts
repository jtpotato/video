/** @layout De-collided night-city chips and leaders for earth-at-night */

import type { Place } from '@video/data';
import {
  clamp01,
  demoKit,
  type EarthSunClock,
  type EarthView,
  type EarthViewOptions,
  easeInOutCubic,
  type Frame,
  type LabelRect,
  layoutPlaceLabels,
  type LonLat,
  type PlaceLabelCandidate,
  type PlaceLabelPlacement,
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
const GLIDE_MIN = 0.75;
const GLIDE_MAX_SPEED = 900;
const GLIDE_EASE_PEAK = 1.875;
const SCAN_STEP = 0.05;
const BISECT_STEPS = 12;
const LEADER_INSET = 10;
const PRESENCE_FADE_IN = 0.3;
const PRESENCE_FADE_OUT = 0.6;
const LIMB_FADE_LO = 0.88;
const LIMB_FADE_HI = 0.99;
const INSET_FADE = 40;
const SUN_GATE = -0.04;
const SUN_FADE = 0.08;
const { palette, fonts, type: typeScale } = demoKit;

const LABEL_SIZE = typeScale.label;
const CHIP_HEIGHT = LABEL_SIZE * 2;
const CHIP_PAD = LABEL_SIZE * 1.5;
const LEADER_GAP = 52;
const SLOT_SHIFT = CHIP_HEIGHT + 14;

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
  { side: 'right' as const, gap: LEADER_GAP, shift: -SLOT_SHIFT },
  { side: 'right' as const, gap: LEADER_GAP, shift: SLOT_SHIFT },
  { side: 'left' as const, gap: LEADER_GAP, shift: -SLOT_SHIFT },
  { side: 'left' as const, gap: LEADER_GAP, shift: SLOT_SHIFT },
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
  alpha: number;
}

interface Glide {
  label: CityLabel;
  at: number;
  before: [number, number];
  delta: [number, number];
  duration: number;
}

interface Change {
  label: CityLabel;
  from: number;
  to: number;
  before: Sample;
  after: Sample;
  time: number;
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

function limbFade(point: { x: number; y: number }, view: EarthView): number {
  const silhouette = view.focal / Math.sqrt(view.distance * view.distance - 1);
  const rho = Math.hypot(point.x - view.position[0], point.y - view.position[1]);
  return (
    1 - smootherstep(clamp01((rho / silhouette - LIMB_FADE_LO) / (LIMB_FADE_HI - LIMB_FADE_LO)))
  );
}

function insetFade(f: Frame, point: { x: number; y: number }): number {
  const margin = Math.min(
    point.x - INSET.left,
    f.width - INSET.right - point.x,
    point.y - INSET.top,
    f.height - INSET.bottom - point.y,
  );
  return clamp01(margin / INSET_FADE);
}

function sunFade(facing: number): number {
  return clamp01((SUN_GATE + SUN_FADE - facing) / SUN_FADE);
}

function presenceFactors(
  f: Frame,
  list: readonly CityLabel[],
  scene: LabelScene,
  labels: readonly CityLabel[],
): Map<CityLabel, number> {
  const steps = Math.ceil(PRESENCE_FADE_OUT / SCAN_STEP);
  const up = new Map(labels.map((label) => [label, 1]));
  const down = new Map(labels.map((label) => [label, 1]));
  for (let step = 1; step <= steps; step++) {
    const elapsedIn = clamp01(((step - 1) * SCAN_STEP) / PRESENCE_FADE_IN);
    const elapsedOut = clamp01(((step - 1) * SCAN_STEP) / PRESENCE_FADE_OUT);
    const before = placementsAt(f, list, scene, f.time - step * SCAN_STEP);
    const after = placementsAt(f, list, scene, f.time + step * SCAN_STEP);
    for (const label of labels) {
      if (up.get(label) === 1 && !before.has(label)) {
        up.set(label, elapsedIn);
      }
      if (down.get(label) === 1 && !after.has(label)) {
        down.set(label, elapsedOut);
      }
    }
  }
  return new Map(
    labels.map((label) => [label, easeInOutCubic(Math.min(up.get(label)!, down.get(label)!))]),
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
  const timed = atTime(f, time);
  const view = resolveEarthView(timed, scene.view(timed));
  const at: LonLat = [label.place.lon, label.place.lat];
  const facing = sunFacing(at, view, resolveEarthSun(scene.sun, timed, view));
  const point = projectEarth(at, view);
  const alpha =
    alphaAt(time, label) * limbFade(point, view) * insetFade(f, point) * sunFade(facing);
  if (alpha <= 0.01) {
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

function smootherstep(progress: number): number {
  const u = clamp01(progress);
  return u * u * u * (u * (u * 6 - 15) + 10);
}

function glideDuration(delta: readonly [number, number]): number {
  const distance = Math.hypot(delta[0], delta[1]);
  return Math.max(GLIDE_MIN, (GLIDE_EASE_PEAK * distance) / GLIDE_MAX_SPEED);
}

function scanHorizon(f: Frame, list: readonly CityLabel[]): number {
  let widest = 0;
  for (const label of list) {
    widest = Math.max(widest, chipWidth(f, labelText(label.place)));
  }
  const span = Math.hypot(widest + LEADER_GAP * 2, SLOT_SHIFT * 2);
  return Math.max(GLIDE_MIN, (GLIDE_EASE_PEAK * span) / GLIDE_MAX_SPEED);
}

function refineChange(
  f: Frame,
  list: readonly CityLabel[],
  scene: LabelScene,
  change: Change,
): Glide | undefined {
  const before = offsetOf(change.before);
  let lo = change.from;
  let hi = change.to;
  for (let step = 0; step < BISECT_STEPS; step++) {
    const mid = (lo + hi) / 2;
    const sample = placementsAt(f, list, scene, mid).get(change.label);
    if (sample && sameOffset(offsetOf(sample), before)) {
      lo = mid;
    } else {
      hi = mid;
    }
  }
  const at = (lo + hi) / 2;
  const after = offsetOf(change.after);
  const delta: [number, number] = [after[0] - before[0], after[1] - before[1]];
  const duration = glideDuration(delta);
  if (at > change.time + duration) {
    return undefined;
  }
  return { label: change.label, at, before, delta, duration };
}

function scanGlides(
  f: Frame,
  list: readonly CityLabel[],
  scene: LabelScene,
  time: number,
): Glide[] {
  const horizon = scanHorizon(f, list);
  const start = placementsAt(f, list, scene, time);
  const glides: Glide[] = [];
  let previous = start;
  let from = time;
  const last = Math.ceil((time + horizon) / SCAN_STEP) + 1;
  for (let index = Math.floor(time / SCAN_STEP) + 1; index <= last; index++) {
    const to = index * SCAN_STEP;
    const current = placementsAt(f, list, scene, to);
    for (const label of start.keys()) {
      const before = previous.get(label);
      const after = current.get(label);
      if (!before || !after || sameOffset(offsetOf(before), offsetOf(after))) {
        continue;
      }
      const glide = refineChange(f, list, scene, { label, from, to, before, after, time });
      if (glide) {
        glides.push(glide);
      }
    }
    previous = current;
    from = to;
  }
  return glides;
}

function glidedOffset(
  sample: Sample,
  glides: readonly Glide[],
  label: CityLabel,
  time: number,
): [number, number] {
  const offset = offsetOf(sample);
  let x = offset[0];
  let y = offset[1];
  for (const glide of glides) {
    if (glide.label !== label) {
      continue;
    }
    const boundary = Math.abs(time - glide.at) < 0.001;
    if (boundary ? !sameOffset(offset, glide.before) : time >= glide.at) {
      continue;
    }
    const progress = smootherstep((time - glide.at + glide.duration) / glide.duration);
    x += glide.delta[0] * progress;
    y += glide.delta[1] * progress;
  }
  return [x, y];
}

function clampSpan(value: number, lo: number, hi: number): number {
  return Math.min(Math.max(value, lo), hi);
}

function drawLeader(f: Frame, sample: Sample, rect: LabelRect, alpha: number): void {
  const centerY = rect.y + rect.height / 2;
  const endX = clampSpan(
    sample.anchor[0],
    rect.x - LEADER_INSET,
    rect.x + rect.width + LEADER_INSET,
  );
  f.line(sample.anchor, [endX, centerY], {
    stroke: palette.accent,
    width: 2,
    alpha: alpha * 0.8,
  });
  f.circle(sample.anchor, 5, { fill: palette.accent, stroke: palette.ink, width: 2, alpha });
}

export function drawCityLabels(f: Frame, list: readonly CityLabel[], scene: LabelScene): void {
  if (f.time < scene.cues.labels - 0.1) {
    return;
  }
  const samples = placementsAt(f, list, scene, f.time);
  if (samples.size === 0) {
    return;
  }
  const glides = scanGlides(f, list, scene, f.time);
  const presence = presenceFactors(f, list, scene, [...samples.keys()]);
  for (const [label, sample] of samples) {
    const alpha = sample.alpha * (presence.get(label) ?? 1);
    if (alpha <= 0.02) {
      continue;
    }
    const offset = glidedOffset(sample, glides, label, f.time);
    const rect: LabelRect = {
      x: sample.anchor[0] + offset[0],
      y: sample.anchor[1] + offset[1],
      width: sample.rect.width,
      height: sample.rect.height,
    };
    drawLeader(f, sample, rect, alpha);
    drawChip(f, labelText(label.place), rect, { alpha });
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
