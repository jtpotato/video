/** @layout Hello design system: ink ground, amber orb, paper serif type, Kodak film grade */

import { defineDesignSystem, printDesign } from '@video/renderer';

const INK = '#07090d';
const BG_TOP = '#0c131c';
const BG_MID = '#0a1018';
const BG_BOTTOM = '#05070a';
const PAPER = '#f5f0e6';
const MUTED = '#8e9199';
const ACCENT = '#ffb703';
const GLOW = '#34627c';
const ORB_CORE = '#f7e7c9';
const ORB_LIGHT = '#f7e0b4';
const ORB_GOLD = '#ffbe62';
const ORB_ORANGE = '#e07c2c';
const ORB_EMBER = '#8a3d1a';
const ORB_SHADOW = '#3a1a11';
const ORB_DEEP = '#170c0b';
const ORB_HOT = '#ff8a3a';
const ORB_SPECULAR = '#faf0dc';
const RIM_OUTER = '#78cef8';
const RIM_MID = '#96deff';
const RIM_INNER = '#beedff';
const RIM_HOT = '#dcf6ff';
const HALO = '#ff8c38';
const HALO_MID = '#ff8232';
const HALO_EDGE = '#ff782c';
const FLOOR_GLOW = '#ff9e48';
const FLOOR_MID = '#ff8232';
const FLOOR_EDGE = '#ff782c';
const SHADOW = '#000000';
const MOTE_COOL = '#aadcfa';
const MOTE_COOL_MID = '#78b4dc';
const MOTE_COOL_EDGE = '#64a0d2';
const MOTE_WARM = '#ffce96';
const MOTE_WARM_MID = '#ffb46e';
const MOTE_WARM_EDGE = '#ffa05a';
const SAT_GLOW = '#ffba6e';
const SAT_GLOW_MID = '#ffa04c';
const SAT_GLOW_EDGE = '#ff963c';
const SAT_CORE = '#fff3dc';
const SAT_MID = '#ffd085';
const SAT_DEEP = '#d8742a';
const SAT_EDGE = '#4a1e0c';
const SAT_RIM = '#c4f0ff';
const SAT_RIM_MID = '#96dcff';
const RING_BACK_A = '#ffbe78';
const RING_BACK_B = '#ffc884';
const RING_BACK_C = '#d4b082';
const RING_FRONT_A = '#ffc47c';
const RING_FRONT_B = '#ffd090';
const RING_FRONT_C = '#ffe2b4';
const RING_SHADOW = '#0c0604';

export const design = defineDesignSystem({
  name: 'hello',
  colour: {
    primitive: {
      ink: INK,
      bgTop: BG_TOP,
      bgMid: BG_MID,
      bgBottom: BG_BOTTOM,
      paper: PAPER,
      muted: MUTED,
      accent: ACCENT,
      glow: GLOW,
      orbCore: ORB_CORE,
      orbLight: ORB_LIGHT,
      orbGold: ORB_GOLD,
      orbOrange: ORB_ORANGE,
      orbEmber: ORB_EMBER,
      orbShadow: ORB_SHADOW,
      orbDeep: ORB_DEEP,
      orbHot: ORB_HOT,
      orbSpecular: ORB_SPECULAR,
      rimOuter: RIM_OUTER,
      rimMid: RIM_MID,
      rimInner: RIM_INNER,
      rimHot: RIM_HOT,
      halo: HALO,
      haloMid: HALO_MID,
      haloEdge: HALO_EDGE,
      floorGlow: FLOOR_GLOW,
      floorMid: FLOOR_MID,
      floorEdge: FLOOR_EDGE,
      shadow: SHADOW,
      moteCool: MOTE_COOL,
      moteCoolMid: MOTE_COOL_MID,
      moteCoolEdge: MOTE_COOL_EDGE,
      moteWarm: MOTE_WARM,
      moteWarmMid: MOTE_WARM_MID,
      moteWarmEdge: MOTE_WARM_EDGE,
      satGlow: SAT_GLOW,
      satGlowMid: SAT_GLOW_MID,
      satGlowEdge: SAT_GLOW_EDGE,
      satCore: SAT_CORE,
      satMid: SAT_MID,
      satDeep: SAT_DEEP,
      satEdge: SAT_EDGE,
      satRim: SAT_RIM,
      satRimMid: SAT_RIM_MID,
      ringBackA: RING_BACK_A,
      ringBackB: RING_BACK_B,
      ringBackC: RING_BACK_C,
      ringFrontA: RING_FRONT_A,
      ringFrontB: RING_FRONT_B,
      ringFrontC: RING_FRONT_C,
      ringShadow: RING_SHADOW,
    },
    role: {
      canvas: INK,
      ink: PAPER,
      muted: MUTED,
      accent: ACCENT,
      emphasis: ORB_GOLD,
      context: MUTED,
      alert: ORB_HOT,
      route: ACCENT,
      highlight: ORB_GOLD,
      line: { accent: ACCENT, warm: ORB_ORANGE, cool: RIM_OUTER },
      land: BG_MID,
      water: BG_TOP,
      border: 'rgba(245, 240, 230, 0.16)',
      grid: 'rgba(245, 240, 230, 0.08)',
      plate: BG_TOP,
      plateBorder: 'rgba(245, 240, 230, 0.16)',
      plateTint: BG_TOP,
      plateEdge: 'rgba(245, 240, 230, 0.18)',
      plateShadow: 'rgba(0, 0, 0, 0.4)',
      onLine: INK,
      credit: MUTED,
    },
  },
  map: { variant: 'dark', flavour: 'night', styles: {} },
  type: {
    family: {
      display: '"Instrument Serif", "Noto Sans", serif',
      text: '"Noto Sans", "Noto Sans KR", sans-serif',
      mono: '"Noto Sans Mono", monospace',
    },
    role: {
      display: {
        fontSize: 112,
        weight: 400,
        fontFamily: '"Instrument Serif", "Noto Sans", serif',
        color: PAPER,
        letterSpacing: -1,
      },
      h1: {
        fontSize: 84,
        weight: 400,
        fontFamily: '"Instrument Serif", "Noto Sans", serif',
        color: PAPER,
      },
      h2: {
        fontSize: 48,
        weight: 400,
        fontFamily: '"Instrument Serif", "Noto Sans", serif',
        color: PAPER,
      },
      h3: {
        fontSize: 32,
        weight: 600,
        fontFamily: '"Noto Sans", "Noto Sans KR", sans-serif',
        color: PAPER,
      },
      body: {
        fontSize: 36,
        weight: 400,
        fontFamily: '"Noto Sans", "Noto Sans KR", sans-serif',
        color: 'rgba(245, 240, 230, 0.82)',
      },
      caption: {
        fontSize: 22,
        weight: 500,
        fontFamily: '"Noto Sans Mono", monospace',
        color: MUTED,
        letterSpacing: 2.6,
      },
      eyebrow: {
        fontSize: 24,
        weight: 500,
        fontFamily: '"Noto Sans Mono", monospace',
        color: PAPER,
        letterSpacing: 3.2,
      },
      code: {
        fontSize: 22,
        weight: 500,
        fontFamily: '"Noto Sans Mono", monospace',
        color: PAPER,
      },
      credit: {
        fontSize: 22,
        weight: 500,
        fontFamily: '"Noto Sans Mono", monospace',
        color: MUTED,
        letterSpacing: 0.4,
      },
      label: {
        fontSize: 34,
        weight: 500,
        fontFamily: '"Noto Sans", "Noto Sans KR", sans-serif',
        color: PAPER,
      },
    },
  },
  scale: printDesign.scale,
  space: { ...printDesign.space, margin: 56 },
  components: {
    ...printDesign.components,
    tick: { width: 64, height: 6, ruleWidth: 260, ruleGap: 18, labelGap: 30, ruleAlpha: 0.22 },
    titleBlock: { eyebrowGap: 32, eyebrowLeading: 1.9 },
    scribble: { lineWidth: 5, amplitude: 5, segments: 18, overshoot: 1.04 },
    credit: { margin: 56 },
  },
  motion: printDesign.motion,
  grade: { look: {} },
  chart: {
    categorical: [ACCENT, ORB_ORANGE, RIM_OUTER, MUTED],
    sequential: [BG_MID, GLOW, RIM_OUTER],
    diverging: [ORB_ORANGE, RIM_OUTER],
    context: MUTED,
    emphasis: ACCENT,
  },
  signature: [
    { name: 'lit orb', description: 'amber radial orb with cool rim, orbit ring and film grain' },
    {
      name: 'serif title block',
      description: 'amber tick, hairline rule, mono eyebrow and serif display',
    },
  ],
});
