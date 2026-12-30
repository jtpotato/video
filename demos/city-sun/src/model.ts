/** @layout City model: OSM footprints, heights, materials, rooftop clutter, roads, skyline, shadow field */

import { buildingHeight } from '@video/data';
import {
  buildHeightField,
  type GeoJSONFeature,
  type HeightField,
  type LonLat,
  lonLatToWorld,
  worldUnitsPerMetre,
} from '@video/renderer';

import { hash01 } from './color.ts';

const STOREY_M = 3.2;
const METRES_LAT = 110574;

const MASONRY = [
  '#c6b9a4',
  '#bcb09c',
  '#b3a896',
  '#cbbfa9',
  '#a79d90',
  '#c0ad93',
  '#948c82',
  '#b8b4ad',
  '#b9a68e',
  '#a1998e',
  '#8f867c',
];
const CURTAIN = ['#8b98a8', '#7f8d9e', '#98a3b0', '#728295', '#a3abb6'];
const ROOFS = ['#5c5f69', '#4b4f58', '#66615c', '#535c60', '#5e5955', '#47555e', '#6c6964'];
const COPPER = ['#5d7b6e', '#6d8677', '#587466'];

export interface Road {
  points: LonLat[];
  major: boolean;
}

export interface Clutter {
  feature: GeoJSONFeature;
  base: number;
}

export interface Landmark {
  at: LonLat;
  height: number;
  floors: number;
}

export interface FarBox {
  x: number;
  y: number;
  halfWidth: number;
  height: number;
  depth: number;
  haze: number;
}

export interface CityModel {
  features: GeoJSONFeature[];
  heights: Map<GeoJSONFeature, number>;
  bases: Map<GeoJSONFeature, number>;
  walls: Map<GeoJSONFeature, string>;
  roofs: Map<GeoJSONFeature, string>;
  roads: Road[];
  greens: LonLat[][];
  field: HeightField;
  far: FarBox[];
  landmark: Landmark;
  count: number;
  centre: LonLat;
}

interface Footprint {
  ring: LonLat[];
  at: LonLat;
  area: number;
  bounds: [number, number, number, number];
}

function ringOf(feature: GeoJSONFeature): LonLat[] {
  const geometry = feature.geometry;
  if (geometry === null || geometry.type !== 'Polygon') {
    return [];
  }
  return geometry.coordinates[0] as LonLat[];
}

function centroidOf(ring: LonLat[]): LonLat {
  let x = 0;
  let y = 0;
  for (const point of ring) {
    x += point[0];
    y += point[1];
  }
  return [x / ring.length, y / ring.length];
}

function tagNumber(feature: GeoJSONFeature, key: string): number | undefined {
  const tags = feature.properties?.tags as Record<string, string> | undefined;
  const parsed = Number.parseFloat(tags?.[key] ?? '');
  return Number.isFinite(parsed) && parsed > 0 ? parsed : undefined;
}

function localMetres(ring: LonLat[], at: LonLat): [number, number][] {
  const metreLon = 111320 * Math.cos((at[1] * Math.PI) / 180);
  return ring.map((p) => [(p[0] - at[0]) * metreLon, (p[1] - at[1]) * METRES_LAT]);
}

function footprintOf(feature: GeoJSONFeature): Footprint | undefined {
  const ring = ringOf(feature);
  if (ring.length < 4) {
    return undefined;
  }
  const at = centroidOf(ring);
  const local = localMetres(ring, at);
  let area = 0;
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  for (let i = 0; i < local.length; i++) {
    const a = local[i]!;
    const b = local[(i + 1) % local.length]!;
    area += a[0] * b[1] - b[0] * a[1];
    minX = Math.min(minX, a[0]);
    minY = Math.min(minY, a[1]);
    maxX = Math.max(maxX, a[0]);
    maxY = Math.max(maxY, a[1]);
  }
  return { ring, at, area: Math.abs(area) / 2, bounds: [minX, minY, maxX, maxY] };
}

function insidePolygon(local: [number, number][], x: number, y: number): boolean {
  let inside = false;
  for (let i = 0, j = local.length - 1; i < local.length; j = i++) {
    const a = local[i]!;
    const b = local[j]!;
    if (a[1] > y !== b[1] > y && x < ((b[0] - a[0]) * (y - a[1])) / (b[1] - a[1]) + a[0]) {
      inside = !inside;
    }
  }
  return inside;
}

function offsetLonLat(origin: LonLat, dx: number, dy: number): LonLat {
  const metreLon = 111320 * Math.cos((origin[1] * Math.PI) / 180);
  return [origin[0] + dx / metreLon, origin[1] + dy / METRES_LAT];
}

interface BoxSpec {
  origin: LonLat;
  x: number;
  y: number;
  width: number;
  depth: number;
  angle: number;
}

function boxRing(spec: BoxSpec): LonLat[] {
  const cos = Math.cos(spec.angle);
  const sin = Math.sin(spec.angle);
  const corners: [number, number][] = [
    [-spec.width / 2, -spec.depth / 2],
    [spec.width / 2, -spec.depth / 2],
    [spec.width / 2, spec.depth / 2],
    [-spec.width / 2, spec.depth / 2],
  ];
  const ring = corners.map(([x, y]) =>
    offsetLonLat(spec.origin, spec.x + x * cos - y * sin, spec.y + x * sin + y * cos),
  );
  ring.push(ring[0]!);
  return ring;
}

interface ClutterSpec {
  ring: LonLat[];
  height: number;
  base: number;
  wall: string;
  roof: string;
}

function clutterFeature(spec: ClutterSpec): GeoJSONFeature {
  return {
    type: 'Feature',
    properties: {
      clutter: true,
      height: spec.height,
      base: spec.base,
      wall: spec.wall,
      roof: spec.roof,
    },
    geometry: { type: 'Polygon', coordinates: [spec.ring.map((p) => [p[0], p[1]])] },
  };
}

interface ClutterInput {
  footprint: Footprint;
  height: number;
  seed: number;
}

function clutterCount(footprint: Footprint, height: number): number {
  if (footprint.area > 900 && height > 90) {
    return 3;
  }
  return footprint.area > 400 ? 2 : 1;
}

function clutterBox(
  footprint: Footprint,
  index: number,
  span: [number, number, number, number],
): BoxSpec | undefined {
  const local = localMetres(footprint.ring, footprint.at);
  const [minX, minY, spanX, spanY] = span;
  const seed = index;
  const px = minX + (0.25 + 0.5 * hash01(seed * 5.3 + 1.7)) * spanX;
  const py = minY + (0.25 + 0.5 * hash01(seed * 7.1 + 2.3)) * spanY;
  if (!insidePolygon(local, px, py)) {
    return undefined;
  }
  const width = 4 + hash01(seed * 11.3) * Math.min(12, spanX * 0.25);
  const depth = 4 + hash01(seed * 13.1 + 1) * Math.min(12, spanY * 0.25);
  return {
    origin: footprint.at,
    x: px - (minX + spanX / 2),
    y: py - (minY + spanY / 2),
    width,
    depth,
    angle: hash01(seed * 17.3) * Math.PI,
  };
}

interface ClutterTone {
  tower: boolean;
  height: number;
  wall: string;
  roof: string;
}

function clutterTone(seed: number, parentHeight: number): ClutterTone {
  const tower = parentHeight > 120 && hash01(seed * 3.7 + 9) > 0.55;
  const height = tower ? 8 + hash01(seed * 2.9) * 14 : 2.6 + hash01(seed * 2.9) * 4.4;
  return {
    tower,
    height,
    wall: tower ? '#b7b3ac' : '#9c968c',
    roof: tower ? '#4a4e56' : '#3c4046',
  };
}

function roofClutter(input: ClutterInput): Clutter[] {
  const { footprint, height, seed } = input;
  const [minX, minY, maxX, maxY] = footprint.bounds;
  const span: [number, number, number, number] = [minX, minY, maxX - minX, maxY - minY];
  if (footprint.area < 180 || span[2] < 12 || span[3] < 12) {
    return [];
  }
  const out: Clutter[] = [];
  for (let i = 0; i < clutterCount(footprint, height); i++) {
    const box = clutterBox(footprint, seed + i * 3.1, span);
    if (box === undefined) {
      continue;
    }
    const tone = clutterTone(seed + i, height);
    out.push({
      feature: clutterFeature({
        ring: boxRing(box),
        height: tone.height,
        base: height,
        wall: tone.wall,
        roof: tone.roof,
      }),
      base: height,
    });
  }
  return out;
}

function lookForBuilding(index: number, height: number): { wall: string; roof: string } {
  const choice = hash01(index * 3.71 + 0.5);
  const curtain = height > 85 && choice > 0.52;
  const wall = curtain
    ? CURTAIN[Math.floor(hash01(index * 1.37) * CURTAIN.length)]!
    : MASONRY[Math.floor(hash01(index * 1.37) * MASONRY.length)]!;
  const copper = !curtain && choice < 0.1;
  const roof = copper
    ? COPPER[Math.floor(hash01(index * 7.3) * COPPER.length)]!
    : ROOFS[Math.floor(hash01(index * 7.3) * ROOFS.length)]!;
  return { wall, roof };
}

interface FarInput {
  centre: LonLat;
  unit: number;
  count: number;
}

function farBoxes(input: FarInput): FarBox[] {
  const { centre, unit, count } = input;
  const [cx, cy] = lonLatToWorld(centre);
  const boxes: FarBox[] = [];
  for (let i = 0; i < count; i++) {
    const az = hash01(i * 3.11 + 0.3) * Math.PI * 2;
    const radius = 600 + Math.pow(hash01(i * 7.31 + 1.7), 1.25) * 2200;
    const dirX = Math.sin(az);
    const dirY = -Math.cos(az);
    const spike = hash01(i * 9.17 + 4.2) > 0.92 ? 70 + hash01(i * 2.23) * 130 : 0;
    const height = 14 + hash01(i * 5.71) * 34 + spike;
    const halfWidth = (11 + hash01(i * 4.33) * 24) * unit;
    boxes.push({
      x: cx + dirX * radius * unit,
      y: cy + dirY * radius * unit,
      halfWidth,
      height: height * unit,
      depth: radius,
      haze: Math.min(1, (radius - 520) / 2300),
    });
  }
  return boxes.sort((a, b) => b.depth - a.depth);
}

interface PrepareInput {
  collection: { features: GeoJSONFeature[] };
  centre: LonLat;
}

interface Buckets {
  features: GeoJSONFeature[];
  heights: Map<GeoJSONFeature, number>;
  bases: Map<GeoJSONFeature, number>;
  walls: Map<GeoJSONFeature, string>;
  roofs: Map<GeoJSONFeature, string>;
  fieldInputs: { ring: LonLat[]; height: number }[];
}

function collectGreens(features: GeoJSONFeature[]): LonLat[][] {
  const rings: LonLat[][] = [];
  for (const feature of features) {
    const geometry = feature.geometry;
    if (feature.properties?.layer === 'green' && geometry?.type === 'Polygon') {
      const ring = geometry.coordinates[0] as LonLat[] | undefined;
      if (ring !== undefined && ring.length > 3) {
        rings.push(ring);
      }
    }
  }
  return rings;
}

function collectRoads(features: GeoJSONFeature[]): Road[] {
  const roads: Road[] = [];
  for (const feature of features) {
    const layer = feature.properties?.layer;
    const geometry = feature.geometry;
    if ((layer === 'road_major' || layer === 'road_minor') && geometry?.type === 'LineString') {
      roads.push({ points: geometry.coordinates as LonLat[], major: layer === 'road_major' });
    }
  }
  return roads;
}

function buildingMaps(
  raws: GeoJSONFeature[],
  centre: LonLat,
): { buckets: Buckets; landmark: Landmark } {
  const buckets: Buckets = {
    features: [],
    heights: new Map(),
    bases: new Map(),
    walls: new Map(),
    roofs: new Map(),
    fieldInputs: [],
  };
  let landmark: Landmark = { at: centre, height: 1, floors: 1 };
  raws.forEach((feature, index) => {
    const footprint = footprintOf(feature);
    if (footprint === undefined) {
      return;
    }
    const height = buildingHeight(feature);
    const { wall, roof } = lookForBuilding(index + 1, height);
    buckets.features.push(feature);
    buckets.heights.set(feature, height);
    buckets.bases.set(feature, 0);
    buckets.walls.set(feature, wall);
    buckets.roofs.set(feature, roof);
    buckets.fieldInputs.push({ ring: footprint.ring, height });
    if (height > landmark.height) {
      landmark = {
        at: footprint.at,
        height,
        floors: tagNumber(feature, 'building:levels') ?? Math.round(height / STOREY_M),
      };
    }
    appendClutter(buckets, { footprint, height, seed: index * 1.83 + 3.7 });
  });
  return { buckets, landmark };
}

function appendClutter(buckets: Buckets, input: ClutterInput): void {
  for (const item of roofClutter(input)) {
    const props = item.feature.properties!;
    buckets.features.push(item.feature);
    buckets.bases.set(item.feature, item.base);
    buckets.heights.set(item.feature, props.height as number);
    buckets.walls.set(item.feature, props.wall as string);
    buckets.roofs.set(item.feature, props.roof as string);
  }
}

function prepare(input: PrepareInput): CityModel {
  const { collection, centre } = input;
  const raws = collection.features.filter((f) => f.properties?.layer === 'building');
  const { buckets, landmark } = buildingMaps(raws, centre);
  const unit = worldUnitsPerMetre(centre[1]);
  return {
    ...buckets,
    roads: collectRoads(collection.features),
    greens: collectGreens(collection.features),
    field: buildHeightField(buckets.fieldInputs, { cellMetres: 5 }),
    far: farBoxes({ centre, unit, count: 900 }),
    landmark,
    count: raws.length,
    centre,
  };
}

export { prepare, ringOf };
