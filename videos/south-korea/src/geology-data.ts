/** @layout Seoul bedrock geology + terrain data, rock palette, and highlighted granite regions */

import { isGraniteUnit, loadGeology, loadTerrain } from '@video/data';
import type {
  GeoJSONFeature,
  GeoJSONFeatureCollection,
  GeoJSONGeometry,
  GeologyCategory,
  LonLat,
  LonLatBounds,
  Position,
} from '@video/renderer';

import { dataCache } from './data/cache.ts';

/** Seoul / Namyangju extent fetched from KIGAM (1:50,000) and the terrain tiles. */
export const SEOUL_BBOX: [number, number, number, number] = [126.6, 37.35, 127.35, 37.85];

/** Extent the scene cameras visit; lithology outside it is dropped before drawing. */
export const SCENE_EXTENT: LonLatBounds = {
  west: 126.8,
  south: 37.35,
  east: 127.22,
  north: 37.8,
};

export const geology = await loadGeology(SEOUL_BBOX, dataCache('geology.json'));
export const terrain = await loadTerrain(SEOUL_BBOX, dataCache('terrain.json'));

/** Credit lines for the KIGAM geologic map (CC BY-NC) and the terrain tiles. */
export const geologyAttributions = [...geology.attribution, ...terrain.attribution];

/** Rock-unit palette: named Jurassic granites warm and saturated, basement and cover muted. */
export const geologyCategories: Record<string, GeologyCategory> = {
  Jbgr: {
    label: 'Bukhansan biotite granite',
    color: '#df6a7d',
    stroke: '#ffffff',
    lineWidth: 1.6,
  },
  Jsgr: {
    label: 'Seoul granite',
    color: '#e39a45',
    stroke: '#ffffff',
    lineWidth: 1.6,
  },
  Jdgr: {
    label: 'Daebo granite',
    color: '#8b6cc9',
    stroke: '#ffffff',
    lineWidth: 1.6,
  },
  granite: {
    label: 'Other Jurassic granites',
    color: '#d8a4be',
    stroke: '#ffffff',
    lineWidth: 1.4,
  },
  gneiss: { label: 'Precambrian gneiss', color: '#d4ccb8', stroke: 'rgba(28, 36, 48, 0.22)' },
  alluvium: { label: 'Alluvium & fill', color: '#ece1c7', stroke: 'rgba(28, 36, 48, 0.16)' },
  water: { label: 'Water', color: '#b9d3df', stroke: 'rgba(28, 36, 48, 0.14)' },
  other: { label: 'Other rocks', color: '#c2b8a4', stroke: 'rgba(28, 36, 48, 0.2)' },
};

/** Legend order: the highlighted granite plutons first, then muted background units. */
export const legendEntries = [
  'Jbgr',
  'Jsgr',
  'Jdgr',
  'granite',
  'gneiss',
  'alluvium',
  'water',
  'other',
];

const NAMED_GRANITES = new Set(['Jbgr', 'Jsgr', 'Jdgr']);

function stringProperty(feature: GeoJSONFeature, key: string): string {
  const value = feature.properties?.[key];
  return typeof value === 'string' ? value : '';
}

/**
 * Map a KIGAM lithology polygon onto a scene rock category: the three named Jurassic
 * granites, other Jurassic granites, Quaternary alluvium/fill, water, Precambrian
 * gneiss, or everything else.
 */
export function categoryForFeature(feature: GeoJSONFeature): string {
  const code = stringProperty(feature, 'code');
  if (NAMED_GRANITES.has(code)) {
    return code;
  }
  if (isGraniteUnit(code)) {
    return 'granite';
  }
  if (code === '수계') {
    return 'water';
  }
  const era = stringProperty(feature, 'era');
  if (era.includes('제4기')) {
    return 'alluvium';
  }
  if (era.includes('선캄브리아')) {
    return 'gneiss';
  }
  return 'other';
}

interface Extent {
  west: number;
  south: number;
  east: number;
  north: number;
}

function visitPositions(value: unknown, visit: (position: Position) => void): void {
  if (!Array.isArray(value)) {
    return;
  }
  if (typeof value[0] === 'number') {
    visit(value as Position);
    return;
  }
  for (const child of value) {
    visitPositions(child, visit);
  }
}

function geometryExtent(geometry: GeoJSONGeometry | null): Extent | undefined {
  if (!geometry) {
    return undefined;
  }
  if (geometry.type === 'GeometryCollection') {
    let combined: Extent | undefined;
    for (const child of geometry.geometries) {
      const extent = geometryExtent(child);
      if (!extent) {
        continue;
      }
      combined = combined
        ? {
            west: Math.min(combined.west, extent.west),
            south: Math.min(combined.south, extent.south),
            east: Math.max(combined.east, extent.east),
            north: Math.max(combined.north, extent.north),
          }
        : extent;
    }
    return combined;
  }
  let west = Infinity;
  let south = Infinity;
  let east = -Infinity;
  let north = -Infinity;
  visitPositions(geometry.coordinates, ([lon = 0, lat = 0]) => {
    west = Math.min(west, lon);
    east = Math.max(east, lon);
    south = Math.min(south, lat);
    north = Math.max(north, lat);
  });
  return west <= east ? { west, south, east, north } : undefined;
}

/** Whether a lithology polygon overlaps the given extent (bounding-box test). */
export function featureInExtent(feature: GeoJSONFeature, extent: Extent): boolean {
  const box = geometryExtent(feature.geometry);
  if (!box) {
    return false;
  }
  return !(
    box.east < extent.west ||
    box.west > extent.east ||
    box.north < extent.south ||
    box.south > extent.north
  );
}

/** Filter a lithology collection down to features overlapping the extent. */
export function clipLithology(
  collection: GeoJSONFeatureCollection,
  extent: Extent,
): GeoJSONFeatureCollection {
  return {
    type: 'FeatureCollection',
    features: collection.features.filter((feature) => featureInExtent(feature, extent)),
  };
}

/** Lithology polygons within the scene extent (the camera never looks past it). */
export const lithology = clipLithology(geology.lithology, SCENE_EXTENT);

function isGraniteFeature(feature: GeoJSONFeature): boolean {
  return isGraniteUnit(stringProperty(feature, 'code'));
}

/** One labelled summit on a highlighted granite pluton. */
export interface GranitePeak {
  /** Local-script name shown on the map. */
  name: string;
  /** Transliterated name and height for the place label. */
  details: string;
  /** Peak location in lon/lat degrees. */
  at: LonLat;
  /** Primary summit of the region (gets the large place label). */
  primary?: boolean;
  /** Label offset in target-plane pixels (scaled with camera distance). */
  labelOffset?: [number, number];
}

/** A granite region the story highlights in turn, with its camera framing. */
export interface GraniteRegion {
  key: string;
  /** Category key highlighted for this region. */
  category?: string;
  /** Predicate highlight used instead of a single category (e.g. all granites). */
  where?: (feature: GeoJSONFeature) => boolean;
  /** Legend entry to emphasize (defaults to the category key). */
  legendKey?: string;
  /** Camera and bokeh focus center in lon/lat degrees. */
  focus: LonLat;
  /** Geographic bounds the 3D camera frames for this region. */
  bounds: LonLatBounds;
  /** Depth-of-field sharp band `[near, far]` half-widths in metres covering the unit. */
  bokehRange: [number, number];
  /** Summits labelled while the region is highlighted. */
  peaks: GranitePeak[];
}

/** A nearby town label drawn on the geology map. */
export interface Town {
  /** Korean name. */
  name: string;
  /** Latin transliteration. */
  detail: string;
  /** Town center in lon/lat degrees. */
  at: LonLat;
}

/** Towns around Seoul labelled on the geology map. */
export const towns: Town[] = [
  { name: '서울', detail: 'Seoul', at: [126.978, 37.566] },
  { name: '의정부', detail: 'Uijeongbu', at: [127.047, 37.738] },
  { name: '남양주', detail: 'Namyangju', at: [127.216, 37.636] },
  { name: '구리', detail: 'Guri', at: [127.13, 37.594] },
  { name: '하남', detail: 'Hanam', at: [127.214, 37.539] },
  { name: '성남', detail: 'Seongnam', at: [127.137, 37.42] },
  { name: '과천', detail: 'Gwacheon', at: [126.988, 37.429] },
  { name: '광명', detail: 'Gwangmyeong', at: [126.866, 37.479] },
  { name: '부천', detail: 'Bucheon', at: [126.783, 37.504] },
  { name: '고양', detail: 'Goyang', at: [126.833, 37.658] },
];

/** Granite regions highlighted one at a time, ordered clockwise around Seoul. */
export const graniteRegions: GraniteRegion[] = [
  {
    key: 'bukhansan',
    category: 'Jbgr',
    legendKey: 'Jbgr',
    focus: [126.961, 37.617],
    bounds: { west: 126.85, south: 37.48, east: 127.06, north: 37.72 },
    bokehRange: [7000, 13000],
    peaks: [
      { name: '북한산', details: 'Bukhansan · 836 m', at: [126.988, 37.658], primary: true },
      { name: '인왕산', details: 'Inwangsan · 338 m', at: [126.958, 37.579] },
    ],
  },
  {
    key: 'seoulgranite',
    category: 'Jsgr',
    legendKey: 'Jsgr',
    focus: [127.065, 37.646],
    bounds: { west: 126.95, south: 37.5, east: 127.17, north: 37.76 },
    bokehRange: [10500, 9500],
    peaks: [
      { name: '불암산', details: 'Bulamsan · 508 m', at: [127.111, 37.698], primary: true },
      { name: '도봉산', details: 'Dobongsan · 740 m', at: [127.015, 37.7] },
      { name: '수락산', details: 'Suraksan · 638 m', at: [127.085, 37.698] },
      { name: '용마산', details: 'Yongmasan · 348 m', at: [127.055, 37.573] },
    ],
  },
  {
    key: 'gwanaksan',
    category: 'Jdgr',
    legendKey: 'Jdgr',
    focus: [126.956, 37.44],
    bounds: { west: 126.86, south: 37.39, east: 127.05, north: 37.55 },
    bokehRange: [5000, 5000],
    peaks: [
      { name: '관악산', details: 'Gwanaksan · 629 m', at: [126.965, 37.445], primary: true },
      {
        name: '삼성산',
        details: 'Samseongsan · 480 m',
        at: [126.945, 37.435],
        labelOffset: [0, 30],
      },
    ],
  },
  {
    key: 'granites',
    where: isGraniteFeature,
    focus: [127.0, 37.57],
    bounds: { west: 126.86, south: 37.37, east: 127.17, north: 37.77 },
    bokehRange: [17000, 22000],
    peaks: [],
  },
];

/** Every mountain labelled on the map, with the granite region that highlights it. */
export interface Mountain extends GranitePeak {
  /** Granite region key that highlights this peak (undefined for non-granite hills). */
  region?: string;
}

export const mountains: Mountain[] = [
  ...graniteRegions.flatMap((region) =>
    region.peaks.map((peak) => ({ ...peak, region: region.key })),
  ),
  { name: '남산', details: 'Namsan · 262 m', at: [126.988, 37.551], labelOffset: [0, 30] },
  { name: '청계산', details: 'Cheonggyesan · 618 m', at: [127.055, 37.408] },
  { name: '남한산성', details: 'Namhansanseong · 480 m', at: [127.181, 37.479] },
];

/** Look up a granite region by its key. */
export function graniteRegion(key: string): GraniteRegion {
  const region = graniteRegions.find((candidate) => candidate.key === key);
  if (!region) {
    throw new Error(`Unknown granite region "${key}"`);
  }
  return region;
}
