/** @layout Flights scene: Melbourne → Taipei → Incheon on real flight tracks over a world map */

import { loadWorldMap } from '@video/data';
import {
  type Camera,
  cameraForBounds,
  type Frame,
  lerpCamera,
  type LonLat,
  pointAlongRoute,
  type Size,
  tween,
  video,
} from '@video/renderer';

import timeline from '../flights-timeline.json';
import { flightTracks } from './data/flight-tracks.ts';
import { flightPinStyle, stationStyle, theme, walkAmber } from './theme.ts';

export const world = await loadWorldMap();

export const MEL: LonLat = [144.841, -37.669];
export const TPE: LonLat = [121.2328, 25.0777];
export const ICN: LonLat = [126.4407, 37.4602];

export const legRoutes = {
  melTpe: flightTracks.melTpe.route,
  tpeIcn: flightTracks.tpeIcn.route,
};

const LEG_VIEWS: Record<'leg1' | 'leg2', readonly [width: number, height: number]> = {
  leg1: [36, 28],
  leg2: [22, 17],
};

export interface FlightPose {
  at: LonLat;
  leg1: number;
  leg2: number;
  onSecondLeg: boolean;
}

export function flightPoseAt(time: number): FlightPose {
  const leg1 = tween(time, timeline.departMel, timeline.arriveTpe - timeline.departMel);
  const leg2 = tween(time, timeline.departTpe, timeline.arriveIcn - timeline.departTpe);
  const onSecondLeg = time >= timeline.departTpe;
  const at = onSecondLeg
    ? pointAlongRoute(legRoutes.tpeIcn, leg2)
    : pointAlongRoute(legRoutes.melTpe, leg1);
  return { at, leg1, leg2, onSecondLeg };
}

function followCamera(
  route: LonLat[],
  progress: number,
  span: readonly [number, number],
  viewport: Size,
): Camera {
  const pin = pointAlongRoute(route, progress);
  const ahead = pointAlongRoute(route, Math.min(1, progress + 0.08));
  const centerLon = pin[0] * 0.4 + ahead[0] * 0.6;
  const centerLat = pin[1] * 0.4 + ahead[1] * 0.6;
  return cameraForBounds(
    {
      west: centerLon - span[0] / 2,
      south: centerLat - span[1] / 2,
      east: centerLon + span[0] / 2,
      north: centerLat + span[1] / 2,
    },
    viewport,
    0,
  );
}

export function flightCameraAt(time: number, viewport: Size): Camera {
  const pose = flightPoseAt(time);
  const leg1Camera = followCamera(legRoutes.melTpe, pose.leg1, LEG_VIEWS.leg1, viewport);
  const leg2Camera = followCamera(legRoutes.tpeIcn, pose.leg2, LEG_VIEWS.leg2, viewport);
  if (time <= timeline.arriveTpe) {
    return leg1Camera;
  }
  if (time >= timeline.departTpe) {
    return leg2Camera;
  }
  const blend = tween(time, timeline.arriveTpe, timeline.departTpe - timeline.arriveTpe);
  return lerpCamera(leg1Camera, leg2Camera, blend);
}

const legStyle = {
  color: walkAmber,
  width: 6,
  casing: { color: '#ffffff', width: 12 },
  glow: false,
};

function drawWorld(f: Frame): void {
  f.clear(f.theme.water);
  f.grid({ step: 10, alpha: 0.55, labels: true });
  f.geo(world.countries, {
    fill: f.theme.land,
    stroke: f.theme.border,
    width: 1.2,
  });
  f.geo(world.borders, { stroke: f.theme.border, width: 1.4, alpha: 0.85 });
}

function drawAttributions(f: Frame): void {
  f.attribution(...world.attribution, {
    text: 'Flight tracks: FlightAware ADS-B',
    url: 'https://www.flightaware.com',
  });
}

function drawLabels(f: Frame): void {
  const melbourne = f.station(MEL, undefined, {
    ...stationStyle,
    code: 'YMML',
  });
  const taipei = f.station(TPE, undefined, { ...stationStyle, code: 'RCTP' });
  const incheon = f.station(ICN, undefined, { ...stationStyle, code: 'RKSI' });
  f.placeLabel(melbourne, { primary: 'Melbourne', secondary: 'YMML · MEL' }, { offset: [0, 118] });
  f.placeLabel(
    taipei,
    { primary: 'Taipei', secondary: 'RCTP · TPE' },
    {
      offset: [-210, -110],
      alpha: f.fade(timeline.arriveTpe - 1.4, undefined, 0.7),
    },
  );
  f.placeLabel(
    incheon,
    { primary: 'Incheon', secondary: 'RKSI · ICN' },
    {
      offset: [0, -152],
      alpha: f.fade(timeline.arriveIcn - 1.2, undefined, 0.7),
    },
  );
}

function drawLegCallouts(f: Frame, leg1: number, leg2: number): void {
  const first = f.screen(pointAlongRoute(legRoutes.melTpe, 0.42));
  const second = f.screen(pointAlongRoute(legRoutes.tpeIcn, 0.5));
  f.callout(first, 'CI58 · YMML → RCTP', {
    offset: [-170, -120],
    color: walkAmber,
    size: 22,
    alpha: f.fade(timeline.departMel + 0.8, timeline.arriveTpe - 0.4, 0.5) * Math.min(1, leg1 * 4),
  });
  f.callout(second, 'CI160 · RCTP → RKSI', {
    offset: [180, 90],
    color: walkAmber,
    size: 22,
    alpha: f.fade(timeline.departTpe + 0.4, timeline.arriveIcn - 0.8, 0.5) * Math.min(1, leg2 * 4),
  });
}

function drawFlights(f: Frame, pose: FlightPose): void {
  const { leg1, leg2, at } = pose;
  if (leg1 > 0) {
    f.track(legRoutes.melTpe, { ...legStyle, progress: leg1 });
  }
  if (leg2 > 0) {
    f.track(legRoutes.tpeIcn, { ...legStyle, progress: leg2 });
  }
  drawLabels(f);
  drawLegCallouts(f, leg1, leg2);
  f.pin(at, undefined, flightPinStyle);
}

export default video({
  name: 'south-korea-flights',
  duration: 11.35,
  markers: timeline,
  theme,
  render: [
    (f) => {
      const pose = flightPoseAt(f.time);
      f.camera = flightCameraAt(f.time, f.size);
      drawWorld(f);
      drawFlights(f, pose);
      drawAttributions(f);
    },
  ],
});
