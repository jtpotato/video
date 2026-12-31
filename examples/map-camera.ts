/** @layout Example: perspective map camera with world-anchored labels */

import { filmLook, type Frame, type LonLat, lonLatToWorld, timeline, video } from '@video/renderer';

export const title = 'Map camera and world labels';
export const summary =
  'Map scenes use the photo lens as a perspective camera: world-anchored pins and plates scale and lift with the push-in while the map plane stays exact.';

const width = 1280;
const height = 720;
const cues = timeline({ open: 0, push: 2.8, close: 4.2 });
const LENS = { focal: 12, sensorHeight: 24, stop: 4 };
const REF_ZOOM = 300;
const LIFT_HEIGHT = 0.06;
const CENTRE: LonLat = [151.21, -33.87];
const PIN: LonLat = [151.212, -33.868];
const HILL: LonLat = [151.204, -33.873];
const ROCKS: LonLat = [151.202, -33.878];
const ROUTE: LonLat[] = [
  [151.198, -33.882],
  [151.204, -33.873],
  [151.212, -33.868],
  [151.218, -33.863],
];
const PLATE = {
  primaryStyle: { fontSize: 40, weight: 700 },
  secondaryStyle: { fontSize: 26, weight: 500 },
};

function focus(center: LonLat, zoom: number) {
  const [x, y] = lonLatToWorld(center);
  return { x, y, zoom, rotation: 0 };
}

function drawWorldMarks(f: Frame): void {
  f.route(ROUTE, { progress: f.tween('open', 2.4), width: 5, head: true });
  f.marker(HILL, { location: HILL, color: f.theme.accent, radius: 10 });
  f.pin(PIN, {
    location: PIN,
    size: 70,
    mode: 'world',
    referenceZoom: REF_ZOOM,
    color: f.theme.accent,
    ring: f.theme.background,
    pulse: f.pulse(1.6),
    label: { primary: 'Circular Quay', secondary: 'Sydney' },
    labelOptions: PLATE,
  });
  f.placeLabel(
    f.screen(ROCKS),
    { primary: 'The Rocks' },
    {
      mode: 'camera',
      height: LIFT_HEIGHT,
      referenceZoom: REF_ZOOM,
      primaryStyle: PLATE.primaryStyle,
      secondaryStyle: PLATE.secondaryStyle,
    },
  );
}

export default video({
  name: 'map-camera',
  width,
  height,
  markers: cues,
  duration: cues.end(0.6),
  camera: [
    ['open', focus(CENTRE, 300)],
    ['push', focus([151.2115, -33.8685], 420)],
    ['close', focus(PIN, 400)],
  ],
  look: filmLook({ lens: LENS, grain: 0.012, vignette: 0.1 }),
  render: [
    (f) => f.clear(f.theme.background),
    (f) => f.grid({ step: 0.05, labels: false }),
    drawWorldMarks,
    (f) =>
      f.text('Map camera · world labels', 64, 82, {
        size: 34,
        weight: 600,
        align: 'left',
      }),
    (f) =>
      f.text('plate scale = zoom × h / (h − z)', 64, 122, {
        size: 26,
        align: 'left',
        color: f.theme.muted,
      }),
  ],
});
