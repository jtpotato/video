/** @layout Pioneer arrival scene: pin landing on Pioneer MRT (EW28) along the East-West Line */

import { defineScene, film, type FilmSpec, resolveColour, timeline } from '@video/renderer';

import type { WestBasemap } from './data/basemap.ts';
import { loadWestBasemap } from './data/basemap.ts';
import type { SingaporeLines } from './data/lines.ts';
import { loadLines } from './data/lines.ts';
import { design } from './design.ts';

const beats = timeline({ approach: 0.15, arrive: ['approach', design.motion.duration.arrival] });
const ewl = resolveColour(design, 'line.ewl');

const camera = [
  {
    at: 0,
    bounds: { west: 103.69, south: 1.331, east: 103.712, north: 1.346 },
    padding: 0.06,
    ease: 'ease.camera',
  },
  {
    at: 'arrive',
    bounds: { west: 103.6915, south: 1.333, east: 103.7075, north: 1.342 },
    padding: 0.12,
  },
] as const;

function content(lines: SingaporeLines, basemap: WestBasemap): FilmSpec['content'] {
  return {
    basemap: { data: basemap },
    lines: [
      {
        id: 'ewl',
        colour: ewl,
        points: lines.ewlPath,
        stations: [{ at: lines.boonLay, label: 'Boon Lay', code: 'EW27' }],
      },
    ],
    journey: {
      points: lines.pioneerApproach,
      start: 'approach',
      end: 'arrive',
      colour: ewl,
      name: 'Pioneer',
      code: 'EW28',
    },
  };
}

export default defineScene({
  name: 'singapore-pioneer',
  data: {
    lines: loadLines,
    basemap: loadWestBasemap,
  },
  build: ({ lines, basemap }) =>
    film({
      name: 'singapore-pioneer',
      design,
      duration: { beat: 'arrive', plus: 0.8 },
      beats,
      camera,
      content: content(lines, basemap),
      slots: {
        'top-left': { kind: 'pills', lines: ['ewl'] },
        credit: { kind: 'credit' },
      },
      template: { kind: 'route' },
    }),
});
