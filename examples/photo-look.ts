/** @layout Example: photographic camera framing, depth of field, and Kodak 5219 film look */

import {
  cameraFocusDistance,
  type FilmLook,
  filmLook,
  type Frame,
  lonLatToWorld,
  photoCamera3D,
  photograph,
  photoMapCamera,
  timeline,
  video,
} from '@video/renderer';

export const title = 'Photographic camera and film look';
export const summary =
  'photograph() derives FOV from focal length and sensor, photoMapCamera() and photoCamera3D() frame the subject, and filmLook() grades the finished frame.';

const width = 1280;
const height = 720;
const cues = timeline({ open: 0, drift: 2.4, close: 4 });
const lens = photograph({
  eye: [0, 0, 10],
  target: [0, 0, 0],
  focal: 85,
  sensorHeight: 24,
  stop: 4,
  focus: 10,
});

function mapCamera(zoom: number, offset: number) {
  const base = photoMapCamera(lens, { width, height });
  return { ...base, x: base.x + offset, zoom: base.zoom * zoom };
}

function drawSubject(f: Frame): void {
  f.withCamera(f.camera, () => {
    f.grid({ step: 0.5, labels: false });
    f.roundedRect([-1.4, -0.95, 2.8, 1.9], 0.08, {
      fill: '#101620',
      stroke: '#233247',
      width: 0.014,
    });
    f.circle([0.35, -0.1], 0.44, { fill: '#b8782f' });
    f.circle([0.35, -0.1], 0.17, { fill: '#fff3d8' });
    f.rect([-1.1, 0.64, 1.5, 0.05], { fill: '#58d5ff' });
    f.rect([-1.1, 0.52, 0.9, 0.03], { fill: 'rgba(88,213,255,0.55)' });
  });
}

function drawCaptions(f: Frame): void {
  f.text('Kodak 5219 / 2383', 64, 86, {
    size: 34,
    weight: 600,
    color: '#f4f7ff',
    align: 'left',
  });
  f.text('photograph() · photoMapCamera() · filmLook()', 64, 126, {
    size: 20,
    color: 'rgba(244,247,255,0.6)',
    align: 'left',
  });
}

function filmScene(look?: FilmLook) {
  return video({
    name: 'photo-look',
    width,
    height,
    markers: cues,
    duration: cues.end(0.5),
    camera: [
      [0, mapCamera(1, 0)],
      ['close', mapCamera(1.12, 0.16)],
    ],
    ...(look === undefined ? {} : { look }),
    render: [(f) => f.clear('#07080b'), drawSubject, drawCaptions],
  });
}

export const plainScene = filmScene();
export default filmScene(filmLook());

const [originX, originY] = lonLatToWorld([0, 0]);
const framing = photograph({
  eye: [originX, originY + 260, 190],
  target: [originX, originY, 0],
  focal: 90,
  sensorHeight: 24,
  stop: 2.8,
});
const camera3d = photoCamera3D(framing, { width, height });
const lens3d = photograph({
  eye: framing.eye,
  target: framing.target,
  focal: framing.focal,
  sensorHeight: framing.sensorHeight,
  stop: framing.stop,
  focus: cameraFocusDistance(camera3d, { width, height }),
});

function drawDepthSubject(f: Frame): void {
  const near = f.screen3d([0, 0], 0);
  const left = f.screen3d([-4, 1.5], 0);
  const right = f.screen3d([4, -1.5], 0);
  f.circle([near.x, near.y], 90, { fill: '#fff3d8' });
  f.rect([left.x, left.y, 180, 60], { fill: '#58d5ff' });
  f.rect([right.x - 180, right.y, 180, 60], { fill: '#ff9a5c' });
}

export const depthScene = video({
  name: 'photo-depth',
  width,
  height,
  duration: 2,
  camera3d: [[0, camera3d]],
  look: filmLook({ lens: lens3d }),
  render: [(f) => f.clear('#07080b'), drawDepthSubject],
});
