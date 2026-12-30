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

const lines = await loadLines();
const westBasemap = await loadWestBasemap();
const maxwellVideo = await resolveScene(maxwellScene);
const pioneerVideo = await resolveScene(pioneerScene);
const busVideo = await resolveScene(busScene);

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

describe('singapore MRT line geometry', () => {
  test('North-South Line relation runs from Jurong East to Marina South Pier', () => {
    expect(lines.nslPath.length).toBeGreaterThan(700);
    expect(lines.nslPath[0]![0]).toBeCloseTo(103.7417, 2);
    expect(lines.nslPath[0]![1]).toBeCloseTo(1.334, 2);
    expect(lines.nslPath.at(-1)![0]).toBeCloseTo(103.8676, 2);
    expect(lines.nslPath.at(-1)![1]).toBeCloseTo(1.2749, 2);
  });

  test('NSL passes City Hall (NS25/EW13) and Raffles Place (NS26/EW14)', () => {
    expect(nearestDegrees(lines.cityHall, lines.nslPath)).toBeLessThan(0.0005);
    expect(nearestDegrees(lines.rafflesPlace, lines.nslPath)).toBeLessThan(0.0005);
    expect(lines.cityHall[0]).toBeCloseTo(103.8525, 3);
    expect(lines.cityHall[1]).toBeCloseTo(1.2929, 3);
    expect(lines.rafflesPlace[0]).toBeCloseTo(103.8516, 3);
    expect(lines.rafflesPlace[1]).toBeCloseTo(1.2844, 3);
    expect(
      Math.hypot(
        lines.cityHall[0] - lines.rafflesPlace[0],
        lines.cityHall[1] - lines.rafflesPlace[1],
      ),
    ).toBeGreaterThan(0.005);
  });
});

describe('singapore EWL and station geometry', () => {
  test('East-West Line relation connects Boon Lay (EW27) to Pioneer (EW28)', () => {
    expect(lines.ewlPath.length).toBeGreaterThan(700);
    expect(lines.boonLay[0]).toBeCloseTo(103.7058, 3);
    expect(lines.boonLay[1]).toBeCloseTo(1.3385, 3);
    expect(lines.pioneerLine[0]).toBeCloseTo(103.6974, 3);
    expect(lines.pioneerLine[1]).toBeCloseTo(1.3375, 3);
    expect(lines.pioneerApproach[0]).toEqual(lines.boonLay);
    expect(lines.pioneerApproach.at(-1)).toEqual(lines.pioneerLine);
    expect(lines.pioneerApproach.length).toBeGreaterThan(5);
  });

  test('Pioneer station is west of Boon Lay and Maxwell sits in the downtown grid', () => {
    expect(pioneerStation[0]).toBeCloseTo(103.6974, 3);
    expect(pioneerStation[1]).toBeCloseTo(1.3376, 3);
    expect(pioneerStation[0]).toBeLessThan(lines.boonLay[0]);
    expect(maxwellStation[0]).toBeCloseTo(103.8439, 3);
    expect(maxwellStation[1]).toBeCloseTo(1.2806, 3);
    expect(ntuCampus[1]).toBeGreaterThan(pioneerStation[1]);
    expect(ntuCampus[0]).toBeLessThan(pioneerStation[0]);
  });
});

describe('singapore TEL geometry', () => {
  test('relation runs from Woodlands North to Sungei Bedok', () => {
    expect(lines.telPath.length).toBeGreaterThan(400);
    expect(lines.telPath[0]![0]).toBeCloseTo(103.7858, 2);
    expect(lines.telPath[0]![1]).toBeCloseTo(1.4485, 2);
    expect(lines.telPath.at(-1)![0]).toBeCloseTo(103.9572, 2);
    expect(lines.telPath.at(-1)![1]).toBeCloseTo(1.3204, 2);
    expect(nearestDegrees(lines.shentonWay, lines.telPath)).toBeLessThan(0.0005);
    expect(nearestDegrees(lines.marinaBay, lines.telPath)).toBeLessThan(0.0005);
  });

  test('approach rides Marina Bay (TE20) into Maxwell (TE18)', () => {
    expect(lines.telApproach[0]).toEqual(lines.marinaBay);
    expect(nearestDegrees(maxwellStation, lines.telApproach)).toBeLessThan(0.0005);
    expect(lines.telApproach.length).toBeGreaterThan(5);
  });
});

describe('singapore maxwell scene', () => {
  test('declares ordered markers and a duration past arrival', () => {
    const approach = at(maxwellVideo, 'approach');
    const arrive = at(maxwellVideo, 'arrive');
    expect(approach).toBeGreaterThan(0);
    expect(arrive).toBeGreaterThan(approach);
    expect(maxwellVideo.duration).toBeGreaterThan(arrive);
  });

  test('labels Maxwell, City Hall, and Raffles Place with the red NSL track', () => {
    const capture = captureFrame(maxwellVideo, maxwellVideo.duration - 0.1);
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
      expect(texts(capture)).toContain(label);
    }
    expect(capture.writes).toContainEqual({ name: 'strokeStyle', value: '#dc241f' });
  });

  test('pin lands on Maxwell station', () => {
    const time = maxwellVideo.duration - 0.1;
    const tip = pinTip(captureFrame(maxwellVideo, time).calls);
    const expected = frameAt(maxwellVideo, time).screen(lines.telApproach.at(-1)!);
    expect(tip[0]).toBeCloseTo(expected[0], 2);
    expect(tip[1]).toBeCloseTo(expected[1], 2);
  });
});

describe('singapore maxwell TEL highlight', () => {
  test('draws the brown track through Shenton Way and Marina Bay', () => {
    const capture = captureFrame(maxwellVideo, maxwellVideo.duration - 0.1);
    for (const label of ['Shenton Way', 'TE19', 'Marina Bay', 'TE20']) {
      expect(texts(capture)).toContain(label);
    }
    expect(capture.writes).toContainEqual({ name: 'strokeStyle', value: '#734538' });
  });
});

describe('singapore pioneer scene', () => {
  test('declares ordered markers and a duration past arrival', () => {
    const approach = at(pioneerVideo, 'approach');
    const arrive = at(pioneerVideo, 'arrive');
    expect(approach).toBeGreaterThan(0);
    expect(arrive).toBeGreaterThan(approach);
    expect(pioneerVideo.duration).toBeGreaterThan(arrive);
  });

  test('labels Pioneer and Boon Lay with the green EWL track', () => {
    const capture = captureFrame(pioneerVideo, pioneerVideo.duration - 0.1);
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
    const time = pioneerVideo.duration - 0.1;
    const tip = pinTip(captureFrame(pioneerVideo, time).calls);
    const expected = frameAt(pioneerVideo, time).screen(lines.pioneerLine);
    expect(tip[0]).toBeCloseTo(expected[0], 2);
    expect(tip[1]).toBeCloseTo(expected[1], 2);
  });
});

describe('singapore bus scene', () => {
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
    const depart = at(busVideo, 'depart');
    const arrive = at(busVideo, 'arrive');
    expect(depart).toBeGreaterThan(0);
    expect(arrive).toBeGreaterThan(depart);
    expect(busVideo.duration).toBeGreaterThan(arrive);
  });

  test('draws the dashed bus route and labels Pioneer and NTU', () => {
    const time = busVideo.duration - 0.1;
    const capture = captureFrame(busVideo, time);
    for (const label of [
      'Pioneer',
      'Pioneer MRT · EW28',
      'Nanyang Technological University',
      'OpenStreetMap',
    ]) {
      expect(texts(capture)).toContain(label);
    }
    expect(texts(capture)).not.toContain('NTU · Nanyang Avenue');
    const camera = sceneCameraAt(busVideo, time)!;
    const scale = mapScale(camera);
    expect(capture.calls).toContainEqual({ name: 'setLineDash', args: [[18 * scale, 12 * scale]] });
  });
});
