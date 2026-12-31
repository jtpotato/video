import {
  type Camera,
  cameraFocusDistance,
  type FilmLook,
  filmLook,
  type Frame,
  lonLatToWorld,
  photoCamera3D,
  photograph,
  video,
} from '@video/renderer';

const VIEW = { width: 640, height: 360 };

export function stillScene(look?: Partial<FilmLook>) {
  return video({
    name: 'still',
    width: VIEW.width,
    height: VIEW.height,
    duration: 2,
    ...(look === undefined ? {} : { look }),
    render: [
      (f) => f.clear('#0a0c10'),
      (f) => f.rect([120, 90, 280, 170], { fill: '#1a2433', stroke: '#3c527c', width: 2 }),
      (f) => f.circle([420, 190], 62, { fill: '#b8782f' }),
      (f) => f.circle([420, 190], 24, { fill: '#fff3d8' }),
    ],
  });
}

export function movingScene(look?: Partial<FilmLook>) {
  return video({
    name: 'moving',
    width: VIEW.width,
    height: VIEW.height,
    duration: 2,
    camera: [
      [0, { x: 0, y: 0, zoom: 1.4 }],
      [2, { x: 640, y: 200, zoom: 1.9 }, (t: number) => t * t],
    ],
    ...(look === undefined ? {} : { look }),
    render: [
      (f) => f.clear('#0a0c10'),
      (f) =>
        f.withCamera(f.camera, () => {
          for (let i = 0; i < 5; i++) {
            f.rect([-300 + i * 150, -160, 90, 320], { fill: i % 2 ? '#58d5ff' : '#b8782f' });
          }
        }),
    ],
  });
}

export function functionCameraScene(camera: (time: number) => Camera, look?: Partial<FilmLook>) {
  return video({
    name: 'function-camera',
    width: VIEW.width,
    height: VIEW.height,
    duration: 2,
    camera: (f: Frame) => camera(f.time),
    ...(look === undefined ? {} : { look }),
    render: [
      (f) => f.clear('#0a0c10'),
      (f) =>
        f.withCamera(f.camera, () => {
          for (let i = 0; i < 5; i++) {
            f.rect([-300 + i * 150, -160, 90, 320], { fill: i % 2 ? '#58d5ff' : '#b8782f' });
          }
        }),
    ],
  });
}

export function depthScene(stop: number) {
  const [x, y] = lonLatToWorld([0, 0]);
  const framing = photograph({
    eye: [x, y + 260, 190],
    target: [x, y, 0],
    focal: 90,
    sensorHeight: 24,
    stop,
  });
  const camera3d = photoCamera3D(framing, VIEW);
  const lens = photograph({
    ...framing,
    focus: cameraFocusDistance(camera3d, VIEW),
  });
  const look = filmLook({
    lens,
    vignette: 0,
    grain: 0,
    diffusion: 0,
    bloomIntensity: 0,
    halationIntensity: 0,
    mtfSoftness: 0,
    toeLift: 0,
    printWarmth: 0,
    exposureFlicker: 0,
    logContrast: 1,
  });
  return video({
    name: 'depth',
    width: VIEW.width,
    height: VIEW.height,
    duration: 1,
    camera3d: [[0, camera3d]],
    look,
    render: [(f) => f.clear('#0a0c10'), (f) => drawDepth(f)],
  });
}

function drawDepth(f: Frame): void {
  const near = f.screen3d([0, 0], 0);
  const far = f.screen3d([4.5, -2], 0);
  f.circle([near.x, near.y], 40, { fill: '#fff3d8' });
  f.rect([far.x - 40, far.y - 20, 80, 40], { fill: '#58d5ff' });
}
