/** @layout Example: dark map contrast floor, collision-free place labels, and text-fit clamp */

import {
  contrastRatio,
  DARK_COAST_CONTRAST,
  DARK_LAND_CONTRAST,
  DARK_MAP,
  darkMapPalette,
  ensureContrast,
  fitText,
  type Frame,
  type LabelRect,
  layoutPlaceLabels,
  minCaptionSize,
  minLabelSize,
  type PlaceLabelCandidate,
  type PlaceLabelPlacement,
  relativeLuminance,
  timeline,
  video,
} from '@video/renderer';

export const title = 'Dark slate legibility';
export const summary =
  'Contrast floor for dark basemaps, priority-ordered place labels, and shrink-then-truncate caption text.';

const cues = timeline({ intro: 0, labels: 0.4, style: 1.4, outro: 2.6 });
const MAP = darkMapPalette({ water: '#07080b', land: '#141416', coast: '#2a2c32' });
const TRANSLUCENT = 'rgba(245, 240, 230, 0.08)';
const PANEL: LabelRect = { x: 50, y: 50, width: 360, height: 190 };
const FIT_MAX_WIDTH = 280;
const FIT_MIN_SIZE = 20;

const CANDIDATES: readonly PlaceLabelCandidate[] = [
  { text: 'Dhaka 12.8M', at: [620, 230], priority: 3 },
  { text: 'Kolkata 14.8M', at: [612, 248], priority: 2 },
  { text: 'Seoul 9.8M', at: [740, 170], priority: 4 },
  { text: 'Shanghai 15.9M', at: [756, 196], priority: 1 },
  { text: 'Tokyo 25.7M', at: [850, 262], priority: 5 },
];

function requireFloor(
  color: string,
  background: string,
  minContrast: number,
  minLuminance: number,
): void {
  if (contrastRatio(color, background) < minContrast) {
    throw new Error('contrast floor failed');
  }
  if (relativeLuminance(color) < minLuminance) {
    throw new Error('luminance floor failed');
  }
}

function checkPolicy(): void {
  if (ensureContrast(TRANSLUCENT, MAP.water, DARK_COAST_CONTRAST) !== TRANSLUCENT) {
    throw new Error('translucent colour must pass through unchanged');
  }
  if (contrastRatio(TRANSLUCENT, MAP.water) >= DARK_COAST_CONTRAST) {
    throw new Error('translucent colour must not claim opaque contrast');
  }
  if (minLabelSize(1080) !== 22 || minCaptionSize(1080) !== 20) {
    throw new Error('type floors drifted');
  }
}

function checkContrastFloor(): void {
  requireFloor(MAP.land, MAP.water, DARK_LAND_CONTRAST, relativeLuminance(DARK_MAP.land));
  requireFloor(MAP.coast, MAP.water, DARK_COAST_CONTRAST, relativeLuminance(DARK_MAP.coast));
  checkPolicy();
}

checkContrastFloor();

function drawSwatch(f: Frame, x: number, color: string, label: string): void {
  f.rect([x, 262, 150, 56], { fill: color, stroke: MAP.coast, width: 1 });
  f.text(label, x + 75, 342, { size: 20, color: f.theme.foreground, align: 'center' });
}

function drawBasemap(f: Frame): void {
  f.rect([PANEL.x, PANEL.y, PANEL.width, PANEL.height], {
    fill: MAP.water,
    stroke: MAP.coast,
    width: 1,
  });
  f.rect([PANEL.x + 20, PANEL.y + 20, PANEL.width - 40, PANEL.height - 40], {
    fill: MAP.land,
    stroke: MAP.coast,
    width: 1.2,
  });
  f.text('raised dark basemap', PANEL.x + PANEL.width / 2, 372, {
    size: 22,
    color: f.theme.foreground,
    align: 'center',
  });
  drawSwatch(f, 50, '#141416', 'base land');
  drawSwatch(f, 230, MAP.land, 'floored land');
}

function overlaps(a: LabelRect, b: LabelRect): boolean {
  return a.x < b.x + b.width && a.x + a.width > b.x && a.y < b.y + b.height && a.y + a.height > b.y;
}

function checkPlacements(placements: readonly PlaceLabelPlacement[]): void {
  if (placements.length < 3 || placements.length > 4) {
    throw new Error(`expected 3 or 4 placed labels, got ${placements.length}`);
  }
  for (let i = 0; i < placements.length; i += 1) {
    for (let j = i + 1; j < placements.length; j += 1) {
      if (overlaps(placements[i]!.rect, placements[j]!.rect)) {
        throw new Error('label collision');
      }
    }
  }
}

function drawPlacement(f: Frame, placement: PlaceLabelPlacement): void {
  const { rect, anchor } = placement;
  const edge: [number, number] = [
    Math.max(rect.x, Math.min(rect.x + rect.width, anchor[0])),
    Math.max(rect.y, Math.min(rect.y + rect.height, anchor[1])),
  ];
  f.line(anchor, edge, { stroke: '#ffd28a', width: 1.5, alpha: 0.6 });
  f.circle(anchor, 4, '#ffb703');
  f.plate([rect.x, rect.y, rect.width, rect.height], {
    radius: 10,
    tint: '#141820',
    tintAlpha: 0.9,
    border: 'rgba(245, 240, 230, 0.24)',
  });
  f.text(placement.text, rect.x + rect.width / 2, rect.y + rect.height / 2, {
    size: 22,
    weight: 500,
    letterSpacing: 1,
    color: f.theme.foreground,
    align: 'center',
  });
}

function drawLabels(f: Frame): void {
  const placements = layoutPlaceLabels(f, CANDIDATES, {
    style: { size: 22, weight: 500, letterSpacing: 1 },
    gap: 8,
    inset: 40,
    avoid: [PANEL],
    limit: 4,
  });
  checkPlacements(placements);
  for (const placement of placements) {
    drawPlacement(f, placement);
  }
}

function drawFitPanel(f: Frame): void {
  const fitted = fitText(f, '3 km S of Nueva Palestina, Mexico', {
    style: { size: 26 },
    maxWidth: FIT_MAX_WIDTH,
    minSize: FIT_MIN_SIZE,
  });
  if (fitted.width > FIT_MAX_WIDTH + 0.5 || fitted.size < FIT_MIN_SIZE) {
    throw new Error('fitText overflowed its clamp');
  }
  f.rect([50, 400, 860, 92], { fill: '#12151b', stroke: MAP.coast, width: 1 });
  f.text(fitted.text, 74, 446, {
    ...fitted.style,
    color: f.theme.foreground,
    align: 'left',
  });
  f.text(`${Math.round(fitted.size)}px`, 886, 446, {
    size: 20,
    color: f.theme.muted,
    align: 'right',
  });
}

export default video({
  name: 'legibility',
  width: 960,
  height: 540,
  markers: cues,
  duration: cues.end(0.8),
  theme: { background: MAP.water, land: MAP.land, border: MAP.coast },
  render: [
    (f) => f.clear(MAP.water),
    (f) => drawBasemap(f),
    ['labels', (f) => drawLabels(f)],
    ['style', (f) => drawFitPanel(f)],
  ],
});
