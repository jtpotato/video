/** @layout Shared basemap plate, Line 4 track, station labels, and arrival framing */

import { type BBox, type Camera, type Draw, stationStop, transitLine } from '@video/renderer';

import type { BasemapData } from './data/basemap.ts';
import type { Line4Data } from './data/line4.ts';
import { design } from './design.ts';
import { drawFadedStations, exitTime, fadeWindow } from './labels.ts';
import { createBasemapPlate, maxZoom } from './plate.ts';
import { codeStyle, line4Blue, stopLabelOptions } from './theme.ts';

/** Arrival camera framing shared by the arrival and walk scenes. */
export const arrivalView: BBox = [127.098, 37.663, 127.124, 37.675, 0.1];

/** ByeollaeByeolgaram (408) stop shared by the arrival and walk scenes. */
export const byeollaeStop = stationStop({
  code: '408',
  color: line4Blue,
  label: { primary: '별내별가람', secondary: 'Byeollae Byeolgaram' },
  labelOptions: stopLabelOptions,
  codeStyle,
});

/** Loaded data needed to build the shared south-korea map layers. */
export interface SouthKoreaMapData {
  basemap: BasemapData;
  line4: Line4Data;
}

/** Build the shared baked OSM basemap plate, Line 4 track, and station label layers. */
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
  });
  const window = fadeWindow(-1, 0, exitTime(cameraAtTime, line4.buramsanStation, duration));
  return {
    basemap: createBasemapPlate(basemap, cameras, maxZoom(cameras)),
    line4: transitLine({
      points: line4.line4Full,
      color: line4Blue,
      width: design.components.track.width,
      casing: design.components.track.casing,
    }),
    stations: (frame) => {
      drawFadedStations(frame, [{ stop: buramsan, at: line4.buramsanStation, window }]);
    },
  };
}
