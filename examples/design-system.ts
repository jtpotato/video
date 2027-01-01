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
    },
    pin: { color: '#dc241f', ring: '#ffffff', ringWidth: 5, glow: false },
    track: { width: 12, casing: { color: '#ffffff', width: 18 } },
    path: { width: 6, casing: { color: '#ffffff', width: 12 }, underlay: 0.2 },
    marker: { pillHeight: 40 },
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
