/** @layout Flights scene: Melbourne → Taipei → Incheon on real flight tracks over a world map */

import { loadWorldMap } from '@video/data';
import {
  defineScene,
  journeyCamera,
  journeyLayer,
  type JourneySpec,
  stationStop,
  timeline,
  video,
  worldLayer,
} from '@video/renderer';

import { flightTracks } from './data/flight-tracks.ts';
import { loadPinStyles, type PinStyles } from './pins.ts';
import { stationStyle, theme, walkAmber } from './theme.ts';

const cues = timeline({
  departMel: 0.15,
  arriveTpe: ['departMel', 5.4],
  departTpe: ['arriveTpe', 0.8],
  arriveIcn: ['departTpe', 4.2],
});

const legStyle = {
  color: walkAmber,
  width: 6,
  casing: { color: '#ffffff', width: 12 },
  glow: false,
};

const stops = {
  taipei: stationStop({
    ...stationStyle,
    label: { primary: 'Taipei', secondary: 'RCTP' },
    labelReveal: -1.4,
    labelFade: 0.7,
  }),
  incheon: stationStop({
    ...stationStyle,
    label: { primary: 'Incheon', secondary: 'RKSI' },
    labelReveal: -1.2,
    labelFade: 0.7,
  }),
  melbourne: stationStop({
    ...stationStyle,
    label: { primary: 'Melbourne', secondary: 'YMML' },
    labelOffset: [0, 88],
  }),
};

function createTrip(pins: PinStyles): JourneySpec {
  return {
    legs: [
      {
        mode: 'flight',
        points: flightTracks.melTpe.route,
        start: 'departMel',
        end: 'arriveTpe',
        path: legStyle,
        marker: { pin: pins.flightPinStyle },
        stop: stops.taipei,
      },
      {
        mode: 'flight',
        points: flightTracks.tpeIcn.route,
        start: 'departTpe',
        end: 'arriveIcn',
        path: legStyle,
        marker: { pin: pins.flightPinStyle },
        stop: stops.incheon,
      },
    ],
    origin: stops.melbourne,
  };
}

export default defineScene({
  name: 'south-korea-flights',
  data: { world: () => loadWorldMap(), pins: loadPinStyles },
  build: ({ world, pins }) => {
    const trip = createTrip(pins);
    const camera = journeyCamera(trip, {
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
      attribution: [
        { text: 'Flight tracks: FlightAware ADS-B', url: 'https://www.flightaware.com' },
      ],
      camera,
      render: [
        (f) => f.clear(f.theme.water),
        worldLayer(world, { grid: { labels: false } }),
        journeyLayer(trip),
      ],
    });
  },
});
