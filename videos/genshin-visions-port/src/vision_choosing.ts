import { fromCenter, keyframesPoint, mixPoint, timeline, video } from '@video/renderer';
import type { Frame, PositionMove, Vec2 } from '@video/renderer';

import { distance, genshinColors, THEME } from './helpers';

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

/** [label, color, x, y, spawnAt, fadeOffsetAfterShrink] */
const CIRCLES = [
  ['Cryo', genshinColors.cryo, -700, -100, 0, 0.4],
  ['Hydro', genshinColors.hydro, -300, -400, 0.1, 0.2],
  ['Pyro', genshinColors.pyro, 300, -400, 0.2, 0],
  ['Electro', genshinColors.electro, 700, -100, 0.3, 0.6],
] as const;

const ORIGIN = fromCenter(0, 0);
const HOLDER_END = fromCenter(0, 100);
const GEO_TARGET = fromCenter(0, 394.25);
const GEO_FINAL = fromCenter(0, -300);

const FOCUS_MOVES: PositionMove[] = [
  { at: cues.focusIn, to: fromCenter(-700, -100), duration: 1 },
  { at: cues.sweep2, to: fromCenter(700, -100) },
  { at: cues.sweep3, to: fromCenter(-300, -400) },
  { at: cues.sweep4, to: fromCenter(300, -400) },
  { at: cues.geoAim, to: GEO_TARGET },
  { at: cues.lift, to: GEO_FINAL },
];

interface VisionDot {
  label: string;
  color: string;
  center: Vec2;
  alpha: number;
  scale?: number;
}

function drawVision(f: Frame, dot: VisionDot): void {
  if (dot.alpha <= 0) {
    return;
  }
  const { alpha, color, label } = dot;
  const scale = dot.scale ?? 1;
  const [x, y] = dot.center;
  f.circle(dot.center, 32 * scale, { fill: color, alpha });
  f.text(label, x, y + 100 * scale, { size: 40 * scale, color, alpha });
}

function drawGeo(f: Frame): void {
  const appear = f.tween(cues.geoIn, 1);
  const lift = f.tween(cues.lift, 1);
  drawVision(f, {
    label: 'Geo',
    color: genshinColors.geo,
    center: mixPoint(mixPoint(ORIGIN, GEO_TARGET, appear), GEO_FINAL, lift),
    alpha: appear * (1 - f.tween(cues.geoOut, 0.5)),
    scale: 1 + lift,
  });
}

function drawDistanceLine(f: Frame, focus: Vec2): void {
  const alpha = f.tween(cues.focusIn + 0.2, 1) * (1 - f.tween(cues.cleanup, 0.5));
  if (alpha <= 0) {
    return;
  }
  const tip = mixPoint(HOLDER_END, focus, f.tween(cues.focusIn + 0.1, 1));
  f.line(HOLDER_END, tip, { stroke: '#777777', width: 6, lineDash: [32, 32], alpha });
}

function drawVisionCircles(f: Frame): void {
  for (const [label, color, x, y, spawnAt, fade] of CIRCLES) {
    const shown = f.tween(spawnAt, 1);
    drawVision(f, {
      label,
      color,
      center: mixPoint(ORIGIN, fromCenter(x, y), shown),
      alpha: shown * (1 - f.tween(cues.shrink + fade, 0.5)),
    });
  }
}

function drawHolder(f: Frame, focus: Vec2): void {
  const rise = f.tween(0.4, 1);
  const [x, y] = mixPoint(ORIGIN, HOLDER_END, rise);
  const alpha = rise * (1 - f.tween(cues.cleanup + 0.4, 0.5));
  if (alpha > 0) {
    f.circle([x, y], 16, { fill: f.theme.foreground, alpha });
  }
  const labelAlpha = f.tween(cues.focusIn + 0.3, 1) * (1 - f.tween(cues.cleanup + 0.2, 0.5));
  if (labelAlpha > 0) {
    const value = distance(HOLDER_END, focus).toFixed(2);
    f.text(`d = ${value}px`, x, y + 100, { size: 40, color: '#777777', alpha: labelAlpha });
  }
}

function drawScene(f: Frame): void {
  const focus = keyframesPoint(f.time, ORIGIN, FOCUS_MOVES);
  drawDistanceLine(f, focus);
  drawVisionCircles(f);
  drawGeo(f);
  drawHolder(f, focus);
}

export default video({
  name: 'vision_choosing',
  duration: cues.end(1.6),
  markers: cues,
  theme: THEME,
  render: drawScene,
});
