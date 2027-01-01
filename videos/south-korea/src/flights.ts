/** @layout Flights scene: Melbourne → Taipei → Incheon on real flight tracks over a world map */

import { loadWorldMap } from '@video/data';
import { defineScene, film, loadPrintPinKit, timeline } from '@video/renderer';

import { flightTracks } from './data/flight-tracks.ts';
import { design } from './design.ts';

const beats = timeline({
  departMel: 0.15,
  arriveTpe: ['departMel', 5.4],
  departTpe: ['arriveTpe', 0.8],
  arriveIcn: ['departTpe', 4.2],
});

export default defineScene({
  name: 'south-korea-flights',
  data: {
    world: () => loadWorldMap(),
    pins: () => loadPrintPinKit('joels-notes.jpg', import.meta.url),
  },
  build: ({ world, pins }) =>
    film({
      name: 'south-korea-flights',
      design,
      duration: { beat: 'arriveIcn', plus: 0.8 },
      beats,
      content: {
        world,
        pin: pins.flightPinStyle,
        legs: [
          {
            points: flightTracks.melTpe.route,
            start: 'departMel',
            end: 'arriveTpe',
            stop: {
              label: { primary: 'Taipei', secondary: 'RCTP' },
              revealAt: 'arriveTpe',
              revealLead: 1.4,
            },
          },
          {
            points: flightTracks.tpeIcn.route,
            start: 'departTpe',
            end: 'arriveIcn',
            stop: {
              label: { primary: 'Incheon', secondary: 'RKSI' },
              revealAt: 'arriveIcn',
              revealLead: 1.2,
            },
          },
        ],
        origin: {
          label: { primary: 'Melbourne', secondary: 'YMML' },
          labelOffset: [0, 88],
        },
      },
      template: { kind: 'flights' },
    }),
});
