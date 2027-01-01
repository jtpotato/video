/** @layout Demo: hello — minimal data-free house-look reference: a lit orb, orbit ring, and film grade */
import {
  type Camera,
  createOffscreenSurface,
  type Easing,
  type Frame,
  platformEpoch,
  timeline,
  type Vec2,
  video,
} from '@video/renderer';

import { design } from './design.ts';

const P = design.colour.primitive;

const W = 1920;
const H = 1080;
const ORB: Vec2 = [1198, 446];
const ORB_R = 214;
const RING_RX = 452;
const RING_RY = 128;
const RING_TILT = -0.16;
const ORBIT_START = Math.PI + 0.85;
const EYEBROW = 'DATA-DRIVEN FILM';
const TITLE = 'Films are data.';
const SUBTITLE =
  'A film spec — content, beats, camera, slots — drawn by library components and templates.';
const CREDIT =
  '@video/renderer · headless Chrome · WebGL2 film grade · WebCodecs encode · 60 fps at 1080p';

const cues = timeline({ intro: 0, orbit: 0.5, outro: 5.6 });
const INTRO_FLOOR = 0.6;

function introProgress(f: Frame): number {
  return f.tween('intro', 0.9);
}

function introAlpha(f: Frame): number {
  return INTRO_FLOOR + (1 - INTRO_FLOOR) * introProgress(f);
}

type ColorStop = readonly [number, string];

interface Sprite {
  canvas: CanvasImageSource;
  width: number;
  height: number;
}

interface RingLayer {
  colour: string;
  alpha: number;
  width: number;
}

interface RingArc {
  from: number;
  to: number;
  layers: readonly RingLayer[];
  taper?: boolean;
}

function cubicBezier(x1: number, y1: number, x2: number, y2: number): Easing {
  const axis = (t: number, a: number, b: number): number => {
    const u = 1 - t;
    return 3 * u * u * t * a + 3 * u * t * t * b + t * t * t;
  };
  return (x) => {
    let lo = 0;
    let hi = 1;
    for (let i = 0; i < 14; i++) {
      const mid = (lo + hi) / 2;
      if (axis(mid, x1, x2) < x) {
        lo = mid;
      } else {
        hi = mid;
      }
    }
    return axis((lo + hi) / 2, y1, y2);
  };
}

const GLIDE = cubicBezier(0.42, 0.0, 0.18, 1.0);

function css(hex: string, alpha: number): string {
  const value = Number.parseInt(hex.slice(1), 16);
  const r = (value >> 16) & 255;
  const g = (value >> 8) & 255;
  const b = value & 255;
  return alpha >= 0.999 ? `rgb(${r},${g},${b})` : `rgba(${r},${g},${b},${alpha.toFixed(3)})`;
}

function radialPaint(
  ctx: CanvasRenderingContext2D,
  inner: number,
  outer: number,
  stops: readonly ColorStop[],
): CanvasGradient {
  const gradient = ctx.createRadialGradient(0, 0, inner, 0, 0, outer);
  for (const [offset, color] of stops) {
    gradient.addColorStop(offset, color);
  }
  return gradient;
}

const SPRITES = new Map<string, Sprite>();

function sprite(
  key: string,
  width: number,
  height: number,
  paint: (ctx: CanvasRenderingContext2D) => void,
): Sprite | undefined {
  const fullKey = `${platformEpoch()}:${key}`;
  const hit = SPRITES.get(fullKey);
  if (hit !== undefined) {
    return hit;
  }
  const surface = createOffscreenSurface(Math.ceil(width), Math.ceil(height));
  if (surface === undefined) {
    return undefined;
  }
  surface.ctx.save();
  paint(surface.ctx);
  surface.ctx.restore();
  const built = {
    canvas: surface.canvas,
    width: Math.ceil(width),
    height: Math.ceil(height),
  };
  SPRITES.set(fullKey, built);
  return built;
}

function blit(f: Frame, shot: Sprite | undefined, at: Vec2, scale = 1): boolean {
  if (shot === undefined) {
    return false;
  }
  f.image(shot.canvas, at, {
    width: shot.width * scale,
    height: shot.height * scale,
  });
  return true;
}

function backdropSprite(): Sprite | undefined {
  return sprite('backdrop', W, H, (ctx) => {
    const bg = ctx.createLinearGradient(0, 0, 0, H);
    bg.addColorStop(0, P.bgTop!);
    bg.addColorStop(0.5, P.bgMid!);
    bg.addColorStop(1, P.bgBottom!);
    ctx.fillStyle = bg;
    ctx.fillRect(0, 0, W, H);
    ctx.translate(ORB[0], ORB[1] - 30);
    ctx.fillStyle = radialPaint(ctx, 0, 900, [
      [0, css(P.glow!, 0.5)],
      [0.5, css(P.glow!, 0.23)],
      [1, css(P.glow!, 0)],
    ]);
    ctx.fillRect(-ORB[0], -(ORB[1] - 30), W, H);
  });
}

function haloSize(): number {
  return Math.ceil(ORB_R * 2.7 * 2);
}

function haloSprite(): Sprite | undefined {
  const size = haloSize();
  return sprite('halo', size, size, (ctx) => {
    ctx.translate(size / 2, size / 2);
    ctx.fillStyle = radialPaint(ctx, 0, size / 2, [
      [0, css(P.halo!, 0.2)],
      [0.4, css(P.haloMid!, 0.08)],
      [1, css(P.haloEdge!, 0)],
    ]);
    ctx.fillRect(-size / 2, -size / 2, size, size);
  });
}

function paintOrbRim(ctx: CanvasRenderingContext2D): void {
  const span = 1.35;
  const radius = ORB_R - 8;
  const segments = 72;
  for (let i = 0; i < segments; i++) {
    const a0 = -span + (span * 2 * i) / segments;
    const a1 = -span + (span * 2 * (i + 1)) / segments;
    const falloff = Math.cos(((a0 + a1) / 2 / span) * (Math.PI / 2)) ** 2;
    const layers: readonly RingLayer[] = [
      { colour: P.rimOuter!, alpha: 0.07, width: 26 },
      { colour: P.rimMid!, alpha: 0.16, width: 14 },
      { colour: P.rimInner!, alpha: 0.34, width: 6 },
      { colour: P.rimHot!, alpha: 0.55, width: 2.5 },
    ];
    for (const layer of layers) {
      ctx.strokeStyle = css(layer.colour, layer.alpha * falloff);
      ctx.lineWidth = layer.width;
      ctx.lineCap = 'round';
      ctx.beginPath();
      ctx.arc(0, 0, radius, a0, a1);
      ctx.stroke();
    }
  }
}

function orbSize(): number {
  return ORB_R * 2 + 8;
}

const ORB_BODY_STOPS: readonly ColorStop[] = [
  [0, P.orbCore!],
  [0.1, P.orbLight!],
  [0.28, P.orbGold!],
  [0.5, P.orbOrange!],
  [0.72, P.orbEmber!],
  [0.9, P.orbShadow!],
  [1, P.orbDeep!],
];

function paintOrbBody(ctx: CanvasRenderingContext2D, size: number): void {
  const body = ctx.createRadialGradient(
    -ORB_R * 0.34,
    -ORB_R * 0.38,
    0,
    -ORB_R * 0.34,
    -ORB_R * 0.38,
    ORB_R * 1.42,
  );
  for (const [offset, color] of ORB_BODY_STOPS) {
    body.addColorStop(offset, color);
  }
  ctx.fillStyle = body;
  ctx.fillRect(-size / 2, -size / 2, size, size);
  ctx.save();
  ctx.translate(ORB_R * 0.02, ORB_R * 0.62);
  ctx.fillStyle = radialPaint(ctx, 0, ORB_R * 0.58, [
    [0, css(P.orbHot!, 0.34)],
    [1, css(P.orbHot!, 0)],
  ]);
  ctx.fillRect(-ORB_R, -ORB_R, ORB_R * 2, ORB_R * 2);
  ctx.restore();
}

function paintOrbSpecular(ctx: CanvasRenderingContext2D): void {
  ctx.save();
  ctx.translate(-ORB_R * 0.36, -ORB_R * 0.4);
  ctx.rotate(-0.5);
  ctx.scale(1, 0.58);
  ctx.fillStyle = radialPaint(ctx, 0, 38, [
    [0, css(P.orbSpecular!, 0.55)],
    [0.4, css(P.orbSpecular!, 0.28)],
    [1, css(P.orbSpecular!, 0)],
  ]);
  ctx.beginPath();
  ctx.arc(0, 0, 38, 0, Math.PI * 2);
  ctx.fill();
  ctx.restore();
}

function orbSprite(): Sprite | undefined {
  const size = orbSize();
  return sprite('orb', size, size, (ctx) => {
    ctx.translate(size / 2, size / 2);
    ctx.beginPath();
    ctx.arc(0, 0, ORB_R, 0, Math.PI * 2);
    ctx.clip();
    paintOrbBody(ctx, size);
    paintOrbRim(ctx);
    paintOrbSpecular(ctx);
  });
}

function satelliteSprite(): Sprite | undefined {
  return sprite('satellite', 192, 192, (ctx) => {
    ctx.translate(96, 96);
    ctx.fillStyle = radialPaint(ctx, 0, 84, [
      [0, css(P.satGlow!, 0.32)],
      [0.35, css(P.satGlowMid!, 0.11)],
      [0.7, css(P.satGlowEdge!, 0.03)],
      [1, css(P.satGlowEdge!, 0)],
    ]);
    ctx.fillRect(-96, -96, 192, 192);
    ctx.save();
    ctx.translate(-4, -5);
    ctx.fillStyle = radialPaint(ctx, 0, 19, [
      [0, P.satCore!],
      [0.3, P.satMid!],
      [0.68, P.satDeep!],
      [1, P.satEdge!],
    ]);
    ctx.beginPath();
    ctx.arc(0, 0, 15, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();
    ctx.save();
    ctx.beginPath();
    ctx.arc(0, 0, 15, 0, Math.PI * 2);
    ctx.clip();
    const rim = ctx.createLinearGradient(14, 0, -8, 0);
    rim.addColorStop(0, css(P.satRim!, 0.72));
    rim.addColorStop(0.45, css(P.satRimMid!, 0.24));
    rim.addColorStop(1, css(P.satRimMid!, 0));
    ctx.strokeStyle = rim;
    ctx.lineWidth = 3;
    ctx.beginPath();
    ctx.arc(0, 0, 13.5, 0, Math.PI * 2);
    ctx.stroke();
    ctx.restore();
  });
}

const FLOOR_W = 1040;
const FLOOR_H = 420;
const FLOOR_TOP = 476;

function floorSprite(): Sprite | undefined {
  return sprite('floor', FLOOR_W, FLOOR_H, (ctx) => {
    ctx.save();
    ctx.translate(520, 330);
    ctx.scale(1, 0.28);
    ctx.fillStyle = radialPaint(ctx, 0, 430, [
      [0, css(P.floorGlow!, 0.2)],
      [0.45, css(P.floorMid!, 0.07)],
      [1, css(P.floorEdge!, 0)],
    ]);
    ctx.fillRect(-520, -330, 1040, 660);
    ctx.restore();
    ctx.save();
    ctx.translate(520, 300);
    ctx.scale(1, 0.24);
    ctx.fillStyle = radialPaint(ctx, 0, 210, [
      [0, css(P.shadow!, 0.5)],
      [0.6, css(P.shadow!, 0.22)],
      [1, css(P.shadow!, 0)],
    ]);
    ctx.fillRect(-520, -300, 1040, 600);
    ctx.restore();
  });
}

function moteSprite(cool: boolean): Sprite | undefined {
  const key = cool ? 'mote-cool' : 'mote-warm';
  return sprite(key, 96, 96, (ctx) => {
    ctx.translate(48, 48);
    ctx.fillStyle = radialPaint(
      ctx,
      0,
      48,
      cool
        ? [
            [0, css(P.moteCool!, 0.3)],
            [0.35, css(P.moteCoolMid!, 0.09)],
            [1, css(P.moteCoolEdge!, 0)],
          ]
        : [
            [0, css(P.moteWarm!, 0.34)],
            [0.35, css(P.moteWarmMid!, 0.11)],
            [1, css(P.moteWarmEdge!, 0)],
          ],
    );
    ctx.fillRect(-48, -48, 96, 96);
  });
}

interface Mote {
  x: number;
  y: number;
  r: number;
  vx: number;
  vy: number;
  front: boolean;
  cool: boolean;
}

function makeMotes(): Mote[] {
  let state = 0x1f2e3d4c;
  const next = (): number => {
    state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
    return state / 4294967296;
  };
  return Array.from({ length: 12 }, (_, i) => {
    const front = i >= 8;
    return {
      x: next() * W,
      y: next() * H,
      r: (front ? 1.8 : 1) * (10 + next() * 26),
      vx: (next() - 0.5) * 18,
      vy: front ? 24 + next() * 26 : 5 + next() * 14,
      front,
      cool: next() > 0.55,
    };
  });
}

const MOTES = makeMotes();

const RING_BACK: readonly RingLayer[] = [
  { colour: P.ringBackA!, alpha: 0.05, width: 26 },
  { colour: P.ringBackB!, alpha: 0.09, width: 12 },
  { colour: P.ringBackC!, alpha: 0.42, width: 2.2 },
];
const RING_FRONT: readonly RingLayer[] = [
  { colour: P.ringFrontA!, alpha: 0.08, width: 28 },
  { colour: P.ringFrontB!, alpha: 0.15, width: 13 },
  { colour: P.ringFrontC!, alpha: 0.88, width: 2.6 },
];

function parallax(camera: Camera, factor: number): Camera {
  return {
    x: W / 2 + (camera.x - W / 2) * factor,
    y: H / 2 + (camera.y - H / 2) * factor,
    zoom: 1 + (camera.zoom - 1) * factor,
    rotation: camera.rotation * factor,
  };
}

function drawBackdrop(f: Frame): void {
  if (!blit(f, backdropSprite(), [0, 0])) {
    f.rect([0, 0, W, H], { fill: P.bgMid });
  }
}

function drawMotes(f: Frame, front: boolean): void {
  const spanX = W + 240;
  const spanY = H + 240;
  const t = f.time;
  for (const m of MOTES) {
    if (m.front !== front) {
      continue;
    }
    const shot = moteSprite(m.cool);
    if (shot === undefined) {
      continue;
    }
    const x = ((((m.x + t * m.vx + 120) % spanX) + spanX) % spanX) - 120;
    const y = ((((m.y - t * m.vy + 120) % spanY) + spanY) % spanY) - 120;
    f.image(shot.canvas, [x - m.r, y - m.r], {
      width: m.r * 2,
      height: m.r * 2,
    });
  }
}

function drawFloor(f: Frame): void {
  blit(f, floorSprite(), [ORB[0] - 520, FLOOR_TOP]);
}

function ringPoint(angle: number): Vec2 {
  const x = Math.cos(angle) * RING_RX;
  const y = Math.sin(angle) * RING_RY;
  const cos = Math.cos(RING_TILT);
  const sin = Math.sin(RING_TILT);
  return [ORB[0] + x * cos - y * sin, ORB[1] + x * sin + y * cos];
}

function ringPoints(from: number, to: number): Vec2[] {
  const steps = Math.max(3, Math.ceil((to - from) * 30));
  const points: Vec2[] = [];
  for (let i = 0; i <= steps; i++) {
    points.push(ringPoint(from + ((to - from) * i) / steps));
  }
  return points;
}

function strokeRing(f: Frame, points: Vec2[], layers: readonly RingLayer[], factor: number): void {
  for (const layer of layers) {
    f.polyline(points, { stroke: css(layer.colour, layer.alpha * factor), width: layer.width });
  }
}

function drawRingArc(f: Frame, arc: RingArc): void {
  const { from, to, layers } = arc;
  if (to - from <= 0.001) {
    return;
  }
  const taper = arc.taper === true ? Math.min(0.32, (to - from) * 0.5) : 0;
  const solidEnd = to - taper;
  if (solidEnd > from) {
    strokeRing(f, ringPoints(from, solidEnd), layers, 1);
  }
  for (let i = 0; i < 4 && taper > 0; i++) {
    const t0 = solidEnd + (taper * i) / 4;
    const t1 = solidEnd + (taper * (i + 1)) / 4;
    strokeRing(f, ringPoints(t0, t1), layers, 0.2 + 0.2 * i);
  }
}

function drawOrb(f: Frame): void {
  const progress = introProgress(f);
  const alpha = introAlpha(f);
  const rise = (1 - progress) * 26;
  const scale = 0.94 + 0.06 * progress;
  const halo = haloSprite();
  const size = haloSize();
  const orb = orbSprite();
  f.withAlpha(alpha, () => {
    blit(f, halo, [ORB[0] - size / 2, ORB[1] + rise - size / 2]);
    if (orb === undefined) {
      f.circle([ORB[0], ORB[1] + rise], ORB_R * scale, P.orbOrange);
      f.circle(
        [ORB[0] - ORB_R * 0.36 * scale, ORB[1] + rise - ORB_R * 0.4 * scale],
        40,
        P.orbLight,
      );
      return;
    }
    const shot = orb.width * scale;
    f.image(orb.canvas, [ORB[0] - shot / 2, ORB[1] + rise - shot / 2], {
      width: shot,
      height: shot,
    });
  });
}

function drawRingShadow(f: Frame, center: Vec2, radius: number, visible: boolean): void {
  if (!visible) {
    return;
  }
  const points = ringPoints(0, Math.PI).map(([x, y]): Vec2 => [x + 5, y + 9]);
  f.withClip({ circle: { center, radius } }, () => {
    f.polyline(points, { stroke: css(P.ringShadow!, 0.28), width: 14 });
    f.polyline(points, { stroke: css(P.ringShadow!, 0.5), width: 6 });
  });
}

function drawSatellite(f: Frame, angle: number): void {
  const alpha = f.tween('orbit', 0.8);
  if (alpha <= 0) {
    return;
  }
  const shot = satelliteSprite();
  const [x, y] = ringPoint(angle);
  f.withAlpha(alpha, () => {
    if (!blit(f, shot, [x - 96, y - 96])) {
      f.circle([x, y], 15, P.satMid);
    }
  });
}

function drawStage(f: Frame): void {
  drawFloor(f);
  const tip = Math.PI + f.tween('orbit', 1.5) * Math.PI * 2;
  const drawing = tip < Math.PI * 3 - 0.001;
  drawRingArc(f, {
    from: Math.PI,
    to: Math.min(Math.PI * 2, tip),
    layers: RING_BACK,
    taper: drawing,
  });
  const angle = ORBIT_START + f.tween('orbit', 5.4) * Math.PI * 2;
  const behind = Math.sin(angle) < 0;
  if (behind) {
    drawSatellite(f, angle);
  }
  drawOrb(f);
  const intro = introProgress(f);
  drawRingShadow(
    f,
    [ORB[0], ORB[1] + (1 - intro) * 26],
    ORB_R * (0.94 + 0.06 * intro),
    tip > Math.PI * 2 && intro > 0.05,
  );
  drawRingArc(f, {
    from: Math.PI * 2,
    to: Math.min(Math.PI * 3, tip),
    layers: RING_FRONT,
    taper: drawing,
  });
  if (!behind) {
    drawSatellite(f, angle);
  }
}

function drawType(f: Frame): void {
  const alpha = introAlpha(f);
  f.withAlpha(alpha, () => {
    f.components.titleBlock({ eyebrow: EYEBROW, title: TITLE, at: [134, 688] })(f);
    f.components.textLabel({
      text: SUBTITLE,
      at: [134, 952],
      style: { ...design.type.role.body, align: 'left', baseline: 'alphabetic' },
    })(f);
    f.components.creditLine({ text: CREDIT })(f);
  });
}

const END = cues.end(0.7);

export default video({
  design,
  name: 'hello',
  width: W,
  height: H,
  duration: END,
  markers: cues,
  holds: [['outro', END]],
  camera: [
    [0, { x: W / 2, y: H / 2, zoom: 1 }],
    ['outro', { x: 972, y: 534, zoom: 1.06 }, GLIDE],
  ],
  render: [
    (f) => f.clear(P.ink),
    (f) =>
      f.withCamera(parallax(f.camera, 0.45), () => {
        drawBackdrop(f);
        drawMotes(f, false);
      }),
    (f) => f.withCamera(f.camera, () => drawStage(f)),
    (f) => f.withCamera(parallax(f.camera, 1.75), () => drawMotes(f, true)),
    (f) => drawType(f),
  ],
});
