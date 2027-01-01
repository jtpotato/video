/** @layout Bus scene: solved road route from Pioneer MRT (EW28) to NTU */

import {
  defineScene,
  film,
  type LonLat,
  lonLatBounds,
  resolveColour,
  type RouteContent,
  timeline,
  walkPath,
} from '@video/renderer';

import type { WestBasemap } from './data/basemap.ts';
import { loadWestBasemap } from './data/basemap.ts';
import { loadLines } from './data/lines.ts';
import type { SingaporeLines } from './data/lines.ts';
import { ntuCampus, pioneerStation } from './data/stations.ts';
import { design } from './design.ts';

const beats = timeline({ depart: 0.15, arrive: ['depart', design.motion.duration.arrival] });
const ewl = resolveColour(design, 'line.ewl');
const bus = resolveColour(design, 'line.bus');
const busLayers = ['road_major', 'road_minor'];
const ROUTE_PAD = 0.24;
const ARRIVE_PAD = 0.16;

function content(lines: SingaporeLines, basemap: WestBasemap, route: LonLat[]): RouteContent {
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
      points: route,
      start: 'depart',
      end: 'arrive',
      colour: bus,
      name: 'Pioneer',
      code: 'EW28',
      at: pioneerStation,
      revealAt: 0.35,
      revealOffset: 0,
      marker: 'bus',
      calloutColour: ewl,
      stop: {
        symbol: 'bus',
        label: { primary: 'NTU', secondary: 'Nanyang Technological University' },
        labelOptions: design.components.stopLabel,
      },
      origin: { colour: ewl },
    },
  };
}

export default defineScene({
  name: 'singapore-bus',
  data: { lines: loadLines, basemap: loadWestBasemap },
  build: ({ lines, basemap }) => {
    const route = walkPath(basemap, pioneerStation, ntuCampus, { layers: busLayers });
    const bounds = lonLatBounds([...route.points, lines.boonLay]);
    const trip = content(lines, basemap, route.points);
    return film({
      name: 'singapore-bus',
      design,
      duration: { beat: 'arrive', plus: 0.8 },
      beats,
      camera: [
        { at: 0, bounds, padding: ROUTE_PAD, ease: 'ease.camera' },
        { at: 'arrive', bounds, padding: ARRIVE_PAD },
      ],
      content: trip,
      slots: {
        credit: { kind: 'credit' },
      },
      template: { kind: 'route' },
    });
  },
});
