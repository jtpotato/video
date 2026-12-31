/** @layout Demo: hello — minimal data-free house-look reference: a lit orb, orbit ring, and film grade */

import {
  type Camera,
  demoKit,
  demoTheme,
  type Easing,
  filmLook,
  type Frame,
  timeline,
  titleBlock,
  type Vec2,
  video,
} from '@video/renderer';

const W = 1920;
const H = 1080;
const ORB: Vec2 = [1198, 446];
const ORB_R = 214;
const RING_RX = 452;
const RING_RY = 128;
const RING_TILT = -0.16;
const ORBIT_START = Math.PI + 0.85;
const INK = '#07090d';

const cues = timeline({ intro: 0, orbit: 0.5, outro: 5.6 });

type Rgb = readonly [number, number, number];

interface ToneStop {
  at: number;
  rgb: Rgb;
  alpha: number;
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

function mixRgb(a: Rgb, b: Rgb, k: number): Rgb {
  return [a[0] + (b[0] - a[0]) * k, a[1] + (b[1] - a[1]) * k, a[2] + (b[2] - a[2]) * k];
}

function sampleTone(stops: readonly ToneStop[], t: number): ToneStop {
  if (t <= stops[0]!.at) {
    return stops[0]!;
  }
  for (let i = 1; i < stops.length; i++) {
    const hi = stops[i]!;
    if (t <= hi.at) {
      const lo = stops[i - 1]!;
      const k = (t - lo.at) / (hi.at - lo.at);
      return { at: t, rgb: mixRgb(lo.rgb, hi.rgb, k), alpha: lo.alpha + (hi.alpha - lo.alpha) * k };
    }
  }
  return stops[stops.length - 1]!;
}

function css(rgb: Rgb, alpha: number): string {
  const [r, g, b] = [Math.round(rgb[0]), Math.round(rgb[1]), Math.round(rgb[2])];
  return alpha >= 0.999 ? `rgb(${r},${g},${b})` : `rgba(${r},${g},${b},${alpha.toFixed(3)})`;
}

interface Shade {
  center: Vec2;
  radius: number;
  stops: readonly ToneStop[];
  steps: number;
}

function radialTone(f: Frame, shade: Shade): void {
  const { center, radius, stops, steps } = shade;
  for (let i = 0; i < steps; i++) {
    const t = 1 - i / steps;
    f.circle(center, radius * t, { fill: css(sampleTone(stops, t).rgb, 1) });
  }
}

function radialGlow(f: Frame, rgb: Rgb, shade: Shade): void {
  const { center, radius, stops, steps } = shade;
  let covered = 0;
  for (let i = steps; i >= 0; i--) {
    const t = i / steps;
    const target = sampleTone(stops, t).alpha;
    if (target <= covered + 0.002) {
      continue;
    }
    const alpha = 1 - (1 - target) / (1 - covered);
    f.circle(center, Math.max(0.02, radius * t), { fill: css(rgb, alpha) });
    covered = target;
  }
}

const BACKDROP_STOPS: readonly ToneStop[] = [
  { at: 0, rgb: [12, 19, 28], alpha: 1 },
  { at: 0.5, rgb: [10, 16, 24], alpha: 1 },
  { at: 1, rgb: [5, 7, 10], alpha: 1 },
];
const CYCLORAMA_STOPS: readonly ToneStop[] = [
  { at: 0, rgb: [52, 98, 124], alpha: 0.5 },
  { at: 0.5, rgb: [52, 98, 124], alpha: 0.23 },
  { at: 1, rgb: [52, 98, 124], alpha: 0 },
];
const POOL_STOPS: readonly ToneStop[] = [
  { at: 0, rgb: [255, 158, 72], alpha: 0.2 },
  { at: 0.45, rgb: [255, 130, 50], alpha: 0.07 },
  { at: 1, rgb: [255, 120, 44], alpha: 0 },
];
const SHADOW_STOPS: readonly ToneStop[] = [
  { at: 0, rgb: [0, 0, 0], alpha: 0.62 },
  { at: 0.6, rgb: [0, 0, 0], alpha: 0.28 },
  { at: 1, rgb: [0, 0, 0], alpha: 0 },
];
const HALO_STOPS: readonly ToneStop[] = [
  { at: 0, rgb: [255, 140, 56], alpha: 0.2 },
  { at: 0.4, rgb: [255, 130, 50], alpha: 0.08 },
  { at: 1, rgb: [255, 120, 44], alpha: 0 },
];
const ORB_BODY_STOPS: readonly ToneStop[] = [
  { at: 0, rgb: [255, 248, 236], alpha: 1 },
  { at: 0.1, rgb: [255, 228, 180], alpha: 1 },
  { at: 0.28, rgb: [255, 190, 98], alpha: 1 },
  { at: 0.5, rgb: [224, 124, 44], alpha: 1 },
  { at: 0.72, rgb: [138, 61, 26], alpha: 1 },
  { at: 0.9, rgb: [58, 26, 17], alpha: 1 },
  { at: 1, rgb: [23, 12, 11], alpha: 1 },
];
const BOUNCE_STOPS: readonly ToneStop[] = [
  { at: 0, rgb: [255, 138, 58], alpha: 0.34 },
  { at: 1, rgb: [255, 138, 58], alpha: 0 },
];
const SPEC_STOPS: readonly ToneStop[] = [
  { at: 0, rgb: [255, 252, 244], alpha: 0.96 },
  { at: 0.45, rgb: [255, 246, 226], alpha: 0.4 },
  { at: 1, rgb: [255, 246, 226], alpha: 0 },
];
const SAT_HALO_STOPS: readonly ToneStop[] = [
  { at: 0, rgb: [255, 196, 120], alpha: 0.5 },
  { at: 0.4, rgb: [255, 160, 70], alpha: 0.16 },
  { at: 1, rgb: [255, 150, 60], alpha: 0 },
];
const SAT_BODY_STOPS: readonly ToneStop[] = [
  { at: 0, rgb: [255, 250, 240], alpha: 1 },
  { at: 0.3, rgb: [255, 213, 133], alpha: 1 },
  { at: 0.7, rgb: [221, 124, 44], alpha: 1 },
  { at: 1, rgb: [92, 38, 15], alpha: 1 },
];
const MOTE_WARM_STOPS: readonly ToneStop[] = [
  { at: 0, rgb: [255, 206, 150], alpha: 0.5 },
  { at: 0.35, rgb: [255, 180, 110], alpha: 0.18 },
  { at: 1, rgb: [255, 160, 90], alpha: 0 },
];
const MOTE_COOL_STOPS: readonly ToneStop[] = [
  { at: 0, rgb: [170, 220, 250], alpha: 0.42 },
  { at: 0.35, rgb: [120, 180, 220], alpha: 0.15 },
  { at: 1, rgb: [100, 160, 210], alpha: 0 },
];
const RING_GLOW = { stroke: 'rgba(255,196,120,0.16)', width: 10 };
const RING_CORE = { stroke: 'rgba(255,220,172,0.75)', width: 2.4 };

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
  return Array.from({ length: 26 }, (_, i) => {
    const front = i >= 18;
    return {
      x: next() * W,
      y: next() * H,
      r: (front ? 2.2 : 1) * (14 + next() * 34),
      vx: (next() - 0.5) * 18,
      vy: front ? 24 + next() * 26 : 5 + next() * 14,
      front,
      cool: next() > 0.55,
    };
  });
}

const MOTES = makeMotes();

function parallax(camera: Camera, factor: number): Camera {
  return {
    x: W / 2 + (camera.x - W / 2) * factor,
    y: H / 2 + (camera.y - H / 2) * factor,
    zoom: 1 + (camera.zoom - 1) * factor,
    rotation: camera.rotation * factor,
  };
}

function drawBackdrop(f: Frame): void {
  const bands = 40;
  for (let i = 0; i < bands; i++) {
    const tone = sampleTone(BACKDROP_STOPS, i / (bands - 1));
    f.rect([0, (H * i) / bands, W, H / bands + 1], { fill: css(tone.rgb, 1) });
  }
  radialGlow(f, [52, 98, 124], {
    center: [ORB[0], ORB[1] - 30],
    radius: 900,
    stops: CYCLORAMA_STOPS,
    steps: 44,
  });
}

function drawMotes(f: Frame, front: boolean): void {
  const spanX = W + 240;
  const spanY = H + 240;
  const t = f.time;
  for (const m of MOTES) {
    if (m.front !== front) {
      continue;
    }
    const x = ((((m.x + t * m.vx + 120) % spanX) + spanX) % spanX) - 120;
    const y = ((((m.y - t * m.vy + 120) % spanY) + spanY) % spanY) - 120;
    const stops = m.cool ? MOTE_COOL_STOPS : MOTE_WARM_STOPS;
    const rgb: Rgb = m.cool ? [170, 220, 250] : [255, 196, 140];
    f.withTransform({ translate: [x, y], scale: m.r }, () => {
      radialGlow(f, rgb, { center: [0, 0], radius: 1, stops, steps: 8 });
    });
  }
}

function drawFloor(f: Frame): void {
  f.withTransform({ translate: [ORB[0], 776], scale: [1, 0.24] }, () => {
    radialGlow(f, [0, 0, 0], { center: [0, 0], radius: 210, stops: SHADOW_STOPS, steps: 16 });
  });
  f.withTransform({ translate: [ORB[0], 806], scale: [1, 0.28] }, () => {
    radialGlow(f, [255, 150, 64], { center: [0, 0], radius: 430, stops: POOL_STOPS, steps: 20 });
  });
}

function ringPoint(angle: number): Vec2 {
  const x = Math.cos(angle) * RING_RX;
  const y = Math.sin(angle) * RING_RY;
  const cos = Math.cos(RING_TILT);
  const sin = Math.sin(RING_TILT);
  return [ORB[0] + x * cos - y * sin, ORB[1] + x * sin + y * cos];
}

function drawRingSpan(f: Frame, from: number, to: number): void {
  if (to - from <= 0.001) {
    return;
  }
  const steps = Math.max(3, Math.ceil((to - from) * 26));
  const points: Vec2[] = [];
  for (let i = 0; i <= steps; i++) {
    points.push(ringPoint(from + ((to - from) * i) / steps));
  }
  f.polyline(points, RING_GLOW);
  f.polyline(points, RING_CORE);
}

function drawRim(f: Frame): void {
  const segments = 28;
  const span = 1.35;
  const radius = ORB_R - 8;
  for (let i = 0; i < segments; i++) {
    const a0 = -span + (span * 2 * i) / segments;
    const a1 = -span + (span * 2 * (i + 1)) / segments;
    const falloff = Math.cos(((a0 + a1) / 2 / span) * (Math.PI / 2)) ** 2;
    const p0: Vec2 = [Math.cos(a0) * radius, Math.sin(a0) * radius];
    const p1: Vec2 = [Math.cos(a1) * radius, Math.sin(a1) * radius];
    f.line(p0, p1, { stroke: `rgba(120,206,248,${(0.16 * falloff).toFixed(3)})`, width: 30 });
    f.line(p0, p1, { stroke: `rgba(170,232,255,${(0.34 * falloff).toFixed(3)})`, width: 14 });
    f.line(p0, p1, { stroke: `rgba(216,246,255,${(0.72 * falloff).toFixed(3)})`, width: 5 });
  }
}

function drawOrbSurface(f: Frame): void {
  radialTone(f, {
    center: [-ORB_R * 0.34, -ORB_R * 0.38],
    radius: ORB_R * 1.42,
    stops: ORB_BODY_STOPS,
    steps: 72,
  });
  radialGlow(f, [255, 138, 58], {
    center: [ORB_R * 0.02, ORB_R * 0.62],
    radius: ORB_R * 0.58,
    stops: BOUNCE_STOPS,
    steps: 16,
  });
  drawRim(f);
  f.withTransform(
    { translate: [-ORB_R * 0.36, -ORB_R * 0.4], rotate: -0.5, scale: [1, 0.58] },
    () =>
      radialGlow(f, [255, 252, 244], { center: [0, 0], radius: 38, stops: SPEC_STOPS, steps: 16 }),
  );
}

function drawOrb(f: Frame): void {
  const alpha = f.tween('intro', 0.9);
  if (alpha <= 0) {
    return;
  }
  const rise = (1 - alpha) * 26;
  f.withTransform({ translate: [ORB[0], ORB[1] + rise], scale: 0.94 + 0.06 * alpha, alpha }, () => {
    radialGlow(f, [255, 140, 56], {
      center: [0, 0],
      radius: ORB_R * 2.7,
      stops: HALO_STOPS,
      steps: 24,
    });
    f.withClip({ circle: { center: [0, 0], radius: ORB_R } }, () => drawOrbSurface(f));
  });
}

function drawSatellite(f: Frame, angle: number): void {
  const alpha = f.tween('orbit', 0.8);
  if (alpha <= 0) {
    return;
  }
  f.withTransform({ translate: ringPoint(angle), alpha }, () => {
    radialGlow(f, [255, 170, 86], { center: [0, 0], radius: 96, stops: SAT_HALO_STOPS, steps: 14 });
    radialTone(f, { center: [-5, -6], radius: 24, stops: SAT_BODY_STOPS, steps: 24 });
  });
}

function drawStage(f: Frame): void {
  drawFloor(f);
  const tip = Math.PI + f.tween('orbit', 1.5) * Math.PI * 2;
  drawRingSpan(f, Math.PI, Math.min(Math.PI * 2, tip));
  const angle = ORBIT_START + f.tween('orbit', 5.4) * Math.PI * 2;
  const behind = Math.sin(angle) < 0;
  if (behind) {
    drawSatellite(f, angle);
  }
  drawOrb(f);
  drawRingSpan(f, Math.PI * 2, Math.min(Math.PI * 3, tip));
  if (!behind) {
    drawSatellite(f, angle);
  }
}

function drawType(f: Frame): void {
  const alpha = f.tween('intro', 0.9);
  if (alpha <= 0) {
    return;
  }
  titleBlock(f, 'Hello from @video/renderer', 'A Canvas2D renderer for data-driven film', {
    x: 134,
    y: 884,
    titleSize: 112,
    subtitleSize: 40,
    align: 'left',
    subtitleColor: 'rgba(245,240,230,0.82)',
    alpha,
  });
  f.text('CANVAS2D · KODAK 5219', W - 134, 92, {
    font: demoKit.fonts.mono,
    size: 24,
    color: 'rgba(245,240,230,0.72)',
    align: 'right',
    letterSpacing: 2.2,
    alpha,
  });
}

export default video({
  name: 'hello',
  width: W,
  height: H,
  duration: cues.end(0.7),
  markers: cues,
  theme: demoTheme({ background: INK }),
  look: filmLook(),
  camera: [
    [0, { x: W / 2, y: H / 2, zoom: 1 }],
    ['outro', { x: 972, y: 534, zoom: 1.06 }, GLIDE],
  ],
  render: [
    (f) => f.clear(INK),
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
