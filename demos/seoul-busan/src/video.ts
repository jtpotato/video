/** @layout Demo: seoul-busan — a KTX type sequence over the live Gyeongbu route */
import {
  clamp01,
  defineScene,
  filmLook,
  type Frame,
  printDesign,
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
  drawCalls,
  drawFinale,
  drawHead,
  drawHeadlight,
  drawMapLabels,
  drawOpening,
  drawOutro,
  drawProgressRule,
  drawReadout,
  drawRim,
  drawRoute,
} from './type.ts';

interface Stage {
  trip: Trip;
  map: (f: Frame) => void;
}

function compose(f: Frame, stage: Stage): void {
  stage.map(f);
  drawRim(f);
  drawHeadlight(f, stage.trip);
  drawRoute(f, stage.trip);
  drawHead(f, stage.trip);
  drawMapLabels(f, stage.trip);
  drawCalls(f, stage.trip);
  drawProgressRule(f, stage.trip);
  drawReadout(f, stage.trip);
  drawOpening(f, stage.trip);
  drawFinale(f, stage.trip);
  f.drawCredits({ alpha: 0.65, fontSize: 24 });
  drawOutro(f, VIEWPORT.width, VIEWPORT.height);
}

const END = cues.end(0.5);

function buildVideo(trip: Trip, map: (f: Frame) => void): VideoSpec {
  return video({
    design: printDesign,
    name: 'seoul-busan',
    width: VIEWPORT.width,
    height: VIEWPORT.height,
    duration: END,
    markers: cues,
    holds: [
      [0.3, 1.0],
      [15.0, END],
    ],
    theme,
    look: filmLook(),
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
