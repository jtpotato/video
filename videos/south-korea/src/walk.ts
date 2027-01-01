/** @layout Aegibong walk scene: solved footpath from ByeollaeByeolgaram station to the peak */

import {
  defineScene,
  film,
  loadPrintPinKit,
  type LonLat,
  lonLatBounds,
  resolveColour,
  timeline,
  type WalkContent,
  walkPath,
} from '@video/renderer';

import type { BasemapData } from './data/basemap.ts';
import { loadBasemap } from './data/basemap.ts';
import type { Line4Data } from './data/line4.ts';
import { loadLine4 } from './data/line4.ts';
import { design } from './design.ts';
import { arrivalView, byeollaeStop, line4StationStop, REFERENCE_ZOOM } from './map.ts';

const beats = timeline({
  walkStart: 0.15,
  walkArrives: ['walkStart', 6.0],
});
const aegibongPeak: LonLat = [127.100058, 37.661156];
const walkLayers = ['road_path', 'road_minor'];

type PinKit = Awaited<ReturnType<typeof loadPrintPinKit>>;

const world = { mode: 'world' as const, referenceZoom: REFERENCE_ZOOM };

function content(
  map: { basemap: BasemapData; line4: Line4Data },
  pins: PinKit,
  points: LonLat[],
): WalkContent {
  const amber = resolveColour(design, 'route');
  const line4 = resolveColour(design, 'line.line4');
  return {
    basemap: map.basemap,
    line: {
      colour: line4,
      points: map.line4.line4Full,
      stations: [
        { at: map.line4.buramsanStation, stop: line4StationStop('409', '불암산', 'Buramsan') },
      ],
      style: design.components.contextTrack,
    },
    journey: {
      mode: 'walk',
      points,
      start: 'walkStart',
      end: 'walkArrives',
      path: { color: amber, ...(design.components.route ?? design.components.path), ...world },
      marker: { pin: { ...pins.pinStyle, ...world } },
      stop: {
        symbol: 'peak',
        label: { primary: '애기봉', secondary: 'Aegibong  204 m' },
        labelOptions: design.components.label,
        labelOffset: [0, -145],
        ...world,
      },
      origin: { ...byeollaeStop, labelOptions: design.components.stopLabel },
    },
  };
}

export default defineScene({
  name: 'south-korea-walk',
  data: {
    map: async () => ({ basemap: await loadBasemap(), line4: await loadLine4() }),
    pins: () => loadPrintPinKit('joels-notes.jpg', import.meta.url),
  },
  build: ({ map, pins }) => {
    const walk = walkPath(map.basemap, map.line4.byeollaeByeolgaram, aegibongPeak, {
      layers: walkLayers,
    });
    return film({
      name: 'south-korea-walk',
      design,
      duration: { beat: 'walkArrives', plus: 0.8 },
      beats,
      camera: [
        { at: 0, bounds: arrivalView },
        { at: 'walkArrives', bounds: lonLatBounds(walk.points, 0.27) },
      ],
      content: content(map, pins, walk.points),
      slots: { credit: { kind: 'credit' } },
      template: { kind: 'walk' },
    });
  },
});
