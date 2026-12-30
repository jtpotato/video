/** Synthetic test fixtures for the singapore scenes (hand-written; not regenerable caches). */

import {
  attachAttribution,
  type Attribution,
  type GeoJSONFeatureCollection,
  type LonLat,
  OSM_ATTRIBUTION,
  type WithAttribution,
} from '@video/data';
import { type GeoJSONFeature, printPinStyle } from '@video/renderer';

import type { MaxwellBasemap, WestBasemap } from '../../videos/singapore/src/data/basemap.ts';
import type { SingaporeLines } from '../../videos/singapore/src/data/lines.ts';
import {
  maxwellStation,
  ntuCampus,
  pioneerStation,
} from '../../videos/singapore/src/data/stations.ts';
import type { PinStyles } from '../../videos/singapore/src/pins.ts';

const OSM_CREDITS: Attribution[] = [{ ...OSM_ATTRIBUTION }];

function lineFeature(layer: string, coordinates: LonLat[]): GeoJSONFeature {
  return { type: 'Feature', properties: { layer }, geometry: { type: 'LineString', coordinates } };
}

function polygonFeature(
  layer: string,
  [west, south, east, north]: readonly [number, number, number, number],
): GeoJSONFeature {
  return {
    type: 'Feature',
    properties: { layer },
    geometry: {
      type: 'Polygon',
      coordinates: [
        [
          [west, south],
          [east, south],
          [east, north],
          [west, north],
          [west, south],
        ],
      ],
    },
  };
}

function collection(features: GeoJSONFeature[]): WithAttribution<GeoJSONFeatureCollection> {
  return attachAttribution({ type: 'FeatureCollection', features }, OSM_CREDITS);
}

const cityHall: LonLat = [103.85251, 1.29288];
const rafflesPlace: LonLat = [103.85162, 1.28437];
const shentonWay: LonLat = [103.85046, 1.27773];
const marinaBay: LonLat = [103.85557, 1.27452];
const boonLay: LonLat = [103.70584, 1.33848];
const pioneerLine: LonLat = [103.69741, 1.33752];

const lines: SingaporeLines = {
  nslPath: [[103.845, 1.3], cityHall, rafflesPlace, [103.845, 1.28]],
  ewlPath: [[103.715, 1.34], boonLay, pioneerLine, [103.69, 1.337]],
  telPath: [maxwellStation, shentonWay, marinaBay, [103.857, 1.272]],
  cityHall,
  rafflesPlace,
  shentonWay,
  marinaBay,
  boonLay,
  pioneerLine,
  pioneerApproach: [boonLay, [103.7016, 1.338], pioneerLine],
  telApproach: [marinaBay, shentonWay, maxwellStation],
  lineAttributions: OSM_CREDITS,
};

const maxwellBasemap: MaxwellBasemap = collection([
  lineFeature('road_major', [
    [103.84, 1.28],
    [103.855, 1.285],
  ]),
  lineFeature('road_minor', [
    [103.845, 1.275],
    [103.85, 1.292],
  ]),
  polygonFeature('green', [103.846, 1.281, 103.848, 1.283]),
]);

const westBasemap: WestBasemap = collection([
  lineFeature('road_major', [pioneerStation, [103.693, 1.332], [103.68, 1.34], ntuCampus]),
  lineFeature('road_minor', [
    [103.69, 1.336],
    [103.688, 1.344],
  ]),
  polygonFeature('green', [103.684, 1.343, 103.688, 1.347]),
]);

const pins: PinStyles = { pinStyle: printPinStyle, flightPinStyle: printPinStyle };

export const singaporeFixtures = {
  maxwell: { lines, basemap: maxwellBasemap, pins },
  pioneer: { lines, basemap: westBasemap, pins },
  bus: { lines, basemap: westBasemap, pins },
};
