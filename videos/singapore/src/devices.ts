/** @layout Singapore signature devices: frosted line-pill strip and mono code chips */

import type { Draw, Frame } from '@video/renderer';

import { design } from './design.ts';

const PILL_HEIGHT = Number(design.components.marker.pillHeight ?? 44);
const PILL_RADIUS = Number(design.components.marker.pillRadius ?? 22);
const PILL_PAD_X = 18;
const PILL_GAP = 10;
const CARD_PAD = 12;

const LINE_NAMES: Readonly<Record<string, string>> = {
  nsl: 'NSL',
  ewl: 'EWL',
  tel: 'TEL',
  bus: 'BUS',
  dtl: 'DTL',
  ccl: 'CCL',
  nel: 'NEL',
};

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
    frame.text(label, x + width / 2, y + PILL_HEIGHT / 2, { ...style, align: 'center' });
    x += width + PILL_GAP;
  }
}

export function lineStrip(names: readonly string[]): Draw {
  return (frame: Frame): void => {
    const total =
      names.reduce((sum, key) => sum + pillWidth(frame, LINE_NAMES[key] ?? key.toUpperCase()), 0) +
      PILL_GAP * Math.max(0, names.length - 1);
    const width = total + CARD_PAD * 2;
    const height = PILL_HEIGHT + CARD_PAD * 2;
    frame.plate(
      [design.space.margin, design.space.margin, width, height],
      design.components.plate,
      () => drawPills(frame, names),
    );
  };
}
