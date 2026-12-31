/** @layout Seoul–Busan typography: opening lockup, map labels, readout, and finale */

import {
  clamp01,
  type Frame,
  layoutPlaceLabels,
  type PlaceLabelCandidate,
  type PlaceLabelPlacement,
  pointAlongRoute,
  smoothstep,
  type TextStyle,
  type Vec2,
} from '@video/renderer';

import { fonts, palette } from './theme.ts';
import {
  clockMinutes,
  cues,
  pointAt,
  speedKmh,
  type Trip,
  tripProgress,
  type TripStop,
  tripSummary,
} from './trip.ts';

const MARGIN_X = 120;
const RIGHT_X = 1800;
const RULE_Y = 992;
const RULE_WIDTH = 1920 - MARGIN_X * 2;

const DISPLAY = {
  font: fonts.display,
  color: palette.paper,
  baseline: 'alphabetic',
  align: 'left',
} as const;
const EYEBROW = {
  font: fonts.mono,
  size: 28,
  weight: 500,
  letterSpacing: 7,
  color: palette.accent,
  align: 'left',
  baseline: 'alphabetic',
} as const;
const CAPTION = {
  font: fonts.mono,
  size: 28,
  letterSpacing: 1.5,
  color: palette.muted,
  baseline: 'alphabetic',
} as const;
const KOREAN = {
  font: fonts.korean,
  size: 52,
  weight: 500,
  baseline: 'alphabetic',
  color: palette.paper,
} as const;
const LATIN = {
  font: fonts.mono,
  size: 28,
  weight: 500,
  letterSpacing: 4,
  baseline: 'alphabetic',
  color: palette.muted,
} as const;

interface RevealSpec {
  text: string;
  at: Vec2;
  style: TextStyle;
  progress: number;
}

interface RuleSpec {
  x: number;
  y: number;
  width: number;
  progress: number;
}

interface StationLabel {
  stop: TripStop;
  origin: Vec2;
  normal: Vec2;
  alpha: number;
}

function ramp(time: number, start: number, duration: number): number {
  return smoothstep(clamp01((time - start) / duration));
}

function drawReveal(f: Frame, spec: RevealSpec): void {
  if (spec.progress <= 0) {
    return;
  }
  const size = spec.style.size ?? 64;
  const width = f.measureText(spec.text, spec.style) + 64;
  const height = size * 1.42;
  const clipH = height * spec.progress;
  const bottom = spec.at[1] + size * 0.38;
  f.withClip({ rect: [spec.at[0] - 28, bottom - clipH, width, clipH] }, () => {
    f.text(spec.text, spec.at[0], spec.at[1], spec.style);
  });
}

function drawRule(f: Frame, spec: RuleSpec): void {
  const width = spec.width * spec.progress;
  f.rect([spec.x, spec.y, width, 1.5], { fill: palette.paper, alpha: 0.22 });
  f.rect([spec.x, spec.y - 1, 96 * spec.progress, 3.5], { fill: palette.accent });
}

function drawCaption(f: Frame, spec: { text: string; x: number; y: number; alpha: number }): void {
  f.text(spec.text, spec.x, spec.y, { ...CAPTION, align: 'left', alpha: spec.alpha });
}

export function drawOpening(f: Frame, trip: Trip): void {
  const out = f.tween(cues.push, 0.5);
  if (out >= 1) {
    return;
  }
  f.withAlpha(1 - out, () => {
    f.withTransform({ translate: [-24 * out, 0] }, () => drawOpeningCopy(f, trip));
  });
}

function drawOpeningCopy(f: Frame, trip: Trip): void {
  const x = MARGIN_X;
  f.text('GYEONGBU HIGH-SPEED LINE', x + 4, 340, { ...EYEBROW, alpha: f.tween(cues.title, 0.7) });
  drawReveal(f, {
    text: 'Seoul',
    at: [x - 4, 588],
    style: { ...DISPLAY, size: 208 },
    progress: f.tween(cues.title + 0.06, 0.9),
  });
  drawReveal(f, {
    text: 'Busan',
    at: [x - 4, 766],
    style: { ...DISPLAY, size: 208 },
    progress: f.tween(cues.title + 0.2, 0.9),
  });
  drawRule(f, { x: x + 4, y: 810, width: 620, progress: f.tween(cues.rule, 0.7) });
  drawCaption(f, {
    text: tripSummary(trip),
    x: x + 4,
    y: 862,
    alpha: f.tween(cues.rule + 0.2, 0.6),
  });
}

export function drawRoute(f: Frame, trip: Trip): void {
  const progress = tripProgress(f.time);
  f.route(trip.path, { color: palette.paper, width: 1.5, alpha: 0.22 });
  if (progress <= 0) {
    return;
  }
  f.route(trip.path, { color: palette.accent, width: 3, progress });
  f.circle(f.screen(pointAlongRoute(trip.path, progress)), 6.5, {
    fill: palette.accent,
    stroke: palette.ink,
    width: 2.5,
  });
}

function stationAlpha(f: Frame, stop: TripStop): number {
  return ramp(f.time, stop.time - 1.25, 0.45) * (1 - ramp(f.time, stop.time + 0.45, 0.55));
}

function stationNormal(trip: Trip, stop: TripStop): Vec2 {
  const before = pointAlongRoute(trip.path, Math.max(0, stop.fraction - 0.004));
  const after = pointAlongRoute(trip.path, Math.min(1, stop.fraction + 0.004));
  const dx = after[0] - before[0];
  const dy = -(after[1] - before[1]);
  const length = Math.hypot(dx, dy) || 1;
  return [dy / length, dx / length];
}

function drawStation(f: Frame, label: StationLabel): void {
  const { stop, origin, normal } = label;
  const align: 'left' | 'right' = normal[0] >= 0 ? 'left' : 'right';
  const push = stop.key === 'daejeon' ? 24 : 0;
  const textX = origin[0] + normal[0] * 60 + push;
  const textY = origin[1] + normal[1] * 60;
  const korean = { ...KOREAN, align };
  const latin = { ...LATIN, align };
  const width = Math.max(f.measureText(stop.korean, korean), f.measureText(stop.latin, latin));
  const plateX = align === 'left' ? textX - 20 : textX - width - 20;
  const inner: Vec2 = [origin[0] + normal[0] * 14, origin[1] + normal[1] * 14];
  const outer: Vec2 = [origin[0] + normal[0] * 48, origin[1] + normal[1] * 48];
  f.withAlpha(label.alpha, () => {
    f.circle(origin, 5.5, { fill: palette.ink, stroke: palette.paper, width: 2 });
    f.line(inner, outer, { stroke: palette.paper, lineWidth: 1.5, alpha: 0.55 });
    f.plate([plateX, textY - 52, width + 40, 122], {
      radius: 12,
      blur: 14,
      tint: '#0b0c0f',
      tintAlpha: 0.8,
      border: 'rgba(243, 238, 228, 0.14)',
      borderWidth: 1.5,
    });
    f.text(stop.korean, textX, textY + 8, korean);
    f.text(stop.latin, textX + (normal[0] >= 0 ? 2 : -2), textY + 48, latin);
  });
}

export function drawStations(f: Frame, trip: Trip): void {
  for (const stop of trip.stops) {
    if (stop.key === 'seoul' || stop.key === 'busan') {
      continue;
    }
    const alpha = stationAlpha(f, stop);
    if (alpha <= 0) {
      continue;
    }
    drawStation(f, { stop, origin: f.screen(stop.at), normal: stationNormal(trip, stop), alpha });
  }
}

const STOP_LABEL_STYLE = { font: fonts.mono, size: 26, weight: 500, letterSpacing: 3 } as const;
const stopLabelWidths = new Map<string, number>();

function stopLabelWidth(f: Frame, text: string): number {
  const cached = stopLabelWidths.get(text);
  if (cached !== undefined) {
    return cached;
  }
  const width = f.measureText(text, STOP_LABEL_STYLE);
  stopLabelWidths.set(text, width);
  return width;
}

function stopLabelCandidate(f: Frame, stop: TripStop): PlaceLabelCandidate<TripStop> {
  const rank = stop.key === 'busan' ? 3 : stop.key === 'seoul' ? 2 : 1;
  return {
    text: stop.latin,
    at: f.screen(stop.at),
    priority: rank,
    width: stopLabelWidth(f, stop.latin),
    data: stop,
  };
}

function drawStationLabel(f: Frame, placement: PlaceLabelPlacement<TripStop>): void {
  const { rect } = placement;
  const align = placement.side === 'left' ? 'right' : 'left';
  const x = placement.side === 'left' ? rect.x + rect.width : rect.x;
  f.text(placement.text, x, rect.y + rect.height / 2, {
    ...STOP_LABEL_STYLE,
    color: palette.paper,
    align,
    baseline: 'middle',
    strokeColor: palette.ink,
    strokeWidth: 6,
  });
}

export function drawStationLabels(f: Frame, trip: Trip): void {
  const alpha = ramp(f.time, cues.trace, 0.8) * (1 - ramp(f.time, cues.finale, 0.5));
  if (alpha <= 0) {
    return;
  }
  const placements = layoutPlaceLabels(
    f,
    trip.stops
      .filter((stop) => stop.key === 'seoul' || stop.key === 'busan')
      .map((stop) => stopLabelCandidate(f, stop)),
    {
      style: STOP_LABEL_STYLE,
      paddingX: 0,
      height: 26,
      gap: 10,
      inset: { left: 60, top: 60, right: 60, bottom: 140 },
    },
  );
  f.withAlpha(alpha, () => {
    for (const placement of placements) {
      drawStationLabel(f, placement);
    }
  });
}

function clockText(minutes: number): string {
  return `${Math.floor(minutes / 60)} h ${String(minutes % 60).padStart(2, '0')} min`;
}

export function drawReadout(f: Frame, trip: Trip): void {
  const alpha = ramp(f.time, cues.push + 0.5, 0.5) * (1 - ramp(f.time, cues.arrive - 0.5, 0.5));
  if (alpha <= 0) {
    return;
  }
  const progress = tripProgress(f.time);
  const clock = clockText(Math.round(clockMinutes(progress)));
  const speed = `${Math.round(speedKmh(trip, progress))} km/h`;
  f.text(`${(trip.km * progress).toFixed(1)} km`, RIGHT_X, 124, {
    font: fonts.mono,
    size: 42,
    weight: 500,
    align: 'right',
    baseline: 'alphabetic',
    color: palette.paper,
    alpha,
  });
  f.text(`${clock} · ${speed}`, RIGHT_X, 166, {
    font: fonts.mono,
    size: 28,
    letterSpacing: 1.5,
    align: 'right',
    baseline: 'alphabetic',
    color: palette.muted,
    alpha,
  });
}

export function drawProgressRule(f: Frame, trip: Trip): void {
  const alpha = ramp(f.time, cues.push + 0.9, 0.6) * (1 - ramp(f.time, cues.finale, 0.6));
  if (alpha <= 0) {
    return;
  }
  const progress = tripProgress(f.time);
  f.rect([MARGIN_X, RULE_Y, RULE_WIDTH, 1.5], { fill: palette.paper, alpha: alpha * 0.2 });
  f.rect([MARGIN_X, RULE_Y - 0.75, RULE_WIDTH * progress, 3], { fill: palette.accent, alpha });
  for (const stop of trip.stops.slice(1)) {
    const x = MARGIN_X + RULE_WIDTH * stop.fraction;
    f.rect([x - 0.75, RULE_Y - 7, 1.5, 15], { fill: palette.paper, alpha: alpha * 0.55 });
  }
}

export function drawFinale(f: Frame, trip: Trip): void {
  const alpha = ramp(f.time, cues.finale, 0.5);
  if (alpha <= 0) {
    return;
  }
  const x = MARGIN_X;
  f.withAlpha(alpha, () => {
    f.text('ARRIVAL · 부산', x + 4, 424, { ...EYEBROW, alpha: f.tween(cues.finale, 0.7) });
    drawReveal(f, {
      text: 'Busan',
      at: [x - 6, 670],
      style: { ...DISPLAY, size: 252 },
      progress: f.tween(cues.finale + 0.05, 0.85),
    });
    drawRule(f, { x: x + 4, y: 724, width: 640, progress: f.tween(cues.finale + 0.25, 0.65) });
    drawCaption(f, {
      text: `${tripSummary(trip)} · ${trip.stops.length} stops`,
      x: x + 4,
      y: 776,
      alpha: f.tween(cues.finale + 0.45, 0.7),
    });
  });
}

export function drawHeadTrail(f: Frame, trip: Trip): void {
  const progress = tripProgress(f.time);
  if (progress <= 0) {
    return;
  }
  f.circle(f.screen(pointAt(trip, f.time)), 22, { fill: palette.accent, alpha: 0.14 });
}
