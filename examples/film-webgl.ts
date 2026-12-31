/** @layout Example: WebGL2 film grade with depth of field, shutter blur, grain, and weave */

import {
  type Camera3D,
  type Camera3DKey,
  camera3DKeyframes,
  cameraFocusDistance,
  circleOfConfusion,
  createFilmGrader,
  createOffscreenSurface,
  drawFilmLook,
  type FilmFrame,
  type FilmGrader,
  filmLook,
  filmRequest,
  Frame,
  lonLatToWorld,
  mapShutter,
  photoCamera3D,
  photoDepthField,
  photograph,
  project3D,
  sceneShutter,
  type ShutterField,
  shutterReachPixels,
  shutterTaps,
  type Size,
  timeline,
  type Vec2,
  type Vec3,
  video,
} from '@video/renderer';

export const title = 'WebGL film grade';
export const summary =
  'createFilmGrader() runs the Kodak 5219 look on WebGL2 with a thin-lens CoC bokeh gather and per-pixel shutter integration; optics stay within a 2.5 mean channel difference of the CPU grade, grain is statistically equivalent, and hosts without WebGL2 fall back to drawFilmLook(). Metric depth fields use the physical lens model; Camera3D depth fields fall back to a scale-invariant relative CoC when the map world scale puts the lens far beyond its physical range.';

const VIEW: Size = { width: 1024, height: 576 };
const FPS = 30;
const cues = timeline({ open: 0, pan: 0.4, close: 2.8 });
const [ox, oy] = lonLatToWorld([0, 0]);

function rig(offset: number) {
  const framing = photograph({
    eye: [ox + offset, oy + 420, 190],
    target: [ox + offset, oy, 0],
    focal: 90,
    sensorHeight: 24,
    stop: 1.2,
  });
  return { framing, camera3d: photoCamera3D(framing, VIEW) };
}

const A = rig(0);
const B = rig(160);
const FIELD_LON = 7;
const CAMERA_KEYS: Camera3DKey[] = [
  [0, A.camera3d],
  [cues.close + 0.6, B.camera3d],
];
const look = filmLook({
  lens: {
    focal: 90,
    sensorHeight: 24,
    stop: 1.2,
    focus: cameraFocusDistance(A.camera3d, VIEW),
  },
});
const CHECK_LOOK = filmLook({
  lens: undefined,
  grain: 0,
  exposureFlicker: 0,
});
const FULL_CHECK_LOOK = filmLook({ lens: undefined });
const ZERO_LOOK = filmLook({
  bloomIntensity: 0,
  halationIntensity: 0,
  diffusion: 0,
  chromaticAberration: 0,
  vignette: 0,
  grain: 0,
  mtfSoftness: 0,
  cornerSoftness: 0,
  distortion: 0,
  toeLift: 0,
  subtractiveSat: 0,
  printWarmth: 0,
  gateWeave: 0,
  exposureFlicker: 0,
  logContrast: 1,
  shutterAngle: 0,
  lens: undefined,
});
const OPTICS_LOOK = filmLook({
  ...ZERO_LOOK,
  lens: { focal: 90, sensorHeight: 24, stop: 1.4, focus: 5, maxBlur: 60 },
});
const BLEED_LOOK = filmLook({
  ...ZERO_LOOK,
  lens: { focal: 90, sensorHeight: 24, stop: 1.4, focus: 5, maxBlur: 120 },
});

function sceneProbe(camera: Camera3D, viewport: Size): Vec3[] {
  const [tx, ty] = lonLatToWorld([camera.lon, camera.lat]);
  const heading = (camera.heading * Math.PI) / 180;
  const pitch = (Math.max(0, Math.min(89, camera.pitch)) * Math.PI) / 180;
  const sinH = Math.sin(heading);
  const cosH = Math.cos(heading);
  const sinP = Math.sin(pitch);
  const cosP = Math.cos(pitch);
  const forward: Vec3 = [sinH * sinP, -cosH * sinP, -cosP];
  const right: Vec3 = [cosH, sinH, 0];
  const up: Vec3 = [
    forward[1] * right[2] - forward[2] * right[1],
    forward[2] * right[0] - forward[0] * right[2],
    forward[0] * right[1] - forward[1] * right[0],
  ];
  const fov = (Math.max(1, Math.min(170, camera.fov)) * Math.PI) / 180;
  const focal = viewport.height / 2 / Math.tan(fov / 2);
  const distance = focal / Math.max(1e-9, camera.zoom);
  const halfWidth = (viewport.width / 2) * (distance / focal);
  const halfHeight = (viewport.height / 2) * (distance / focal);
  const target: Vec3 = [tx, ty, 0];
  const offset = (axis: Vec3, amount: number): Vec3 => [
    target[0] + axis[0] * amount,
    target[1] + axis[1] * amount,
    target[2] + axis[2] * amount,
  ];
  return [
    target,
    offset(right, halfWidth),
    offset(right, -halfWidth),
    offset(up, halfHeight),
    offset(up, -halfHeight),
  ];
}

function centerMotion(time: number): Vec2 {
  const half = Math.max(0, look.shutterAngle) / 360 / FPS / 2;
  const before = camera3DKeyframes(time - half, CAMERA_KEYS, undefined, VIEW);
  const after = camera3DKeyframes(time + half, CAMERA_KEYS, undefined, VIEW);
  const probes = sceneProbe(before, VIEW);
  const project = (camera: Camera3D) =>
    probes.map((point) => {
      const p = project3D(point, camera, VIEW);
      return [p.x, p.y] as Vec2;
    });
  const a = project(before);
  const b = project(after);
  let dx = 0;
  let dy = 0;
  for (let i = 0; i < probes.length; i++) {
    dx += b[i]![0] - a[i]![0];
    dy += b[i]![1] - a[i]![1];
  }
  return [dx / probes.length, dy / probes.length];
}

function requestAt(time: number): FilmFrame {
  const camera = camera3DKeyframes(time, CAMERA_KEYS, undefined, VIEW);
  const depth = photoDepthField(camera, VIEW);
  const targetDepth = cameraFocusDistance(camera, VIEW);
  const half = Math.max(0, look.shutterAngle) / 360 / FPS / 2;
  let shutter: FilmFrame['shutter'];
  if (half > 0) {
    const taps = shutterTaps();
    const cameras = Array.from(taps.u, (u) =>
      camera3DKeyframes(time + u * half, CAMERA_KEYS, undefined, VIEW),
    );
    const built = sceneShutter(camera, cameras, taps.weights, VIEW);
    if (built && shutterReachPixels(built, VIEW, depth) >= 0.5) {
      shutter = built;
    }
  }
  return {
    look,
    seed: Math.floor(time * FPS + 1e-6),
    fps: FPS,
    depth,
    targetDepth,
    motion: centerMotion(time),
    shutter,
  };
}

function drawSky(f: Frame): void {
  f.rect([0, 0, VIEW.width, 200], { fill: '#131c29' });
  f.rect([0, 196, VIEW.width, 4], { fill: '#2b3d54' });
  f.circle([808, 128], 54, { fill: '#b8782f' });
  f.circle([808, 128], 29, { fill: '#fff3d8' });
}

function drawField(f: Frame): void {
  for (let gx = -3; gx <= 3; gx++) {
    for (let gy = -2; gy <= 2; gy++) {
      const p = f.screen3d([FIELD_LON + gx * 2, gy * 1.5], 0);
      const radius = 12 + (gx + 3) * 2.5 + (gy + 2) * 3.5;
      f.circle([p.x, p.y], radius, { fill: (gx + gy) % 2 === 0 ? '#58d5ff' : '#b8782f' });
    }
  }
  const subject = f.screen3d([FIELD_LON, 0], 0);
  f.circle([subject.x, subject.y], 36, { fill: '#fff3d8' });
  f.circle([subject.x, subject.y], 15, { fill: '#ffffff' });
}

interface BrowserGrader {
  canvas: HTMLCanvasElement;
  grader: FilmGrader;
}

let cached: BrowserGrader | undefined;
let cpuChecked = false;

function resetCtx(ctx: CanvasRenderingContext2D): void {
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  ctx.globalAlpha = 1;
  ctx.globalCompositeOperation = 'source-over';
}

function meanDiff(a: ArrayLike<number>, b: ArrayLike<number>): number {
  let sum = 0;
  let count = 0;
  for (let i = 0; i < a.length; i++) {
    if (i % 4 === 3) {
      continue;
    }
    sum += Math.abs(a[i]! - b[i]!);
    count++;
  }
  return sum / count;
}

function maxChannelDiff(a: ArrayLike<number>, b: ArrayLike<number>): number {
  let max = 0;
  for (let i = 0; i < a.length; i++) {
    if (i % 4 === 3) {
      continue;
    }
    const diff = Math.abs(a[i]! - b[i]!);
    if (diff > max) {
      max = diff;
    }
  }
  return max;
}

function readCanvas(canvas: CanvasImageSource, width: number, height: number): ImageData {
  const copy = document.createElement('canvas');
  copy.width = width;
  copy.height = height;
  const ctx = copy.getContext('2d')!;
  ctx.drawImage(canvas, 0, 0);
  return ctx.getImageData(0, 0, width, height);
}

function drawCard(ctx: CanvasRenderingContext2D, width: number, height: number): void {
  ctx.fillStyle = '#0a0c10';
  ctx.fillRect(0, 0, width, height);
  ctx.fillStyle = '#fff3d8';
  for (let x = 20; x < width - 20; x += 12) {
    ctx.fillRect(x, height * 0.72, 6, height * 0.2);
  }
  ctx.fillStyle = '#1a2433';
  ctx.fillRect(10, 10, 56, height - 20);
  ctx.fillStyle = '#b8782f';
  ctx.fillRect(20, 22, 36, 9);
  ctx.fillStyle = '#58d5ff';
  ctx.beginPath();
  ctx.arc(width * 0.68, height * 0.62, 14, 0, Math.PI * 2);
  ctx.fill();
  ctx.fillStyle = '#fff3d8';
  ctx.beginPath();
  ctx.arc(width * 0.68, height * 0.4, 22, 0, Math.PI * 2);
  ctx.fill();
}

function checkDepth(): FilmFrame['depth'] {
  const cols = 24;
  const rows = 14;
  const field = new Float32Array(cols * rows);
  for (let i = 0; i < field.length; i++) {
    field[i] = 20 + 180 * ((Math.floor(i / cols) + 0.5) / rows);
  }
  return { cols, rows, field };
}

const CARD = { width: 640, height: 360 };
const BOKEH = { width: 320, height: 180 };

function cardRequest(): FilmFrame {
  return {
    look: CHECK_LOOK,
    seed: 7,
    fps: FPS,
  };
}

function bokehRequest(): FilmFrame {
  return {
    look: OPTICS_LOOK,
    seed: 3,
    fps: FPS,
    depth: { cols: 1, rows: 1, field: Float32Array.of(50) },
    targetDepth: 50,
  };
}

interface Surface {
  canvas: CanvasImageSource;
  ctx: CanvasRenderingContext2D;
}

function surfaceFor(width: number, height: number): Surface | undefined {
  if (typeof document === 'undefined') {
    const surface = createOffscreenSurface(width, height);
    return surface ? { canvas: surface.canvas, ctx: surface.ctx } : undefined;
  }
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  return { canvas, ctx: canvas.getContext('2d')! };
}

function canvasWith(
  width: number,
  height: number,
  draw: (ctx: CanvasRenderingContext2D) => void,
): Surface {
  const surface = surfaceFor(width, height);
  if (!surface) {
    throw new Error('film-webgl: no 2D canvas surface');
  }
  draw(surface.ctx);
  return surface;
}

function canvasFromPixels(pixels: Uint8ClampedArray, width: number, height: number): Surface {
  return canvasWith(width, height, (ctx) => {
    const image = ctx.createImageData(width, height);
    image.data.set(pixels);
    ctx.putImageData(image, 0, 0);
  });
}

function drawPoint(ctx: CanvasRenderingContext2D, x: number, y: number, radius: number): void {
  ctx.fillStyle = '#000';
  ctx.fillRect(0, 0, BOKEH.width, BOKEH.height);
  ctx.fillStyle = '#fff';
  ctx.beginPath();
  ctx.arc(x, y, radius, 0, Math.PI * 2);
  ctx.fill();
}

function drawBar(ctx: CanvasRenderingContext2D): void {
  ctx.fillStyle = '#000';
  ctx.fillRect(0, 0, BOKEH.width, BOKEH.height);
  ctx.fillStyle = '#fff';
  ctx.fillRect(158, 0, 4, BOKEH.height);
}

function drawGrid(ctx: CanvasRenderingContext2D): void {
  ctx.fillStyle = '#000';
  ctx.fillRect(0, 0, BOKEH.width, BOKEH.height);
  ctx.fillStyle = '#fff';
  for (let i = 0; i < BOKEH.width; i += 12) {
    ctx.fillRect(i, 0, 3, BOKEH.height);
  }
  for (let i = 0; i < BOKEH.height; i += 12) {
    ctx.fillRect(0, i, BOKEH.width, 3);
  }
}

function cpuCard(
  request: FilmFrame,
  width = CARD.width,
  height = CARD.height,
  draw: (ctx: CanvasRenderingContext2D) => void = (ctx) => drawCard(ctx, width, height),
): { raw: Uint8ClampedArray; cpu: Uint8ClampedArray } {
  const source = canvasWith(width, height, draw);
  const raw = source.ctx.getImageData(0, 0, width, height).data;
  const reference = canvasFromPixels(raw, width, height);
  const frame = new Frame(reference.ctx, { width, height, time: 0 });
  drawFilmLook(frame, request);
  return { raw, cpu: reference.ctx.getImageData(0, 0, width, height).data };
}

function gpuCard(
  factory: typeof createFilmGrader,
  request: FilmFrame,
  raw: Uint8ClampedArray,
  options: { size?: Size; overlay?: TexImageSource } = {},
): Uint8ClampedArray {
  const size = options.size ?? CARD;
  const source = canvasFromPixels(raw, size.width, size.height);
  const glCanvas = document.createElement('canvas');
  glCanvas.width = size.width;
  glCanvas.height = size.height;
  const grader = factory(glCanvas, request.look);
  grader.grade(source.canvas as TexImageSource, request.seed, request, options.overlay);
  const gpu = readCanvas(glCanvas, size.width, size.height).data;
  grader.dispose();
  return gpu;
}

export interface FilmGraderCheck {
  browser: boolean;
  vsCpu: number;
  vsRaw: number;
  fullVsCpu: number;
  overlayVsCpu: number;
}

function hasWebgl2(): boolean {
  const probe = document.createElement('canvas');
  return probe.getContext('webgl2') !== null;
}

function overlayCard(): Surface {
  return canvasWith(CARD.width, CARD.height, (ctx) => {
    ctx.clearRect(0, 0, CARD.width, CARD.height);
    ctx.fillStyle = '#ffffff';
    ctx.font = '700 64px sans-serif';
    ctx.fillText('OVERLAY', 48, 120);
    ctx.font = '500 32px sans-serif';
    ctx.fillText('crisp type', 48, 180);
  });
}

function checkOverlay(factory: typeof createFilmGrader): number {
  const request = cardRequest();
  const raw = canvasWith(CARD.width, CARD.height, (ctx) => drawCard(ctx, CARD.width, CARD.height));
  const rawPixels = raw.ctx.getImageData(0, 0, CARD.width, CARD.height).data;
  const overlay = overlayCard();
  const cpuSurface = canvasFromPixels(rawPixels, CARD.width, CARD.height);
  const frame = new Frame(cpuSurface.ctx, {
    width: CARD.width,
    height: CARD.height,
    time: 0,
    textOverlay: overlay,
  });
  drawFilmLook(frame, request);
  const cpu = cpuSurface.ctx.getImageData(0, 0, CARD.width, CARD.height).data;
  const gpu = gpuCard(factory, request, rawPixels, { overlay: overlay.canvas as TexImageSource });
  return meanDiff(gpu, cpu);
}

function checkFullLook(factory: typeof createFilmGrader): number {
  const request = { ...cardRequest(), look: FULL_CHECK_LOOK };
  const { raw, cpu } = cpuCard(request);
  const fullVsCpu = meanDiff(gpuCard(factory, request, raw), cpu);
  if (fullVsCpu < 2.5 || fullVsCpu > 8) {
    throw new Error(
      `film-webgl: full-look grain drift from CPU (mean diff ${fullVsCpu.toFixed(2)})`,
    );
  }
  return fullVsCpu;
}

function checkCpuCard(cpu: Uint8ClampedArray, raw: Uint8ClampedArray): number {
  const vsRaw = meanDiff(cpu, raw);
  if (vsRaw < 5) {
    throw new Error(`film-webgl: CPU reference missing grade (raw ${vsRaw.toFixed(2)})`);
  }
  return vsRaw;
}

function checkBokeh(factory: typeof createFilmGrader): void {
  const request = bokehRequest();
  const source = canvasWith(BOKEH.width, BOKEH.height, (ctx) => drawPoint(ctx, 160, 90, 1.5));
  const raw = source.ctx.getImageData(0, 0, BOKEH.width, BOKEH.height).data;
  const gpu = gpuCard(factory, request, raw, { size: BOKEH });
  const noDof = gpuCard(
    factory,
    { ...request, look: { ...OPTICS_LOOK, lens: { ...OPTICS_LOOK.lens!, stop: 0 } } },
    raw,
    { size: BOKEH },
  );
  if (maxChannelDiff(gpu, noDof) < 40) {
    throw new Error('film-webgl: depth of field did not blur the point');
  }
  const at = (x: number, y: number) => gpu[(Math.round(y) * BOKEH.width + Math.round(x)) * 4]!;
  const radius = circleOfConfusion(OPTICS_LOOK.lens!, 50, 5, 60) * (BOKEH.height / 1080);
  const centre = at(160, 90);
  if (centre < 25 || at(160 + radius * 0.6, 90) < centre * 0.4 || at(160 + radius * 1.8, 90) > 6) {
    throw new Error('film-webgl: bright point did not bloom into a bokeh disc');
  }
}

function checkBleed(factory: typeof createFilmGrader): void {
  const field = new Float32Array(16);
  field.fill(1, 0, 8);
  field.fill(5, 8, 16);
  const request: FilmFrame = {
    look: BLEED_LOOK,
    seed: 5,
    fps: FPS,
    depth: { cols: 16, rows: 1, field },
    targetDepth: 5,
  };
  const source = canvasWith(BOKEH.width, BOKEH.height, (ctx) => drawPoint(ctx, 140, 90, 10));
  const raw = source.ctx.getImageData(0, 0, BOKEH.width, BOKEH.height).data;
  const gpu = gpuCard(factory, request, raw, { size: BOKEH });
  const at = (x: number, y: number) => gpu[(y * BOKEH.width + x) * 4]!;
  if (at(140, 90) < 80 || at(160, 90) < 15 || at(220, 90) > 6) {
    throw new Error('film-webgl: foreground CoC did not bleed over the background');
  }
}

function panRequest(angle: number): FilmFrame {
  const frame = new Frame(canvasWith(BOKEH.width, BOKEH.height, () => {}).ctx, {
    width: BOKEH.width,
    height: BOKEH.height,
    time: 0.5,
  });
  const pan = video({
    name: 'pan-check',
    width: BOKEH.width,
    height: BOKEH.height,
    duration: 2,
    fps: 30,
    camera: (f) => ({ x: f.time * 640, y: 0, zoom: 1.4, rotation: 0 }),
    look: filmLook({ ...ZERO_LOOK, shutterAngle: angle }),
    render: [(f) => f.clear('#000000')],
  });
  const request = filmRequest(pan, 0.5, frame);
  if (!request) {
    throw new Error('film-webgl: pan request missing');
  }
  return request;
}

function brightExtent(data: Uint8ClampedArray, width: number, y: number): number {
  let first = -1;
  let last = -1;
  for (let x = 0; x < width; x++) {
    if (data[(y * width + x) * 4]! > 0) {
      if (first < 0) {
        first = x;
      }
      last = x;
    }
  }
  return first < 0 ? 0 : last - first + 1;
}

function checkShutter(factory: typeof createFilmGrader): void {
  const source = canvasWith(BOKEH.width, BOKEH.height, drawBar);
  const raw = source.ctx.getImageData(0, 0, BOKEH.width, BOKEH.height).data;
  const extent = (angle: number) =>
    brightExtent(gpuCard(factory, panRequest(angle), raw, { size: BOKEH }), BOKEH.width, 90);
  const sharp = extent(0);
  const half = extent(180);
  const full = extent(360);
  const expected = (640 * 1.4) / 30;
  if (
    sharp < 2 ||
    sharp > 8 ||
    Math.abs(half - sharp - expected * 0.5) > 2 ||
    Math.abs(full - sharp - expected) > 2 ||
    full - sharp < (half - sharp) * 1.7
  ) {
    throw new Error(`film-webgl: shutter smear wrong (sharp ${sharp}, half ${half}, full ${full})`);
  }
}

function checkSpatialShutter(factory: typeof createFilmGrader): void {
  const taps = shutterTaps();
  const center = { x: 0, y: 0, zoom: 1, rotation: 0 };
  const samples = Array.from(taps.u, (u) => ({
    x: 0,
    y: 0,
    zoom: 1 + 0.08 * u,
    rotation: 0.06 * u,
  }));
  const shutter = mapShutter(center, samples, taps.weights, BOKEH);
  const source = canvasWith(BOKEH.width, BOKEH.height, drawGrid);
  const raw = source.ctx.getImageData(0, 0, BOKEH.width, BOKEH.height).data;
  const request: FilmFrame = { look: ZERO_LOOK, seed: 9, fps: FPS, shutter };
  const gpu = gpuCard(factory, request, raw, { size: BOKEH });
  const changed = (x0: number, y0: number, x1: number, y1: number) => {
    let total = 0;
    for (let y = y0; y < y1; y++) {
      for (let x = x0; x < x1; x++) {
        const i = (y * BOKEH.width + x) * 4;
        if (Math.abs(gpu[i]! - raw[i]!) > 8) {
          total++;
        }
      }
    }
    return total;
  };
  const centre = changed(140, 70, 180, 110);
  const corner = changed(0, 0, 50, 50);
  if (corner <= centre * 2) {
    throw new Error('film-webgl: shutter blur is not spatially varying');
  }
}

function drawFlat(ctx: CanvasRenderingContext2D): void {
  ctx.fillStyle = '#323232';
  ctx.fillRect(0, 0, BOKEH.width, BOKEH.height);
  ctx.fillStyle = '#d0d0d0';
  ctx.fillRect(BOKEH.width / 2, 0, BOKEH.width / 2, BOKEH.height);
}

function flatMean(data: Uint8ClampedArray, x0: number): number {
  let total = 0;
  let count = 0;
  for (let y = 0; y < BOKEH.height; y++) {
    for (let x = x0; x < x0 + BOKEH.width / 2; x++) {
      total += data[(y * BOKEH.width + x) * 4]!;
      count++;
    }
  }
  return total / count;
}

function checkFlicker(factory: typeof createFilmGrader): void {
  const source = canvasWith(BOKEH.width, BOKEH.height, drawFlat);
  const raw = source.ctx.getImageData(0, 0, BOKEH.width, BOKEH.height).data;
  const dark = flatMean(raw, 0);
  const bright = flatMean(raw, BOKEH.width / 2);
  const look = { ...ZERO_LOOK, exposureFlicker: 0.004 };
  let maxSwing = 0;
  for (const seed of [5, 6]) {
    const request: FilmFrame = { look, seed, fps: FPS };
    const gpu = gpuCard(factory, request, raw, { size: BOKEH });
    if (Math.abs(flatMean(gpu, 0) - dark) >= 0.1) {
      throw new Error('film-webgl: exposure flicker shifted dark areas');
    }
    const ratio = flatMean(gpu, BOKEH.width / 2) / bright;
    if (Math.abs(ratio - 1) > 0.006) {
      throw new Error('film-webgl: exposure flicker did not scale bright areas');
    }
    maxSwing = Math.max(maxSwing, Math.abs(ratio - 1));
  }
  if (maxSwing < 0.003) {
    throw new Error('film-webgl: exposure flicker did not move the bright patch');
  }
}

function checkNoOps(factory: typeof createFilmGrader): void {
  const source = canvasWith(BOKEH.width, BOKEH.height, (ctx) => drawPoint(ctx, 160, 90, 8));
  const raw = source.ctx.getImageData(0, 0, BOKEH.width, BOKEH.height).data;
  const request: FilmFrame = { look: ZERO_LOOK, seed: 1, fps: FPS };
  const gpu = gpuCard(factory, request, raw, { size: BOKEH });
  if (meanDiff(gpu, raw) > 0.5) {
    throw new Error('film-webgl: zero look with no lens or shutter was not a no-op');
  }
}

function runBrowserChecks(
  factory: typeof createFilmGrader,
  request: FilmFrame,
  raw: Uint8ClampedArray,
  cpu: Uint8ClampedArray,
): FilmGraderCheck {
  const gpu = gpuCard(factory, request, raw);
  const vsCpu = meanDiff(gpu, cpu);
  const vsRaw = meanDiff(gpu, raw);
  if (vsRaw < 0.8) {
    throw new Error(`film-webgl: shader did not grade (mean diff from raw ${vsRaw.toFixed(2)})`);
  }
  if (vsCpu > 2.5) {
    throw new Error(`film-webgl: GPU grade drift from CPU (mean diff ${vsCpu.toFixed(2)})`);
  }
  const overlayVsCpu = checkOverlay(factory);
  if (overlayVsCpu > 2.5) {
    throw new Error(
      `film-webgl: overlay composite drift from CPU (mean diff ${overlayVsCpu.toFixed(2)})`,
    );
  }
  checkBokeh(factory);
  checkBleed(factory);
  checkShutter(factory);
  checkSpatialShutter(factory);
  checkFlicker(factory);
  checkNoOps(factory);
  return { browser: true, vsCpu, vsRaw, fullVsCpu: checkFullLook(factory), overlayVsCpu };
}

export function verifyFilmGrader(
  factory: typeof createFilmGrader = createFilmGrader,
): FilmGraderCheck {
  const request = cardRequest();
  const { raw, cpu } = cpuCard(request);
  if (typeof document === 'undefined') {
    return {
      browser: false,
      vsCpu: 0,
      vsRaw: checkCpuCard(cpu, raw),
      fullVsCpu: 0,
      overlayVsCpu: 0,
    };
  }
  if (!hasWebgl2()) {
    return { browser: false, vsCpu: 0, vsRaw: 0, fullVsCpu: 0, overlayVsCpu: 0 };
  }
  return runBrowserChecks(factory, request, raw, cpu);
}

function createBrowserGrader(width: number, height: number): BrowserGrader | undefined {
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  try {
    return { canvas, grader: createFilmGrader(canvas, look) };
  } catch (error) {
    if (error instanceof Error && error.message.includes('WebGL2')) {
      return undefined;
    }
    throw error;
  }
}

function browserGrader(width: number, height: number): BrowserGrader | undefined {
  if (typeof document === 'undefined') {
    return undefined;
  }
  if (cached && cached.canvas.width === width && cached.canvas.height === height) {
    return cached;
  }
  cached?.grader.dispose();
  cached = createBrowserGrader(width, height);
  return cached;
}

function drawLook(f: Frame): void {
  const request = requestAt(f.time);
  const target = browserGrader(f.width, f.height);
  if (!target) {
    if (!cpuChecked) {
      if (typeof document !== 'undefined') {
        verifyFilmGrader();
      }
      cpuChecked = true;
    }
    drawFilmLook(f, request);
    return;
  }
  target.grader.grade(f.ctx.canvas, request.seed, request);
  resetCtx(f.ctx);
  f.ctx.drawImage(target.canvas, 0, 0, f.width, f.height);
}

function drawCaptions(f: Frame): void {
  f.text('WebGL2 film grade', 52, 70, { size: 34, weight: 600, color: '#f4f7ff', align: 'left' });
  f.text('Kodak 5219 · depth of field · shutter · grain', 52, 104, {
    size: 20,
    color: 'rgba(244,247,255,0.62)',
    align: 'left',
  });
}

export default video({
  name: 'film-webgl',
  width: VIEW.width,
  height: VIEW.height,
  fps: FPS,
  markers: cues,
  duration: cues.end(0.6),
  camera3d: CAMERA_KEYS,
  render: [(f) => f.clear('#07080b'), drawSky, drawField, drawLook, drawCaptions],
});

if (typeof document !== 'undefined') {
  verifyFilmGrader();
}
