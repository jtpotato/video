/** @layout Singapore signature devices: frosted line-pill strip and compact featured-stop callout */

import {
  type Draw,
  drawFitBox,
  drawPillStrip,
  type FitBoxOptions,
  type Frame,
  inkBaseline,
  type LonLat,
  measureFitBox,
  PILL_STRIP_PLATE,
  type TextStyle,
} from '@video/renderer';

import { design } from './design.ts';

const SHEET_SCALE = 1.3;
const PILL_HEIGHT = Math.round(Number(design.components.marker.pillHeight ?? 44) * SHEET_SCALE);
const PILL_RADIUS = Math.round(Number(design.components.marker.pillRadius ?? 22) * SHEET_SCALE);
const PILL_PAD_X = Math.round(18 * SHEET_SCALE);
const PILL_GAP = Math.round(10 * SHEET_SCALE);
const CARD_PAD = Math.round(12 * SHEET_SCALE);
const PILL_FONT_SIZE = Math.round(20 * SHEET_SCALE);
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

function lineEntries(names: readonly string[]): { label: string; colour: string }[] {
  return names.map((key) => ({
    label: LINE_NAMES[key] ?? key.toUpperCase(),
    colour: design.colour.role.line[key] ?? design.colour.role.muted,
  }));
}

export function lineStrip(names: readonly string[]): Draw {
  return (frame: Frame): void => {
    drawPillStrip(
      frame,
      lineEntries(names),
      {
        fontFamily: design.type.role.code.fontFamily ?? design.type.family.mono,
        fontWeight: design.type.role.code.weight ?? 700,
        fontSize: PILL_FONT_SIZE,
        pillHeight: PILL_HEIGHT,
        pillRadius: PILL_RADIUS,
        paddingX: PILL_PAD_X,
        gap: PILL_GAP,
        cardPadding: CARD_PAD,
        plate: PILL_STRIP_PLATE,
      },
      [design.space.margin, design.space.margin],
    );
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
