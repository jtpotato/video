/** @layout Example: a project design system deriving theme, map, label, station, and film look */

import {
  cubicBezier,
  defineDesignSystem,
  easeOutCubic,
  type Frame,
  timeline,
  video,
} from '@video/renderer';

export const title = 'Design systems';
export const summary =
  'defineDesignSystem bundles colour roles, map, type, components, motion, and grade; designKit derives the theme and film look.';

const design = defineDesignSystem({
  name: 'example-wayfinding',
  colour: {
    primitive: { canvas: '#f4f5f2', ink: '#10151c', red: '#dc241f', green: '#009530' },
    role: {
      canvas: '#f4f5f2',
      ink: '#10151c',
      muted: '#5a626d',
      accent: '#dc241f',
      emphasis: '#f7c948',
      context: '#5a626d',
      alert: '#f7c948',
      route: '#009530',
      highlight: '#dc241f',
      line: { nsl: '#dc241f', ewl: '#009530' },
      land: '#f4f5f2',
      water: '#d9e8ea',
      border: '#c8ccc6',
      grid: '#dfe3de',
      plate: '#ffffff',
      plateBorder: 'rgba(16, 21, 28, 0.12)',
      plateTint: '#ffffff',
      plateEdge: 'rgba(16, 21, 28, 0.16)',
      plateShadow: 'rgba(16, 21, 28, 0.16)',
      onLine: '#ffffff',
      credit: '#3a424e',
    },
  },
  map: {
    variant: 'light',
    flavour: 'wayfinding',
    styles: { building: { fill: '#e3e6e1' }, road_major: { stroke: '#ffffff', lineWidth: 5 } },
  },
  type: {
    family: { text: '"Noto Sans", sans-serif', mono: '"Noto Sans Mono", monospace' },
    role: {
      display: { fontSize: 56, weight: 800, color: '#10151c' },
      h1: { fontSize: 84, weight: 800, color: '#10151c' },
      h2: { fontSize: 38, weight: 700, color: '#10151c' },
      h3: { fontSize: 30, weight: 700, color: '#10151c' },
      body: { fontSize: 36, weight: 500, color: '#5a626d' },
      caption: { fontSize: 24, weight: 500, color: '#5a626d' },
      eyebrow: {
        fontSize: 22,
        weight: 700,
        fontFamily: '"Noto Sans Mono", monospace',
        color: '#5a626d',
      },
      code: {
        fontSize: 24,
        weight: 700,
        fontFamily: '"Noto Sans Mono", monospace',
        color: '#10151c',
      },
      credit: { fontSize: 24, weight: 500, color: '#3a424e' },
      label: { fontSize: 34, weight: 600, color: '#10151c' },
    },
  },
  scale: {
    space: { 1: 4, 2: 8, 3: 12, 4: 16, 6: 24, 8: 32, 12: 48 },
    radius: { sm: 8, md: 14, lg: 22, full: 9999 },
  },
  space: { base: 8, margin: 48, gutter: 16, platePadding: [22, 14], ruleHeight: 2 },
  components: {
    label: {
      primaryStyle: { fontSize: 38, weight: 700, color: '#10151c' },
      secondaryStyle: { fontSize: 24, weight: 500, color: '#5a626d' },
      paddingX: 22,
      paddingY: 14,
      gap: 4,
      plate: {
        radius: 16,
        blur: 16,
        tint: '#ffffff',
        tintAlpha: 0.72,
        border: 'rgba(16, 21, 28, 0.12)',
      },
    },
    plate: { radius: 16, blur: 16, tint: '#ffffff', tintAlpha: 0.72 },
    station: { radius: 14, color: '#dc241f', fill: '#ffffff', dotColor: '#10151c', ringWidth: 4 },
    code: {
      fill: '#ffffff',
      stroke: '#c8ccc6',
      lineWidth: 1.5,
      color: '#10151c',
      fontSize: 24,
      fontWeight: 700,
      fontFamily: '"Noto Sans Mono", monospace',
      paddingX: 13,
      minWidth: 56,
      heightRatio: 1.7,
      radius: 9,
    },
    pin: { color: '#dc241f', ring: '#ffffff', ringWidth: 5, glow: false },
    track: { width: 12, casing: { color: '#ffffff', width: 18 } },
    path: { width: 6, casing: { color: '#ffffff', width: 12 }, underlay: 0.2 },
    marker: { radius: 24 },
    pillStrip: {
      plate: { blur: 0, tintAlpha: 1, borderWidth: 1, shadowBlur: 18, shadowOffsetY: 6 },
      sheetScale: 1.3,
      fontSize: 20,
      fontWeight: 700,
      fontFamily: '"Noto Sans Mono", monospace',
      paddingX: 18,
      gap: 10,
      cardPadding: 12,
      pillHeight: 44,
      pillRadius: 22,
    },
    callout: {
      paddingX: 14,
      paddingY: 10,
      pinClearance: 40,
      chipGap: 10,
      chip: { fontSize: 18, fontWeight: 700, paddingX: 9, heightRatio: 1.6, radius: 14 },
      plate: { shadowBlur: 14, shadowOffsetY: 4 },
    },
    legendCard: {
      minWidth: 360,
      rowHeight: 46,
      padding: 24,
      swatchRadius: 9,
      swatchGap: 30,
      titleFactor: 1.6,
      valueGap: 2,
      dimAlpha: 0.5,
    },
    tick: { width: 64, height: 6, ruleWidth: 260, ruleGap: 18, labelGap: 30, ruleAlpha: 0.22 },
    titleBlock: { eyebrowGap: 32, eyebrowLeading: 1.9 },
    surveyGrid: { step: 120, alpha: 0.35, lineWidth: 1 },
    pulseRing: {
      radius: 26,
      period: 1,
      life: 0.9,
      rings: 2,
      maxScale: 2.2,
      lineWidth: 3,
      startAlpha: 0.7,
    },
    stamp: {
      fontSize: 72,
      fontWeight: 900,
      fontFamily: '"Noto Sans", sans-serif',
      letterSpacing: 2,
      paddingX: 34,
      paddingY: 20,
      borderWidth: 6,
      innerGap: 8,
      radius: 6,
      burstCount: 16,
      burstLength: 64,
      burstWidth: 5,
      slam: 0.14,
      exit: 0.12,
      overshoot: 1.35,
      tilt: -0.07,
      sublabelFontSize: 22,
      sublabelFontWeight: 800,
      sublabelPaddingX: 14,
      sublabelHeightRatio: 1.6,
      sublabelRadius: 4,
      sublabelGap: 14,
      shakePixels: 10,
      shakeDecay: 0.18,
    },
    scoreboard: {
      minWidth: 340,
      rowHeight: 52,
      padding: 22,
      swatchRadius: 9,
      swatchGap: 26,
      valueGap: 28,
      barHeight: 6,
      barGap: 8,
      titleFactor: 1.7,
      slide: 0.25,
      roll: 0.35,
      slideOffset: 48,
      darkAlpha: 0.86,
      trackAlpha: 0.25,
    },
    cardReveal: {
      width: 380,
      height: 500,
      padding: 18,
      innerRadius: 14,
      borderWidth: 4,
      artworkHeight: 240,
      titleFactor: 1.5,
      bodyLineHeight: 1.45,
      bodyGap: 12,
      scrimAlpha: 0.35,
      enter: 0.35,
      exit: 0.15,
      rotate: 0.05,
      envelopeDrop: 28,
    },
    scribble: { lineWidth: 6, amplitude: 5, segments: 18, overshoot: 1.04 },
    ktx: {
      path: { width: 8, casing: { color: '#ffffff', width: 14 } },
    },
    flight: { path: { width: 6, casing: { color: '#ffffff', width: 12 } } },
    geology: {
      highlight: { dim: 0.5, stroke: '#ffffff', lineWidth: 4 },
      fallbackColor: '#c2b8a4',
    },
    credit: { margin: 22 },
  },
  motion: {
    ease: {
      camera: cubicBezier(0.3, 0, 0.2, 1),
      enter: easeOutCubic,
      exit: easeOutCubic,
      reveal: easeOutCubic,
    },
    duration: { fade: 0.35, reveal: 0.4, arrival: 5, camera: 5 },
    camera: {
      lens: { focal: 90, sensorHeight: 24, stop: 4 },
      tilt: 0.25,
      move: 'lens',
      ease: easeOutCubic,
    },
  },
  grade: {
    look: { grain: 0.012, halationIntensity: 0.014, printWarmth: 0.05 },
    lens: { focal: 90, sensorHeight: 24, stop: 4 },
  },
  chart: {
    categorical: ['#dc241f', '#009530', '#734538'],
    sequential: ['#dfe3de', '#009530'],
    diverging: ['#dc241f', '#009530'],
    context: '#c8ccc6',
    emphasis: '#dc241f',
  },
  signature: [{ name: 'line pill', description: 'rounded colour pill naming a transit line' }],
});

const cues = timeline({ intro: 0, outro: 2.4 });

function drawSwatches(f: Frame): void {
  const lines = Object.entries(design.colour.role.line);
  lines.forEach(([name, colour], index) => {
    const x = 120 + index * 320;
    f.roundedRect([x, 360, 240, 56], 28, { fill: colour });
    f.text(name.toUpperCase(), x + 120, 400, {
      size: 24,
      align: 'center',
      color: '#ffffff',
      weight: 700,
    });
  });
}

export default video({
  name: 'design-system',
  width: 960,
  height: 540,
  markers: cues,
  duration: cues.end(0.8),
  design,
  render: [
    (f) => {
      f.clear();
      f.text('Design systems', 120, 160, design.type.role.h1);
      f.text('one token bundle derives theme, labels, stations and grade', 120, 240, {
        size: 28,
        color: design.colour.role.muted,
      });
      drawSwatches(f);
    },
  ],
});
