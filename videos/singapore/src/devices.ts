/** @layout Singapore signature devices: frosted line-pill strip and compact featured-stop callout */

import type { Draw, Frame, LonLat } from '@video/renderer';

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
const CHIP_FONT_SIZE = 18;
const CHIP_HEIGHT = 28;
const CHIP_PAD_X = 9;
const CHIP_GAP = 10;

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

function pillWidth(frame: Frame, name: string): number {
  const style = { ...design.type.role.code, fontSize: 20 };
  return frame.measureText(name, style) + PILL_PAD_X * 2;
}

function drawPills(frame: Frame, names: readonly string[]): void {
  const style = { ...design.type.role.code, fontSize: 20, color: '#ffffff' };
  let x = design.space.margin + CARD_PAD;
  const y = design.space.margin + CARD_PAD;
  for (const key of names) {
    const label = LINE_NAMES[key] ?? key.toUpperCase();
    const colour = design.colour.role.line[key] ?? design.colour.role.muted;
    const width = pillWidth(frame, label);
    frame.roundedRect([x, y, width, PILL_HEIGHT], PILL_RADIUS, { fill: colour });
    frame.text(label, x + width / 2, y + PILL_HEIGHT / 2, {
      ...style,
      align: 'center',
      baseline: 'middle',
    });
    x += width + PILL_GAP;
  }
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
    const total =
      names.reduce((sum, key) => sum + pillWidth(frame, LINE_NAMES[key] ?? key.toUpperCase()), 0) +
      PILL_GAP * Math.max(0, names.length - 1);
    const width = total + CARD_PAD * 2;
    const height = PILL_HEIGHT + CARD_PAD * 2;
    frame.plate([design.space.margin, design.space.margin, width, height], STRIP_PLATE, () =>
      drawPills(frame, names),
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

function chipStyle() {
  return {
    ...design.type.role.code,
    fontSize: CHIP_FONT_SIZE,
    fontWeight: 700,
    color: '#ffffff',
  };
}

function calloutMetrics(frame: Frame, options: FeaturedStopOptions) {
  const nameStyle = { ...design.type.role.labelPrimary, fontSize: CALLOUT_NAME_SIZE };
  const nameWidth = frame.measureText(options.name, nameStyle);
  const chipWidth = frame.measureText(options.code, chipStyle()) + CHIP_PAD_X * 2;
  const width = nameWidth + CHIP_GAP + chipWidth + CALLOUT_PAD_X * 2;
  const height = Math.max(CALLOUT_NAME_SIZE, CHIP_HEIGHT) + CALLOUT_PAD_Y * 2;
  return { nameStyle, nameWidth, chipWidth, width, height };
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
  frame.text(options.name, box.x + CALLOUT_PAD_X, cy, {
    ...metrics.nameStyle,
    baseline: 'middle',
  });
  const chipX = box.x + CALLOUT_PAD_X + metrics.nameWidth + CHIP_GAP;
  frame.roundedRect(
    [chipX, cy - CHIP_HEIGHT / 2, metrics.chipWidth, CHIP_HEIGHT],
    CHIP_HEIGHT / 2,
    {
      fill: options.colour,
    },
  );
  frame.text(options.code, chipX + metrics.chipWidth / 2, cy, {
    ...chipStyle(),
    align: 'center',
    baseline: 'middle',
  });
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
