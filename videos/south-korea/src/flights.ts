/** @layout Flights scene: Melbourne → Taipei → Incheon on real flight tracks over a world map */

import { loadWorldMap } from '@video/data';
import {
  type Camera,
  defineScene,
  type Draw,
  type Frame,
  journeyCamera,
  journeyLayer,
  type JourneySpec,
  loadPrintPinKit,
  type LonLat,
  type PrintPinStyles,
  stationStop,
  timeline,
  video,
  worldLayer,
} from '@video/renderer';

import { lensCameraFor, VIEWPORT } from './camera.ts';
import { flightTracks } from './data/flight-tracks.ts';
import { design } from './design.ts';
import { drawFadedLabels, exitTime, type FadedLabel, fadeWindow, withoutLabel } from './labels.ts';
import { creditOptions, stopLabelOptions, walkAmber } from './theme.ts';

const cues = timeline({
  departMel: 0.15,
  arriveTpe: ['departMel', 5.4],
  departTpe: ['arriveTpe', 0.8],
  arriveIcn: ['departTpe', 4.2],
});

const PIN_REFERENCE_ZOOM = 4;
const SHUTTER_ANGLE = 90;
const TAIPEI_REVEAL = 1.4;
const INCEON_REVEAL = 1.2;
const STOP_FADE = 0.7;

const legStyle = {
  color: walkAmber,
  width: 6,
  casing: { color: '#ffffff', width: 12 },
  glow: false,
};

function createStops() {
  return {
    taipei: stationStop({
      label: { primary: 'Taipei', secondary: 'RCTP' },
      labelOptions: stopLabelOptions,
    }),
    incheon: stationStop({
      label: { primary: 'Incheon', secondary: 'RKSI' },
      labelOptions: stopLabelOptions,
    }),
    melbourne: stationStop({
      label: { primary: 'Melbourne', secondary: 'YMML' },
      labelOffset: [0, 88],
      labelOptions: stopLabelOptions,
    }),
  };
}

type FlightStops = ReturnType<typeof createStops>;

function createTrip(pins: PrintPinStyles, stops: FlightStops): JourneySpec {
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
        stop: withoutLabel(stops.taipei),
      },
      {
        mode: 'flight',
        points: flightTracks.tpeIcn.route,
        start: 'departTpe',
        end: 'arriveIcn',
        path: legStyle,
        marker: { pin: flightPin },
        stop: withoutLabel(stops.incheon),
      },
    ],
    origin: withoutLabel(stops.melbourne),
  };
}

function routeEnd(route: readonly LonLat[]): LonLat {
  return route[route.length - 1]!;
}

function createFlightLabels(
  stops: FlightStops,
  cameraAtTime: (time: number) => Camera,
  duration: number,
): Draw {
  const melbourneAt = flightTracks.melTpe.route[0]!;
  const taipeiAt = routeEnd(flightTracks.melTpe.route);
  const incheonAt = routeEnd(flightTracks.tpeIcn.route);
  const labels: FadedLabel[] = [
    {
      stop: stops.melbourne,
      at: melbourneAt,
      window: fadeWindow(-1, 0, exitTime(cameraAtTime, melbourneAt, duration)),
    },
    {
      stop: stops.taipei,
      at: taipeiAt,
      window: fadeWindow(
        cues.arriveTpe - TAIPEI_REVEAL,
        STOP_FADE,
        exitTime(cameraAtTime, taipeiAt, duration),
      ),
    },
    {
      stop: stops.incheon,
      at: incheonAt,
      window: fadeWindow(
        cues.arriveIcn - INCEON_REVEAL,
        STOP_FADE,
        exitTime(cameraAtTime, incheonAt, duration),
      ),
    },
  ];
  return (frame) => drawFadedLabels(frame, labels);
}

export default defineScene({
  name: 'south-korea-flights',
  data: {
    world: () => loadWorldMap(),
    pins: () => loadPrintPinKit('joels-notes.jpg', import.meta.url),
  },
  build: ({ world, pins }) => {
    const stops = createStops();
    const trip = createTrip(pins, stops);
    const follow = journeyCamera(trip, {
      span: [
        [36, 28],
        [22, 17],
      ],
      lookAhead: 0.08,
      markers: cues,
    });
    const duration = cues.end(0.8);
    const cameraAtTime = (time: number) => lensCameraFor(follow.at(time, VIEWPORT, cues));
    const labels = createFlightLabels(stops, cameraAtTime, duration);
    return video({
      name: 'south-korea-flights',
      duration,
      markers: cues,
      design,
      look: { shutterAngle: SHUTTER_ANGLE },
      attribution: [
        { text: 'Flight tracks: FlightAware ADS-B', url: 'https://www.flightaware.com' },
        creditOptions,
      ],
      camera: (f: Frame) => lensCameraFor(follow(f)),
      render: [
        (f) => f.clear(f.theme.water),
        worldLayer(world, { grid: { labels: false } }),
        journeyLayer(trip),
        labels,
      ],
    });
  },
});
