/** @layout Example: dark map contrast floor, collision-free place labels, and text-fit clamp */

import {
  darkMapPalette,
  fitText,
  type Frame,
  layoutPlaceLabels,
  type PlaceLabelCandidate,
  timeline,
  video,
} from '@video/renderer';

export const title = 'Dark slate legibility';
export const summary =
  'Contrast floor for dark basemaps, priority-ordered place labels, and shrink-then-truncate caption text.';

const cues = timeline({ intro: 0, labels: 0.4, style: 1.4, outro: 2.6 });
const MAP = darkMapPalette({ water: '#0f0f12', land: '#141416', coast: '#2a2c32' });

const CANDIDATES: readonly PlaceLabelCandidate[] = [
  { text: 'Dhaka 12.8M', at: [620, 230], priority: 3 },
  { text: 'Kolkata 14.8M', at: [612, 248], priority: 2 },
  { text: 'Seoul 9.8M', at: [740, 170], priority: 4 },
  { text: 'Shanghai 15.9M', at: [756, 196], priority: 1 },
  { text: 'Tokyo 25.7M', at: [850, 262], priority: 5 },
];

function drawSwatch(f: Frame, x: number, color: string, label: string): void {
  f.rect([x, 90, 160, 84], { fill: color, stroke: MAP.coast, width: 1 });
  f.text(label, x + 80, 204, { size: 20, color: f.theme.foreground, align: 'center' });
}

function drawBasemap(f: Frame): void {
  f.rect([50, 50, 430, 250], { fill: MAP.water, stroke: MAP.coast, width: 1 });
  f.rect([70, 70, 390, 210], { fill: MAP.land, stroke: MAP.coast, width: 1.2 });
  f.text('raised dark basemap', 266, 330, {
    size: 24,
    color: f.theme.foreground,
    align: 'center',
  });
  drawSwatch(f, 70, '#141416', 'base land');
  drawSwatch(f, 260, MAP.land, 'floored land');
}

function drawLabels(f: Frame): void {
  const placements = layoutPlaceLabels(f, CANDIDATES, {
    style: { size: 22, weight: 500, letterSpacing: 1 },
    gap: 8,
    inset: 40,
    limit: 4,
  });
  for (const placement of placements) {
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
}

function drawFitPanel(f: Frame): void {
  const fitted = fitText(f, '3 km S of Nueva Palestina, Mexico', {
    style: { size: 26 },
    maxWidth: 280,
    minSize: 20,
  });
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
