import { describe, expect, test } from 'bun:test';

import { at, type LonLat, mapScale, resolveScene, walkPath } from '@video/renderer';
import { captureFrame, drawnTexts, frameAt, pinTip, sceneCameraAt } from '@video/renderer/testing';

import busScene from '../videos/singapore/src/bus.ts';
import { loadWestBasemap } from '../videos/singapore/src/data/basemap.ts';
import { loadLines } from '../videos/singapore/src/data/lines.ts';
import {
  maxwellStation,
  ntuCampus,
  pioneerStation,
} from '../videos/singapore/src/data/stations.ts';
import maxwellScene from '../videos/singapore/src/maxwell.ts';
import pioneerScene from '../videos/singapore/src/pioneer.ts';
import { singaporeFixtures } from './fixtures/singapore.ts';
import { hasVideoCaches } from './helpers/scene-data.ts';

const fixtureLines = singaporeFixtures.maxwell.lines;
const fixtureMaxwell = await resolveScene(maxwellScene, { data: singaporeFixtures.maxwell });
const fixturePioneer = await resolveScene(pioneerScene, { data: singaporeFixtures.pioneer });
const fixtureBus = await resolveScene(busScene, { data: singaporeFixtures.bus });

function texts(capture: { calls: { name: string; args: unknown[] }[] }): string {
  return drawnTexts(capture.calls).join('');
}

function nearestDegrees(point: LonLat, path: LonLat[]): number {
  const scale = Math.cos((point[1] * Math.PI) / 180);
  let best = Infinity;
  for (const candidate of path) {
    best = Math.min(best, Math.hypot(candidate[0] - point[0], (candidate[1] - point[1]) * scale));
  }
  return best;
}

describe('singapore maxwell scene', () => {
  test('declares ordered markers and a duration past arrival', () => {
    const approach = at(fixtureMaxwell, 'approach');
    const arrive = at(fixtureMaxwell, 'arrive');
    expect(approach).toBeGreaterThan(0);
    expect(arrive).toBeGreaterThan(approach);
    expect(fixtureMaxwell.duration).toBeGreaterThan(arrive);
  });

  test('labels Maxwell, City Hall, and Raffles Place with the red NSL track', () => {
    const capture = captureFrame(fixtureMaxwell, fixtureMaxwell.duration - 0.1);
    for (const label of [
      'Maxwell',
      'Maxwell MRT · TE18',
      'TE18',
      'Raffles Place',
      'NS26',
      'OpenStreetMap',
    ]) {
      expect(texts(capture)).toContain(label);
    }
    const early = captureFrame(fixtureMaxwell, 0.5);
    for (const label of ['City Hall', 'NS25']) {
      expect(texts(early)).toContain(label);
    }
    expect(capture.writes).toContainEqual({ name: 'strokeStyle', value: '#dc241f' });
  });

  test('pin lands on Maxwell station', () => {
    const time = fixtureMaxwell.duration - 0.1;
    const tip = pinTip(captureFrame(fixtureMaxwell, time).calls);
    const expected = frameAt(fixtureMaxwell, time).screen(fixtureLines.telApproach.at(-1)!);
    expect(tip[0]).toBeCloseTo(expected[0], 2);
    expect(tip[1]).toBeCloseTo(expected[1], 2);
  });
});

describe('singapore maxwell TEL highlight', () => {
  test('draws the brown track through Shenton Way and Marina Bay', () => {
    const capture = captureFrame(fixtureMaxwell, fixtureMaxwell.duration - 0.1);
    for (const label of ['Shenton Way', 'TE19', 'Marina Bay', 'TE20']) {
      expect(texts(capture)).toContain(label);
    }
    expect(capture.writes).toContainEqual({ name: 'strokeStyle', value: '#734538' });
  });
});

describe('singapore pioneer scene', () => {
  test('declares ordered markers and a duration past arrival', () => {
    const approach = at(fixturePioneer, 'approach');
    const arrive = at(fixturePioneer, 'arrive');
    expect(approach).toBeGreaterThan(0);
    expect(arrive).toBeGreaterThan(approach);
    expect(fixturePioneer.duration).toBeGreaterThan(arrive);
  });

  test('labels Pioneer and Boon Lay with the green EWL track', () => {
    const capture = captureFrame(fixturePioneer, fixturePioneer.duration - 0.1);
    for (const label of [
      'Pioneer',
      'Pioneer MRT · EW28',
      'EW28',
      'Boon Lay',
      'EW27',
      'OpenStreetMap',
    ]) {
      expect(texts(capture)).toContain(label);
    }
    expect(capture.writes).toContainEqual({ name: 'strokeStyle', value: '#009530' });
  });

  test('pin lands on Pioneer station', () => {
    const time = fixturePioneer.duration - 0.1;
    const tip = pinTip(captureFrame(fixturePioneer, time).calls);
    const expected = frameAt(fixturePioneer, time).screen(fixtureLines.pioneerLine);
    expect(tip[0]).toBeCloseTo(expected[0], 2);
    expect(tip[1]).toBeCloseTo(expected[1], 2);
  });
});

describe('singapore bus scene', () => {
  const busLayers = ['road_major', 'road_minor'];

  test('solves a connected road route from Pioneer MRT to NTU', () => {
    const route = walkPath(singaporeFixtures.bus.basemap, pioneerStation, ntuCampus, {
      layers: busLayers,
    });
    expect(route.connected).toBe(true);
    expect(route.points[0]).toEqual(pioneerStation);
    expect(route.points.at(-1)).toEqual(ntuCampus);
    expect(route.distanceMetres).toBeGreaterThan(2500);
    expect(route.distanceMetres).toBeLessThan(4000);
  });

  test('declares ordered markers and a duration past arrival', () => {
    const depart = at(fixtureBus, 'depart');
    const arrive = at(fixtureBus, 'arrive');
    expect(depart).toBeGreaterThan(0);
    expect(arrive).toBeGreaterThan(depart);
    expect(fixtureBus.duration).toBeGreaterThan(arrive);
  });

  test('draws the dashed bus route and labels Pioneer and NTU', () => {
    const time = fixtureBus.duration - 0.1;
    const capture = captureFrame(fixtureBus, time);
    for (const label of [
      'Pioneer',
      'Pioneer MRT · EW28',
      'Nanyang Technological University',
      'OpenStreetMap',
    ]) {
      expect(texts(capture)).toContain(label);
    }
    expect(texts(capture)).not.toContain('NTU · Nanyang Avenue');
    const camera = sceneCameraAt(fixtureBus, time)!;
    const scale = mapScale(camera);
    expect(capture.calls).toContainEqual({ name: 'setLineDash', args: [[18 * scale, 12 * scale]] });
  });
});

const CACHE_FILES = [
  'maxwell-basemap.json',
  'west-basemap.json',
  'route-2312797.json',
  'route-2312796.json',
  'route-2383439.json',
];

const hasSingaporeCaches = hasVideoCaches('singapore', CACHE_FILES);

interface RealSingapore {
  lines: Awaited<ReturnType<typeof loadLines>>;
  westBasemap: Awaited<ReturnType<typeof loadWestBasemap>>;
  maxwell: Awaited<ReturnType<typeof resolveScene>>;
  pioneer: Awaited<ReturnType<typeof resolveScene>>;
  bus: Awaited<ReturnType<typeof resolveScene>>;
}

let realData: Promise<RealSingapore> | undefined;

function loadRealData(): Promise<RealSingapore> {
  realData ??= (async () => {
    const [lines, westBasemap, maxwell, pioneer, bus] = await Promise.all([
      loadLines(),
      loadWestBasemap(),
      resolveScene(maxwellScene),
      resolveScene(pioneerScene),
      resolveScene(busScene),
    ]);
    return { lines, westBasemap, maxwell, pioneer, bus };
  })();
  return realData;
}

test.skipIf(!hasSingaporeCaches)(
  'singapore cached integration: NSL runs from Jurong East to Marina South Pier',
  async () => {
    const { nslPath } = (await loadRealData()).lines;
    expect(nslPath.length).toBeGreaterThan(700);
    expect(nslPath[0]![0]).toBeCloseTo(103.7417, 2);
    expect(nslPath[0]![1]).toBeCloseTo(1.334, 2);
    expect(nslPath.at(-1)![0]).toBeCloseTo(103.8676, 2);
    expect(nslPath.at(-1)![1]).toBeCloseTo(1.2749, 2);
  },
);

test.skipIf(!hasSingaporeCaches)(
  'singapore cached integration: NSL passes City Hall and Raffles Place',
  async () => {
    const { cityHall, rafflesPlace, nslPath } = (await loadRealData()).lines;
    expect(nearestDegrees(cityHall, nslPath)).toBeLessThan(0.0005);
    expect(nearestDegrees(rafflesPlace, nslPath)).toBeLessThan(0.0005);
    expect(cityHall[0]).toBeCloseTo(103.8525, 3);
    expect(cityHall[1]).toBeCloseTo(1.2929, 3);
    expect(rafflesPlace[0]).toBeCloseTo(103.8516, 3);
    expect(rafflesPlace[1]).toBeCloseTo(1.2844, 3);
    expect(
      Math.hypot(cityHall[0] - rafflesPlace[0], cityHall[1] - rafflesPlace[1]),
    ).toBeGreaterThan(0.005);
  },
);

test.skipIf(!hasSingaporeCaches)(
  'singapore cached integration: EWL connects Boon Lay to Pioneer',
  async () => {
    const { boonLay, pioneerLine, pioneerApproach, ewlPath } = (await loadRealData()).lines;
    expect(ewlPath.length).toBeGreaterThan(700);
    expect(boonLay[0]).toBeCloseTo(103.7058, 3);
    expect(boonLay[1]).toBeCloseTo(1.3385, 3);
    expect(pioneerLine[0]).toBeCloseTo(103.6974, 3);
    expect(pioneerLine[1]).toBeCloseTo(1.3375, 3);
    expect(pioneerApproach[0]).toEqual(boonLay);
    expect(pioneerApproach.at(-1)).toEqual(pioneerLine);
    expect(pioneerApproach.length).toBeGreaterThan(5);
  },
);

test.skipIf(!hasSingaporeCaches)(
  'singapore cached integration: station geometry matches OSM nodes',
  async () => {
    const { boonLay } = (await loadRealData()).lines;
    expect(pioneerStation[0]).toBeCloseTo(103.6974, 3);
    expect(pioneerStation[1]).toBeCloseTo(1.3376, 3);
    expect(pioneerStation[0]).toBeLessThan(boonLay[0]);
    expect(maxwellStation[0]).toBeCloseTo(103.8439, 3);
    expect(maxwellStation[1]).toBeCloseTo(1.2806, 3);
    expect(ntuCampus[1]).toBeGreaterThan(pioneerStation[1]);
    expect(ntuCampus[0]).toBeLessThan(pioneerStation[0]);
  },
);

test.skipIf(!hasSingaporeCaches)(
  'singapore cached integration: TEL runs from Woodlands North to Sungei Bedok',
  async () => {
    const { telPath, shentonWay, marinaBay } = (await loadRealData()).lines;
    expect(telPath.length).toBeGreaterThan(400);
    expect(telPath[0]![0]).toBeCloseTo(103.7858, 2);
    expect(telPath[0]![1]).toBeCloseTo(1.4485, 2);
    expect(telPath.at(-1)![0]).toBeCloseTo(103.9572, 2);
    expect(telPath.at(-1)![1]).toBeCloseTo(1.3204, 2);
    expect(nearestDegrees(shentonWay, telPath)).toBeLessThan(0.0005);
    expect(nearestDegrees(marinaBay, telPath)).toBeLessThan(0.0005);
  },
);

test.skipIf(!hasSingaporeCaches)(
  'singapore cached integration: TEL approach rides Marina Bay into Maxwell',
  async () => {
    const { telApproach, marinaBay } = (await loadRealData()).lines;
    expect(telApproach[0]).toEqual(marinaBay);
    expect(nearestDegrees(maxwellStation, telApproach)).toBeLessThan(0.0005);
    expect(telApproach.length).toBeGreaterThan(5);
  },
);

test.skipIf(!hasSingaporeCaches)(
  'singapore cached integration: maxwell scene labels, credits, and pin',
  async () => {
    const real = await loadRealData();
    const video = real.maxwell;
    const time = video.duration - 0.1;
    const capture = captureFrame(video, time);
    for (const label of [
      'Maxwell',
      'Maxwell MRT · TE18',
      'Raffles Place',
      'NS26',
      'Shenton Way',
      'Marina Bay',
      'OpenStreetMap',
    ]) {
      expect(texts(capture)).toContain(label);
    }
    const early = captureFrame(video, 0.5);
    for (const label of ['City Hall', 'NS25']) {
      expect(texts(early)).toContain(label);
    }
    expect(capture.writes).toContainEqual({ name: 'strokeStyle', value: '#dc241f' });
    expect(capture.writes).toContainEqual({ name: 'strokeStyle', value: '#734538' });
    const tip = pinTip(capture.calls);
    const expected = frameAt(video, time).screen(real.lines.telApproach.at(-1)!);
    expect(tip[0]).toBeCloseTo(expected[0], 2);
    expect(tip[1]).toBeCloseTo(expected[1], 2);
  },
);

test.skipIf(!hasSingaporeCaches)(
  'singapore cached integration: pioneer scene labels, credits, and pin',
  async () => {
    const real = await loadRealData();
    const video = real.pioneer;
    const time = video.duration - 0.1;
    const capture = captureFrame(video, time);
    for (const label of [
      'Pioneer',
      'Pioneer MRT · EW28',
      'EW28',
      'Boon Lay',
      'EW27',
      'OpenStreetMap',
    ]) {
      expect(texts(capture)).toContain(label);
    }
    expect(capture.writes).toContainEqual({ name: 'strokeStyle', value: '#009530' });
    const tip = pinTip(capture.calls);
    const expected = frameAt(video, time).screen(real.lines.pioneerLine);
    expect(tip[0]).toBeCloseTo(expected[0], 2);
    expect(tip[1]).toBeCloseTo(expected[1], 2);
  },
);

test.skipIf(!hasSingaporeCaches)(
  'singapore cached integration: bus scene solves the real road route',
  async () => {
    const real = await loadRealData();
    const busLayers = ['road_major', 'road_minor'];
    const route = walkPath(real.westBasemap, pioneerStation, ntuCampus, { layers: busLayers });
    expect(route.connected).toBe(true);
    expect(route.points[0]).toEqual(pioneerStation);
    expect(route.points.at(-1)).toEqual(ntuCampus);
    expect(route.distanceMetres).toBeGreaterThan(2500);
    expect(route.distanceMetres).toBeLessThan(4000);
    const video = real.bus;
    const time = video.duration - 0.1;
    const capture = captureFrame(video, time);
    for (const label of [
      'Pioneer',
      'Pioneer MRT · EW28',
      'Nanyang Technological University',
      'OpenStreetMap',
    ]) {
      expect(texts(capture)).toContain(label);
    }
    expect(texts(capture)).not.toContain('NTU · Nanyang Avenue');
    const scale = mapScale(sceneCameraAt(video, time)!);
    expect(capture.calls).toContainEqual({ name: 'setLineDash', args: [[18 * scale, 12 * scale]] });
  },
);
