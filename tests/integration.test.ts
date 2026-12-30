import { describe, expect, test } from 'bun:test';

import {
  attachAttribution,
  type GeoJSONFeature,
  type GeoJSONFeatureCollection,
  type LonLat,
  OSM_ATTRIBUTION,
  type WithAttribution,
} from '@video/data';
import {
  at,
  createTheme,
  defineScene,
  easeOutCubic,
  type Frame,
  registerCanvasPlatform,
  resetCanvasPlatform,
  resolveScene,
  timeline,
  validateVideo,
  video,
  type VideoSpec,
  walkPath,
} from '@video/renderer';
import {
  captureFrame,
  createMockContext,
  frameAt,
  pinTip,
  sceneCameraAt,
} from '@video/renderer/testing';
import { verifyVideo } from '@video/renderer/verify';

import busScene from '../videos/singapore/src/bus.ts';
import { ntuCampus, pioneerStation } from '../videos/singapore/src/data/stations.ts';
import maxwellScene from '../videos/singapore/src/maxwell.ts';
import pioneerScene from '../videos/singapore/src/pioneer.ts';
import flightsScene from '../videos/south-korea/src/flights.ts';
import geologyScene from '../videos/south-korea/src/geology.ts';
import ktxScene from '../videos/south-korea/src/ktx.ts';
import arrivalScene from '../videos/south-korea/src/video.ts';
import walkScene from '../videos/south-korea/src/walk.ts';
import { singaporeFixtures } from './fixtures/singapore.ts';
import { southKoreaFixtures } from './fixtures/south-korea.ts';

const ROUTE: LonLat[] = [
  [-0.1276, 51.5072],
  [2.3522, 48.8566],
  [12.4964, 41.9028],
];

const cues = timeline({ intro: 0, zoom: 0.6, draw: 1.4, outro: 3 });

const pipelineVideo = video({
  name: 'pipeline',
  width: 640,
  height: 360,
  markers: cues,
  duration: cues.end(0.6),
  theme: { accent: '#58d5ff' },
  camera: [
    [0, [-10, 40, 20, 55, 0.1]],
    ['zoom', [0, 46, 12, 52, 0.1]],
  ],
  render: [
    (f) => f.clear(),
    (f) => f.grid({ step: 5, labels: false }),
    [
      'draw',
      (f) => f.route(ROUTE, { progress: f.tween('draw', 1.2, easeOutCubic), width: 4, head: true }),
    ],
    (f) => f.marker(ROUTE[0]!, 'Start', { color: f.theme.accent }),
    (f) => f.pin(ROUTE[2]!, 'Stop'),
    ['zoom', 'outro', (f) => f.text('Arrived', 320, 80, { size: 40, align: 'center' })],
  ],
});

function textOf(capture: { texts: string[] }): string {
  return capture.texts.join('');
}

function assertDeterministic(videoSpec: VideoSpec, time: number): ReturnType<typeof captureFrame> {
  captureFrame(videoSpec, time);
  const first = captureFrame(videoSpec, time);
  const second = captureFrame(videoSpec, time);
  expect(second.calls).toEqual(first.calls);
  expect(second.writes).toEqual(first.writes);
  expect(first.texts.length).toBeGreaterThan(0);
  return first;
}

function expectLabels(capture: { texts: string[] }, labels: string[]): void {
  const text = textOf(capture);
  for (const label of labels) {
    expect(text).toContain(label);
  }
}

function polygonFeature(): GeoJSONFeature {
  return {
    type: 'Feature',
    properties: { layer: 'water' },
    geometry: {
      type: 'Polygon',
      coordinates: [
        [
          [-10, 40],
          [10, 40],
          [10, 55],
          [-10, 55],
          [-10, 40],
        ],
      ],
    },
  };
}

function lineFeature(): GeoJSONFeature {
  return {
    type: 'Feature',
    properties: { layer: 'road' },
    geometry: { type: 'LineString', coordinates: ROUTE },
  };
}

function checkPipeline(): void {
  const start = assertDeterministic(pipelineVideo, 0);
  expect(textOf(start)).toContain('Start');
  expect(textOf(start)).toContain('Stop');
  expect(textOf(start)).not.toContain('Arrived');
  const end = assertDeterministic(pipelineVideo, cues.zoom + 0.5);
  expect(textOf(end)).toContain('Arrived');
  const zoomAtStart = sceneCameraAt(pipelineVideo, 0)!.zoom;
  expect(sceneCameraAt(pipelineVideo, cues.zoom)!.zoom).toBeGreaterThan(zoomAtStart);
}

function attributedScene() {
  const data: WithAttribution<GeoJSONFeatureCollection> = attachAttribution(
    { type: 'FeatureCollection', features: [polygonFeature(), lineFeature()] },
    [{ ...OSM_ATTRIBUTION }],
  );
  return defineScene({
    name: 'attributed',
    build: () =>
      video({
        name: 'attributed',
        width: 480,
        height: 270,
        duration: 2,
        camera: [[0, [-15, 35, 20, 60, 0.1]]],
        render: [
          (f: Frame) => f.clear(),
          (f) => f.geo(data),
          (f) => f.route(ROUTE, { progress: 0.5, width: 3 }),
          (f) => f.marker(ROUTE[1]!, 'Paris', { color: '#ffcf5c' }),
          (f) => f.callout(f.screen(ROUTE[1]!), 'France', { offset: [90, -60] }),
        ],
      }),
  });
}

async function checkAttributedScene(): Promise<void> {
  const resolved = await resolveScene(attributedScene());
  const capture = assertDeterministic(resolved, 1);
  expectLabels(capture, ['OpenStreetMap', 'Paris', 'France']);
  const names = new Set(capture.calls.map((call) => call.name));
  expect(names.has('fill')).toBe(true);
  expect(names.has('stroke')).toBe(true);
}

function tinyVideo(name: string, draw: (f: Frame) => void): VideoSpec {
  return video({
    name,
    width: 96,
    height: 64,
    duration: 1,
    render: [(f) => f.clear('#102030'), draw],
  });
}

const VERIFY_OPTIONS = { labels: false, scale: 0.25, startMotionWindow: 0, times: [0.5] };

function checkVerification(): void {
  const valid = verifyVideo(
    tinyVideo('tiny', () => {}),
    {
      ...VERIFY_OPTIONS,
      samples: 0,
      includeMarkers: false,
    },
  );
  expect(valid.ok).toBe(true);
  expect(valid.frames).toBeGreaterThan(0);
  const late = tinyVideo('late', (f) => f.text('x', 20, 20, { size: 8, alpha: f.tween(0.8, 1) }));
  expect(
    verifyVideo(late, VERIFY_OPTIONS).issues.some((i) => i.kind === 'tween-out-of-range'),
  ).toBe(true);
  let frames = 0;
  const unstable = tinyVideo('unstable', (f) =>
    f.rect([10, 10, 40, 30], { fill: frames++ % 2 === 0 ? '#ff0000' : '#00ff00' }),
  );
  expect(
    verifyVideo(unstable, VERIFY_OPTIONS).issues.some((i) => i.kind === 'nondeterministic'),
  ).toBe(true);
}

function checkThemeAndWindows(): void {
  const themed = video({
    name: 'themed',
    width: 320,
    height: 180,
    duration: 2,
    theme: createTheme({ background: '#ffffff', accent: '#dc241f' }),
    render: [
      (f) => f.clear(),
      [0.5, (f) => f.text('window', 160, 90, { size: 16, align: 'center' })],
    ],
  });
  expect(textOf(captureFrame(themed, 0.1))).not.toContain('window');
  const visible = assertDeterministic(themed, 1);
  expect(textOf(visible)).toContain('window');
  expect(visible.writes).toContainEqual({ name: 'fillStyle', value: '#ffffff' });
}

describe('renderer pipeline', () => {
  test('renders markers, camera keys, tweened layers, and text deterministically', checkPipeline);
  test(
    'draws attributed GeoJSON with automatic credits and interactive overlay labels',
    checkAttributedScene,
  );
  test('verifies a valid video and reports broken time refs and nondeterminism', checkVerification);
  test('theme presets and scene windows flow through the frame', checkThemeAndWindows);
});

interface SceneCase {
  name: string;
  scene: Parameters<typeof resolveScene>[0];
  data: Record<string, unknown>;
  time: (video: VideoSpec) => number;
  labels: string[];
}

const late = (videoSpec: VideoSpec): number => videoSpec.duration - 0.2;

const SINGAPORE_CASES: SceneCase[] = [
  {
    name: 'maxwell',
    scene: maxwellScene,
    data: singaporeFixtures.maxwell,
    time: late,
    labels: ['Maxwell', 'TE18', 'Raffles Place', 'NS26', 'Shenton Way', 'OpenStreetMap'],
  },
  {
    name: 'pioneer',
    scene: pioneerScene,
    data: singaporeFixtures.pioneer,
    time: late,
    labels: ['Pioneer', 'EW28', 'Boon Lay', 'EW27'],
  },
  {
    name: 'bus',
    scene: busScene,
    data: singaporeFixtures.bus,
    time: late,
    labels: ['Pioneer', 'Nanyang Technological University', 'OpenStreetMap'],
  },
];

const SOUTH_KOREA_CASES: SceneCase[] = [
  {
    name: 'arrival',
    scene: arrivalScene,
    data: southKoreaFixtures.arrival,
    time: late,
    labels: ['별내별가람', 'Byeollae Byeolgaram', 'OpenStreetMap'],
  },
  {
    name: 'walk',
    scene: walkScene,
    data: southKoreaFixtures.walk,
    time: (spec) => at(spec, 'walkArrives') + 0.6,
    labels: ['별내별가람', '애기봉', 'Aegibong · 204 m'],
  },
  {
    name: 'flights',
    scene: flightsScene,
    data: southKoreaFixtures.flights,
    time: late,
    labels: ['Incheon'],
  },
  {
    name: 'ktx',
    scene: ktxScene,
    data: southKoreaFixtures.ktx,
    time: late,
    labels: ['부산', 'Busan', 'OpenStreetMap'],
  },
  {
    name: 'geology',
    scene: geologyScene,
    data: southKoreaFixtures.geology,
    time: (spec) => at(spec, 'gwanaksan') + 1.5,
    labels: ['관악산', 'Gwanaksan · 629 m', 'Bedrock geology', 'KIGAM'],
  },
];

function createBakeCtx(): CanvasRenderingContext2D {
  const { ctx } = createMockContext();
  return new Proxy(ctx, {
    get(target, name) {
      if (name === 'createImageData') {
        return (width: number, height: number) => ({
          width,
          height,
          data: new Uint8ClampedArray(width * height * 4),
        });
      }
      if (name === 'putImageData') {
        return () => {};
      }
      return Reflect.get(target, name);
    },
  });
}

async function checkScene(sceneCase: SceneCase): Promise<void> {
  const resolved = await resolveScene(sceneCase.scene, { data: sceneCase.data });
  expect(validateVideo(resolved).filter((issue) => issue.severity === 'error')).toEqual([]);
  registerCanvasPlatform({
    createCanvas: () => ({ canvas: {} as CanvasImageSource, ctx: createBakeCtx() }),
  });
  try {
    const capture = assertDeterministic(resolved, sceneCase.time(resolved));
    expectLabels(capture, sceneCase.labels);
  } finally {
    resetCanvasPlatform();
  }
}

for (const sceneCase of SINGAPORE_CASES) {
  test(`singapore scene ${sceneCase.name} renders deterministically`, () => checkScene(sceneCase));
}

for (const sceneCase of SOUTH_KOREA_CASES) {
  test(`south-korea scene ${sceneCase.name} renders deterministically`, () =>
    checkScene(sceneCase));
}

test('maxwell pin lands on Maxwell station', async () => {
  const maxwell = await resolveScene(maxwellScene, { data: singaporeFixtures.maxwell });
  const time = maxwell.duration - 0.1;
  const tip = pinTip(captureFrame(maxwell, time).calls);
  const expected = frameAt(maxwell, time).screen(
    singaporeFixtures.maxwell.lines.telApproach.at(-1)!,
  );
  expect(tip[0]).toBeCloseTo(expected[0], 2);
  expect(tip[1]).toBeCloseTo(expected[1], 2);
});

test('bus scene solves a connected road route from Pioneer MRT to NTU', () => {
  const route = walkPath(singaporeFixtures.bus.basemap, pioneerStation, ntuCampus, {
    layers: ['road_major', 'road_minor'],
  });
  expect(route.connected).toBe(true);
  expect(route.points[0]).toEqual(pioneerStation);
  expect(route.points.at(-1)).toEqual(ntuCampus);
  expect(route.distanceMetres).toBeGreaterThan(2500);
  expect(route.distanceMetres).toBeLessThan(4000);
});
