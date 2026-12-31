/** @layout Singapore signature devices: frosted line-pill strip and compact featured-stop callout */

import {
  type Draw,
  drawFitBox,
  type FitBoxOptions,
  type Frame,
  inkBaseline,
  type LonLat,
  measureFitBox,
  type TextStyle,
} from '@video/renderer';

import { design } from './design.ts';

const PILL_HEIGHT = Number(design.components.marker.pillHeight ?? 44);
const PILL_RADIUS = Number(design.components.marker.pillRadius ?? 22);
const PILL_PAD_X = 18;
const PILL_GAP = 10;
const CARD_PAD = 12;
const CALLOUT_PAD_X = 14;
const CALLOUT_PAD_Y = 10;
const CALLOUT_PIN_CLEARANCE = 40;
const CALLOUT_NAME_SIZE = 30;
const CHIP_GAP = 10;
const CHIP_CODE = design.components.code;
const CHIP_FONT_SIZE = CHIP_CODE.fontSize ?? 18;
const CHIP_HEIGHT = Math.round(CHIP_FONT_SIZE * (CHIP_CODE.heightRatio ?? 1.6));
const CHIP_PAD_X = CHIP_CODE.paddingX ?? 9;
const CHIP_RADIUS = CHIP_CODE.radius ?? 14;

const LINE_NAMES: Readonly<Record<string, string>> = {
  nsl: 'NSL',
  ewl: 'EWL',
  tel: 'TEL',
  bus: 'BUS',
  dtl: 'DTL',
  ccl: 'CCL',
  nel: 'NEL',
};

function ramp(value: number): number {
  const t = Math.max(0, Math.min(1, value));
  return t * t * (3 - 2 * t);
}

function pillStyle(): TextStyle {
  return { ...design.type.role.code, fontSize: 20, color: '#ffffff' };
}

function pillOptions(colour: string): FitBoxOptions {
  return { paddingX: PILL_PAD_X, minHeight: PILL_HEIGHT, radius: PILL_RADIUS, fill: colour };
}

function pillWidth(frame: Frame, label: string, colour: string): number {
  return measureFitBox(frame, { text: label, style: pillStyle() }, pillOptions(colour)).width;
}

function lineEntries(names: readonly string[]): { label: string; colour: string }[] {
  return names.map((key) => ({
    label: LINE_NAMES[key] ?? key.toUpperCase(),
    colour: design.colour.role.line[key] ?? design.colour.role.muted,
  }));
}

const STRIP_PLATE = {
  ...design.components.plate,
  radius: 16,
  blur: 12,
  tint: '#ffffff',
  tintAlpha: 0.97,
  border: 'rgba(16, 21, 28, 0.16)',
  borderWidth: 1.5,
  shadowBlur: 14,
  shadowOffsetY: 4,
} as const;

export function lineStrip(names: readonly string[]): Draw {
  return (frame: Frame): void => {
    const entries = lineEntries(names);
    const total =
      entries.reduce((sum, entry) => sum + pillWidth(frame, entry.label, entry.colour), 0) +
      PILL_GAP * Math.max(0, entries.length - 1);
    const width = total + CARD_PAD * 2;
    const height = PILL_HEIGHT + CARD_PAD * 2;
    frame.plate([design.space.margin, design.space.margin, width, height], STRIP_PLATE, () => {
      let cursor = design.space.margin + CARD_PAD;
      const y = design.space.margin + CARD_PAD;
      for (const entry of entries) {
        const layout = drawFitBox(
          frame,
          [cursor, y],
          { text: entry.label, style: pillStyle() },
          pillOptions(entry.colour),
        );
        cursor += layout.width + PILL_GAP;
      }
    });
  };
}

export interface FeaturedStopOptions {
  at: LonLat;
  name: string;
  code: string;
  colour: string;
  referenceZoom: number;
  revealAt?: number;
}

function chipStyle(): TextStyle {
  return {
    ...design.type.role.code,
    fontSize: CHIP_FONT_SIZE,
    fontWeight: CHIP_CODE.fontWeight ?? 700,
    fontFamily: CHIP_CODE.fontFamily ?? design.type.family.mono,
    color: CHIP_CODE.color ?? '#ffffff',
  };
}

function chipOptions(colour: string): FitBoxOptions {
  return { paddingX: CHIP_PAD_X, minHeight: CHIP_HEIGHT, radius: CHIP_RADIUS, fill: colour };
}

function calloutMetrics(frame: Frame, options: FeaturedStopOptions) {
  const nameStyle = { ...design.type.role.labelPrimary, fontSize: CALLOUT_NAME_SIZE };
  const nameInk = frame.measureTextInk(options.name, nameStyle);
  const chip = measureFitBox(
    frame,
    { text: options.code, style: chipStyle() },
    chipOptions(options.colour),
  );
  const width = nameInk.width + CHIP_GAP + chip.width + CALLOUT_PAD_X * 2;
  const height = Math.max(nameInk.height, chip.height) + CALLOUT_PAD_Y * 2;
  return { nameStyle, nameInk, chip, width, height };
}

const CALLOUT_PLATE = {
  ...design.components.plate,
  radius: 12,
  shadowBlur: 14,
  shadowOffsetY: 4,
} as const;

function drawCalloutContent(
  frame: Frame,
  options: FeaturedStopOptions,
  box: { x: number; y: number; width: number; height: number },
  metrics: ReturnType<typeof calloutMetrics>,
): void {
  const cy = box.y + box.height / 2;
  frame.text(options.name, box.x + CALLOUT_PAD_X, inkBaseline(metrics.nameInk, cy), {
    ...metrics.nameStyle,
    align: 'left',
    baseline: 'alphabetic',
  });
  const chipX = box.x + CALLOUT_PAD_X + metrics.nameInk.width + CHIP_GAP;
  drawFitBox(
    frame,
    [chipX, cy - metrics.chip.height / 2],
    { text: options.code, style: chipStyle() },
    chipOptions(options.colour),
  );
}

export function featuredStopCallout(options: FeaturedStopOptions): Draw {
  return (frame: Frame): void => {
    const revealAt = options.revealAt ?? 0;
    const alpha = ramp((frame.time - revealAt) / design.motion.duration.fade);
    if (alpha <= 0.004) {
      return;
    }
    const [x, y] = frame.screen(options.at, frame.camera);
    const metrics = calloutMetrics(frame, options);
    const box = {
      x: x - metrics.width / 2,
      y: y - CALLOUT_PIN_CLEARANCE - metrics.height,
      width: metrics.width,
      height: metrics.height,
    };
    frame.withAlpha(alpha, () => {
      frame.plate([box.x, box.y, box.width, box.height], CALLOUT_PLATE, () =>
        drawCalloutContent(frame, options, box, metrics),
      );
    });
  };
}
