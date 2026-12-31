/** @layout Flights scene: Melbourne → Taipei → Incheon on real flight tracks over a world map */

import { loadWorldMap } from '@video/data';
import {
  defineScene,
  type Frame,
  journeyCamera,
  journeyLayer,
  type JourneySpec,
  loadPrintPinKit,
  type PrintPinStyles,
  stationStop,
  timeline,
  video,
  worldLayer,
} from '@video/renderer';

import { lensCameraFor, printLook } from './camera.ts';
import { flightTracks } from './data/flight-tracks.ts';
import { creditOptions, stopLabelOptions, theme, walkAmber } from './theme.ts';

const cues = timeline({
  departMel: 0.15,
  arriveTpe: ['departMel', 5.4],
  departTpe: ['arriveTpe', 0.8],
  arriveIcn: ['departTpe', 4.2],
});

const PIN_REFERENCE_ZOOM = 4;
const SHUTTER_ANGLE = 90;

const legStyle = {
  color: walkAmber,
  width: 6,
  casing: { color: '#ffffff', width: 12 },
  glow: false,
};

const stops = {
  taipei: stationStop({
    label: { primary: 'Taipei', secondary: 'RCTP' },
    labelReveal: -1.4,
    labelFade: 0.7,
    labelOptions: stopLabelOptions,
  }),
  incheon: stationStop({
    label: { primary: 'Incheon', secondary: 'RKSI' },
    labelReveal: -1.2,
    labelFade: 0.7,
    labelOptions: stopLabelOptions,
  }),
  melbourne: stationStop({
    label: { primary: 'Melbourne', secondary: 'YMML' },
    labelOffset: [0, 88],
    labelOptions: stopLabelOptions,
  }),
};

function createTrip(pins: PrintPinStyles): JourneySpec {
  const flightPin = {
    ...pins.flightPinStyle,
    mode: 'world' as const,
    referenceZoom: PIN_REFERENCE_ZOOM,
  };
  return {
    legs: [
      {
        mode: 'flight',
        points: flightTracks.melTpe.route,
        start: 'departMel',
        end: 'arriveTpe',
        path: legStyle,
        marker: { pin: flightPin },
        stop: stops.taipei,
      },
      {
        mode: 'flight',
        points: flightTracks.tpeIcn.route,
        start: 'departTpe',
        end: 'arriveIcn',
        path: legStyle,
        marker: { pin: flightPin },
        stop: stops.incheon,
      },
    ],
    origin: stops.melbourne,
  };
}

export default defineScene({
  name: 'south-korea-flights',
  data: {
    world: () => loadWorldMap(),
    pins: () => loadPrintPinKit('joels-notes.jpg', import.meta.url),
  },
  build: ({ world, pins }) => {
    const trip = createTrip(pins);
    const follow = journeyCamera(trip, {
      span: [
        [36, 28],
        [22, 17],
      ],
      lookAhead: 0.08,
      markers: cues,
    });
    return video({
      name: 'south-korea-flights',
      duration: cues.end(0.8),
      markers: cues,
      theme,
      look: printLook({ shutterAngle: SHUTTER_ANGLE }),
      attribution: [
        { text: 'Flight tracks: FlightAware ADS-B', url: 'https://www.flightaware.com' },
        creditOptions,
      ],
      camera: (f: Frame) => lensCameraFor(follow(f)),
      render: [
        (f) => f.clear(f.theme.water),
        worldLayer(world, { grid: { labels: false } }),
        journeyLayer(trip),
      ],
    });
  },
});
