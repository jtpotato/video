import { timeline, video } from '@video/renderer';
import type { Frame, Vec2 } from '@video/renderer';

import { at, distance, genshinColors, mixPoint, steppedPosition, THEME } from './helpers';
import type { PositionMove } from './helpers';

const cues = timeline({
  focusIn: 1.4,
  sweep2: 2.7,
  sweep3: 3.7,
  sweep4: 4.7,
  geoIn: 5.7,
  geoAim: 6.7,
  shrink: 9.7,
  lift: 10.8,
  cleanup: 13.8,
  geoOut: 14.7,
});

interface VisionCircle {
  label: string;
  color: string;
  to: Vec2;
  spawnAt: number;
  fadeAt: number;
}

const CIRCLES: VisionCircle[] = [
  {
    label: 'Cryo',
    color: genshinColors.cryo,
    to: at(-700, -100),
    spawnAt: 0,
    fadeAt: cues.shrink + 0.4,
  },
  {
    label: 'Hydro',
    color: genshinColors.hydro,
    to: at(-300, -400),
    spawnAt: 0.1,
    fadeAt: cues.shrink + 0.2,
  },
  {
    label: 'Pyro',
    color: genshinColors.pyro,
    to: at(300, -400),
    spawnAt: 0.2,
    fadeAt: cues.shrink,
  },
  {
    label: 'Electro',
    color: genshinColors.electro,
    to: at(700, -100),
    spawnAt: 0.3,
    fadeAt: cues.shrink + 0.6,
  },
];

const HOLDER_START: Vec2 = at(0, 0);
const HOLDER_END: Vec2 = at(0, 100);
const GEO_TARGET: Vec2 = at(0, 394.25);
const GEO_FINAL: Vec2 = at(0, -300);

const FOCUS_MOVES: PositionMove[] = [
  { at: cues.focusIn, to: at(-700, -100), duration: 1 },
  { at: cues.sweep2, to: at(700, -100) },
  { at: cues.sweep3, to: at(-300, -400) },
  { at: cues.sweep4, to: at(300, -400) },
  { at: cues.geoAim, to: GEO_TARGET },
  { at: cues.lift, to: GEO_FINAL },
];

function drawVisionCircle(
  f: Frame,
  options: {
    label: string;
    color: string;
    center: Vec2;
    radius: number;
    alpha: number;
    labelOffset: number;
    fontSize: number;
  },
): void {
  if (options.alpha <= 0) {
    return;
  }
  f.circle(options.center, options.radius, { fill: options.color, alpha: options.alpha });
  f.text(options.label, options.center[0], options.center[1] + options.labelOffset, {
    size: options.fontSize,
    color: options.color,
    alpha: options.alpha,
  });
}

function drawGeo(f: Frame): void {
  const appear = f.tween(cues.geoIn, 1);
  const lift = f.tween(cues.lift, 1);
  const alpha = appear * (1 - f.tween(cues.geoOut, 0.5));
  if (alpha <= 0) {
    return;
  }
  const center = mixPoint(mixPoint(at(0, 0), GEO_TARGET, appear), GEO_FINAL, lift);
  drawVisionCircle(f, {
    label: 'Geo',
    color: genshinColors.geo,
    center,
    radius: 32 + 32 * lift,
    alpha,
    labelOffset: 100 + 100 * lift,
    fontSize: 40 + 40 * lift,
  });
}

function drawDistanceLine(f: Frame, focus: Vec2): void {
  const alpha = f.tween(cues.focusIn + 0.2, 1) * (1 - f.tween(cues.cleanup, 0.5));
  if (alpha <= 0) {
    return;
  }
  const progress = f.tween(cues.focusIn + 0.1, 1);
  const tip = mixPoint(HOLDER_END, focus, progress);
  f.line(HOLDER_END, tip, { stroke: '#777777', width: 6, lineDash: [32, 32], alpha });
}

function drawVisionCircles(f: Frame): void {
  for (const circle of CIRCLES) {
    const shown = f.tween(circle.spawnAt, 1);
    const alpha = shown * (1 - f.tween(circle.fadeAt, 0.5));
    drawVisionCircle(f, {
      label: circle.label,
      color: circle.color,
      center: mixPoint(at(0, 0), circle.to, shown),
      radius: 32,
      alpha,
      labelOffset: 100,
      fontSize: 40,
    });
  }
}

function drawHolder(f: Frame, focus: Vec2): void {
  const holderPos = mixPoint(HOLDER_START, HOLDER_END, f.tween(0.4, 1));
  const holderAlpha = f.tween(0.4, 1) * (1 - f.tween(cues.cleanup + 0.4, 0.5));
  if (holderAlpha > 0) {
    f.circle(holderPos, 16, { fill: f.theme.foreground, alpha: holderAlpha });
  }
  const labelAlpha = f.tween(cues.focusIn + 0.3, 1) * (1 - f.tween(cues.cleanup + 0.2, 0.5));
  if (labelAlpha > 0) {
    const value = distance(HOLDER_END, focus).toFixed(2);
    f.text(`d = ${value}px`, holderPos[0], holderPos[1] + 100, {
      size: 40,
      color: '#777777',
      alpha: labelAlpha,
    });
  }
}

function drawScene(f: Frame): void {
  const focus = steppedPosition(f.time, at(0, 0), FOCUS_MOVES);
  drawDistanceLine(f, focus);
  drawVisionCircles(f);
  drawGeo(f);
  drawHolder(f, focus);
}

export default video({
  name: 'vision_choosing',
  duration: 16.3,
  markers: cues,
  theme: THEME,
  render: drawScene,
});
