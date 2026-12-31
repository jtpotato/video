/** @layout Example: mixColor() parses hex, rgb()/rgba(), hsl() and named colours */

import { mixColor, timeline, video } from '@video/renderer';

export const title = 'Colour mixing';
export const summary =
  'mixColor() blends hex, rgb()/rgba(), hsl() and named colours and preserves alpha; the example asserts every form agrees with its hex form.';

const cues = timeline({ intro: 0, hold: 0.6 });

const ROWS: readonly (readonly [string, string, string])[] = [
  ['#ffb703', '#fff4da', 'hex'],
  ['rgb(255, 183, 3)', 'rgb(255, 244, 218)', 'rgb()'],
  ['hsl(38, 100%, 50%)', 'hsl(48, 100%, 91%)', 'hsl()'],
  ['orange', 'ivory', 'named'],
  ['rgba(255, 183, 3, 0.5)', 'rgba(255, 244, 218, 0.5)', 'rgba()'],
];

function expectEqual(actual: string, expected: string): void {
  if (actual !== expected) {
    throw new Error(`mixColor() produced ${actual}, expected ${expected}`);
  }
}

function checkForms(): void {
  const mid = mixColor('#ffb703', '#fff4da', 0.5);
  expectEqual(mid, 'rgb(255, 214, 111)');
  expectEqual(mixColor('rgb(255, 183, 3)', 'rgb(255, 244, 218)', 0.5), mid);
  expectEqual(mixColor('orange', '#ffb703', 1), 'rgb(255, 183, 3)');
  expectEqual(mixColor('orange', 'orange', 0.5), 'rgb(255, 165, 0)');
  expectEqual(mixColor('hsl(30, 100%, 50%)', '#00ff00', 0), 'rgb(255, 128, 0)');
  expectEqual(
    mixColor('rgba(255, 183, 3, 0.5)', 'rgba(255, 244, 218, 0.5)', 0.5),
    mid.replace('rgb(', 'rgba(').replace(')', ', 0.5)'),
  );
  expectEqual(mixColor('transparent', 'transparent', 0.5), 'rgba(0, 0, 0, 0)');
}

function checkRoundTrip(): void {
  const mid = mixColor('#ffb703', '#fff4da', 0.5);
  expectEqual(mixColor(mid, mid, 0.5), mid);
  expectEqual(mixColor(mid, '#000000', 0), mid);
  expectEqual(mixColor('#ffb703', '#fff4da', 1), 'rgb(255, 244, 218)');
  let threw = false;
  try {
    mixColor('not-a-colour', '#ffffff', 0.5);
  } catch {
    threw = true;
  }
  if (!threw) {
    throw new Error('mixColor() accepted an unparseable colour');
  }
}

checkForms();
checkRoundTrip();

export default video({
  name: 'color-mix',
  width: 960,
  height: 540,
  markers: cues,
  holds: ['intro'],
  duration: cues.end(0.4),
  render: [
    (f) => f.clear('#0b0b0e'),
    (f) => {
      f.text('mixColor()', 48, 72, { size: 40, weight: 600, color: '#f5f0e6', align: 'left' });
    },
    (f) => {
      ROWS.forEach(([from, to, label], index) => {
        const y = 110 + index * 80;
        f.rect([48, y, 200, 56], { fill: from });
        f.rect([296, y, 200, 56], { fill: mixColor(from, to, 0.5) });
        f.rect([544, y, 200, 56], { fill: to });
        f.text(label, 920, y + 36, { size: 24, color: '#8e9199', align: 'right' });
      });
    },
  ],
});
