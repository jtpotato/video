/** @layout Pure map layer builders and shared stops for the singapore scenes */

import { basemapLayer, type Draw, stationStop, transitLine } from '@video/renderer';

import type { MaxwellBasemap, WestBasemap } from './data/basemap.ts';
import type { SingaporeLines } from './data/lines.ts';
import { ewlGreen, nslRed, stationStyle, telBrown, theme } from './theme.ts';

const lineLabelStyle = { fontSize: 20, color: theme.muted, strokeWidth: 4 };

/** Pioneer MRT (EW28) stop shared by the pioneer and bus scenes. */
export const pioneerStop = stationStop({
  ...stationStyle,
  code: 'EW28',
  color: ewlGreen,
  label: { primary: 'Pioneer', secondary: 'Pioneer MRT · EW28' },
  labelOffset: [0, -150],
  labelSpace: 'map',
});

/** Build the downtown basemap plus North-South and Thomson-East Coast line layers. */
export function createMaxwellLayers({
  basemap,
  lines,
}: {
  basemap: MaxwellBasemap;
  lines: SingaporeLines;
}): { basemap: Draw; nsl: Draw; tel: Draw } {
  return {
    basemap: basemapLayer(basemap),
    nsl: transitLine({
      points: lines.nslPath,
      color: nslRed,
      labelStyle: lineLabelStyle,
      stations: [
        { at: lines.cityHall, label: 'City Hall', code: 'NS25' },
        { at: lines.rafflesPlace, label: 'Raffles Place', code: 'NS26' },
      ],
    }),
    tel: transitLine({
      points: lines.telPath,
      color: telBrown,
      labelStyle: lineLabelStyle,
      stations: [
        { at: lines.shentonWay, label: 'Shenton Way', code: 'TE19' },
        { at: lines.marinaBay, label: 'Marina Bay', code: 'TE20' },
      ],
    }),
  };
}

/** Build the west Singapore basemap plus the East-West line layer. */
export function createWestLayers({
  basemap,
  lines,
}: {
  basemap: WestBasemap;
  lines: SingaporeLines;
}): { basemap: Draw; ewl: Draw } {
  return {
    basemap: basemapLayer(basemap),
    ewl: transitLine({
      points: lines.ewlPath,
      color: ewlGreen,
      labelStyle: lineLabelStyle,
      stations: [{ at: lines.boonLay, label: 'Boon Lay', code: 'EW27' }],
    }),
  };
}
