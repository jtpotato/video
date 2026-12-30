/** Synthetic test fixtures for the south-korea scenes (hand-written; not regenerable caches). */

import {
  attachAttribution,
  type Attribution,
  type GeoJSONFeatureCollection,
  type GeologyData,
  KIGAM_ATTRIBUTION,
  loadWorldMap,
  type LonLat,
  OSM_ATTRIBUTION,
  type WithAttribution,
  type WorldMap,
} from '@video/data';
import { type GeoJSONFeature, printPinStyle } from '@video/renderer';

import type { BasemapData } from '../../videos/south-korea/src/data/basemap.ts';
import type { KtxSceneData } from '../../videos/south-korea/src/data/ktx-scene.ts';
import type { KtxData } from '../../videos/south-korea/src/data/ktx.ts';
import type { Line4Data } from '../../videos/south-korea/src/data/line4.ts';
import type { SouthKoreaMapData } from '../../videos/south-korea/src/map.ts';
import type { PinStyles } from '../../videos/south-korea/src/pins.ts';

const OSM_CREDITS: Attribution[] = [{ ...OSM_ATTRIBUTION }];
const KIGAM_CREDITS: Attribution[] = [{ ...KIGAM_ATTRIBUTION }];

function lineFeature(layer: string, coordinates: LonLat[]): GeoJSONFeature {
  return { type: 'Feature', properties: { layer }, geometry: { type: 'LineString', coordinates } };
}

function polygonFeature(
  properties: Record<string, unknown>,
  [west, south, east, north]: readonly [number, number, number, number],
): GeoJSONFeature {
  return {
    type: 'Feature',
    properties,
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

function collection(
  features: GeoJSONFeature[],
  credits: Attribution[] = OSM_CREDITS,
): WithAttribution<GeoJSONFeatureCollection> {
  return attachAttribution({ type: 'FeatureCollection', features }, credits);
}

const byeollae: LonLat = [127.11695, 37.66809];
const buramsan: LonLat = [127.108, 37.67];
const aegibong: LonLat = [127.100058, 37.661156];
const walkMid: LonLat = [127.105, 37.672];
const walkPathEnd: LonLat = [127.0985, 37.6605];

const basemap: BasemapData = collection([
  lineFeature('road_path', [byeollae, walkMid]),
  lineFeature('road_minor', [walkMid, aegibong]),
  lineFeature('road_path', [aegibong, walkPathEnd]),
  lineFeature('road_major', [
    [127.13, 37.67],
    [127.09, 37.66],
  ]),
  polygonFeature({ layer: 'green' }, [127.11, 37.665, 127.113, 37.668]),
]);

const line4: Line4Data = {
  line4Full: [[127.12, 37.665], byeollae, [127.112, 37.667], buramsan, [127.1, 37.673]],
  line4: [buramsan, [127.112, 37.667], byeollae],
  buramsanStation: buramsan,
  byeollaeByeolgaram: byeollae,
  line4Attributions: OSM_CREDITS,
};

const map: SouthKoreaMapData = { basemap, line4 };
const pins: PinStyles = { pinStyle: printPinStyle, flightPinStyle: printPinStyle };
const world: WithAttribution<WorldMap> = await loadWorldMap();

const ktxPath: LonLat[] = [
  [126.97116, 37.55377],
  [127.43611, 36.33054],
  [128.63003, 35.87993],
  [129.04196, 35.1138],
];
const ktxStops: KtxData['stops'] = {
  seoul: {
    station: '서울',
    korean: '서울',
    latin: 'Seoul',
    label: { primary: '서울', secondary: 'Seoul' },
    at: ktxPath[0]!,
    location: ktxPath[0]!,
    fraction: 0,
  },
  daejeon: {
    station: '대전',
    korean: '대전',
    latin: 'Daejeon',
    label: { primary: '대전', secondary: 'Daejeon' },
    at: ktxPath[1]!,
    location: ktxPath[1]!,
    fraction: 0.3866880924051323,
  },
  dongdaegu: {
    station: '동대구',
    korean: '동대구',
    latin: 'Dongdaegu',
    label: { primary: '동대구', secondary: 'Dongdaegu' },
    at: ktxPath[2]!,
    location: ktxPath[2]!,
    fraction: 0.6895359987021393,
  },
  busan: {
    station: '부산',
    korean: '부산',
    latin: 'Busan',
    fallback: 'last',
    label: { primary: '부산', secondary: 'Busan' },
    at: ktxPath[3]!,
    location: ktxPath[3]!,
    fraction: 1,
  },
};
const ktxRoute: KtxData['route'] = attachAttribution(
  {
    name: '경부선 KTX: 서울 → 부산',
    ref: 'KTX',
    path: ktxPath,
    stations: [
      { name: '서울', location: ktxPath[0]! },
      { name: '대전', location: ktxPath[1]! },
      { name: '동대구', location: ktxPath[2]! },
    ],
  },
  OSM_CREDITS,
);
const ktx: KtxSceneData = {
  ktx: { route: ktxRoute, path: attachAttribution(ktxPath, OSM_CREDITS), stops: ktxStops },
  world,
  seoulBasemap: collection([
    lineFeature('road_major', [
      [126.95, 37.55],
      [127.0, 37.56],
    ]),
  ]),
  busanBasemap: collection([
    lineFeature('road_major', [
      [129.02, 35.1],
      [129.08, 35.13],
    ]),
  ]),
  seoulRegion: collection([
    lineFeature('road_major', [
      [126.4, 37.0],
      [127.4, 37.6],
    ]),
  ]),
  busanRegion: collection([
    lineFeature('road_major', [
      [128.6, 35.05],
      [129.7, 35.7],
    ]),
  ]),
  terrain: undefined,
};

function lithology(
  code: string,
  bounds: readonly [number, number, number, number],
): GeoJSONFeature {
  return polygonFeature({ code, era: '현생누대 중생대 쥐라기' }, bounds);
}

const geology: WithAttribution<GeologyData> = attachAttribution(
  {
    lithology: collection(
      [
        lithology('Jbgr', [126.94, 37.56, 126.995, 37.72]),
        lithology('Jsgr', [127.0, 37.54, 127.134, 37.74]),
        lithology('Jdgr', [126.92, 37.405, 126.995, 37.473]),
        lithology('Jgbgr', [126.79, 37.4, 127.22, 37.83]),
      ],
      KIGAM_CREDITS,
    ),
    faults: collection([], KIGAM_CREDITS),
  },
  KIGAM_CREDITS,
);

export const southKoreaFixtures = {
  arrival: { map, pins },
  walk: { map, pins },
  flights: { world, pins },
  ktx: { ktx },
  geology: { geology },
};
