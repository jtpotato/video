/** @layout Flights scene: Melbourne → Taipei → Incheon on real flight tracks over a world map */

import { loadWorldMap } from '@video/data';
import {
  type Camera,
  journeyCamera,
  journeyCameraAt,
  type JourneyCameraOptions,
  journeyLayer,
  type JourneyLeg,
  type JourneyStop,
  type LonLat,
  type Size,
  timeline,
  video,
  worldLayer,
} from '@video/renderer';

import { flightTracks } from './data/flight-tracks.ts';
import { flightPinStyle } from './pins.ts';
import { stationStyle, theme, walkAmber } from './theme.ts';

const cues = timeline({
  departMel: 0.15,
  arriveTpe: 5.55,
  departTpe: 6.35,
  arriveIcn: 10.55,
});

const world = await loadWorldMap();

export const MEL: LonLat = [144.841, -37.669];
export const TPE: LonLat = [121.2328, 25.0777];
export const ICN: LonLat = [126.4407, 37.4602];

export const legRoutes = {
  melTpe: flightTracks.melTpe.route,
  tpeIcn: flightTracks.tpeIcn.route,
};

const legStyle = {
  color: walkAmber,
  width: 6,
  casing: { color: '#ffffff', width: 12 },
  glow: false,
};

const cityStop = (primary: string, secondary: string, labelReveal: number): JourneyLeg['stop'] => ({
  symbol: 'station',
  station: stationStyle,
  label: { primary, secondary },
  labelOffset: [0, -172],
  labelReveal,
  labelFade: 0.7,
});

const legs: JourneyLeg[] = [
  {
    mode: 'flight',
    points: legRoutes.melTpe,
    start: 'departMel',
    end: 'arriveTpe',
    path: legStyle,
    marker: { pin: flightPinStyle },
    stop: cityStop('Taipei', 'RCTP', -1.4),
  },
  {
    mode: 'flight',
    points: legRoutes.tpeIcn,
    start: 'departTpe',
    end: 'arriveIcn',
    path: legStyle,
    marker: { pin: flightPinStyle },
    stop: cityStop('Incheon', 'RKSI', -1.2),
  },
];

const origin: JourneyStop = {
  symbol: 'station',
  pulse: false,
  station: stationStyle,
  label: { primary: 'Melbourne', secondary: 'YMML' },
  labelOffset: [0, 88],
};

const cameraOptions: JourneyCameraOptions = {
  span: [
    [36, 28],
    [22, 17],
  ],
  lookAhead: 0.08,
};

export function flightCameraAt(time: number, viewport: Size): Camera {
  return journeyCameraAt(legs, time, { ...cameraOptions, viewport, markers: cues });
}

export default video({
  name: 'south-korea-flights',
  duration: 11.35,
  markers: cues,
  theme,
  attribution: [
    world,
    {
      text: 'Flight tracks: FlightAware ADS-B',
      url: 'https://www.flightaware.com',
    },
  ],
  camera: journeyCamera(legs, cameraOptions),
  render: [worldLayer(world), journeyLayer(legs, { origin })],
});
