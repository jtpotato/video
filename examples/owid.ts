/** @layout Example: Our World in Data CSV fixture filtered and drawn as population bars */

import { adaptOwid } from '@video/data';
import { timeline, video } from '@video/renderer';

export const title = 'Our World in Data';
export const summary = 'adaptOwid() parses grapher CSV rows, filters them, and draws bars.';

const CSV = `Entity,Code,Year,Population
China,CHN,1950,543979000
China,CHN,2023,1425671352
India,IND,1950,357021000
India,IND,2023,1438069596
United States,USA,1950,151325000
United States,USA,2023,334914895`;

const data = adaptOwid('population', CSV, {
  entities: ['China', 'India', 'United States'],
  since: 2023,
});

const COLORS = ['#ff6b8b', '#ffcf5c', '#58d5ff'];
const BAR_X = 120;
const BAR_MAX_WIDTH = 580;
const cues = timeline({ intro: 0, grow: 0.2, outro: 2.4 });
const bars = data.rows.map((row, index) => ({
  label: String(row.Entity),
  value: Number(row.Population),
  color: COLORS[index % COLORS.length] ?? '#58d5ff',
}));
const maxValue = Math.max(...bars.map((bar) => bar.value));

function barWidth(value: number, progress: number): number {
  return (value / maxValue) * BAR_MAX_WIDTH * Math.max(0.02, progress);
}

function billions(value: number): string {
  return `${(value / 1e9).toFixed(2)} bn`;
}

export default video({
  name: 'owid',
  width: 960,
  height: 540,
  markers: cues,
  duration: cues.end(0.8),
  render: [
    (f) => f.clear(),
    (f) => f.text('Population', 120, 74, { size: 40, weight: 700, align: 'left' }),
    (f) =>
      f.text('2023 · Our World in Data (CC BY 4.0)', 120, 110, {
        size: 20,
        color: f.theme.muted,
        align: 'left',
      }),
    (f) => {
      const bar = bars[0]!;
      const width = barWidth(bar.value, f.tween('grow', 1.4));
      f.roundedRect([BAR_X, 216, width, 44], 10, { fill: bar.color });
      f.text(bar.label, BAR_X, 198, { size: 22, weight: 600, align: 'left' });
      f.text(billions(bar.value), BAR_X + width + 16, 238, {
        size: 22,
        align: 'left',
        color: bar.color,
      });
    },
    (f) => {
      const bar = bars[1]!;
      const width = barWidth(bar.value, f.tween('grow', 1.4));
      f.roundedRect([BAR_X, 312, width, 44], 10, { fill: bar.color });
      f.text(bar.label, BAR_X, 294, { size: 22, weight: 600, align: 'left' });
      f.text(billions(bar.value), BAR_X + width + 16, 334, {
        size: 22,
        align: 'left',
        color: bar.color,
      });
    },
    (f) => {
      const bar = bars[2]!;
      const width = barWidth(bar.value, f.tween('grow', 1.4));
      f.roundedRect([BAR_X, 408, width, 44], 10, { fill: bar.color });
      f.text(bar.label, BAR_X, 390, { size: 22, weight: 600, align: 'left' });
      f.text(billions(bar.value), BAR_X + width + 16, 430, {
        size: 22,
        align: 'left',
        color: bar.color,
      });
    },
  ],
});
