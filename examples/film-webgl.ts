/** @layout Example: WebGL2 film grade with depth of field, shutter blur, grain, and weave */

import {
  type Camera3D,
  type Camera3DKey,
  camera3DKeyframes,
  cameraFocusDistance,
  createFilmGrader,
  createOffscreenSurface,
  drawFilmLook,
  type FilmFrame,
  type FilmGrader,
  filmLook,
  Frame,
  lonLatToWorld,
  photoCamera3D,
  photoDepthField,
  photograph,
  project3D,
  type Size,
  timeline,
  type Vec2,
  type Vec3,
  video,
} from '@video/renderer';

export const title = 'WebGL film grade';
export const summary =
  'createFilmGrader() runs the Kodak 5219 look on WebGL2 with depth of field and shutter blur; optics stay within a 2.5 mean channel difference of the CPU grade, grain is statistically equivalent, and hosts without WebGL2 fall back to drawFilmLook().';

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
  lens: { focal: 90, sensorHeight: 24, stop: 1.4, focus: 5 },
  grain: 0,
  exposureFlicker: 0,
});
const FULL_CHECK_LOOK = filmLook({ lens: CHECK_LOOK.lens });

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
  return {
    look,
    seed: Math.floor(time * FPS + 1e-6),
    fps: FPS,
    depth: photoDepthField(camera, VIEW),
    targetDepth: cameraFocusDistance(camera, VIEW),
    motion: centerMotion(time),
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

function cardRequest(): FilmFrame {
  return {
    look: CHECK_LOOK,
    seed: 7,
    fps: FPS,
    depth: checkDepth(),
    targetDepth: 100,
    motion: [14, 0],
  };
}

function cardCanvas(pixels?: Uint8ClampedArray): {
  canvas: CanvasImageSource;
  ctx: CanvasRenderingContext2D;
} {
  const surface =
    typeof document === 'undefined'
      ? createOffscreenSurface(CARD.width, CARD.height)
      : (() => {
          const canvas = document.createElement('canvas');
          canvas.width = CARD.width;
          canvas.height = CARD.height;
          return { canvas, ctx: canvas.getContext('2d')! };
        })();
  if (!surface) {
    throw new Error('film-webgl: no 2D canvas surface');
  }
  if (pixels) {
    const image = surface.ctx.createImageData(CARD.width, CARD.height);
    image.data.set(pixels);
    surface.ctx.putImageData(image, 0, 0);
  } else {
    drawCard(surface.ctx, CARD.width, CARD.height);
  }
  return surface;
}

function cpuCard(request: FilmFrame): { raw: Uint8ClampedArray; cpu: Uint8ClampedArray } {
  const source = cardCanvas();
  const raw = source.ctx.getImageData(0, 0, CARD.width, CARD.height).data;
  const reference = cardCanvas(raw);
  const frame = new Frame(reference.ctx, { width: CARD.width, height: CARD.height, time: 0 });
  drawFilmLook(frame, request);
  return { raw, cpu: reference.ctx.getImageData(0, 0, CARD.width, CARD.height).data };
}

function gpuCard(
  factory: typeof createFilmGrader,
  request: FilmFrame,
  raw: Uint8ClampedArray,
): Uint8ClampedArray {
  const source = cardCanvas(raw);
  const glCanvas = document.createElement('canvas');
  glCanvas.width = CARD.width;
  glCanvas.height = CARD.height;
  const grader = factory(glCanvas, CHECK_LOOK);
  grader.grade(source.canvas as TexImageSource, request.seed, request);
  const gpu = readCanvas(glCanvas, CARD.width, CARD.height).data;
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

function overlayCard(): { canvas: CanvasImageSource; ctx: CanvasRenderingContext2D } {
  const surface = cardCanvas();
  const { ctx } = surface;
  ctx.clearRect(0, 0, CARD.width, CARD.height);
  ctx.fillStyle = '#ffffff';
  ctx.font = '700 64px sans-serif';
  ctx.fillText('OVERLAY', 48, 120);
  ctx.font = '500 32px sans-serif';
  ctx.fillText('crisp type', 48, 180);
  return surface;
}

function checkOverlay(factory: typeof createFilmGrader): number {
  const request = { ...cardRequest(), look: FULL_CHECK_LOOK };
  const rawSurface = cardCanvas();
  const raw = rawSurface.ctx.getImageData(0, 0, CARD.width, CARD.height).data;
  const overlay = overlayCard();
  const cpuSurface = cardCanvas(raw);
  const frame = new Frame(cpuSurface.ctx, {
    width: CARD.width,
    height: CARD.height,
    time: 0,
    textOverlay: overlay,
  });
  drawFilmLook(frame, request);
  const cpu = cpuSurface.ctx.getImageData(0, 0, CARD.width, CARD.height).data;
  const glCanvas = document.createElement('canvas');
  glCanvas.width = CARD.width;
  glCanvas.height = CARD.height;
  const grader = factory(glCanvas, CHECK_LOOK);
  const source = cardCanvas(raw);
  grader.grade(
    source.canvas as TexImageSource,
    request.seed,
    request,
    overlay.canvas as TexImageSource,
  );
  const gpu = readCanvas(glCanvas, CARD.width, CARD.height).data;
  grader.dispose();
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

function checkCpuCard(request: FilmFrame, cpu: Uint8ClampedArray, raw: Uint8ClampedArray): number {
  const vsRaw = meanDiff(cpu, raw);
  const noDof = cpuCard({
    ...request,
    look: { ...CHECK_LOOK, lens: { ...CHECK_LOOK.lens!, stop: 0 } },
  });
  const dofDelta = meanDiff(cpu, noDof.cpu);
  const noMotion = cpuCard({ ...request, motion: undefined });
  const shutterDelta = meanDiff(cpu, noMotion.cpu);
  if (vsRaw < 12 || dofDelta < 1.5 || shutterDelta < 5) {
    throw new Error(
      `film-webgl: CPU reference missing optics (raw ${vsRaw.toFixed(2)}, dof ${dofDelta.toFixed(2)}, shutter ${shutterDelta.toFixed(2)})`,
    );
  }
  return vsRaw;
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
      vsRaw: checkCpuCard(request, cpu, raw),
      fullVsCpu: 0,
      overlayVsCpu: 0,
    };
  }
  if (!hasWebgl2()) {
    return { browser: false, vsCpu: 0, vsRaw: 0, fullVsCpu: 0, overlayVsCpu: 0 };
  }
  const gpu = gpuCard(factory, request, raw);
  const vsCpu = meanDiff(gpu, cpu);
  const vsRaw = meanDiff(gpu, raw);
  if (vsRaw < 0.8) {
    throw new Error(`film-webgl: shader did not grade (mean diff from raw ${vsRaw.toFixed(2)})`);
  }
  if (vsCpu > 2.5) {
    throw new Error(`film-webgl: GPU optics drift from CPU (mean diff ${vsCpu.toFixed(2)})`);
  }
  const overlayVsCpu = checkOverlay(factory);
  if (overlayVsCpu > 2.5) {
    throw new Error(
      `film-webgl: overlay composite drift from CPU (mean diff ${overlayVsCpu.toFixed(2)})`,
    );
  }
  return { browser: true, vsCpu, vsRaw, fullVsCpu: checkFullLook(factory), overlayVsCpu };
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
