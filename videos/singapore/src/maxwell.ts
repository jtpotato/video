/** @layout Maxwell arrival scene: pin riding the TEL from Marina Bay into Maxwell (TE18) */

import { defineScene, film, type FilmSpec, resolveColour, timeline } from '@video/renderer';

import type { MaxwellBasemap } from './data/basemap.ts';
import { loadMaxwellBasemap } from './data/basemap.ts';
import type { SingaporeLines } from './data/lines.ts';
import { loadLines } from './data/lines.ts';
import { design } from './design.ts';

const beats = timeline({ approach: 0.15, arrive: ['approach', design.motion.duration.arrival] });
const tel = resolveColour(design, 'line.tel');
const nsl = resolveColour(design, 'line.nsl');

const camera = [
  {
    at: 0,
    bounds: { west: 103.834, south: 1.273, east: 103.862, north: 1.298 },
    padding: 0.05,
    ease: 'ease.camera',
  },
  {
    at: 'arrive',
    bounds: { west: 103.837, south: 1.2735, east: 103.858, north: 1.2875 },
    padding: 0.1,
  },
] as const;

function content(lines: SingaporeLines, basemap: MaxwellBasemap): FilmSpec['content'] {
  return {
    basemap: { data: basemap },
    lines: [
      {
        id: 'nsl',
        colour: nsl,
        points: lines.nslPath,
        stations: [
          { at: lines.cityHall, label: 'City Hall', code: 'NS25' },
          { at: lines.rafflesPlace, label: 'Raffles Place', code: 'NS26' },
        ],
      },
      {
        id: 'tel',
        colour: tel,
        points: lines.telPath,
        stations: [
          { at: lines.shentonWay, label: 'Shenton Way', code: 'TE19' },
          { at: lines.marinaBay, label: 'Marina Bay', code: 'TE20' },
        ],
      },
    ],
    journey: {
      points: lines.telApproach,
      start: 'approach',
      end: 'arrive',
      colour: tel,
      name: 'Maxwell',
      code: 'TE18',
    },
  };
}

export default defineScene({
  name: 'singapore-maxwell',
  data: {
    lines: loadLines,
    basemap: loadMaxwellBasemap,
  },
  build: ({ lines, basemap }) =>
    film({
      name: 'singapore-maxwell',
      design,
      duration: { beat: 'arrive', plus: 0.8 },
      beats,
      camera,
      content: content(lines, basemap),
      slots: {
        'top-left': { kind: 'pills', lines: ['nsl', 'tel'] },
        credit: { kind: 'credit' },
      },
      template: { kind: 'route' },
    }),
});
