/** @layout Singapore design system: LTA wayfinding on tropical modern cool white with line-colour tracks */

import {
  concentricRadius,
  cubicBezier,
  defineDesignSystem,
  easeInCubic,
  easeOutBack,
  easeOutCubic,
} from '@video/renderer';

const CANVAS = '#f4f5f2';
const INK = '#10151c';
const MUTED = '#5a626d';
const WATER = '#d9e8ea';
const BORDER = '#c8ccc6';
const GRID = '#dfe3de';
const NSL = '#dc241f';
const EWL = '#009530';
const TEL = '#734538';
const BUS = '#d98a2b';
const DTL = '#0055a5';
const CCL = '#f99d1c';
const NEL = '#7c1a8c';
const EXIT = '#f7c948';
const CODE_INK = '#3c444f';
const SANS = '"Noto Sans", sans-serif';
const MONO = '"Noto Sans Mono", monospace';
const LABEL_INNER_RADIUS = 8;
const LABEL_PAD_Y = 14;
const PLATE_INNER_RADIUS = 8;
const PLATE_PAD = 8;

export const design = defineDesignSystem({
  name: 'singapore-lta-wayfinding',
  colour: {
    primitive: {
      canvas: CANVAS,
      ink: INK,
      muted: MUTED,
      water: WATER,
      border: BORDER,
      grid: GRID,
      plate: '#ffffff',
      nslRed: NSL,
      ewlGreen: EWL,
      telBrown: TEL,
      busAmber: BUS,
      dtlBlue: DTL,
      cclOrange: CCL,
      nelPurple: NEL,
      exitYellow: EXIT,
      park: '#cfe0c6',
      building: '#e3e6e1',
      road: '#ffffff',
      credit: '#3a424e',
      codeInk: CODE_INK,
    },
    role: {
      canvas: CANVAS,
      ink: INK,
      muted: MUTED,
      accent: NSL,
      emphasis: EXIT,
      context: MUTED,
      alert: EXIT,
      route: BUS,
      highlight: NSL,
      line: { nsl: NSL, ewl: EWL, tel: TEL, bus: BUS, dtl: DTL, ccl: CCL, nel: NEL },
      land: CANVAS,
      water: WATER,
      border: BORDER,
      grid: GRID,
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
    styles: {
      ocean: { fill: WATER },
      green: { fill: '#cfe0c6' },
      water: { fill: WATER, stroke: BORDER },
      building: { fill: '#e3e6e1' },
      road_path: { stroke: '#d7dbd5' },
      road_major: { stroke: '#ffffff', lineWidth: 5.5, alpha: 1 },
      road_minor: { stroke: '#ffffff', lineWidth: 2.6, alpha: 1 },
      rail: { stroke: '#9aa19b' },
    },
  },
  type: {
    family: { text: SANS, mono: MONO },
    role: {
      display: { fontSize: 68, weight: 800, fontFamily: SANS, color: INK, letterSpacing: -0.5 },
      h1: { fontSize: 84, weight: 800, fontFamily: SANS, color: INK, letterSpacing: -1 },
      h2: { fontSize: 38, weight: 700, fontFamily: SANS, color: INK },
      h3: { fontSize: 30, weight: 700, fontFamily: SANS, color: INK },
      body: { fontSize: 26, weight: 500, fontFamily: SANS, color: MUTED },
      caption: {
        fontSize: 24,
        weight: 500,
        fontFamily: MONO,
        color: MUTED,
        letterSpacing: 1.2,
      },
      eyebrow: { fontSize: 22, weight: 700, fontFamily: MONO, color: MUTED, letterSpacing: 3 },
      code: { fontSize: 24, weight: 700, fontFamily: MONO, color: INK },
      credit: { fontSize: 24, weight: 500, fontFamily: SANS, color: '#3a424e' },
      label: { fontSize: 34, weight: 600, fontFamily: SANS, color: INK },
    },
  },
  scale: {
    space: { 1: 4, 2: 8, 3: 12, 4: 16, 6: 24, 8: 32, 12: 48 },
    radius: { sm: 8, md: 14, lg: 22, full: 9999 },
  },
  space: { base: 8, margin: 48, gutter: 16, platePadding: [22, 14], ruleHeight: 2 },
  components: {
    label: {
      primaryStyle: { fontSize: 38, weight: 700, fontFamily: SANS, color: INK },
      secondaryStyle: {
        fontSize: 24,
        weight: 500,
        fontFamily: MONO,
        color: MUTED,
        letterSpacing: 1.2,
      },
      paddingX: 22,
      paddingY: LABEL_PAD_Y,
      gap: 4,
      plate: {
        radius: concentricRadius(LABEL_INNER_RADIUS, LABEL_PAD_Y),
        blur: 16,
        tint: '#ffffff',
        tintAlpha: 0.72,
        border: 'rgba(16, 21, 28, 0.12)',
        borderWidth: 1,
        shadowColor: 'rgba(16, 21, 28, 0.16)',
        shadowBlur: 18,
        shadowOffsetY: 6,
      },
    },
    plate: {
      radius: concentricRadius(PLATE_INNER_RADIUS, PLATE_PAD),
      blur: 16,
      tint: '#ffffff',
      tintAlpha: 0.72,
      border: 'rgba(16, 21, 28, 0.12)',
      borderWidth: 1,
      shadowColor: 'rgba(16, 21, 28, 0.16)',
      shadowBlur: 18,
      shadowOffsetY: 6,
    },
    station: { radius: 14, color: NSL, fill: '#ffffff', dotColor: INK, ringWidth: 4 },
    code: {
      color: '#ffffff',
      fontSize: 18,
      fontWeight: 700,
      fontFamily: MONO,
      paddingX: 9,
      minWidth: 0,
      heightRatio: 28 / 18,
      radius: 14,
      lineWidth: 1.5,
    },
    pin: {
      color: NSL,
      ring: '#ffffff',
      ringWidth: 5,
      glow: false,
      shadow: { color: 'rgba(16, 21, 28, 0.18)', blur: 14, offsetY: 4 },
    },
    stopLabel: {
      primaryStyle: { fontSize: 28, weight: 700, fontFamily: SANS, color: INK },
      secondaryStyle: {
        fontSize: 20,
        weight: 500,
        fontFamily: MONO,
        color: MUTED,
        letterSpacing: 1.2,
      },
      paddingX: 16,
      paddingY: 9,
      gap: 2,
      plate: {
        radius: concentricRadius(LABEL_INNER_RADIUS, 9),
        blur: 16,
        tint: '#ffffff',
        tintAlpha: 0.72,
        border: 'rgba(16, 21, 28, 0.12)',
        borderWidth: 1,
        shadowColor: 'rgba(16, 21, 28, 0.16)',
        shadowBlur: 18,
        shadowOffsetY: 6,
      },
    },
    track: { width: 12, casing: { color: '#ffffff', width: 18 } },
    route: { width: 12, casing: { color: '#ffffff', width: 18 }, underlay: 0.28 },
    path: { width: 7, casing: { color: '#ffffff', width: 13 }, underlay: 0.2 },
    marker: { radius: 24, exitYellow: EXIT },
    pillStrip: {
      plate: { blur: 0, tintAlpha: 1, borderWidth: 1, shadowBlur: 18, shadowOffsetY: 6 },
      sheetScale: 1.3,
      fontSize: 20,
      fontWeight: 700,
      fontFamily: MONO,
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
      chip: { fontSize: 18, fontWeight: 700, paddingX: 9, heightRatio: 28 / 18, radius: 14 },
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
      enter: easeOutBack,
      exit: easeInCubic,
      reveal: easeOutCubic,
    },
    duration: { fade: 0.35, reveal: 0.4, arrival: 5, camera: 5 },
    camera: {
      lens: { focal: 90, sensorHeight: 24, stop: 4 },
      tilt: 0.25,
      move: 'lens',
      ease: cubicBezier(0.3, 0, 0.2, 1),
    },
  },
  grade: {
    look: {
      bloomThreshold: 1.15,
      bloomIntensity: 0.01,
      halationThreshold: 1.1,
      halationIntensity: 0.014,
      halationSpread: 0.22,
      diffusion: 0.012,
      vignette: 0.08,
      grain: 0.012,
      toeLift: 0.008,
      printWarmth: 0.05,
      toeWarmth: 0.08,
      logContrast: 1.06,
      shutterAngle: 180,
    },
    lens: { focal: 90, sensorHeight: 24, stop: 4 },
  },
  chart: {
    categorical: [NSL, EWL, TEL, DTL, CCL, NEL],
    sequential: [GRID, '#8ec6c8', WATER],
    diverging: [NSL, EWL],
    context: BORDER,
    emphasis: NSL,
  },
  signature: [
    { name: 'line-colour pill strip', description: 'rounded pills naming each line in the scene' },
    { name: 'mono code chips', description: 'station codes such as NS25 and TE18 in mono badges' },
    { name: 'frosted legend card', description: 'translucent white map-key card' },
    {
      name: 'clean white roads',
      description: 'white road ribbons with hairline edges on cool ground',
    },
    {
      name: 'exit-yellow attention token',
      description: 'wayfinding yellow reserved for attention and exits',
    },
  ],
});
