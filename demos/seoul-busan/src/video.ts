/** @layout Demo: seoul-busan — a KTX type sequence over the live Gyeongbu route */

import {
  clamp01,
  defineScene,
  type Frame,
  smoothstep,
  video,
  type VideoSpec,
  worldLayer,
} from '@video/renderer';

import { cameraAt, VIEWPORT } from './camera.ts';
import { route, world } from './data/route.ts';
import { palette, theme } from './theme.ts';
import { createTrip, cues, type Trip } from './trip.ts';
import {
  drawFinale,
  drawHeadTrail,
  drawOpening,
  drawProgressRule,
  drawReadout,
  drawRoute,
  drawStationLabels,
  drawStations,
} from './type.ts';

interface Stage {
  trip: Trip;
  map: (f: Frame) => void;
}

function compose(f: Frame, stage: Stage): void {
  stage.map(f);
  drawHeadTrail(f, stage.trip);
  drawRoute(f, stage.trip);
  drawStationLabels(f, stage.trip);
  drawStations(f, stage.trip);
  drawProgressRule(f, stage.trip);
  drawReadout(f, stage.trip);
  drawOpening(f, stage.trip);
  drawFinale(f, stage.trip);
  f.drawCredits({ alpha: 0.7, fontSize: 24 });
}

function buildVideo(trip: Trip, map: (f: Frame) => void): VideoSpec {
  return video({
    name: 'seoul-busan',
    width: VIEWPORT.width,
    height: VIEWPORT.height,
    duration: cues.end(1),
    markers: cues,
    theme,
    camera: (f) => cameraAt(f.time, trip),
    render: [(f) => f.clear(palette.ink), (f) => compose(f, { trip, map })],
  });
}

export default defineScene({
  name: 'seoul-busan',
  data: { route, world },
  build: ({ route: routeData, world: worldData }) => {
    const trip = createTrip(routeData.path);
    const map = worldLayer(worldData, {
      grid: false,
      land: { fill: palette.land, stroke: palette.line, width: 1 },
      countries: false,
      borders: { stroke: palette.line, width: 1.2, alpha: 0.85 },
      alpha: (f) => 0.7 + 0.3 * smoothstep(clamp01((f.time - cues.push) / 2.4)),
    });
    return buildVideo(trip, map);
  },
});
