/** @layout Quake film typography: title block, running date, largest-quake ledger, callout, end card */

import {
  createOffscreenSurface,
  easeOutCubic,
  type FittedText,
  fitText,
  type Frame,
  type OffscreenSurface,
  platformEpoch,
  projectGlobe,
} from '@video/renderer';

import {
  AMBER,
  cues,
  H,
  LEAD,
  MARGIN,
  MONO,
  MONTHS,
  MUTED,
  PAPER,
  SANS,
  SERIF,
  type Shot,
  viewOf,
  W,
} from './film.ts';
import type { Beat } from './quakes.ts';

const LABEL_SPACING = 2.6;
const PLACE_WIDTH = 390;
const PLACE_FLOOR = 24;
const CALLOUT_PLATE = { x: 1224, y: 290, w: 600, h: 222 };
const CALLOUT_PAD = 40;

let calloutCache: { key: string; surface: OffscreenSurface } | undefined;
const placeCache = new Map<string, FittedText>();

function dayLabel(date: Date): string {
  return `${date.getUTCDate()} ${MONTHS[date.getUTCMonth()]}`;
}

function shortDate(iso: string): string {
  const date = new Date(iso);
  return `${date.getUTCDate()} ${MONTHS[date.getUTCMonth()]!.slice(0, 3)}`;
}

function compactDate(iso: string): string {
  const date = new Date(iso);
  return `${date.getUTCDate()} ${MONTHS[date.getUTCMonth()]!.slice(0, 3).toUpperCase()} ${date.getUTCFullYear()}`;
}

function longDate(iso: string): string {
  const date = new Date(iso);
  return `${date.getUTCDate()} ${MONTHS[date.getUTCMonth()]} ${date.getUTCFullYear()}`;
}

function spanLabel(shot: Shot): string {
  const first = new Date(shot.reel.first * 1000);
  const last = new Date(shot.reel.last * 1000);
  return `${dayLabel(first)} to ${dayLabel(last)} ${last.getUTCFullYear()}`;
}

interface KickerOptions {
  alpha?: number;
  color?: string;
}

function kicker(f: Frame, text: string, at: [number, number], options: KickerOptions = {}): void {
  f.text(text, at[0], at[1], {
    font: MONO,
    size: 26,
    weight: 500,
    color: options.color ?? AMBER,
    letterSpacing: LABEL_SPACING,
    alpha: options.alpha,
    align: 'left',
  });
}

function titleScrim(f: Frame): void {
  f.gradient({
    from: [0, 0],
    to: [1260, 0],
    rect: [0, 0, 1260, H],
    stops: [
      { offset: 0, color: 'rgba(5, 6, 10, 0.96)' },
      { offset: 0.6, color: 'rgba(5, 6, 10, 0.88)' },
      { offset: 0.84, color: 'rgba(5, 6, 10, 0.52)' },
      { offset: 1, color: 'rgba(5, 6, 10, 0)' },
    ],
  });
}

export function drawTitle(f: Frame, shot: Shot): void {
  const a = f.tween(cues.title, 0.9, easeOutCubic);
  const lift = (1 - a) * 26;
  f.withAlpha(a, () => {
    titleScrim(f);
    f.rect([MARGIN, 340 + lift, 118, 4], { fill: AMBER });
    kicker(f, 'USGS EARTHQUAKE CATALOGUE  ·  M4.5 AND ABOVE', [MARGIN, 386 + lift]);
    const display = { font: SERIF, size: 200, color: PAPER, align: 'left' as const };
    f.text('30 days', MARGIN - 6, 600 + lift, display);
    f.text('of earthquakes', MARGIN - 6, 766 + lift, display);
    f.text('Every quake the USGS recorded between', MARGIN + 4, 888 + lift, {
      font: SANS,
      size: 32,
      color: LEAD,
      align: 'left',
    });
    f.text(spanLabel(shot), MARGIN + 4, 932 + lift, {
      font: SANS,
      size: 32,
      color: PAPER,
      align: 'left',
    });
  });
}

export function drawClock(f: Frame, shot: Shot): void {
  const span = Math.max(1, shot.reel.last - shot.reel.first);
  const progress = Math.max(0, Math.min(1, (shot.date.getTime() / 1000 - shot.reel.first) / span));
  const start = new Date(shot.reel.first * 1000);
  f.text(dayLabel(shot.date), MARGIN, 962, {
    font: SERIF,
    size: 96,
    color: PAPER,
    align: 'left',
  });
  kicker(f, `${shot.seen} EARTHQUAKES SINCE ${dayLabel(start).toUpperCase()}`, [MARGIN + 4, 1008]);
  f.rect([MARGIN + 4, 1028, 540, 2], { fill: 'rgba(245,240,230,0.16)' });
  f.rect([MARGIN + 4, 1028, 540 * progress, 2], { fill: AMBER });
}

function fittedPlace(f: Frame, place: string): FittedText {
  const key = `${platformEpoch()}|${place}`;
  const cached = placeCache.get(key);
  if (cached) {
    return cached;
  }
  const fitted = fitText(f, place, {
    style: { font: SANS, size: 25, color: MUTED },
    maxWidth: PLACE_WIDTH,
    minSize: PLACE_FLOOR,
  });
  placeCache.set(key, fitted);
  return fitted;
}

function ledgerRow(f: Frame, beat: Beat, index: number, right: number): void {
  const alpha = f.tween(beat.born, 0.5, easeOutCubic);
  if (alpha <= 0) {
    return;
  }
  const { row } = beat;
  const y = 214 + index * 108;
  const x = right + (1 - alpha) * 28;
  const mag = `M ${row.mag.toFixed(1)}`;
  const style = { font: SERIF, size: 64, color: PAPER, align: 'right' as const };
  const width = f.measureText(mag, style);
  f.withAlpha(alpha, () => {
    f.text(mag, x, y, style);
    f.text(shortDate(row.time), x - width - 22, y - 7, {
      font: MONO,
      size: 24,
      color: MUTED,
      align: 'right',
      letterSpacing: 1.4,
    });
    const place = fittedPlace(f, row.place);
    f.text(place.text, x, y + 36, { ...place.style, align: 'right' });
    f.rect([right - 430, y + 56, 430, 1], { fill: 'rgba(245,240,230,0.14)' });
  });
}

export function drawLedger(f: Frame, shot: Shot): void {
  const right = W - MARGIN;
  f.text('LARGEST SO FAR', right, 152, {
    font: MONO,
    size: 24,
    weight: 500,
    color: AMBER,
    align: 'right',
    letterSpacing: LABEL_SPACING,
  });
  shot.reel.top.forEach((beat, index) => ledgerRow(f, beat, index, right));
}

function pulseRings(f: Frame, x: number, y: number, alpha: number): void {
  const { ctx } = f;
  ctx.save();
  ctx.globalCompositeOperation = 'lighter';
  for (let ring = 0; ring < 3; ring++) {
    const phase = (f.time * 0.55 + ring / 3) % 1;
    const radius = 14 + phase * 92;
    ctx.strokeStyle = `rgba(255, 183, 3, ${((1 - phase) * 0.75 * alpha).toFixed(3)})`;
    ctx.lineWidth = 1.6;
    ctx.beginPath();
    ctx.arc(x, y, radius, 0, Math.PI * 2);
    ctx.stroke();
  }
  ctx.restore();
}

function paintCalloutPlate(layer: Frame): void {
  const { w, h } = CALLOUT_PLATE;
  layer.ctx.save();
  layer.ctx.shadowColor = 'rgba(0, 0, 0, 0.35)';
  layer.ctx.shadowBlur = 18;
  layer.ctx.shadowOffsetY = 6;
  layer.roundedRect([CALLOUT_PAD, CALLOUT_PAD, w, h], 20, {
    fill: 'rgba(10, 11, 16, 0.88)',
    stroke: 'rgba(245, 240, 230, 0.18)',
    width: 1,
  });
  layer.ctx.restore();
}

function paintCalloutText(layer: Frame, beat: Beat): void {
  layer.text(`M ${beat.row.mag.toFixed(1)}`, CALLOUT_PAD + 36, CALLOUT_PAD + 108, {
    font: SERIF,
    size: 108,
    color: PAPER,
    align: 'left',
  });
  layer.text(beat.row.place, CALLOUT_PAD + 40, CALLOUT_PAD + 162, {
    font: SANS,
    size: 30,
    color: PAPER,
    align: 'left',
  });
  kicker(
    layer,
    `${compactDate(beat.row.time)}  ·  ${Math.round(beat.row.depthKm)} KM DEEP`,
    [CALLOUT_PAD + 40, CALLOUT_PAD + 198],
    { color: MUTED },
  );
}

function calloutSurface(f: Frame, beat: Beat): OffscreenSurface | undefined {
  const key = `${platformEpoch()}|${beat.row.time}|${beat.row.mag}|${beat.row.place}|${beat.row.depthKm}`;
  if (calloutCache && calloutCache.key === key) {
    return calloutCache.surface;
  }
  const { w, h } = CALLOUT_PLATE;
  const width = w + CALLOUT_PAD * 2;
  const height = h + CALLOUT_PAD * 2;
  const surface = createOffscreenSurface(width, height);
  if (!surface) {
    return undefined;
  }
  const layer = f.child(surface.ctx, f.camera, { width, height });
  paintCalloutPlate(layer);
  paintCalloutText(layer, beat);
  calloutCache = { key, surface };
  return surface;
}

function callout(f: Frame, beat: Beat, at: [number, number], alpha: number): void {
  const surface = calloutSurface(f, beat);
  if (!surface) {
    return;
  }
  const { x, y, h } = CALLOUT_PLATE;
  const anchor: [number, number] = [x - 30, y + h / 2];
  f.ctx.save();
  f.ctx.strokeStyle = `rgba(255, 183, 3, ${(0.8 * alpha).toFixed(3)})`;
  f.ctx.lineWidth = 1.5;
  f.ctx.beginPath();
  f.ctx.moveTo(at[0], at[1]);
  f.ctx.lineTo(anchor[0], anchor[1]);
  f.ctx.stroke();
  f.ctx.globalAlpha *= alpha;
  f.ctx.drawImage(surface.canvas, x - CALLOUT_PAD, y - CALLOUT_PAD);
  f.ctx.restore();
}

export function drawHighlight(f: Frame, shot: Shot): void {
  const beat = shot.reel.top[0];
  if (!beat) {
    return;
  }
  const alpha = f.tween(cues.top + 1.2, 0.6, easeOutCubic);
  if (alpha <= 0) {
    return;
  }
  const [x, y, z] = projectGlobe([beat.row.lon, beat.row.lat], viewOf(f, shot));
  if (z <= 0.05) {
    return;
  }
  pulseRings(f, x, y, alpha);
  f.circle([x, y], 7, { fill: PAPER, alpha });
  callout(f, beat, [x, y], alpha);
}

function biggestBeat(beats: readonly Beat[]): Beat | undefined {
  return beats.reduce<Beat | undefined>(
    (best, beat) => (best === undefined || beat.row.mag > best.row.mag ? beat : best),
    undefined,
  );
}

function endLines(shot: Shot): [string, string] {
  const { top, beats } = shot.reel;
  const biggest = top[0] ?? biggestBeat(beats);
  if (!biggest) {
    return ['', ''];
  }
  const place = biggest.row.place.charAt(0).toLowerCase() + biggest.row.place.slice(1);
  const words = ['None', 'One', 'Two', 'Three', 'Four', 'Five', 'Six', 'Seven', 'Eight', 'Nine'];
  const count = words[top.length] ?? String(top.length);
  return [
    `${count} of them reached magnitude 6 or greater.`,
    `The largest, M ${biggest.row.mag.toFixed(1)}, struck ${place} on ${longDate(biggest.row.time)}.`,
  ];
}

export function drawOutro(f: Frame, shot: Shot): void {
  const a = f.tween(cues.outro, 1.1, easeOutCubic);
  const lift = (1 - a) * 22;
  const [lineOne, lineTwo] = endLines(shot);
  f.rect([0, 0, W, H], { fill: `rgba(5, 6, 10, ${(0.78 * a).toFixed(3)})` });
  f.withAlpha(a, () => {
    const display = { font: SERIF, size: 172, color: PAPER, align: 'center' as const };
    f.text(`${shot.reel.beats.length} earthquakes`, W / 2, 520 + lift, display);
    f.text('in thirty days.', W / 2, 704 + lift, display);
    const margin = { font: SANS, size: 35, color: MUTED, align: 'center' as const };
    f.text(lineOne, W / 2, 826, margin);
    f.text(lineTwo, W / 2, 874, margin);
    f.text(
      'USGS Earthquake Hazards Program  ·  NASA Blue Marble  ·  VIIRS Black Marble',
      W / 2,
      1010,
      { font: MONO, size: 24, color: MUTED, align: 'center', letterSpacing: LABEL_SPACING },
    );
  });
}
