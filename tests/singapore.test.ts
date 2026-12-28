import { describe, expect, test } from 'bun:test';

import {
  type CameraKey,
  cameraKeyframes,
  Frame,
  type LonLat,
  renderFrame,
  type Vec2,
  type VideoSpec,
  walkPath,
} from '@video/renderer';

import busVideo from '../videos/singapore/src/bus.ts';
import { westBasemap } from '../videos/singapore/src/data/basemap.ts';
import {
  boonLay,
  cityHall,
  ewlPath,
  marinaBay,
  nslPath,
  pioneerApproach,
  pioneerLine,
  rafflesPlace,
  shentonWay,
  telApproach,
  telPath,
} from '../videos/singapore/src/data/lines.ts';
import {
  maxwellStation,
  ntuCampus,
  pioneerStation,
} from '../videos/singapore/src/data/stations.ts';
import maxwellVideo from '../videos/singapore/src/maxwell.ts';
import pioneerVideo from '../videos/singapore/src/pioneer.ts';
import { createMockCtx } from './helpers/mock-ctx.ts';

const viewport = { width: 1920, height: 1080 };

function cameraAt(spec: VideoSpec, time: number) {
  return cameraKeyframes(time, spec.camera as CameraKey[], undefined, viewport);
}

function renderScene(
  spec: VideoSpec,
  time: number,
): { calls: { name: string; args: unknown[] }[]; writes: { name: string; value: unknown }[] } {
  const { ctx, calls, writes } = createMockCtx();
  renderFrame(spec, ctx, time);
  return { calls, writes };
}

function screenAt(spec: VideoSpec, location: LonLat, time: number): Vec2 {
  const frame = new Frame(createMockCtx().ctx, {
    ...viewport,
    time,
    camera: cameraAt(spec, time),
  });
  return frame.screen(location);
}

function pinTip(calls: { name: string; args: unknown[] }[]): Vec2 {
  const bezier = calls.findIndex((call) => call.name === 'bezierCurveTo');
  expect(bezier).toBeGreaterThan(0);
  for (let i = bezier - 1; i >= 0; i--) {
    if (calls[i]!.name === 'moveTo') {
      return calls[i]!.args as Vec2;
    }
  }
  throw new Error('Pin tip not found');
}

function texts(calls: { name: string; args: unknown[] }[]): string {
  return calls
    .filter((call) => call.name === 'fillText')
    .map((call) => String(call.args[0]))
    .join('');
}

function nearestDegrees(point: LonLat, path: LonLat[]): number {
  const scale = Math.cos((point[1] * Math.PI) / 180);
  let best = Infinity;
  for (const candidate of path) {
    best = Math.min(best, Math.hypot(candidate[0] - point[0], (candidate[1] - point[1]) * scale));
  }
  return best;
}

describe('singapore MRT line geometry', () => {
  test('North-South Line relation runs from Jurong East to Marina South Pier', () => {
    expect(nslPath.length).toBeGreaterThan(700);
    expect(nslPath[0]![0]).toBeCloseTo(103.7417, 2);
    expect(nslPath[0]![1]).toBeCloseTo(1.334, 2);
    expect(nslPath.at(-1)![0]).toBeCloseTo(103.8676, 2);
    expect(nslPath.at(-1)![1]).toBeCloseTo(1.2749, 2);
  });

  test('NSL passes City Hall (NS25/EW13) and Raffles Place (NS26/EW14)', () => {
    expect(nearestDegrees(cityHall, nslPath)).toBeLessThan(0.0005);
    expect(nearestDegrees(rafflesPlace, nslPath)).toBeLessThan(0.0005);
    expect(cityHall[0]).toBeCloseTo(103.8525, 3);
    expect(cityHall[1]).toBeCloseTo(1.2929, 3);
    expect(rafflesPlace[0]).toBeCloseTo(103.8516, 3);
    expect(rafflesPlace[1]).toBeCloseTo(1.2844, 3);
    expect(
      Math.hypot(cityHall[0] - rafflesPlace[0], cityHall[1] - rafflesPlace[1]),
    ).toBeGreaterThan(0.005);
  });

  test('East-West Line relation connects Boon Lay (EW27) to Pioneer (EW28)', () => {
    expect(ewlPath.length).toBeGreaterThan(700);
    expect(boonLay[0]).toBeCloseTo(103.7058, 3);
    expect(boonLay[1]).toBeCloseTo(1.3385, 3);
    expect(pioneerLine[0]).toBeCloseTo(103.6974, 3);
    expect(pioneerLine[1]).toBeCloseTo(1.3375, 3);
    expect(pioneerApproach[0]).toEqual(boonLay);
    expect(pioneerApproach.at(-1)).toEqual(pioneerLine);
    expect(pioneerApproach.length).toBeGreaterThan(5);
  });

  test('Pioneer station is west of Boon Lay and Maxwell sits in the downtown grid', () => {
    expect(pioneerStation[0]).toBeCloseTo(103.6974, 3);
    expect(pioneerStation[1]).toBeCloseTo(1.3376, 3);
    expect(pioneerStation[0]).toBeLessThan(boonLay[0]);
    expect(maxwellStation[0]).toBeCloseTo(103.8439, 3);
    expect(maxwellStation[1]).toBeCloseTo(1.2806, 3);
    expect(ntuCampus[1]).toBeGreaterThan(pioneerStation[1]);
    expect(ntuCampus[0]).toBeLessThan(pioneerStation[0]);
  });
});

describe('singapore TEL geometry', () => {
  test('relation runs from Woodlands North to Sungei Bedok', () => {
    expect(telPath.length).toBeGreaterThan(400);
    expect(telPath[0]![0]).toBeCloseTo(103.7858, 2);
    expect(telPath[0]![1]).toBeCloseTo(1.4485, 2);
    expect(telPath.at(-1)![0]).toBeCloseTo(103.9572, 2);
    expect(telPath.at(-1)![1]).toBeCloseTo(1.3204, 2);
    expect(nearestDegrees(shentonWay, telPath)).toBeLessThan(0.0005);
    expect(nearestDegrees(marinaBay, telPath)).toBeLessThan(0.0005);
  });

  test('approach rides Marina Bay (TE20) into Maxwell (TE18)', () => {
    expect(telApproach[0]).toEqual(marinaBay);
    expect(nearestDegrees(maxwellStation, telApproach)).toBeLessThan(0.0005);
    expect(telApproach.length).toBeGreaterThan(5);
  });
});

describe('singapore maxwell scene', () => {
  const markers = maxwellVideo.markers!;

  test('declares ordered markers and a duration past arrival', () => {
    expect(markers.approach!).toBeGreaterThan(0);
    expect(markers.arrive!).toBeGreaterThan(markers.approach!);
    expect(maxwellVideo.duration).toBeGreaterThan(markers.arrive!);
  });

  test('labels Maxwell, City Hall, and Raffles Place with the red NSL track', () => {
    const { calls, writes } = renderScene(maxwellVideo, maxwellVideo.duration - 0.1);
    const joined = texts(calls);
    for (const label of [
      'Maxwell',
      'Maxwell MRT · TE18',
      'TE18',
      'City Hall',
      'NS25',
      'Raffles Place',
      'NS26',
      'OpenStreetMap',
    ]) {
      expect(joined).toContain(label);
    }
    expect(writes).toContainEqual({ name: 'strokeStyle', value: '#dc241f' });
  });

  test('pin lands on Maxwell station', () => {
    const time = maxwellVideo.duration - 0.1;
    const tip = pinTip(renderScene(maxwellVideo, time).calls);
    const expected = screenAt(maxwellVideo, telApproach.at(-1)!, time);
    expect(tip[0]).toBeCloseTo(expected[0], 2);
    expect(expected[1] - tip[1]).toBeGreaterThan(10);
    expect(expected[1] - tip[1]).toBeLessThan(30);
  });
});

describe('singapore maxwell TEL highlight', () => {
  test('draws the brown track through Shenton Way and Marina Bay', () => {
    const { calls, writes } = renderScene(maxwellVideo, maxwellVideo.duration - 0.1);
    const joined = texts(calls);
    for (const label of ['Shenton Way', 'TE19', 'Marina Bay', 'TE20']) {
      expect(joined).toContain(label);
    }
    expect(writes).toContainEqual({ name: 'strokeStyle', value: '#734538' });
  });
});

describe('singapore pioneer scene', () => {
  const markers = pioneerVideo.markers!;

  test('declares ordered markers and a duration past arrival', () => {
    expect(markers.approach!).toBeGreaterThan(0);
    expect(markers.arrive!).toBeGreaterThan(markers.approach!);
    expect(pioneerVideo.duration).toBeGreaterThan(markers.arrive!);
  });

  test('labels Pioneer and Boon Lay with the green EWL track', () => {
    const { calls, writes } = renderScene(pioneerVideo, pioneerVideo.duration - 0.1);
    const joined = texts(calls);
    for (const label of [
      'Pioneer',
      'Pioneer MRT · EW28',
      'EW28',
      'Boon Lay',
      'EW27',
      'OpenStreetMap',
    ]) {
      expect(joined).toContain(label);
    }
    expect(writes).toContainEqual({ name: 'strokeStyle', value: '#009530' });
  });

  test('pin lands on Pioneer station', () => {
    const time = pioneerVideo.duration - 0.1;
    const tip = pinTip(renderScene(pioneerVideo, time).calls);
    const expected = screenAt(pioneerVideo, pioneerLine, time);
    expect(tip[0]).toBeCloseTo(expected[0], 2);
    expect(expected[1] - tip[1]).toBeGreaterThan(10);
    expect(expected[1] - tip[1]).toBeLessThan(30);
  });
});

describe('singapore bus scene', () => {
  const markers = busVideo.markers!;
  const busLayers = ['road_major', 'road_minor'];

  test('solves a connected road route from Pioneer MRT to NTU', () => {
    const route = walkPath(westBasemap, pioneerStation, ntuCampus, { layers: busLayers });
    expect(route.connected).toBe(true);
    expect(route.points[0]).toEqual(pioneerStation);
    expect(route.points.at(-1)).toEqual(ntuCampus);
    expect(route.distanceMetres).toBeGreaterThan(2500);
    expect(route.distanceMetres).toBeLessThan(4000);
  });

  test('declares ordered markers and a duration past arrival', () => {
    expect(markers.depart!).toBeGreaterThan(0);
    expect(markers.arrive!).toBeGreaterThan(markers.depart!);
    expect(busVideo.duration).toBeGreaterThan(markers.arrive!);
  });

  test('draws the dashed bus route and labels Pioneer and NTU', () => {
    const { calls } = renderScene(busVideo, busVideo.duration - 0.1);
    const joined = texts(calls);
    for (const label of [
      'Pioneer',
      'Pioneer MRT · EW28',
      'Nanyang Technological University',
      'NTU · Nanyang Avenue',
      'OpenStreetMap',
    ]) {
      expect(joined).toContain(label);
    }
    expect(calls).toContainEqual({ name: 'setLineDash', args: [[18, 12]] });
  });
});
