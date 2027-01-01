/** @layout Shared basemap plate, Line 4 track, station labels, and arrival framing */

import { type BBox, type Camera, type Draw, stationStop, transitLine } from '@video/renderer';

import { lensCameraForBounds } from './camera.ts';
import type { BasemapData } from './data/basemap.ts';
import type { Line4Data } from './data/line4.ts';
import { design } from './design.ts';
import { drawFadedStations, exitTime, fadeWindow } from './labels.ts';
import { createBasemapPlate, maxZoom } from './plate.ts';
import { codeStyle, line4Blue, stopLabelOptions } from './theme.ts';

export const arrivalView: BBox = [127.098, 37.663, 127.124, 37.675, 0.1];

export const REFERENCE_ZOOM = lensCameraForBounds(arrivalView).zoom;

export function line4StationStop(code: string, primary: string, secondary: string) {
  return stationStop({
    code,
    color: line4Blue,
    label: { primary, secondary },
    labelOptions: stopLabelOptions,
    codeStyle,
    mode: 'world',
    referenceZoom: REFERENCE_ZOOM,
  });
}

export const byeollaeStop: ReturnType<typeof stationStop> = {
  ...line4StationStop('408', '별내별가람', 'Byeollae Byeolgaram'),
  labelOffset: [0, -115],
};

export interface SouthKoreaMapData {
  basemap: BasemapData;
  line4: Line4Data;
}

export function createMapLayers(
  { basemap, line4 }: SouthKoreaMapData,
  cameras: readonly Camera[],
  cameraAtTime: (time: number) => Camera,
  duration: number,
): {
  basemap: Draw;
  line4: Draw;
  stations: Draw;
} {
  const buramsan = stationStop({
    code: '409',
    color: line4Blue,
    codeStyle,
    label: { primary: '불암산', secondary: 'Buramsan' },
    labelOptions: stopLabelOptions,
    mode: 'world',
    referenceZoom: REFERENCE_ZOOM,
  });
  const window = fadeWindow(-1, 0, exitTime(cameraAtTime, line4.buramsanStation, duration));
  return {
    basemap: createBasemapPlate(basemap, cameras, maxZoom(cameras)),
    line4: transitLine({
      points: line4.line4Full,
      color: line4Blue,
      width: design.components.track.width,
      casing: design.components.track.casing,
      stationStyle: { mode: 'world', referenceZoom: REFERENCE_ZOOM },
    }),
    stations: (frame) => {
      drawFadedStations(frame, [{ stop: buramsan, at: line4.buramsanStation, window }]);
    },
  };
}
