import { describe, expect, test } from 'bun:test';

import { createCanvas } from '@napi-rs/canvas';
import {
  type Camera,
  camera3DMatrices,
  cameraKeyframes,
  createCamera3D,
  type FilmLook,
  filmLook,
  filmRequest,
  type Frame,
  lonLatToWorld,
  mapCamera3D,
  mapCameraBillboard,
  mapCameraDepthField,
  mapCameraElementDepth,
  mapCameraFocusDepth,
  mapCameraMatrices,
  mapCameraPoint,
  mapCameraScale,
  mapHeightForScreen,
  mapLabelFactor,
  mapSizeForScreen,
  mat4LookAt,
  mat4Multiply,
  mat4Perspective,
  mat4ProjectPoint,
  mat4ToFloat32,
  project3D,
  renderFrame,
  video,
  worldToScreen,
} from '@video/renderer';

import { registerHostPlatform } from '../packages/renderer/src/host/platform.ts';

registerHostPlatform();

const VIEW = { width: 640, height: 360 };
const PIN_VIEW = { width: 1280, height: 720 };
const LENS = { focal: 24, sensorHeight: 24, stop: 4 };
const CENTER: [number, number] = [144.96, -37.82];
const [CX, CY] = lonLatToWorld(CENTER);
const PIN_AT: [number, number] = [144.96005, -37.8199];
const REF_ZOOM = 24000;
const POINTS: [number, number][] = [
  [CX, CY],
  [CX + 0.002, CY - 0.0015],
  [CX - 0.004, CY + 0.003],
];

function mapCamera(zoom: number, rotation = 0): Camera {
  return { x: CX, y: CY, zoom, rotation };
}

function canvasCtx(width: number, height: number): CanvasRenderingContext2D {
  const canvas = createCanvas(width, height);
  return canvas.getContext('2d') as unknown as CanvasRenderingContext2D;
}

describe('map plane identity', () => {
  test('straight-down perspective equals the affine map transform on z=0', () => {
    const cameras = [mapCamera(480, 0), mapCamera(24000, 0.6), mapCamera(33200, -1.2)];
    for (const camera of cameras) {
      const matrices = mapCameraMatrices(camera, VIEW, { lens: LENS });
      for (const point of POINTS) {
        const affine = worldToScreen(point, camera, VIEW);
        const projected = mapCameraPoint(camera, VIEW, point, { height: 0, lens: LENS });
        expect(projected.visible).toBe(true);
        expect(projected.x).toBeCloseTo(affine[0], 6);
        expect(projected.y).toBeCloseTo(affine[1], 6);
        expect(projected.scale).toBeCloseTo(camera.zoom, 6);
        expect(projected.depth).toBeCloseTo(matrices.height, 9);
      }
    }
  });

  test('mapCamera3D matches the affine camera through project3D', () => {
    const camera = mapCamera(24000, 0.35);
    const camera3d = mapCamera3D(camera, VIEW, LENS);
    const world = lonLatToWorld([144.9602, -37.8198]);
    const affine = worldToScreen(world, camera, VIEW);
    const projected = project3D([world[0], world[1], 0], camera3d, VIEW);
    expect(projected.x).toBeCloseTo(affine[0], 3);
    expect(projected.y).toBeCloseTo(affine[1], 3);
  });
});

describe('map height projection', () => {
  test('projects a point at height z with the perspective scale', () => {
    const camera = mapCamera(24000, 0.4);
    const matrices = mapCameraMatrices(camera, VIEW, { lens: LENS });
    const h = matrices.height;
    const point: [number, number] = [CX + 0.002, CY - 0.001];
    const cos = Math.cos(camera.rotation);
    const sin = Math.sin(camera.rotation);
    const dx = point[0] - camera.x;
    const dy = point[1] - camera.y;
    for (const z of [0, 0.001, 0.004]) {
      const scale = camera.zoom * (h / (h - z));
      const projected = mapCameraPoint(camera, VIEW, point, { height: z, lens: LENS });
      expect(mapCameraScale(camera, VIEW, { height: z, lens: LENS })).toBeCloseTo(scale, 6);
      expect(projected.scale).toBeCloseTo(scale, 6);
      expect(projected.depth).toBeCloseTo(h - z, 9);
      expect(projected.x).toBeCloseTo(VIEW.width / 2 + scale * (dx * cos - dy * sin), 6);
      expect(projected.y).toBeCloseTo(VIEW.height / 2 + scale * (dx * sin + dy * cos), 6);
    }
  });

  test('billboards lift along camera up by height times perspective scale', () => {
    const camera = mapCamera(24000, 0.4);
    const point: [number, number] = [CX + 0.003, CY - 0.002];
    const ground = worldToScreen(point, camera, VIEW);
    const height = 0.004;
    const billboard = mapCameraBillboard(camera, VIEW, point, { height, lens: LENS });
    const scale = mapCameraScale(camera, VIEW, { height, lens: LENS });
    expect(billboard.x).toBeCloseTo(ground[0], 6);
    expect(billboard.y).toBeCloseTo(ground[1] - height * scale, 6);
    expect(billboard.lift).toBeCloseTo(height * scale, 9);
    expect(billboard.scale).toBeCloseTo(scale, 9);
    expect(billboard.depth).toBeCloseTo(
      mapCameraMatrices(camera, VIEW, { lens: LENS }).height - height,
      9,
    );
  });
});

describe('camera3D matrices', () => {
  test('camera3DMatrices matches project3D and mat4LookAt is a WebGL view matrix', () => {
    const camera = createCamera3D({
      lon: 144.96,
      lat: -37.82,
      zoom: 120,
      pitch: 35,
      heading: 20,
      fov: 50,
    });
    const matrices = camera3DMatrices(camera, VIEW);
    const target = matrices.target;
    const point: [number, number, number] = [target[0] + 0.3, target[1] - 0.2, 0.4];
    const cpu = project3D(point, camera, VIEW);
    const projected = mat4ProjectPoint(matrices.viewProjection, point, VIEW);
    expect(projected.visible).toBe(true);
    expect(projected.x).toBeCloseTo(cpu.x, 6);
    expect(projected.y).toBeCloseTo(cpu.y, 6);
    expect(projected.depth).toBeCloseTo(cpu.depth, 6);
    expect(mat4ToFloat32(matrices.viewProjection).length).toBe(16);

    const look = mat4LookAt([0, 0, 5], [0, 0, 0], [0, 1, 0]);
    const projection = mat4Perspective(60, VIEW.width / VIEW.height, 0.1, 100);
    const viewProjection = mat4Multiply(projection, look);
    const center = mat4ProjectPoint(viewProjection, [0, 0, 0], VIEW);
    expect(center.visible).toBe(true);
    expect(center.x).toBeCloseTo(VIEW.width / 2, 6);
    expect(center.y).toBeCloseTo(VIEW.height / 2, 6);
    expect(center.depth).toBeCloseTo(5, 6);
    expect(mat4ProjectPoint(viewProjection, [0, 0, 2], VIEW).depth).toBeCloseTo(3, 6);
  });
});

describe('world label scaling', () => {
  test('label factor is exact at the reference zoom and grows faster with height', () => {
    const ref = mapCamera(REF_ZOOM);
    const pushed = mapCamera(REF_ZOOM * 1.3833);
    const refMatrices = mapCameraMatrices(ref, VIEW, { lens: LENS });
    const pushedMatrices = mapCameraMatrices(pushed, VIEW, { lens: LENS });
    const height = 0.004;
    expect(mapLabelFactor(refMatrices, 0, REF_ZOOM)).toBeCloseTo(1, 9);
    expect(mapLabelFactor(refMatrices, height, REF_ZOOM)).toBeCloseTo(1, 9);
    expect(mapLabelFactor(pushedMatrices, 0, REF_ZOOM)).toBeCloseTo(1.3833, 6);
    const elevated = mapLabelFactor(pushedMatrices, height, REF_ZOOM);
    expect(elevated).toBeGreaterThan(1.3833);
    expect(elevated).toBeGreaterThan(mapLabelFactor(refMatrices, height, REF_ZOOM));
    expect(mapLabelFactor(pushedMatrices, height, undefined)).toBeCloseTo(
      mapCameraScale(pushed, VIEW, { height, lens: LENS }),
      9,
    );
  });

  test('screen reference helpers invert to the authored pixel size at the reference zoom', () => {
    const ref = mapCamera(REF_ZOOM);
    const matrices = mapCameraMatrices(ref, VIEW, { lens: LENS });
    const height = mapHeightForScreen(matrices, 118, REF_ZOOM);
    expect(height * mapCameraScale(ref, VIEW, { height, lens: LENS })).toBeCloseTo(118, 6);
    const worldSize = mapSizeForScreen(matrices, 44, height, REF_ZOOM);
    expect(worldSize * mapCameraScale(ref, VIEW, { height, lens: LENS })).toBeCloseTo(44, 6);
    const pushed = mapCamera(REF_ZOOM * 1.3833);
    const pushedSize = worldSize * mapCameraScale(pushed, VIEW, { height, lens: LENS });
    expect(pushedSize).toBeGreaterThan(44 * 1.3833);
  });
});

interface PinSample {
  tip: [number, number];
  labels: Frame['labels'];
}

function samplePin(zoom: number, mode: 'screen' | 'world'): PinSample {
  const camera = mapCamera(zoom);
  let tip: [number, number] = [0, 0];
  const look: FilmLook = filmLook({ lens: LENS });
  const scene = video({
    name: 'pin-sample',
    width: PIN_VIEW.width,
    height: PIN_VIEW.height,
    duration: 1,
    camera: [[0, camera]],
    look,
    render: [
      (f) => {
        f.clear();
        tip = f.pin(PIN_AT, {
          location: PIN_AT,
          size: 64,
          mode,
          referenceZoom: REF_ZOOM,
          label: { primary: 'Collins', secondary: 'Melbourne' },
        });
      },
    ],
  });
  const frame = renderFrame(scene, canvasCtx(PIN_VIEW.width, PIN_VIEW.height), 0, {
    look: false,
    record: true,
  });
  return { tip, labels: frame.labels };
}

function plateRect(sample: PinSample) {
  const record = sample.labels.find((label) => label.kind === 'plate');
  expect(record).toBeDefined();
  return record!.rect;
}

describe('pin anchor', () => {
  test('pin tip stays glued to the map anchor at every zoom', () => {
    for (const zoom of [REF_ZOOM, REF_ZOOM * 1.3833, REF_ZOOM * 0.8]) {
      const camera = mapCamera(zoom);
      const anchor = worldToScreen(lonLatToWorld(PIN_AT), camera, PIN_VIEW);
      for (const mode of ['screen', 'world'] as const) {
        const sample = samplePin(zoom, mode);
        expect(sample.tip[0]).toBeCloseTo(anchor[0], 6);
        expect(sample.tip[1]).toBeCloseTo(anchor[1], 6);
      }
    }
  });
});

describe('world pin billboard', () => {
  test('world mode equals screen mode at the reference zoom', () => {
    const refRect = plateRect(samplePin(REF_ZOOM, 'world'));
    const screenRect = plateRect(samplePin(REF_ZOOM, 'screen'));
    expect(refRect.x).toBeCloseTo(screenRect.x, 4);
    expect(refRect.y).toBeCloseTo(screenRect.y, 4);
    expect(refRect.width).toBeCloseTo(screenRect.width, 4);
    expect(refRect.height).toBeCloseTo(screenRect.height, 4);
  });

  test('world mode scales and parallaxes on push-in while screen mode stays fixed', () => {
    const ratio = 1.3833;
    const refRect = plateRect(samplePin(REF_ZOOM, 'world'));
    const screenRect = plateRect(samplePin(REF_ZOOM, 'screen'));
    const pushedScreen = plateRect(samplePin(REF_ZOOM * ratio, 'screen'));
    expect(pushedScreen.width).toBeCloseTo(screenRect.width, 6);
    expect(pushedScreen.height).toBeCloseTo(screenRect.height, 6);

    const pushedWorld = samplePin(REF_ZOOM * ratio, 'world');
    const pushed = plateRect(pushedWorld);
    expect(pushedWorld.tip[0]).toBeCloseTo(
      worldToScreen(lonLatToWorld(PIN_AT), mapCamera(REF_ZOOM * ratio), PIN_VIEW)[0],
      6,
    );
    expect(pushed.width / refRect.width).toBeGreaterThan(ratio);
    expect(pushed.height / refRect.height).toBeGreaterThan(ratio);
    expect(pushed.x + pushed.width / 2).toBeCloseTo(pushedWorld.tip[0], 4);
    const gapRef = samplePin(REF_ZOOM, 'world').tip[1] - (refRect.y + refRect.height);
    const gapPushed = pushedWorld.tip[1] - (pushed.y + pushed.height);
    expect(gapPushed).toBeGreaterThan(gapRef * ratio);
  });
});

describe('map depth field', () => {
  test('puts the plane at h and elements at h minus z', () => {
    const camera = mapCamera(24000);
    const matrices = mapCameraMatrices(camera, VIEW, { lens: LENS });
    const field = mapCameraDepthField(camera, VIEW, LENS);
    const focus = mapCameraFocusDepth(camera, VIEW, LENS);
    expect(field.relative).toBe(true);
    expect(field.cols).toBeGreaterThan(1);
    expect(field.rows).toBeGreaterThan(1);
    for (const value of field.field) {
      expect(value).toBeCloseTo(focus, 3);
    }
    const height = 0.004;
    const element = mapCameraElementDepth(camera, VIEW, { height, lens: LENS });
    expect(focus - element).toBeGreaterThan(0);
    expect((focus - element) / focus).toBeCloseTo(height / matrices.height, 6);
  });
});

describe('map film request', () => {
  test('adds map depth for look lenses and keeps the 2D map shutter', () => {
    const camera = mapCamera(24000);
    const keys: [number, Camera][] = [
      [0, camera],
      [0.5, { ...camera, zoom: 48000 }],
    ];
    const moving = video({
      name: 'map-film',
      width: VIEW.width,
      height: VIEW.height,
      duration: 2,
      camera: keys,
      look: filmLook({ lens: LENS }),
      render: [(f) => f.clear()],
    });
    const request = filmRequest(moving, 0.25);
    expect(request?.depth).toBeDefined();
    const atOne = cameraKeyframes(0.25, keys, undefined, VIEW);
    expect(request?.targetDepth).toBeCloseTo(mapCameraFocusDepth(atOne, VIEW, LENS), 3);
    expect(request?.motion).toBeDefined();
    expect(request?.shutter?.kind).toBe('map');

    const noLens = video({
      name: 'map-film-nolens',
      width: VIEW.width,
      height: VIEW.height,
      duration: 2,
      camera: [[0, camera]],
      look: filmLook({ lens: undefined }),
      render: [(f) => f.clear()],
    });
    expect(filmRequest(noLens, 0)?.depth).toBeUndefined();
  });
});
