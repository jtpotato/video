/** @layout Shared basemap, MRT line tracks, and attribution layers for the singapore scenes */

import { basemapLayer, transitLine } from '@video/renderer';

import { maxwellBasemap, westBasemap } from './data/basemap.ts';
import {
  boonLay,
  cityHall,
  ewlPath,
  lineAttributions,
  marinaBay,
  nslPath,
  pioneerApproach,
  rafflesPlace,
  shentonWay,
  telApproach,
  telPath,
} from './data/lines.ts';
import { ewlGreen, nslRed, telBrown } from './theme.ts';

export const maxwellBasemapLayer = basemapLayer(maxwellBasemap, { variant: 'light' });
export const westBasemapLayer = basemapLayer(westBasemap, { variant: 'light' });

/** Highlight the North-South Line (red) with its downtown interchanges. */
export const nslLayer = transitLine({
  points: nslPath,
  color: nslRed,
  stations: [
    { at: cityHall, name: 'City Hall', code: 'NS25' },
    { at: rafflesPlace, name: 'Raffles Place', code: 'NS26' },
  ],
});

/** Highlight the Thomson-East Coast Line (brown) with its downtown stations. */
export const telLayer = transitLine({
  points: telPath,
  color: telBrown,
  stations: [
    { at: shentonWay, name: 'Shenton Way', code: 'TE19' },
    { at: marinaBay, name: 'Marina Bay', code: 'TE20', labelOffset: [-115, 44] },
  ],
});

/** Highlight the East-West Line (green) with Boon Lay beyond Pioneer. */
export const ewlLayer = transitLine({
  points: ewlPath,
  color: ewlGreen,
  stations: [{ at: boonLay, name: 'Boon Lay', code: 'EW27' }],
});

export { pioneerApproach, telApproach, westBasemap };

/** OSM attributions for the Maxwell scene (downtown basemap + MRT routes). */
export const maxwellAttribution = [maxwellBasemap, lineAttributions] as const;

/** OSM attributions for the Pioneer and bus scenes (west basemap + MRT routes). */
export const westAttribution = [westBasemap, lineAttributions] as const;
