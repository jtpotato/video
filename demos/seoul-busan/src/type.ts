/** @layout Seoul–Busan typography: opening lockup, glowing route, map labels, station plates, readout, and finale */

import {
  easeInOutCubic,
  type Frame,
  pointAlongRoute,
  type TextStyle,
  type Vec2,
} from '@video/renderer';

import { ramp } from './ease.ts';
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
const PLATE_GAP = 24;
const PLATE_PAD = 28;
const PLATE_HEIGHT = 112;

const DISPLAY: TextStyle = {
  font: fonts.display,
  color: palette.paper,
  baseline: 'alphabetic',
  align: 'left',
};
const EYEBROW: TextStyle = {
  font: fonts.mono,
  size: 28,
  weight: 500,
  letterSpacing: 7,
  color: palette.accent,
  align: 'left',
  baseline: 'alphabetic',
};
const CAPTION: TextStyle = {
  font: fonts.mono,
  size: 28,
  letterSpacing: 1.5,
  color: palette.muted,
  baseline: 'alphabetic',
};
const MAP_LABEL: TextStyle = {
  font: fonts.mono,
  size: 24,
  weight: 500,
  letterSpacing: 3,
  color: palette.paper,
  baseline: 'middle',
  strokeColor: palette.ink,
  strokeWidth: 6,
};
const PLATE_KOREAN: TextStyle = {
  font: fonts.korean,
  size: 44,
  weight: 500,
  align: 'left',
  baseline: 'alphabetic',
  color: palette.paper,
};
const PLATE_LATIN: TextStyle = {
  font: fonts.mono,
  size: 24,
  weight: 500,
  letterSpacing: 5,
  align: 'left',
  baseline: 'alphabetic',
  color: palette.muted,
};
const HEADLIGHT_RADIUS = 660;
const READOUT_HZ = 4;

function rgba(hex: string, alpha: number): string {
  const value = Number.parseInt(hex.slice(1), 16);
  const r = (value >> 16) & 255;
  const g = (value >> 8) & 255;
  const b = value & 255;
  return `rgba(${r}, ${g}, ${b}, ${alpha})`;
}

const HEADLIGHT_STOPS: readonly (readonly [number, string])[] = [
  [0, rgba(palette.accent, 0.12)],
  [0.32, rgba(palette.accent, 0.045)],
  [1, rgba(palette.accent, 0)],
];

const RIM_STOPS: readonly (readonly [number, string])[] = [
  [0, 'rgba(126, 164, 214, 0.26)'],
  [0.55, 'rgba(126, 164, 214, 0.06)'],
  [1, 'rgba(126, 164, 214, 0)'],
];

interface RevealSpec {
  text: string;
  at: Vec2;
  style: TextStyle;
  progress: number;
}

function drawReveal(f: Frame, spec: RevealSpec): void {
  if (spec.progress <= 0) {
    return;
  }
  const size = spec.style.size ?? 64;
  const width = f.measureText(spec.text, spec.style) + 64;
  const clipH = size * 1.42 * spec.progress;
  const bottom = spec.at[1] + size * 0.38;
  f.withClip({ rect: [spec.at[0] - 28, bottom - clipH, width, clipH] }, () => {
    f.text(spec.text, spec.at[0], spec.at[1], spec.style);
  });
}

interface RuleSpec {
  x: number;
  y: number;
  width: number;
  progress: number;
}

interface CaptionSpec {
  text: string;
  x: number;
  y: number;
  alpha: number;
}

function drawRule(f: Frame, spec: RuleSpec): void {
  f.rect([spec.x, spec.y, spec.width * spec.progress, 1.5], { fill: palette.paper, alpha: 0.22 });
  f.rect([spec.x, spec.y - 1, 96 * spec.progress, 3.5], { fill: palette.accent });
}

function drawCaption(f: Frame, spec: CaptionSpec): void {
  f.text(spec.text, spec.x, spec.y, { ...CAPTION, align: 'left', alpha: spec.alpha });
}

export function drawOpening(f: Frame, trip: Trip): void {
  const out = ramp(f.time, cues.titleOut, 0.4, easeInOutCubic);
  if (out >= 1) {
    return;
  }
  f.withAlpha(1 - out, () => {
    f.withTransform({ translate: [-28 * out, 0] }, () => drawOpeningCopy(f, trip));
  });
}

function drawOpeningCopy(f: Frame, trip: Trip): void {
  const x = MARGIN_X;
  f.text('GYEONGBU HIGH-SPEED LINE', x + 4, 340, {
    ...EYEBROW,
    alpha: f.tween(cues.title - 0.3, 0.35),
  });
  drawReveal(f, {
    text: 'Seoul',
    at: [x - 4, 588],
    style: { ...DISPLAY, size: 208 },
    progress: f.tween(cues.title - 0.3, 0.4),
  });
  drawReveal(f, {
    text: 'Busan',
    at: [x - 4, 766],
    style: { ...DISPLAY, size: 208 },
    progress: f.tween(cues.title - 0.18, 0.55),
  });
  drawRule(f, { x: x + 4, y: 810, width: 620, progress: f.tween(cues.rule, 0.7) });
  drawCaption(f, {
    text: tripSummary(trip),
    x: x + 4,
    y: 862,
    alpha: f.tween(cues.rule + 0.2, 0.6),
  });
}

export function drawHeadlight(f: Frame, trip: Trip): void {
  const progress = tripProgress(f.time);
  if (progress <= 0) {
    return;
  }
  const [x, y] = f.screen(pointAt(trip, f.time));
  const ctx = f.ctx;
  const reach = HEADLIGHT_RADIUS;
  const pool = ctx.createRadialGradient(x, y, 0, x, y, reach);
  for (const [offset, color] of HEADLIGHT_STOPS) {
    pool.addColorStop(offset, color);
  }
  ctx.save();
  ctx.globalCompositeOperation = 'lighter';
  ctx.fillStyle = pool;
  ctx.fillRect(x - reach, y - reach, reach * 2, reach * 2);
  ctx.restore();
}

export function drawRim(f: Frame): void {
  f.gradient({
    type: 'linear',
    from: [f.width, 0],
    to: [f.width * 0.18, f.height],
    stops: RIM_STOPS,
    blend: 'soft-light',
  });
}

export function drawRoute(f: Frame, trip: Trip): void {
  const reveal = ramp(f.time, cues.trace - 0.55, 1.1, easeInOutCubic);
  if (reveal > 0) {
    f.route(trip.path, { color: palette.paper, width: 2, alpha: 0.26 * reveal });
  }
  const progress = tripProgress(f.time);
  if (progress <= 0) {
    return;
  }
  f.route(trip.path, { color: palette.accent, width: 10, alpha: 0.09, progress });
  f.route(trip.path, { color: palette.glow, width: 4.6, alpha: 0.3, progress });
  f.route(trip.path, { color: palette.accent, width: 2.6, progress });
}

export function drawHead(f: Frame, trip: Trip): void {
  const progress = tripProgress(f.time);
  if (progress <= 0) {
    return;
  }
  const at = f.screen(pointAlongRoute(trip.path, progress));
  f.circle(at, 9, {
    fill: palette.paper,
    stroke: palette.accent,
    width: 3,
    shadowColor: palette.accent,
    shadowBlur: 26,
  });
}

function callAlpha(f: Frame, stop: TripStop): number {
  if (!stop.call) {
    return 0;
  }
  const arrive = ramp(f.time, stop.time - 1.25, 0.25);
  const leave = ramp(f.time, stop.time + 0.45, 0.55, easeInOutCubic);
  return arrive * (1 - leave);
}

function labelAlpha(f: Frame, stop: TripStop): number {
  const base = ramp(f.time, cues.trace, 0.8) * (1 - ramp(f.time, cues.finale, 0.5));
  if (!stop.call) {
    return base;
  }
  return base * (1 - ramp(f.time, stop.time - 1.45, 0.2));
}

function edgeFade(x: number, y: number): number {
  const bottom = 1 - ramp(y, 880, 80, easeInOutCubic);
  const top = ramp(y, 40, 60, easeInOutCubic);
  const left = ramp(x, 40, 60, easeInOutCubic);
  const right = 1 - ramp(x, 1920 - 100, 60, easeInOutCubic);
  return bottom * top * left * right;
}

function drawMapLabel(f: Frame, stop: TripStop, origin: Vec2, alpha: number): void {
  const fade = alpha * edgeFade(origin[0], origin[1]);
  if (fade <= 0) {
    return;
  }
  const width = f.measureText(stop.label, MAP_LABEL);
  const flip = origin[0] + width + 46 > 1920 - 40;
  const x = flip ? origin[0] - 16 : origin[0] + 16;
  f.circle(origin, 5, { fill: palette.ink, stroke: palette.paper, width: 2, alpha: fade });
  f.text(stop.label, x, origin[1], { ...MAP_LABEL, align: flip ? 'right' : 'left', alpha: fade });
}

export function drawMapLabels(f: Frame, trip: Trip): void {
  for (const stop of trip.stops) {
    drawMapLabel(f, stop, f.screen(stop.at), labelAlpha(f, stop));
  }
}

function drawCall(f: Frame, stop: TripStop, origin: Vec2, alpha: number): void {
  const width =
    Math.max(f.measureText(stop.korean, PLATE_KOREAN), f.measureText(stop.latin, PLATE_LATIN)) +
    PLATE_PAD * 2;
  const x = origin[0] + PLATE_GAP + (1 - alpha) * 16;
  const y = origin[1] - PLATE_HEIGHT / 2;
  f.withAlpha(alpha, () => {
    f.circle(origin, 6.5, { fill: palette.ink, stroke: palette.paper, width: 2.5 });
    f.plate([x, y, width, PLATE_HEIGHT], {
      radius: 14,
      blur: 0,
      tint: '#0b0c0f',
      tintAlpha: 0.88,
      border: 'rgba(243, 238, 228, 0.18)',
      borderWidth: 1.5,
    });
    f.text(stop.korean, x + PLATE_PAD, y + 58, PLATE_KOREAN);
    f.text(stop.latin, x + PLATE_PAD + 1, y + 95, PLATE_LATIN);
  });
}

export function drawCalls(f: Frame, trip: Trip): void {
  for (const stop of trip.stops) {
    const alpha = callAlpha(f, stop);
    if (alpha > 0) {
      drawCall(f, stop, f.screen(stop.at), alpha);
    }
  }
}

function clockText(minutes: number): string {
  return `${Math.floor(minutes / 60)} h ${String(minutes % 60).padStart(2, '0')} min`;
}

export function drawReadout(f: Frame, trip: Trip): void {
  const enter = ramp(f.time, cues.readout, 0.5);
  const leave = ramp(f.time, cues.finale, 0.3, easeInOutCubic);
  const alpha = enter * (1 - leave);
  if (alpha <= 0) {
    return;
  }
  const shown = Math.floor(f.time * READOUT_HZ) / READOUT_HZ;
  const progress = tripProgress(shown);
  const clock = clockText(Math.round(clockMinutes(progress)));
  const speed = `${Math.round(speedKmh(trip, progress))} km/h`;
  f.text(`${(trip.km * progress).toFixed(1)} km`, RIGHT_X, 148, {
    font: fonts.mono,
    size: 68,
    weight: 500,
    align: 'right',
    baseline: 'alphabetic',
    color: palette.paper,
    alpha,
  });
  f.text(`${clock} · ${speed}`, RIGHT_X, 196, {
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
  const alpha = ramp(f.time, cues.readout + 0.1, 0.6) * (1 - ramp(f.time, cues.finale, 0.6));
  if (alpha <= 0) {
    return;
  }
  const progress = tripProgress(f.time);
  f.rect([MARGIN_X, RULE_Y, RULE_WIDTH, 1.5], { fill: palette.paper, alpha: alpha * 0.22 });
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
      alpha,
    });
  });
}

export function drawOutro(f: Frame, width: number, height: number): void {
  const fade = ramp(f.time, cues.outro + 0.2, 0.3, easeInOutCubic);
  if (fade > 0) {
    f.rect([0, 0, width, height], { fill: palette.ink, alpha: fade });
  }
}
