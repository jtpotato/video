import { expect, test } from 'bun:test';

import {
  type Camera3D,
  type LonLat,
  lonLatToWorld,
  type Mat4,
  mat4ProjectPoint,
  mat4TransformPoint,
  project3D,
  type Vec3,
  worldUnitsPerMetre,
} from '@video/renderer';

import {
  buildCityGeometry,
  CITY_STRIDE,
  cityCamera,
  type CityGeometry,
  facadeSample,
  sunDirection,
  sunLightMatrix,
  windowGridFor,
} from '../demos/city-sun/src/city-geometry.ts';
import { CITY_FRAGMENT, CITY_VERTEX } from '../demos/city-sun/src/city-shader.ts';
import { hash2 } from '../demos/city-sun/src/color.ts';
import type { Building, CityModel, ClutterBox } from '../demos/city-sun/src/model.ts';

const CENTRE: LonLat = [-73.9855, 40.74825];
const [ORIGIN_X, ORIGIN_Y] = lonLatToWorld(CENTRE);
const UNIT = worldUnitsPerMetre(CENTRE[1]);
const CENTRE_WORLD: [number, number] = [ORIGIN_X, ORIGIN_Y];
const WIDTH = 1920;
const HEIGHT = 1080;
const FOV = 50;
const FOCAL = HEIGHT / 2 / Math.tan((FOV * Math.PI) / 360);
const VIEWPORT = { width: WIDTH, height: HEIGHT };
const METRES_LAT = 110574;
const METRES_LON = 111320;

const SQUARE: [number, number][] = [
  [-10, -10],
  [10, -10],
  [10, 10],
  [-10, 10],
];

const NOTCH: [number, number][] = [
  [40, 0],
  [70, 0],
  [70, 10],
  [55, 10],
  [55, 30],
  [40, 30],
];

const TOWER: [number, number][] = [
  [-126, 74],
  [-114, 74],
  [-114, 86],
  [-126, 86],
];

const SHOT_START = { distance: 130, heading: -59.4, pitch: 82.6, altitude: 122 };
const SHOT_END = { distance: 214, heading: -52.4, pitch: 81.35, altitude: 105 };

interface Shot {
  distance: number;
  heading: number;
  pitch: number;
  altitude: number;
}

interface BuildingOverrides {
  seed?: number;
  floorHeight?: number;
  bayWidth?: number;
  litRatio?: number;
  roughness?: number;
  clutter?: ClutterBox[];
}

function defaultOf<T>(value: T | undefined, fallback: T): T {
  return value === undefined ? fallback : value;
}

function worldPoint(x: number, y: number): [number, number] {
  return [ORIGIN_X + x * UNIT, ORIGIN_Y + y * UNIT];
}

function ringArea(points: [number, number][]): number {
  let sum = 0;
  for (let i = 0; i < points.length; i++) {
    const a = points[i]!;
    const b = points[(i + 1) % points.length]!;
    sum += a[0] * b[1] - b[0] * a[1];
  }
  return sum / 2;
}

function centroidOf(points: [number, number][]): [number, number] {
  let x = 0;
  let y = 0;
  for (const point of points) {
    x += point[0];
    y += point[1];
  }
  return [x / points.length, y / points.length];
}

function makeBuilding(
  metres: [number, number][],
  height: number,
  overrides: BuildingOverrides = {},
): Building {
  const world = metres.map(([x, y]) => worldPoint(x, y));
  return {
    seed: defaultOf(overrides.seed, 1),
    ring: [],
    world: [...world, world[0]!],
    centreWorld: centroidOf(world),
    height,
    radius: 10,
    clockwise: ringArea(world) >= 0,
    floorHeight: defaultOf(overrides.floorHeight, 3.4),
    bayWidth: defaultOf(overrides.bayWidth, 2.6),
    pane: [0.18, 0.82, 0.3, 0.8],
    wall: [210, 190, 160],
    glass: [20, 30, 50],
    roof: [120, 110, 100],
    litRatio: defaultOf(overrides.litRatio, 0.25),
    material: 'office',
    roughness: defaultOf(overrides.roughness, 0.45),
    pattern: new Uint8Array(0),
    clutter: defaultOf(overrides.clutter, []),
  };
}

function makeClutter(x: number, y: number, size: number, height: number): ClutterBox {
  const corners: [number, number][] = [
    [x - size / 2, y - size / 2],
    [x + size / 2, y - size / 2],
    [x + size / 2, y + size / 2],
    [x - size / 2, y + size / 2],
  ];
  const world = corners.map(([px, py]) => worldPoint(px, py));
  return {
    ring: [],
    world: [...world, world[0]!],
    centre: worldPoint(x, y),
    height,
    wall: [220, 200, 170],
    roof: [100, 95, 90],
  };
}

function makeModel(buildings: Building[]): CityModel {
  return {
    buildings,
    roads: [],
    avenues: [],
    greens: [],
    field: { shadow: () => ({ shadowed: () => false }) },
    grid: { cell: 4, minX: -720, minY: -720, width: 0, height: 0, data: new Float32Array(0) },
    far: [],
    landmark: { at: CENTRE, height: 1, floors: 1 },
    count: buildings.length,
    centre: CENTRE,
  } as unknown as CityModel;
}

function syntheticModel(): CityModel {
  return makeModel([
    makeBuilding(SQUARE, 40, { seed: 7, litRatio: 0.25, clutter: [makeClutter(0, 0, 6, 8)] }),
    makeBuilding(NOTCH, 25, { seed: 13, roughness: 0.8 }),
    makeBuilding(TOWER, 100, { seed: 21, floorHeight: 3.9, bayWidth: 1.8 }),
  ]);
}

function attribute(geometry: CityGeometry, vertex: number, offset: number): number {
  return geometry.data[vertex * CITY_STRIDE + offset]!;
}

function vertexPosition(geometry: CityGeometry, vertex: number): Vec3 {
  return [
    attribute(geometry, vertex, 0),
    attribute(geometry, vertex, 1),
    attribute(geometry, vertex, 2),
  ];
}

function vertexNormal(geometry: CityGeometry, vertex: number): Vec3 {
  return [
    attribute(geometry, vertex, 3),
    attribute(geometry, vertex, 4),
    attribute(geometry, vertex, 5),
  ];
}

function cross(a: Vec3, b: Vec3): Vec3 {
  return [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
}

function subtract(a: Vec3, b: Vec3): Vec3 {
  return [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
}

function moveMetres(from: LonLat, heading: number, metres: number): LonLat {
  const rad = (heading * Math.PI) / 180;
  const dx = Math.sin(rad) * metres;
  const dy = -Math.cos(rad) * metres;
  const mLon = METRES_LON * Math.cos((from[1] * Math.PI) / 180);
  return [from[0] + dx / mLon, from[1] - dy / METRES_LAT];
}

function shotCamera(shot: Shot): Camera3D {
  const [lon, lat] = moveMetres(CENTRE, -60, shot.distance);
  const zoom = (Math.cos((shot.pitch * Math.PI) / 180) * FOCAL) / (UNIT * shot.altitude);
  return { lon, lat, zoom, pitch: shot.pitch, heading: shot.heading, fov: FOV };
}

function cameraFor(shot: Shot, roll = 0) {
  return cityCamera({
    camera: shotCamera(shot),
    viewport: VIEWPORT,
    roll,
    centre: CENTRE_WORLD,
    unit: UNIT,
  });
}

function ndcArea(viewProjection: Mat4, origin: Vec3, triangle: [Vec3, Vec3, Vec3]): number {
  const points = triangle.map((point) =>
    mat4TransformPoint(viewProjection, subtract(point, origin)),
  );
  const [a, b, c] = points.map((p) => [p[0] / p[3], p[1] / p[3]] as [number, number]) as [
    [number, number],
    [number, number],
    [number, number],
  ];
  return (b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0]);
}

function glslHash(seed: number, row: number, col: number): number {
  let h =
    (Math.imul(seed + 1, 374761393) +
      Math.imul(row + 1, 668265263) +
      Math.imul(col + 1, 1274126177)) >>>
    0;
  h = Math.imul((h ^ (h >>> 13)) >>> 0, 1274126177) >>> 0;
  h = (h ^ (h >>> 16)) >>> 0;
  return Math.floor(h / 256) / 16777216;
}

interface MeshTriangle {
  indices: [number, number, number];
  normal: Vec3;
  vertices: [Vec3, Vec3, Vec3];
}

function meshTriangles(geometry: CityGeometry): MeshTriangle[] {
  const out: MeshTriangle[] = [];
  for (let i = 0; i < geometry.indexCount; i += 3) {
    const a = geometry.indices[i]!;
    const b = geometry.indices[i + 1]!;
    const c = geometry.indices[i + 2]!;
    out.push({
      indices: [a, b, c],
      normal: vertexNormal(geometry, a),
      vertices: [
        vertexPosition(geometry, a),
        vertexPosition(geometry, b),
        vertexPosition(geometry, c),
      ],
    });
  }
  return out;
}

function roofVertices(geometry: CityGeometry): number[] {
  const out: number[] = [];
  for (let v = 0; v < geometry.vertexCount; v++) {
    if (vertexNormal(geometry, v)[2] === 1) {
      out.push(v);
    }
  }
  return out;
}

function boundsCorners(geometry: CityGeometry): Vec3[] {
  const { min, max } = geometry.bounds;
  const corners: Vec3[] = [];
  for (const x of [min[0], max[0]]) {
    for (const y of [min[1], max[1]]) {
      for (const z of [min[2], max[2]]) {
        corners.push([x, y, z]);
      }
    }
  }
  return corners;
}

test('geometry bounds cover every building and stay finite', () => {
  const geometry = buildCityGeometry(syntheticModel());
  expect(geometry.vertexCount).toBe(geometry.data.length / CITY_STRIDE);
  expect(geometry.indexCount % 3).toBe(0);
  expect(geometry.indexCount).toBeGreaterThan(0);
  expect(geometry.walls).toBe(4 + 4 + 6 + 4);
  expect(geometry.roofs).toBe(4);
  expect(geometry.clutter).toBe(1);
  expect(geometry.bounds.min[0]).toBeCloseTo(-126, 2);
  expect(geometry.bounds.max[0]).toBeCloseTo(70, 2);
  expect(geometry.bounds.min[1]).toBeCloseTo(-10, 2);
  expect(geometry.bounds.max[1]).toBeCloseTo(86, 2);
  expect(geometry.bounds.min[2]).toBeCloseTo(0, 3);
  expect(geometry.bounds.max[2]).toBeCloseTo(100, 2);
});

test('geometry indices stay in range and vertices inside bounds', () => {
  const geometry = buildCityGeometry(syntheticModel());
  for (let i = 0; i < geometry.indexCount; i++) {
    expect(geometry.indices[i]!).toBeLessThan(geometry.vertexCount);
  }
  for (let v = 0; v < geometry.vertexCount; v++) {
    const p = vertexPosition(geometry, v);
    expect(Number.isFinite(p[0]) && Number.isFinite(p[1]) && Number.isFinite(p[2])).toBe(true);
    expect(p[0]).toBeGreaterThanOrEqual(geometry.bounds.min[0] - 1e-4);
    expect(p[0]).toBeLessThanOrEqual(geometry.bounds.max[0] + 1e-4);
    expect(p[2]).toBeGreaterThanOrEqual(geometry.bounds.min[2] - 1e-4);
    expect(p[2]).toBeLessThanOrEqual(geometry.bounds.max[2] + 1e-4);
  }
});

test('triangle winding keeps outward faces front-facing in the perspective camera', () => {
  const geometry = buildCityGeometry(syntheticModel());
  let roofs = 0;
  let walls = 0;
  for (const triangle of meshTriangles(geometry)) {
    const [a, b, c] = triangle.vertices;
    const g = cross(subtract(b, a), subtract(c, a));
    if (triangle.normal[2] > 0.5) {
      expect(g[2]).toBeLessThan(0);
      roofs++;
      continue;
    }
    expect(g[0] * triangle.normal[0] + g[1] * triangle.normal[1]).toBeLessThan(0);
    walls++;
  }
  expect(roofs).toBeGreaterThan(0);
  expect(walls).toBeGreaterThan(0);
});

test('a wall facing the camera projects counter-clockwise and its back face clockwise', () => {
  const geometry = buildCityGeometry(makeModel([makeBuilding(SQUARE, 40)]));
  const camera = cameraFor(SHOT_START);
  let facing = 0;
  let away = 0;
  for (const triangle of meshTriangles(geometry)) {
    if (triangle.normal[2] > 0.5) {
      continue;
    }
    const area = ndcArea(camera.viewProjection, camera.origin, triangle.vertices);
    if (triangle.normal[1] > 0.9) {
      expect(area).toBeGreaterThan(0);
      facing++;
    }
    if (triangle.normal[1] < -0.9) {
      expect(area).toBeLessThan(0);
      away++;
    }
  }
  expect(facing).toBe(2);
  expect(away).toBe(2);
});

test('shot keys map to a perspective eye at altitude looking at the target', () => {
  const camera = cameraFor(SHOT_START);
  const pitch = (SHOT_START.pitch * Math.PI) / 180;
  expect(camera.eye[2]).toBeCloseTo(SHOT_START.altitude, 6);
  const offset = subtract(camera.eye, camera.target);
  expect(Math.hypot(offset[0], offset[1])).toBeCloseTo(SHOT_START.altitude * Math.tan(pitch), 4);
  const expected = lonLatToWorld(moveMetres(CENTRE, -60, SHOT_START.distance));
  expect(camera.target[0]).toBeCloseTo((expected[0] - ORIGIN_X) / UNIT, 4);
  expect(camera.target[1]).toBeCloseTo((expected[1] - ORIGIN_Y) / UNIT, 4);
  const centre = mat4ProjectPoint(
    camera.viewProjection,
    subtract(camera.target, camera.origin),
    VIEWPORT,
  );
  expect(centre.visible).toBe(true);
  expect(Math.abs(centre.x - WIDTH / 2)).toBeLessThan(1e-3);
  expect(Math.abs(centre.y - HEIGHT / 2)).toBeLessThan(1e-3);
});

test('camera matches the scene 2D projection and roll convention', () => {
  const shot = shotCamera(SHOT_START);
  const flat = cameraFor(SHOT_START, 0);
  const point: Vec3 = [18, -14, 36];
  const world: Vec3 = [ORIGIN_X + point[0] * UNIT, ORIGIN_Y + point[1] * UNIT, point[2] * UNIT];
  const reference = project3D(world, shot, VIEWPORT);
  const projected = mat4ProjectPoint(flat.viewProjection, subtract(point, flat.origin), VIEWPORT);
  expect(projected.x).toBeCloseTo(reference.x, 2);
  expect(projected.y).toBeCloseTo(reference.y, 2);
  const roll = 0.21;
  const rolled = cameraFor(SHOT_START, roll);
  const turned = mat4ProjectPoint(rolled.viewProjection, subtract(point, rolled.origin), VIEWPORT);
  const dx = reference.x - WIDTH / 2;
  const dy = reference.y - HEIGHT / 2;
  expect(turned.x - WIDTH / 2).toBeCloseTo(dx * Math.cos(roll) - dy * Math.sin(roll), 2);
  expect(turned.y - HEIGHT / 2).toBeCloseTo(dx * Math.sin(roll) + dy * Math.cos(roll), 2);
});

test('the linear shot move changes altitude and distance without freezing', () => {
  const start = cameraFor(SHOT_START);
  const end = cameraFor(SHOT_END);
  expect(start.eye[2]).toBeGreaterThan(end.eye[2]);
  const startDistance = Math.hypot(...subtract(start.eye, start.target));
  const endDistance = Math.hypot(...subtract(end.eye, end.target));
  expect(endDistance).toBeLessThan(startDistance);
  const offset = subtract(end.eye, end.target);
  const pitch = (SHOT_END.pitch * Math.PI) / 180;
  expect(Math.hypot(offset[0], offset[1])).toBeCloseTo(SHOT_END.altitude * Math.tan(pitch), 4);
  expect(start.fov).toBeCloseTo(FOV, 6);
  expect(Math.hypot(...start.forward)).toBeCloseTo(1, 9);
});

test('sun light frustum encloses the geometry bounds for every sun key', () => {
  const geometry = buildCityGeometry(syntheticModel());
  const suns = [
    { sunHeading: -94, sunElevation: 10.4 },
    { sunHeading: -85.5, sunElevation: 7.4 },
    { sunHeading: -63, sunElevation: 3.1 },
    { sunHeading: -51, sunElevation: 1.75 },
  ];
  for (const look of suns) {
    const sun = sunDirection(look);
    expect(Math.hypot(...sun)).toBeCloseTo(1, 9);
    const light = sunLightMatrix(geometry.bounds, sun);
    for (const corner of boundsCorners(geometry)) {
      const clip = mat4TransformPoint(light.viewProjection, corner);
      expect(clip[3]).toBeGreaterThan(0);
      expect(Math.abs(clip[0] / clip[3])).toBeLessThanOrEqual(1.0001);
      expect(Math.abs(clip[1] / clip[3])).toBeLessThanOrEqual(1.0001);
      expect(Math.abs(clip[2] / clip[3])).toBeLessThanOrEqual(1.0001);
    }
  }
});

test('window grid cells span the facade exactly', () => {
  const building = makeBuilding(SQUARE, 40, { seed: 7, litRatio: 0.25 });
  const grid = windowGridFor(building, 20);
  expect(grid.floorHeight * Math.round(40 / 3.4)).toBeCloseTo(40, 9);
  expect(grid.bayWidth * Math.round(20 / 2.6)).toBeCloseTo(20, 9);
  expect(grid.seed).toBe(7);
  expect(grid.litRatio).toBe(0.25);
});

test('window indices and coverage are invariant under camera change', () => {
  const building = makeBuilding(SQUARE, 40, { seed: 7, litRatio: 0.25 });
  const grid = windowGridFor(building, 20);
  const along = 5.2;
  const height = 12.4;
  const base = facadeSample(along, height, grid);
  const shifted = facadeSample(along + grid.bayWidth * 3, height + grid.floorHeight * 2, grid);
  expect(shifted.col).toBe(base.col + 3);
  expect(shifted.row).toBe(base.row + 2);
  expect(shifted.cellU).toBeCloseTo(base.cellU, 9);
  expect(shifted.cellV).toBeCloseTo(base.cellV, 9);
  expect(shifted.pane).toBe(base.pane);
  const a = cameraFor(SHOT_START);
  const b = cameraFor(SHOT_END);
  const wallPoint: Vec3 = [-10 + along, -10, height];
  const pa = mat4ProjectPoint(a.viewProjection, subtract(wallPoint, a.origin), VIEWPORT);
  const pb = mat4ProjectPoint(b.viewProjection, subtract(wallPoint, b.origin), VIEWPORT);
  expect(Math.hypot(pa.x - pb.x, pa.y - pb.y)).toBeGreaterThan(10);
  expect(facadeSample(along, height, grid)).toEqual(base);
});

test('pane coverage and lit fraction match the building material', () => {
  const building = makeBuilding(SQUARE, 40, { seed: 7, litRatio: 0.25 });
  const grid = windowGridFor(building, 20);
  const pane = building.pane;
  const area = (pane[1] - pane[0]) * (pane[3] - pane[2]);
  let inside = 0;
  let total = 0;
  const litCells: boolean[] = [];
  const step = 0.1;
  for (let row = 0; row < 12; row++) {
    for (let col = 0; col < 8; col++) {
      for (let u = step / 2; u < 1; u += step) {
        for (let v = step / 2; v < 1; v += step) {
          const sample = facadeSample(
            (col + u) * grid.bayWidth,
            (row + v) * grid.floorHeight,
            grid,
          );
          expect(sample.row).toBe(row);
          expect(sample.col).toBe(col);
          inside += sample.pane ? 1 : 0;
          total++;
        }
      }
      const centre = facadeSample(
        (col + 0.5) * grid.bayWidth,
        (row + 0.5) * grid.floorHeight,
        grid,
      );
      litCells.push(centre.lit);
    }
  }
  expect(inside / total).toBeCloseTo(area, 1);
  const lit = litCells.filter(Boolean).length;
  expect(Math.abs(lit / litCells.length - building.litRatio)).toBeLessThan(0.15);
});

test('shader hash matches the CPU lit pattern', () => {
  for (let seed = 1; seed <= 24; seed++) {
    for (let row = 0; row < 12; row++) {
      for (let col = 0; col < 8; col++) {
        const gpu = glslHash(seed, row, col);
        const cpu = hash2(seed, row, col);
        expect(Math.abs(gpu - cpu)).toBeLessThan(1e-6);
        expect(gpu < 0.25 === cpu < 0.25).toBe(true);
      }
    }
  }
});

test('geometry carries per-wall world-space window attributes', () => {
  const building = makeBuilding(SQUARE, 40, { seed: 7, litRatio: 0.25 });
  const grid = windowGridFor(building, 20);
  const geometry = buildCityGeometry(makeModel([building]));
  let south = 0;
  for (let v = 0; v < geometry.vertexCount; v += 4) {
    if (vertexNormal(geometry, v)[1] < 0.9) {
      continue;
    }
    south++;
    const vertex = v;
    const alongs = [0, 1, 2]
      .map((offset) => attribute(geometry, vertex + offset, 6))
      .sort((x, y) => x - y);
    expect(alongs[0]).toBeCloseTo(0, 4);
    expect(alongs[2]).toBeCloseTo(20, 4);
    expect(attribute(geometry, vertex, 8)).toBeCloseTo(0.25, 6);
    expect(attribute(geometry, vertex, 9)).toBeCloseTo(0.45, 6);
    expect(attribute(geometry, vertex, 10)).toBe(7);
    expect(attribute(geometry, vertex, 11)).toBe(1);
    expect(attribute(geometry, vertex, 12)).toBeCloseTo(grid.floorHeight, 5);
    expect(attribute(geometry, vertex, 13)).toBeCloseTo(grid.bayWidth, 5);
    expect(attribute(geometry, vertex, 14)).toBeCloseTo(0.18, 6);
    expect(attribute(geometry, vertex, 17)).toBeCloseTo(0.8, 6);
  }
  expect(south).toBe(1);
  const roofs = roofVertices(geometry);
  expect(roofs.length).toBe(4);
  expect(attribute(geometry, roofs[0]!, 11)).toBe(0);
  expect(attribute(geometry, roofs[0]!, 2)).toBeCloseTo(40, 4);
});

test('shader derives the window grid from world-space facade coordinates', () => {
  expect(CITY_VERTEX).toContain('aPosition - uOrigin');
  expect(CITY_VERTEX).toContain('vWorld = aPosition');
  expect(CITY_FRAGMENT).toContain('vFacade.x / vGrid.y');
  expect(CITY_FRAGMENT).toContain('vWorld.z / vGrid.x');
  expect(CITY_FRAGMENT).toContain('fwidth(coordU)');
  expect(CITY_FRAGMENT).toContain('smoothstep(0.35, 0.95');
  expect(CITY_FRAGMENT).not.toContain('gl_FragCoord');
  expect(CITY_FRAGMENT).not.toContain('gl_PointCoord');
});
