/** @layout Component library exports and specimen registry */

import { type Camera, screenToWorld, type Vec2 } from '../core/camera.ts';
import type { DesignSystem } from '../design/types.ts';
import { type LonLat, worldToLonLat } from '../map/projection.ts';
import { cardReveal } from './card-reveal.ts';
import { creditLine } from './credit-line.ts';
import { featuredCallout } from './featured-callout.ts';
import { avatarPin, hexBadge, iconRow, radiusRing, shopStrip } from './jetlag.ts';
import { componentsFor } from './kit.ts';
import { legendCard } from './legend-card.ts';
import { marker } from './marker.ts';
import { pillStrip } from './pill-strip.ts';
import { pin } from './pin.ts';
import { placeLabel } from './place-label.ts';
import { pulseRing } from './pulse-ring.ts';
import { scoreboard } from './scoreboard.ts';
import { scribbleLine } from './scribble.ts';
import { stamp } from './stamp.ts';
import { stationChip } from './station-chip.ts';
import { stationMarker } from './station-marker.ts';
import { surveyGrid } from './survey-grid.ts';
import { textLabel } from './text-label.ts';
import { tick } from './tick.ts';
import { titleBlock } from './title-block.ts';
import { track } from './track.ts';
import type { Component, ComponentContext } from './types.ts';

export * from './card-reveal.ts';
export * from './credit-line.ts';
export * from './featured-callout.ts';
export * from './jetlag.ts';
export * from './kit.ts';
export * from './legend-card.ts';
export type { MarkerProps } from './marker.ts';
export * from './pill-strip.ts';
export type { PinProps } from './pin.ts';
export * from './place-label.ts';
export * from './pulse-ring.ts';
export * from './radius.ts';
export * from './scoreboard.ts';
export * from './scribble.ts';
export * from './stamp.ts';
export * from './station-chip.ts';
export * from './station-marker.ts';
export * from './survey-grid.ts';
export * from './text-label.ts';
export * from './tick.ts';
export type { TitleBlockProps } from './title-block.ts';
export type { TrackProps } from './track.ts';
export * from './types.ts';

export interface ComponentVariant {
  readonly label: string;
  readonly draw: (ctx: ComponentContext, scale: number) => void;
}

export interface ComponentEntry {
  readonly component: Component<never>;
  readonly variants: readonly ComponentVariant[];
  readonly columns?: number;
}

const SAMPLE_LABEL = { primary: 'City Hall', secondary: 'City Hall MRT · NS25' };

function cellCamera(frame: { width: number; height: number }): Camera {
  return { x: frame.width / 2, y: frame.height / 2, zoom: 480, rotation: 0 };
}

function lonLatAt(frame: ComponentContext['frame'], camera: Camera, point: Vec2): LonLat {
  const [wx, wy] = screenToWorld(point, camera, frame.size);
  return worldToLonLat([wx, wy]);
}

function lineEntries(design: DesignSystem) {
  const lines = design.colour.role.line;
  const keys = Object.keys(lines);
  if (keys.length === 0) {
    return [
      { label: 'ACCENT', colour: design.colour.role.accent },
      { label: 'ROUTE', colour: design.colour.role.route },
      { label: 'INK', colour: design.colour.role.ink },
    ];
  }
  return keys.map((key) => ({
    label: key.toUpperCase(),
    colour: lines[key] ?? design.colour.role.muted,
  }));
}

function legendRows(design: DesignSystem) {
  const categorical = design.chart.categorical;
  const colours =
    categorical.length >= 3
      ? [categorical[0]!, categorical[1]!, categorical[2]!]
      : [design.colour.role.accent, design.colour.role.emphasis, design.colour.role.route];
  return ['Line 1', 'Line 2', 'Route'].map((label, index) => ({
    label,
    colour: colours[index % colours.length] ?? design.colour.role.accent,
  }));
}

function pillVariant(count: number | undefined, scale: number): ComponentVariant {
  return {
    label: count === undefined ? 'strip · all lines' : `strip · ${count} lines`,
    draw: ({ frame, design }, factor) => {
      const all = lineEntries(design);
      frame.components.pillStrip({
        lines: all.slice(0, count ?? all.length),
        scale: (scale / 1.3) * factor,
      })(frame);
    },
  };
}

function placeLabelVariant(label: string, scale: number): ComponentVariant {
  return {
    label,
    draw: ({ frame, design }, factor) => {
      const component = componentsFor(design).placeLabel({
        at: [frame.width / 2, frame.height / 2],
        label: SAMPLE_LABEL,
        options: { offset: [0, 0], scale: scale * factor, recordLabel: false },
      });
      component(frame);
    },
  };
}

function stationMarkerVariant(
  label: string,
  spec: { code?: string; pulse?: number },
): ComponentVariant {
  return {
    label,
    draw: ({ frame, design }, factor) => {
      const camera = cellCamera(frame);
      componentsFor(design).stationMarker({
        at: lonLatAt(frame, camera, [frame.width / 2, frame.height / 2]),
        camera,
        scale: 1.8 * factor,
        ...spec,
      })(frame);
    },
  };
}

function stationChipVariant(label: string, text: string, scale: number): ComponentVariant {
  return {
    label,
    draw: ({ frame, design }, factor) => {
      componentsFor(design).stationChip({ text, scale: scale * factor })(frame);
    },
  };
}

function pinVariant(
  label: string,
  spec: { scale: number; pulse?: number; glow?: boolean },
): ComponentVariant {
  return {
    label,
    draw: ({ frame, design }, factor) => {
      const camera = cellCamera(frame);
      componentsFor(design).pin({
        at: lonLatAt(frame, camera, [frame.width / 2, frame.height * 0.72]),
        camera,
        scale: spec.scale * factor,
        ...(spec.pulse === undefined ? {} : { pulse: spec.pulse }),
        ...(spec.glow === undefined ? {} : { glow: spec.glow }),
      })(frame);
    },
  };
}

function trackVariant(label: string, spec: { scale: number; casing: boolean }): ComponentVariant {
  return {
    label,
    draw: ({ frame, design }, factor) => {
      const camera = cellCamera(frame);
      const { width, height } = frame;
      const points: Vec2[] = [
        [width * 0.15, height * 0.62],
        [width * 0.42, height * 0.38],
        [width * 0.68, height * 0.56],
        [width * 0.86, height * 0.36],
      ];
      componentsFor(design).track({
        points: points.map((point) => lonLatAt(frame, camera, point)),
        camera,
        casing: spec.casing,
        scale: spec.scale * factor,
      })(frame);
    },
  };
}

function markerVariant(label: string, spec: { scale: number; pulse?: number }): ComponentVariant {
  return {
    label,
    draw: ({ frame, design }, factor) => {
      const camera = cellCamera(frame);
      componentsFor(design).marker({
        at: lonLatAt(frame, camera, [frame.width / 2, frame.height / 2]),
        camera,
        scale: spec.scale * factor,
        ...(spec.pulse === undefined ? {} : { pulse: spec.pulse }),
      })(frame);
    },
  };
}

function creditVariant(label: string, plate: boolean, scale: number): ComponentVariant {
  return {
    label,
    draw: ({ frame, design }, factor) => {
      const fontSize = design.type.role.credit.fontSize * scale * factor;
      componentsFor(design).creditLine({
        text: '© OpenStreetMap contributors',
        licence: 'ODbL',
        options: {
          position: 'bottom-right',
          margin: design.components.credit.margin * scale * factor,
          fontSize,
          alpha: 0.95,
          plate,
        },
      })(frame);
    },
  };
}

function titleVariant(label: string, scale: number): ComponentVariant {
  return {
    label,
    draw: ({ frame, design }, factor) => {
      componentsFor(design).titleBlock({
        eyebrow: 'DESIGN SYSTEM · SPECIMEN',
        title: 'Place & Route',
        scale: scale * factor,
      })(frame);
    },
  };
}

function legendVariant(label: string, scale: number): ComponentVariant {
  return {
    label,
    draw: ({ frame, design }, factor) => {
      componentsFor(design).legendCard({
        title: 'LEGEND',
        rows: legendRows(design),
        scale: scale * factor,
      })(frame);
    },
  };
}

function tickVariant(label: string, scale: number): ComponentVariant {
  return {
    label,
    draw: ({ frame, design }, factor) => {
      componentsFor(design).tick({
        label: 'LINE 4 · SEOUL METRO',
        at: [frame.width * 0.12, frame.height * 0.22],
        scale: scale * factor,
      })(frame);
    },
  };
}

function surveyGridVariant(
  label: string,
  spec: { step?: number; alpha?: number },
): ComponentVariant {
  return {
    label,
    draw: ({ frame, design }, factor) => {
      componentsFor(design).surveyGrid({
        ...(spec.step === undefined ? {} : { step: spec.step * factor }),
        ...(spec.alpha === undefined ? {} : { alpha: spec.alpha }),
      })(frame);
    },
  };
}

function pulseRingVariant(
  label: string,
  spec: { progress: number; anchor: 'map' | 'screen'; rings?: number },
): ComponentVariant {
  return {
    label,
    draw: ({ frame, design }, factor) => {
      const camera = cellCamera(frame);
      componentsFor(design).pulseRing({
        at: [frame.width / 2, frame.height / 2],
        colour: 'accent',
        progress: spec.progress,
        anchor: spec.anchor,
        camera,
        scale: factor,
        ...(spec.rings === undefined ? {} : { rings: spec.rings }),
      })(frame);
    },
  };
}

function stampVariant(
  label: string,
  spec: { progress: number; colour: 'accent' | 'route' | 'emphasis'; sublabel?: string },
): ComponentVariant {
  return {
    label,
    draw: ({ frame, design }, factor) => {
      componentsFor(design).stamp({
        text: 'CAUGHT!',
        colour: spec.colour,
        at: 'center',
        progress: spec.progress,
        scale: factor,
        ...(spec.sublabel === undefined ? {} : { sublabel: spec.sublabel }),
      })(frame);
    },
  };
}

function scoreboardVariant(
  label: string,
  spec: { reveal: number; valueProgress: number; at: 'top-left' | 'top-right' },
): ComponentVariant {
  return {
    label,
    draw: ({ frame, design }, factor) => {
      componentsFor(design).scoreboard({
        title: 'RACE TO THE FINISH',
        rows: [
          { name: 'Team Red', colour: 'accent', value: 3, progress: 0.75 },
          { name: 'Team Blue', colour: 'route', value: 2, progress: 0.5 },
          { name: 'Team Gold', colour: 'emphasis', value: 1, progress: 0.25 },
        ],
        at: spec.at,
        reveal: spec.reveal,
        valueProgress: spec.valueProgress,
        scale: factor,
      })(frame);
    },
  };
}

function cardRevealVariant(
  label: string,
  spec: { progress: number; colour: 'accent' | 'route' },
): ComponentVariant {
  return {
    label,
    draw: ({ frame, design }, factor) => {
      componentsFor(design).cardReveal({
        title: 'CURSE',
        subtitle: 'TEAM RED',
        body: 'You must take the next train to the end of the line.',
        colour: spec.colour,
        at: 'center',
        progress: spec.progress,
        scale: factor,
      })(frame);
    },
  };
}

function scribbleVariant(
  label: string,
  spec: { progress: number; seed?: number; colour?: 'accent' | 'route' },
): ComponentVariant {
  return {
    label,
    draw: ({ frame, design }, factor) => {
      componentsFor(design).scribbleLine({
        at: [frame.width * 0.16, frame.height * 0.55],
        width: frame.width * 0.68,
        colour: spec.colour ?? 'accent',
        progress: spec.progress,
        ...(spec.seed === undefined ? {} : { seed: spec.seed }),
        lineWidth: design.components.scribble.lineWidth * factor,
        amplitude: design.components.scribble.amplitude * factor,
      })(frame);
    },
  };
}

function avatarPinVariant(
  label: string,
  spec: {
    colour: 'accent' | 'route' | 'emphasis';
    initials: string;
    ribbon: string;
    progress: number;
  },
): ComponentVariant {
  return {
    label,
    draw: ({ frame, design }, factor) => {
      const camera = cellCamera(frame);
      componentsFor(design).avatarPin({
        at: lonLatAt(frame, camera, [frame.width / 2, frame.height * 0.46]),
        colour: spec.colour,
        initials: spec.initials,
        ribbon: spec.ribbon,
        progress: spec.progress,
        camera,
        scale: factor * 1.5,
      })(frame);
    },
  };
}

function hexBadgeVariant(
  label: string,
  colour: 'accent' | 'route' | 'emphasis',
  text: string | undefined,
  progress: number,
): ComponentVariant {
  return {
    label,
    draw: ({ frame, design }, factor) => {
      const camera = cellCamera(frame);
      componentsFor(design).hexBadge({
        at: lonLatAt(frame, camera, [frame.width / 2, frame.height * 0.44]),
        colour,
        progress,
        camera,
        scale: factor * 1.5,
        ...(text === undefined ? {} : { label: text }),
      })(frame);
    },
  };
}

function iconRowVariant(
  label: string,
  icons: readonly string[],
  scale: number,
  progress = 1,
): ComponentVariant {
  return {
    label,
    draw: ({ frame, design }, factor) => {
      componentsFor(design).iconRow({
        at: [frame.width / 2, frame.height / 2],
        icons,
        colour: 'accent',
        progress,
        scale: (factor * scale) / 1.4,
      })(frame);
    },
  };
}

function radiusRingVariant(
  label: string,
  icons: readonly string[],
  scale: number,
  progress = 1,
): ComponentVariant {
  return {
    label,
    draw: ({ frame, design }, factor) => {
      const camera = cellCamera(frame);
      const count = icons.length > 4 ? 3 : 2;
      const sectors = Array.from({ length: count }, (_, index) => ({
        colour: (['accent', 'route', 'emphasis'] as const)[index % 3]!,
        from: index / count,
        to: (index + 1) / count,
      }));
      componentsFor(design).radiusRing({
        at: lonLatAt(frame, camera, [frame.width / 2, frame.height * 0.44]),
        colour: 'accent',
        sectors,
        icons,
        progress,
        camera,
        scale: (factor * scale) / 3.2,
      })(frame);
    },
  };
}

function shopStripVariant(label: string, progress: number): ComponentVariant {
  return {
    label,
    draw: ({ frame, design }, factor) => {
      componentsFor(design).shopStrip({
        title: 'The Shop',
        columns: [
          {
            heading: 'TRAVEL',
            colour: 'accent',
            rows: [
              { icon: 'train', label: '1 minute travel', cost: '25 coins' },
              { icon: 'plane', label: '1 minute travel', cost: '100 coins' },
            ],
          },
          {
            heading: 'POWERUPS',
            colour: 'route',
            rows: [
              { icon: 'star', label: 'Double value', cost: '250 coins' },
              { icon: 'bolt', label: 'Find out where', cost: '1,000 coins' },
            ],
          },
        ],
        progress,
        scale: factor,
      })(frame);
    },
  };
}

export const COMPONENTS: Readonly<Record<string, ComponentEntry>> = {
  'pill-strip': {
    component: pillStrip,
    columns: 1,
    variants: [pillVariant(undefined, 1.3), pillVariant(2, 1.3), pillVariant(undefined, 1.9)],
  },
  'featured-callout': {
    component: featuredCallout,
    variants: [
      {
        label: 'callout',
        draw: ({ frame, design }, factor) => {
          const camera = cellCamera(frame);
          componentsFor(design).featuredCallout({
            at: lonLatAt(frame, camera, [frame.width / 2, frame.height * 0.62]),
            name: 'Maxwell',
            code: 'TE18',
            colour: design.colour.role.line.tel ?? design.colour.role.accent,
            referenceZoom: camera.zoom,
          })(frame);
        },
      },
    ],
  },
  'place-label': {
    component: placeLabel,
    variants: [
      placeLabelVariant('plate · default', 1),
      placeLabelVariant('plate · featured', 1.28),
      placeLabelVariant('plate · small', 0.75),
    ],
  },
  'station-badge': {
    component: stationMarker,
    variants: [
      stationMarkerVariant('default', {}),
      stationMarkerVariant('with code', { code: 'NS25' }),
      stationMarkerVariant('pulse · highlight', { code: 'EW28', pulse: 0.35 }),
    ],
  },
  'station-code-chip': {
    component: stationChip,
    variants: [
      stationChipVariant('default', 'NS25', 1.8),
      stationChipVariant('long code', 'DT35', 1.8),
      stationChipVariant('large', 'EW28', 2.8),
    ],
  },
  pin: {
    component: pin,
    variants: [
      pinVariant('default', { scale: 1 }),
      pinVariant('large', { scale: 1.45 }),
      pinVariant('pulse · highlight', { scale: 1, pulse: 0.35, glow: true }),
    ],
  },
  track: {
    component: track,
    variants: [
      trackVariant('line · casing', { scale: 1.6, casing: true }),
      trackVariant('line · plain', { scale: 1.6, casing: false }),
      trackVariant('large', { scale: 2.2, casing: true }),
    ],
  },
  marker: {
    component: marker,
    variants: [
      markerVariant('default', { scale: 1 }),
      markerVariant('large', { scale: 1.5 }),
      markerVariant('pulse · highlight', { scale: 1, pulse: 0.4 }),
    ],
  },
  'credit-line': {
    component: creditLine,
    variants: [
      creditVariant('plain', false, 1),
      creditVariant('plate', true, 1),
      creditVariant('large', false, 1.4),
    ],
  },
  'title-block': {
    component: titleBlock,
    columns: 2,
    variants: [
      titleVariant('default', 1),
      titleVariant('compact', 0.8),
      titleVariant('large', 1.25),
    ],
  },
  'legend-card': {
    component: legendCard,
    variants: [
      legendVariant('default', 1),
      legendVariant('compact', 0.8),
      legendVariant('large', 1.25),
    ],
  },
  tick: {
    component: tick,
    columns: 1,
    variants: [tickVariant('default', 1), tickVariant('large', 1.4)],
  },
  'text-label': {
    component: textLabel,
    columns: 1,
    variants: [
      {
        label: 'label',
        draw: ({ frame, design }, factor) => {
          componentsFor(design).textLabel({
            text: 'Raffles Place',
            at: [frame.width / 2, frame.height / 2],
            style: { fontSize: design.type.role.label.fontSize * factor },
          })(frame);
        },
      },
    ],
  },
  'survey-grid': {
    component: surveyGrid,
    columns: 1,
    variants: [
      surveyGridVariant('default', {}),
      surveyGridVariant('dense', { step: 80, alpha: 0.35 }),
      surveyGridVariant('faint', { alpha: 0.18 }),
    ],
  },
  'pulse-ring': {
    component: pulseRing,
    variants: [
      pulseRingVariant('map · mid', { progress: 0.35, anchor: 'map' }),
      pulseRingVariant('map · rest', { progress: 0.85, anchor: 'map' }),
      pulseRingVariant('screen · 3 rings', { progress: 0.45, anchor: 'screen', rings: 3 }),
    ],
  },
  stamp: {
    component: stamp,
    variants: [
      stampVariant('slam · mid', {
        progress: 0.07,
        colour: 'accent',
        sublabel: '1:30 TO HIDE',
      }),
      stampVariant('rest', { progress: 0.5, colour: 'accent', sublabel: '1:30 TO HIDE' }),
      stampVariant('exit', { progress: 0.93, colour: 'route' }),
    ],
  },
  scoreboard: {
    component: scoreboard,
    columns: 2,
    variants: [
      scoreboardVariant('slide + roll · mid', {
        reveal: 0.12,
        valueProgress: 0.5,
        at: 'top-left',
      }),
      scoreboardVariant('rest', { reveal: 1, valueProgress: 1, at: 'top-left' }),
      scoreboardVariant('top-right · rest', { reveal: 1, valueProgress: 1, at: 'top-right' }),
    ],
  },
  'card-reveal': {
    component: cardReveal,
    variants: [
      cardRevealVariant('flip · mid', { progress: 0.12, colour: 'accent' }),
      cardRevealVariant('rest', { progress: 0.6, colour: 'route' }),
    ],
  },
  scribble: {
    component: scribbleLine,
    variants: [
      scribbleVariant('reveal · mid', { progress: 0.5 }),
      scribbleVariant('rest', { progress: 1 }),
      scribbleVariant('rest · seed 21', { progress: 1, seed: 21, colour: 'route' }),
    ],
  },
  'avatar-pin': {
    component: avatarPin,
    variants: [
      avatarPinVariant('runner · red', {
        colour: 'accent',
        initials: 'JM',
        ribbon: 'RUNNER',
        progress: 1,
      }),
      avatarPinVariant('chaser · blue', {
        colour: 'route',
        initials: 'AL',
        ribbon: 'CHASERS',
        progress: 1,
      }),
      avatarPinVariant('enter · mid', {
        colour: 'emphasis',
        initials: 'KT',
        ribbon: 'RUNNER',
        progress: 0.45,
      }),
    ],
  },
  'hex-badge': {
    component: hexBadge,
    variants: [
      hexBadgeVariant('destination', 'accent', 'Lille', 1),
      hexBadgeVariant('plain', 'route', undefined, 1),
      hexBadgeVariant('enter · mid', 'emphasis', 'Den Haag', 0.4),
    ],
  },
  'icon-row': {
    component: iconRow,
    variants: [
      iconRowVariant('all modes', ['train', 'bus', 'tram', 'plane', 'ferry', 'bike'], 1),
      iconRowVariant('travel', ['train', 'plane', 'bus'], 1.3),
      iconRowVariant('mid reveal', ['train', 'bus', 'tram', 'plane'], 1, 0.35),
    ],
  },
  'radius-ring': {
    component: radiusRing,
    variants: [
      radiusRingVariant('three sectors', ['train', 'bus', 'tram', 'plane', 'ferry', 'bike'], 1),
      radiusRingVariant('two sectors', ['train', 'plane', 'bus'], 1.15),
      radiusRingVariant('mid reveal', ['train', 'bus', 'tram'], 1, 0.4),
    ],
  },
  'shop-strip': {
    component: shopStrip,
    columns: 1,
    variants: [shopStripVariant('rest', 1), shopStripVariant('enter · mid', 0.3)],
  },
};
