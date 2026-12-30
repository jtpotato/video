/**
 * @layout Granite unit set and legend aggregation for KIGAM geology data
 */

import type { GeoJSONFeatureCollection, GeoJSONGeometry, LonLat } from '@video/renderer';

/** Unit codes for the Jurassic granites that form Seoul's mountains. */
export const GRANITE_UNIT_CODES: readonly string[] = [
  'Jbgr',
  'Jsgr',
  'Jgbgr',
  'Jdgr',
  'pgr',
  'Jpbgr',
  'Jpgr',
  'Jdi',
  'migr',
];

const GRANITE_CODES = new Set(GRANITE_UNIT_CODES);
const KM_PER_DEGREE_LAT = 110.574;
const KM_PER_DEGREE_LON = 111.32;

/**
 * Whether a KIGAM unit code is one of the granite units highlighted for Seoul.
 *
 * @param code KIGAM unit code (e.g. `Jbgr`), or undefined.
 */
export function isGraniteCode(code: string | undefined): boolean {
  return code !== undefined && GRANITE_CODES.has(code);
}

/**
 * Alias of `isGraniteCode()` kept for existing imports.
 *
 * @deprecated Use `isGraniteCode(code)`.
 */
export const isGraniteUnit: typeof isGraniteCode = isGraniteCode;

/** One unit aggregated from every polygon that shares a KIGAM unit code. */
export interface GeologyUnitSummary {
  /** Unit code (`기호`), e.g. `Jbgr`. */
  code: string;
  /** Geological era. */
  era?: string;
  /** Lithology / formation. */
  lithology?: string;
  /** Representative rock type. */
  rock?: string;
  /** Map sheet names this unit appears on. */
  sheets: string[];
  /** Total mapped area in square kilometres. */
  areaKm2: number;
  /** Whether this is a highlighted granite unit. */
  granite: boolean;
}

function ringAreaKm2(ring: LonLat[]): number {
  if (ring.length < 3) {
    return 0;
  }
  let meanLat = 0;
  for (const point of ring) {
    meanLat += point[1];
  }
  const kx = KM_PER_DEGREE_LON * Math.cos(((meanLat / ring.length) * Math.PI) / 180);
  let sum = 0;
  for (let i = 0; i < ring.length; i++) {
    const a = ring[i]!;
    const b = ring[(i + 1) % ring.length]!;
    sum += a[0] * kx * (b[1] * KM_PER_DEGREE_LAT) - b[0] * kx * (a[1] * KM_PER_DEGREE_LAT);
  }
  return Math.abs(sum) / 2;
}

function polygonAreaKm2(rings: LonLat[][]): number {
  if (rings.length === 0) {
    return 0;
  }
  const outer = ringAreaKm2(rings[0]!);
  const holes = rings.slice(1).reduce((sum, ring) => sum + ringAreaKm2(ring), 0);
  return Math.max(0, outer - holes);
}

function geometryAreaKm2(geometry: GeoJSONGeometry | null): number {
  if (!geometry) {
    return 0;
  }
  if (geometry.type === 'Polygon') {
    return polygonAreaKm2(geometry.coordinates as LonLat[][]);
  }
  if (geometry.type === 'MultiPolygon') {
    return (geometry.coordinates as LonLat[][][]).reduce(
      (sum, polygon) => sum + polygonAreaKm2(polygon),
      0,
    );
  }
  return 0;
}

interface MutableUnit extends GeologyUnitSummary {
  sheetSet: Set<string>;
}

function stringProp(value: unknown): string | undefined {
  return typeof value === 'string' ? value : undefined;
}

function createUnit(code: string): MutableUnit {
  return { code, sheets: [], areaKm2: 0, granite: isGraniteCode(code), sheetSet: new Set() };
}

function mergeFeature(
  units: Map<string, MutableUnit>,
  feature: GeoJSONFeatureCollection['features'][number],
): void {
  const props = (feature.properties ?? {}) as Record<string, unknown>;
  const code = stringProp(props.code) ?? '';
  const unit = units.get(code) ?? createUnit(code);
  unit.era ??= stringProp(props.era);
  unit.lithology ??= stringProp(props.lithology);
  unit.rock ??= stringProp(props.rock);
  const sheet = stringProp(props.sheet);
  if (sheet !== undefined) {
    unit.sheetSet.add(sheet);
  }
  unit.areaKm2 += geometryAreaKm2(feature.geometry);
  units.set(code, unit);
}

/**
 * Aggregate lithology polygons into a legend: one entry per unit code with its
 * description, total area, map sheets, and whether it is a highlighted granite.
 *
 * @param lithology Lithology FeatureCollection returned by `loadGeology()` or `fetchKigamGeology()`.
 */
export function summarizeUnits(lithology: GeoJSONFeatureCollection): GeologyUnitSummary[] {
  const units = new Map<string, MutableUnit>();
  for (const feature of lithology.features) {
    mergeFeature(units, feature);
  }
  return [...units.values()]
    .map(({ sheetSet, ...unit }) => ({ ...unit, sheets: [...sheetSet].sort() }))
    .sort((a, b) => b.areaKm2 - a.areaKm2);
}
