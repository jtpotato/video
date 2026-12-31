/** @layout Granite unit set and legend aggregation for KIGAM geology data */

import type { GeoJSONFeatureCollection, GeoJSONGeometry, LonLat } from '@video/renderer';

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

export function isGraniteCode(code: string | undefined): boolean {
  return code !== undefined && GRANITE_CODES.has(code);
}

export interface GeologyUnitSummary {
  code: string;
  era?: string;
  lithology?: string;
  rock?: string;
  sheets: string[];
  areaKm2: number;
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

export function summarizeUnits(lithology: GeoJSONFeatureCollection): GeologyUnitSummary[] {
  const units = new Map<string, MutableUnit>();
  for (const feature of lithology.features) {
    mergeFeature(units, feature);
  }
  return [...units.values()]
    .map(({ sheetSet, ...unit }) => ({ ...unit, sheets: [...sheetSet].sort() }))
    .sort((a, b) => b.areaKm2 - a.areaKm2);
}
