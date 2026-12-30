/** @layout Example: house style title card composed with demoKit */

import {
  accentRule,
  demoKit,
  demoTheme,
  heroText,
  labelPlate,
  timeline,
  titleBlock,
  video,
} from '@video/renderer';

export const title = 'House style kit';
export const summary =
  'demoKit title card: Instrument Serif display, amber-on-ink palette, type scale, accent rule, label plate.';

const cues = timeline({
  intro: 0,
  hero: 0.1,
  title: 0.45,
  label: 0.9,
  hold: 3.6,
});

const { palette, fonts } = demoKit;

export default video({
  name: 'style',
  width: 1920,
  height: 1080,
  markers: cues,
  duration: cues.end(0.6),
  theme: demoTheme(),
  render: [
    (f) => {
      f.clear();
      f.rect([0, 0, f.width, f.height], { fill: '#101116' });
      accentRule(f, [0, 0, f.width, 8]);
    },
    [
      'hero',
      (f) => {
        heroText(f, '01', [128, 330], {
          align: 'left',
          color: palette.accent,
          alpha: f.tween('hero', 0.7),
        });
        f.text('SEVEN SECONDS OF DATA', 136, 480, {
          font: fonts.mono,
          size: demoKit.type.label,
          color: palette.muted,
          align: 'left',
          baseline: 'middle',
          letterSpacing: 4,
          alpha: f.tween('hero', 0.7),
        });
      },
    ],
    [
      'title',
      (f) => {
        titleBlock(f, 'Earth at night', 'A data-driven film rendered from TypeScript.', {
          x: 128,
          y: 760,
          alpha: f.tween('title', 0.6),
        });
      },
    ],
    [
      'label',
      (f) => {
        labelPlate(f, 'JT/POTATO VIDEO · HOUSE STYLE', [1792, 120], {
          align: 'right',
          alpha: f.tween('label', 0.5),
        });
      },
    ],
  ],
});
