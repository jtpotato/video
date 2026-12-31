/** @layout City model: OSM footprints, material tiers, lit patterns, avenue selection, tower clutter, skyline, shadow field */

import { buildingHeight } from '@video/data';
import {
  buildHeightField,
  type GeoJSONFeature,
  type HeightField,
  type LonLat,
  lonLatToWorld,
  worldUnitsPerMetre,
} from '@video/renderer';

import { hash01, hash2, hexToRgb, type Rgb } from './color.ts';

const STOREY_M = 3.2;
const METRES_LAT = 110574;
const METRES_LON = 111320;
const PATTERN_ROWS = 40;
const PATTERN_COLS = 24;
const TOWER_CLUTTER_M = 120;

type MaterialType = 'masonry' | 'office' | 'glass' | 'brick';

interface Material {
  floors: number;
  bays: number;
  pane: readonly [number, number, number, number];
  walls: string[];
  glass: string[];
  roughness: number;
}

const MATERIALS: Record<MaterialType, Material> = {
  masonry: {
    floors: 3.4,
    bays: 2.9,
    pane: [0.18, 0.82, 0.3, 0.8],
    walls: ['#e2cdaa', '#d4bf9b', '#c6ae8a', '#b89f7e'],
    glass: ['#0f1b2e', '#142238', '#19283a', '#1e2d3e'],
    roughness: 0.82,
  },
  office: {
    floors: 3.6,
    bays: 2.4,
    pane: [0.1, 0.9, 0.32, 0.84],
    walls: ['#c9c0ad', '#b4b1ab', '#d6c9b2', '#969da6'],
    glass: ['#101d30', '#16253a', '#1b2b3e', '#213042'],
    roughness: 0.45,
  },
  glass: {
    floors: 3.9,
    bays: 1.8,
    pane: [0.06, 0.94, 0.36, 0.9],
    walls: ['#8fa0b5', '#7e92aa', '#9facbc', '#6b8299'],
    glass: ['#182a41', '#1d3048', '#22364e', '#152638'],
    roughness: 0.14,
  },
  brick: {
    floors: 3.2,
    bays: 2.6,
    pane: [0.2, 0.8, 0.32, 0.78],
    walls: ['#b5805f', '#a06c4e', '#c08a67', '#8c5a40'],
    glass: ['#101a2a', '#152234', '#1a2736'],
    roughness: 0.9,
  },
};

const ROOFS = [
  '#7a6a5a',
  '#8b7965',
  '#5f6269',
  '#4b5059',
  '#6f665c',
  '#95816b',
  '#5d534c',
  '#3f4650',
  '#7c7468',
  '#554e49',
  '#a08c74',
];
const COPPER = ['#5d7b6e', '#6d8677', '#587466'];

export interface Road {
  points: LonLat[];
  major: boolean;
  main: boolean;
}

export interface ClutterBox {
  ring: LonLat[];
  world: [number, number][];
  centre: [number, number];
  height: number;
  wall: Rgb;
  roof: Rgb;
}

export interface Building {
  seed: number;
  ring: LonLat[];
  world: [number, number][];
  centreWorld: [number, number];
  height: number;
  radius: number;
  clockwise: boolean;
  floorHeight: number;
  bayWidth: number;
  pane: readonly [number, number, number, number];
  wall: Rgb;
  glass: Rgb;
  roof: Rgb;
  litRatio: number;
  material: MaterialType;
  roughness: number;
  pattern: Uint8Array;
  clutter: ClutterBox[];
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

export interface HeightGrid {
  cell: number;
  minX: number;
  minY: number;
  width: number;
  height: number;
  data: Float32Array;
}

export interface CityModel {
  buildings: Building[];
  roads: Road[];
  avenues: LonLat[][];
  greens: LonLat[][];
  field: HeightField;
  grid: HeightGrid;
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

interface PrepareInput {
  collection: { features: GeoJSONFeature[] };
  centre: LonLat;
  viewHeading?: number;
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
  const metreLon = METRES_LON * Math.cos((at[1] * Math.PI) / 180);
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
  const metreLon = METRES_LON * Math.cos((origin[1] * Math.PI) / 180);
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

function materialOf(seed: number, height: number): MaterialType {
  const h = hash01(seed * 3.71 + 0.5);
  if (height > 85) {
    return h > 0.35 ? 'glass' : 'office';
  }
  if (height < 22) {
    return h < 0.35 ? 'brick' : 'masonry';
  }
  return h > 0.45 ? 'office' : 'masonry';
}

function pickColor(list: string[], seed: number): Rgb {
  return hexToRgb(list[Math.floor(hash01(seed) * list.length)]!);
}

function litPattern(seed: number, ratio: number): Uint8Array {
  const pattern = new Uint8Array(PATTERN_ROWS * PATTERN_COLS);
  for (let row = 0; row < PATTERN_ROWS; row++) {
    for (let col = 0; col < PATTERN_COLS; col++) {
      pattern[row * PATTERN_COLS + col] = hash2(seed, row, col) < ratio ? 1 : 0;
    }
  }
  return pattern;
}

function buildingLook(
  seed: number,
  height: number,
): Omit<
  Building,
  'seed' | 'ring' | 'world' | 'centreWorld' | 'height' | 'radius' | 'clockwise' | 'clutter'
> {
  const type = materialOf(seed, height);
  const material = MATERIALS[type];
  const jitterF = 0.92 + 0.16 * hash01(seed * 5.3 + 1.1);
  const jitterB = 0.9 + 0.2 * hash01(seed * 7.1 + 2.3);
  const ratio = 0.12 + Math.pow(hash01(seed * 9.7 + 3.1), 1.25) * 0.23;
  const roof =
    height < 22 && hash01(seed * 11.3 + 4.7) < 0.12
      ? pickColor(COPPER, seed * 4.1)
      : pickColor(ROOFS, seed * 7.3 + 0.7);
  return {
    floorHeight: material.floors * jitterF,
    bayWidth: material.bays * jitterB,
    pane: material.pane,
    wall: pickColor(material.walls, seed * 1.37 + 0.2),
    glass: pickColor(material.glass, seed * 2.71 + 0.4),
    roof,
    litRatio: ratio,
    material: type,
    roughness: material.roughness,
    pattern: litPattern(seed, ratio),
  };
}

interface ClutterInput {
  footprint: Footprint;
  height: number;
  seed: number;
  wall: Rgb;
  roof: Rgb;
}

function clutterCount(footprint: Footprint, height: number): number {
  if (height > 180 && footprint.area > 900) {
    return 3;
  }
  return height > 150 && footprint.area > 500 ? 2 : 1;
}

function clutterBox(footprint: Footprint, index: number): BoxSpec | undefined {
  const local = localMetres(footprint.ring, footprint.at);
  const [minX, minY, maxX, maxY] = footprint.bounds;
  const spanX = maxX - minX;
  const spanY = maxY - minY;
  const px = minX + (0.28 + 0.44 * hash01(index * 5.3 + 1.7)) * spanX;
  const py = minY + (0.28 + 0.44 * hash01(index * 7.1 + 2.3)) * spanY;
  if (!insidePolygon(local, px, py)) {
    return undefined;
  }
  const width = 6 + hash01(index * 11.3) * Math.min(14, spanX * 0.22);
  const depth = 6 + hash01(index * 13.1 + 1) * Math.min(14, spanY * 0.22);
  return {
    origin: footprint.at,
    x: px - (minX + spanX / 2),
    y: py - (minY + spanY / 2),
    width,
    depth,
    angle: hash01(index * 17.3) * Math.PI,
  };
}

function towerClutter(input: ClutterInput): ClutterBox[] {
  const { footprint, height, seed, wall, roof } = input;
  if (height <= TOWER_CLUTTER_M || footprint.area < 260) {
    return [];
  }
  const out: ClutterBox[] = [];
  const count = clutterCount(footprint, height);
  for (let i = 0; i < count; i++) {
    const box = clutterBox(footprint, seed + i * 3.1);
    if (box === undefined) {
      continue;
    }
    const ring = boxRing(box);
    const world = ring.map(lonLatToWorld);
    let cx = 0;
    let cy = 0;
    for (const w of world) {
      cx += w[0];
      cy += w[1];
    }
    out.push({
      ring,
      world,
      centre: [cx / world.length, cy / world.length],
      height: 6 + hash01(seed + i * 2.9) * 12,
      wall: [Math.min(255, wall[0] + 12), Math.min(255, wall[1] + 12), Math.min(255, wall[2] + 12)],
      roof: [Math.max(0, roof[0] - 12), Math.max(0, roof[1] - 12), Math.max(0, roof[2] - 10)],
    });
  }
  return out;
}

interface BuildingInput {
  feature: GeoJSONFeature;
  footprint: Footprint;
  seed: number;
  centreWorld: [number, number];
  unit: number;
}

function buildingFrom(input: BuildingInput): Building {
  const { feature, footprint, seed, centreWorld, unit } = input;
  const height = buildingHeight(feature);
  const world = footprint.ring.map(lonLatToWorld);
  let area = 0;
  for (let i = 0; i < world.length; i++) {
    const a = world[i]!;
    const b = world[(i + 1) % world.length]!;
    area += a[0] * b[1] - b[0] * a[1];
  }
  const look = buildingLook(seed, height);
  const centre = lonLatToWorld(footprint.at);
  const radius = Math.hypot(centre[0] - centreWorld[0], centre[1] - centreWorld[1]) / unit;
  return {
    ...look,
    seed,
    ring: footprint.ring,
    world,
    centreWorld: centre,
    height,
    radius,
    clockwise: area >= 0,
    clutter: towerClutter({
      footprint,
      height,
      seed: seed * 1.83 + 3.7,
      wall: look.wall,
      roof: look.roof,
    }),
  };
}

interface BuildingsResult {
  buildings: Building[];
  landmark: Landmark;
}

function collectBuildings(raws: GeoJSONFeature[], centre: LonLat): BuildingsResult {
  const [cx, cy] = lonLatToWorld(centre);
  const unit = worldUnitsPerMetre(centre[1]);
  const buildings: Building[] = [];
  let landmark: Landmark = { at: centre, height: 1, floors: 1 };
  raws.forEach((feature, index) => {
    const footprint = footprintOf(feature);
    if (footprint === undefined) {
      return;
    }
    const building = buildingFrom({
      feature,
      footprint,
      seed: index + 1,
      centreWorld: [cx, cy],
      unit,
    });
    buildings.push(building);
    if (building.height > landmark.height) {
      landmark = {
        at: footprint.at,
        height: building.height,
        floors: tagNumber(feature, 'building:levels') ?? Math.round(building.height / STOREY_M),
      };
    }
  });
  return { buildings, landmark };
}

function farBoxes(input: { centre: LonLat; unit: number; count: number }): FarBox[] {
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
    boxes.push({
      x: cx + dirX * radius * unit,
      y: cy + dirY * radius * unit,
      halfWidth: (9 + hash01(i * 4.33) * 18) * unit,
      height: height * unit,
      depth: radius,
      haze: Math.min(1, (radius - 520) / 2300),
    });
  }
  return boxes.sort((a, b) => b.depth - a.depth);
}

interface ViewFrame {
  forward: [number, number];
  right: [number, number];
}

interface CorridorSegment {
  road: Road;
  r0: number;
}

interface Corridor {
  r0: number;
  segments: CorridorSegment[];
}

interface CorridorItem {
  points: LonLat[];
  t0: number;
  t1: number;
}

const SHOT_WIDTH = 1920;
const SHOT_HEIGHT = 1080;
const SHOT_PITCH_RAD = (82 * Math.PI) / 180;
const SHOT_FOCAL = SHOT_HEIGHT / 2 / Math.tan((50 * Math.PI) / 360);
const SHOT_ALTITUDE = 118;
const SHOT_DISTANCE = 165;

function metresOf(point: LonLat, centre: LonLat): [number, number] {
  const mLon = METRES_LON * Math.cos((centre[1] * Math.PI) / 180);
  return [(point[0] - centre[0]) * mLon, -(point[1] - centre[1]) * METRES_LAT];
}

function viewFrameOf(viewHeading: number): ViewFrame {
  const rad = (viewHeading * Math.PI) / 180;
  return {
    forward: [Math.sin(rad), -Math.cos(rad)],
    right: [Math.cos(rad), Math.sin(rad)],
  };
}

function projectLocal(point: [number, number], frame: ViewFrame): [number, number] | undefined {
  const f = point[0] * frame.forward[0] + point[1] * frame.forward[1] - SHOT_DISTANCE;
  const r = point[0] * frame.right[0] + point[1] * frame.right[1];
  const depth = f * Math.sin(SHOT_PITCH_RAD) + SHOT_ALTITUDE / Math.cos(SHOT_PITCH_RAD);
  if (depth < 20) {
    return undefined;
  }
  return [
    SHOT_WIDTH / 2 + (SHOT_FOCAL * r) / depth,
    SHOT_HEIGHT / 2 - (SHOT_FOCAL * f * Math.cos(SHOT_PITCH_RAD)) / depth,
  ];
}

function corridorSegment(
  road: Road,
  centre: LonLat,
  frame: ViewFrame,
): CorridorSegment | undefined {
  const pts = road.points.map((p) => metresOf(p, centre));
  const a = pts[0]!;
  const b = pts[pts.length - 1]!;
  const dx = b[0] - a[0];
  const dy = b[1] - a[1];
  const len = Math.hypot(dx, dy);
  if (len < 10) {
    return undefined;
  }
  const df = (dx * frame.forward[0] + dy * frame.forward[1]) / len;
  if (Math.abs(df) < 0.55) {
    return undefined;
  }
  const dr = (dx * frame.right[0] + dy * frame.right[1]) / len;
  let fsum = 0;
  let rsum = 0;
  for (const p of pts) {
    fsum += p[0] * frame.forward[0] + p[1] * frame.forward[1];
    rsum += p[0] * frame.right[0] + p[1] * frame.right[1];
  }
  const fmean = fsum / pts.length;
  const rmean = rsum / pts.length;
  return { road, r0: rmean - (dr / df) * fmean };
}

function clusterCorridors(segments: CorridorSegment[]): Corridor[] {
  const corridors: Corridor[] = [];
  for (const seg of segments) {
    const hit = corridors.find((c) => Math.abs(c.r0 - seg.r0) < 14);
    if (hit === undefined) {
      corridors.push({ r0: seg.r0, segments: [seg] });
    } else {
      hit.segments.push(seg);
    }
  }
  return corridors;
}

function corridorItem(road: Road, centre: LonLat, frame: ViewFrame): CorridorItem {
  const start = metresOf(road.points[0]!, centre);
  const end = metresOf(road.points[road.points.length - 1]!, centre);
  const t0 = start[0] * frame.forward[0] + start[1] * frame.forward[1];
  const t1 = end[0] * frame.forward[0] + end[1] * frame.forward[1];
  return {
    points: t0 <= t1 ? road.points : [...road.points].reverse(),
    t0: Math.min(t0, t1),
    t1: Math.max(t0, t1),
  };
}

function extendChain(chain: LonLat[], centre: LonLat): LonLat[] {
  if (chain.length < 2) {
    return chain;
  }
  const a = metresOf(chain[0]!, centre);
  const b = metresOf(chain[1]!, centre);
  const y = metresOf(chain[chain.length - 2]!, centre);
  const z = metresOf(chain[chain.length - 1]!, centre);
  const d0 = Math.hypot(b[0] - a[0], b[1] - a[1]);
  const d1 = Math.hypot(z[0] - y[0], z[1] - y[1]);
  if (d0 < 0.1 || d1 < 0.1) {
    return chain;
  }
  const mLon = METRES_LON * Math.cos((centre[1] * Math.PI) / 180);
  const head: LonLat = [
    chain[0]![0] - (((b[0] - a[0]) / d0) * 100) / mLon,
    chain[0]![1] + (((b[1] - a[1]) / d0) * 100) / METRES_LAT,
  ];
  const tail: LonLat = [
    chain[chain.length - 1]![0] + (((z[0] - y[0]) / d1) * 140) / mLon,
    chain[chain.length - 1]![1] - (((z[1] - y[1]) / d1) * 140) / METRES_LAT,
  ];
  return [head, ...chain, tail];
}

function mergeCorridor(corridor: Corridor, centre: LonLat, frame: ViewFrame): LonLat[][] {
  const items = corridor.segments.map((seg) => corridorItem(seg.road, centre, frame));
  items.sort((a, b) => a.t0 - b.t0);
  const chains: LonLat[][] = [];
  let current: LonLat[] = [];
  let lastT = Number.NEGATIVE_INFINITY;
  for (const item of items) {
    if (current.length > 0 && item.t0 - lastT > 18) {
      chains.push(current);
      current = [];
    }
    current.push(...(current.length === 0 ? item.points : item.points.slice(1)));
    lastT = Math.max(lastT, item.t1);
  }
  if (current.length > 1) {
    chains.push(current);
  }
  return chains.map((chain) => extendChain(chain, centre));
}

interface ScoreInput {
  chains: LonLat[][];
  frame: ViewFrame;
  centre: LonLat;
  grid: HeightGrid;
}

interface VisibilityInput {
  grid: HeightGrid;
  frame: ViewFrame;
  point: [number, number];
}

const GRID_CELL_M = 4;
const GRID_EXTENT_M = 720;

function pointInRing(ring: [number, number][], x: number, y: number): boolean {
  let inside = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const a = ring[i]!;
    const b = ring[j]!;
    if (a[1] > y !== b[1] > y && x < ((b[0] - a[0]) * (y - a[1])) / (b[1] - a[1]) + a[0]) {
      inside = !inside;
    }
  }
  return inside;
}

function stampBuilding(input: {
  grid: HeightGrid;
  local: [number, number][];
  height: number;
}): void {
  const { grid, local, height } = input;
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  for (const p of local) {
    minX = Math.min(minX, p[0]);
    minY = Math.min(minY, p[1]);
    maxX = Math.max(maxX, p[0]);
    maxY = Math.max(maxY, p[1]);
  }
  const x0 = Math.max(0, Math.floor((minX - grid.minX) / grid.cell));
  const y0 = Math.max(0, Math.floor((minY - grid.minY) / grid.cell));
  const x1 = Math.min(grid.width - 1, Math.floor((maxX - grid.minX) / grid.cell));
  const y1 = Math.min(grid.height - 1, Math.floor((maxY - grid.minY) / grid.cell));
  for (let gy = y0; gy <= y1; gy++) {
    for (let gx = x0; gx <= x1; gx++) {
      const px = grid.minX + (gx + 0.5) * grid.cell;
      const py = grid.minY + (gy + 0.5) * grid.cell;
      if (pointInRing(local, px, py)) {
        const index = gy * grid.width + gx;
        grid.data[index] = Math.max(grid.data[index]!, height);
      }
    }
  }
}

function buildGrid(buildings: Building[], centre: LonLat, unit: number): HeightGrid {
  const [cx, cy] = lonLatToWorld(centre);
  const size = Math.ceil((GRID_EXTENT_M * 2) / GRID_CELL_M);
  const grid: HeightGrid = {
    cell: GRID_CELL_M,
    minX: -GRID_EXTENT_M,
    minY: -GRID_EXTENT_M,
    width: size,
    height: size,
    data: new Float32Array(size * size),
  };
  for (const building of buildings) {
    const local = building.world.map(
      (w) => [(w[0] - cx) / unit, (w[1] - cy) / unit] as [number, number],
    );
    stampBuilding({ grid, local, height: building.height });
  }
  return grid;
}

function gridHeight(grid: HeightGrid, x: number, y: number): number {
  const gx = Math.floor((x - grid.minX) / grid.cell);
  const gy = Math.floor((y - grid.minY) / grid.cell);
  if (gx < 0 || gy < 0 || gx >= grid.width || gy >= grid.height) {
    return 0;
  }
  return grid.data[gy * grid.width + gx]!;
}

function pointVisible(input: VisibilityInput): boolean {
  const { grid, frame, point } = input;
  const targetF = point[0] * frame.forward[0] + point[1] * frame.forward[1] - SHOT_DISTANCE;
  const targetR = point[0] * frame.right[0] + point[1] * frame.right[1];
  const camF = -SHOT_ALTITUDE * Math.tan(SHOT_PITCH_RAD);
  const df = targetF - camF;
  const dr = targetR;
  const steps = Math.max(2, Math.ceil(Math.hypot(df, dr) / 10));
  for (let i = 1; i < steps; i++) {
    const t = i / steps;
    const f = SHOT_DISTANCE + camF + df * t;
    const r = dr * t;
    const x = f * frame.forward[0] + r * frame.right[0];
    const y = f * frame.forward[1] + r * frame.right[1];
    if (gridHeight(grid, x, y) > SHOT_ALTITUDE * (1 - t) + 4) {
      return false;
    }
  }
  return true;
}

function segmentOpen(
  a: [number, number],
  b: [number, number],
  grid: HeightGrid,
  frame: ViewFrame,
): number {
  let open = 0;
  const samples = 4;
  for (let i = 0; i < samples; i++) {
    const t = (i + 0.5) / samples;
    const p: [number, number] = [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t];
    if (pointVisible({ grid, frame, point: p })) {
      open++;
    }
  }
  return open / samples;
}

function inFrame(
  screen: [number, number] | undefined,
  horizon: number,
): screen is [number, number] {
  if (screen === undefined) {
    return false;
  }
  return (
    screen[0] > -80 &&
    screen[0] < SHOT_WIDTH + 80 &&
    screen[1] > horizon + 60 &&
    screen[1] < SHOT_HEIGHT + 80
  );
}

function corridorScore(input: ScoreInput): number {
  const { chains, frame, centre, grid } = input;
  const horizon = SHOT_HEIGHT / 2 - SHOT_FOCAL * Math.tan(((90 - 82) * Math.PI) / 180);
  let score = 0;
  for (const chain of chains) {
    let prev: { local: [number, number]; screen: [number, number] } | undefined;
    for (const point of chain) {
      const local = metresOf(point, centre);
      const screen = projectLocal(local, frame);
      if (inFrame(screen, horizon)) {
        if (prev !== undefined) {
          const open = segmentOpen(prev.local, local, grid, frame);
          score += open * Math.hypot(screen[0] - prev.screen[0], screen[1] - prev.screen[1]);
        }
        prev = { local, screen };
      } else {
        prev = undefined;
      }
    }
  }
  return score;
}

function selectAvenues(
  roads: Road[],
  centre: LonLat,
  viewHeading: number,
  grid: HeightGrid,
): LonLat[][] {
  const frame = viewFrameOf(viewHeading);
  const segments: CorridorSegment[] = [];
  for (const road of roads) {
    if (!road.major) {
      continue;
    }
    const seg = corridorSegment(road, centre, frame);
    if (seg !== undefined) {
      segments.push(seg);
    }
  }
  const rankedAll = clusterCorridors(segments)
    .map((corridor) => {
      const chains = mergeCorridor(corridor, centre, frame);
      return { corridor, chains, score: corridorScore({ chains, frame, centre, grid }) };
    })
    .sort((a, b) => b.score - a.score);
  const best = rankedAll[0];
  const second = rankedAll.find(
    (r) => best !== undefined && Math.abs(r.corridor.r0 - best.corridor.r0) > 60,
  );
  const ranked = [best, second].filter((r) => r !== undefined);
  const polylines: LonLat[][] = [];
  for (const { corridor, chains } of ranked) {
    for (const seg of corridor.segments) {
      seg.road.main = true;
    }
    polylines.push(...chains);
  }
  return polylines;
}

function collectRoads(features: GeoJSONFeature[]): Road[] {
  const roads: Road[] = [];
  for (const feature of features) {
    const layer = feature.properties?.layer;
    const geometry = feature.geometry;
    if ((layer === 'road_major' || layer === 'road_minor') && geometry?.type === 'LineString') {
      roads.push({
        points: geometry.coordinates as LonLat[],
        major: layer === 'road_major',
        main: false,
      });
    }
  }
  return roads;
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

function prepare(input: PrepareInput): CityModel {
  const { collection, centre } = input;
  const raws = collection.features.filter((f) => f.properties?.layer === 'building');
  const { buildings, landmark } = collectBuildings(raws, centre);
  const roads = collectRoads(collection.features);
  const unit = worldUnitsPerMetre(centre[1]);
  const grid = buildGrid(buildings, centre, unit);
  const avenues = selectAvenues(roads, centre, input.viewHeading ?? -57, grid);
  return {
    buildings,
    roads,
    avenues,
    greens: collectGreens(collection.features),
    field: buildHeightField(
      buildings.map((b) => ({ ring: b.ring, height: b.height })),
      { cellMetres: 5 },
    ),
    grid,
    far: farBoxes({ centre, unit, count: 650 }),
    landmark,
    count: raws.length,
    centre,
  };
}

export { PATTERN_COLS, PATTERN_ROWS, prepare, ringOf };
