/** @layout Specimen component registry: draws single components alone with design-system roles */

import type {
  Camera,
  DesignSystem,
  DesignTypeRole,
  FitBoxOptions,
  Frame,
  LonLat,
  PinStyle,
  StationCodeStyle,
  TextStyle,
  Vec2,
} from '../packages/renderer/src/index.ts';
import {
  printCodeStyle,
  printPinStyle,
  screenToWorld,
  worldToLonLat,
} from '../packages/renderer/src/index.ts';

const SANS = '"Noto Sans", "Noto Sans KR", sans-serif';
const MONO = '"Noto Sans Mono", monospace';
const KOREAN = '"Noto Sans KR", sans-serif';
const SAMPLE_LABEL = { primary: 'City Hall', secondary: 'City Hall MRT · NS25' };

export const SPECIMEN_SIZE = { width: 1600, height: 900 } as const;

export interface SpecimenOptions {
  readonly design?: DesignSystem;
  readonly scale: number;
}

export interface SpecimenVariant {
  readonly label: string;
  readonly draw: (frame: Frame, options: SpecimenOptions) => void;
}

export interface SpecimenComponent {
  readonly name: string;
  readonly variants: readonly SpecimenVariant[];
  readonly columns?: number;
}

function pick<T>(value: T | undefined, fallback: T): T {
  return value ?? fallback;
}

function roleStyle(
  design: DesignSystem | undefined,
  role: DesignTypeRole,
  fallback: TextStyle,
): TextStyle {
  return { ...fallback, ...(design?.type.role[role] ?? {}) };
}

function scaleStyle(style: TextStyle, factor: number): TextStyle {
  return {
    ...style,
    fontSize: (style.fontSize ?? 24) * factor,
    ...(style.letterSpacing === undefined ? {} : { letterSpacing: style.letterSpacing * factor }),
  };
}

function cellCamera(frame: Frame): Camera {
  return { x: frame.width / 2, y: frame.height / 2, zoom: 480, rotation: 0 };
}

function lonLatAt(frame: Frame, camera: Camera, point: Vec2): LonLat {
  const [wx, wy] = screenToWorld(point, camera, frame.size);
  return worldToLonLat([wx, wy]);
}

function labelStyles(
  frame: Frame,
  design: DesignSystem | undefined,
): {
  primary: TextStyle;
  secondary: TextStyle;
} {
  const primary = roleStyle(design, 'labelPrimary', {
    fontSize: 40,
    weight: 800,
    fontFamily: KOREAN,
    color: frame.theme.foreground,
  });
  const secondary = roleStyle(design, 'labelSecondary', {
    fontSize: 22,
    weight: 500,
    fontFamily: SANS,
    color: frame.theme.muted,
    letterSpacing: 2.6,
  });
  return {
    primary: design?.components.label.primaryStyle ?? primary,
    secondary: design?.components.label.secondaryStyle ?? secondary,
  };
}

function plateLabel(frame: Frame, options: SpecimenOptions, factor: number): void {
  frame.placeLabel([frame.width / 2, frame.height / 2], SAMPLE_LABEL, {
    offset: [0, 0],
    scale: options.scale * factor,
    recordLabel: false,
  });
}

function plainLabel(frame: Frame, options: SpecimenOptions, factor: number): void {
  const styles = labelStyles(frame, options.design);
  const factorScale = options.scale * factor;
  const primary = scaleStyle(styles.primary, factorScale);
  const secondary = scaleStyle(styles.secondary, factorScale);
  const primarySize = primary.fontSize ?? 40;
  const secondarySize = secondary.fontSize ?? 22;
  const gap = 6 * factorScale;
  const top = frame.height / 2 - (primarySize + gap + secondarySize) / 2;
  const cx = frame.width / 2;
  frame.text(SAMPLE_LABEL.primary, cx, top, { ...primary, align: 'center', baseline: 'top' });
  frame.text(SAMPLE_LABEL.secondary, cx, top + primarySize + gap, {
    ...secondary,
    align: 'center',
    baseline: 'top',
  });
}

function scaledCodeStyle(design: DesignSystem | undefined, factor: number): StationCodeStyle {
  const base = design?.components.code ?? printCodeStyle;
  return {
    ...base,
    fontSize: (base.fontSize ?? 20) * factor,
    paddingX: (base.paddingX ?? 13) * factor,
    minWidth: (base.minWidth ?? 56) * factor,
    lineWidth: (base.lineWidth ?? 1.5) * factor,
    radius: (base.radius ?? 9) * factor,
  };
}

function stationVariant(spec: { code?: string; pulse?: number; factor: number }) {
  return (frame: Frame, options: SpecimenOptions): void => {
    const camera = cellCamera(frame);
    const location = lonLatAt(frame, camera, [frame.width / 2, frame.height / 2]);
    const factor = options.scale * spec.factor;
    const radius = (options.design?.components.station.radius ?? 14) * factor;
    frame.station(location, undefined, {
      camera,
      radius,
      ...(spec.code === undefined
        ? {}
        : { code: spec.code, codeStyle: scaledCodeStyle(options.design, factor) }),
      ...(spec.pulse === undefined ? {} : { pulse: spec.pulse }),
    });
  };
}

interface ResolvedCodeChip {
  fill: string;
  stroke?: string;
  lineWidth: number;
  color: string;
  fontSize: number;
  fontWeight: number | string;
  fontFamily: string;
  paddingX: number;
  minWidth: number;
  heightRatio: number;
  radius: number;
}

function codeChipStyle(frame: Frame, design: DesignSystem | undefined): ResolvedCodeChip {
  const style: StationCodeStyle = pick(design?.components.code, printCodeStyle);
  const accent = pick(
    design?.components.station.color,
    pick(design?.colour.role.accent, frame.theme.accent),
  );
  return {
    fill: pick(style.fill, accent),
    ...(style.stroke === undefined ? {} : { stroke: style.stroke }),
    lineWidth: pick(style.lineWidth, 1.5),
    color: pick(style.color, frame.theme.background),
    fontSize: pick(style.fontSize, 20),
    fontWeight: pick(style.fontWeight, 700),
    fontFamily: pick(style.fontFamily, frame.theme.fontMono),
    paddingX: pick(style.paddingX, 13),
    minWidth: pick(style.minWidth, 56),
    heightRatio: pick(style.heightRatio, 1.7),
    radius: pick(style.radius, 9),
  };
}

function drawCodeChip(
  frame: Frame,
  options: SpecimenOptions,
  spec: { text: string; factor: number },
): void {
  const style = codeChipStyle(frame, options.design);
  const factor = options.scale * spec.factor;
  const fontSize = style.fontSize * factor;
  const content = {
    text: spec.text,
    style: {
      fontSize,
      weight: style.fontWeight,
      fontFamily: style.fontFamily,
      color: style.color,
    },
  };
  const fitOptions = {
    paddingX: style.paddingX * factor,
    minWidth: style.minWidth * factor,
    minHeight: Math.round(fontSize * style.heightRatio),
    radius: style.radius * factor,
    fill: style.fill,
    ...(style.stroke === undefined
      ? {}
      : { stroke: style.stroke, lineWidth: style.lineWidth * factor }),
  };
  const layout = frame.measureFitBox(content, fitOptions);
  frame.fitBox(
    [frame.width / 2 - layout.width / 2, frame.height / 2 - layout.height / 2],
    content,
    fitOptions,
  );
}

function codeChipVariant(spec: { text: string; factor: number }) {
  return (frame: Frame, options: SpecimenOptions): void => drawCodeChip(frame, options, spec);
}

function pinVariant(spec: { factor: number; pulse?: number; glow?: boolean }) {
  return (frame: Frame, options: SpecimenOptions): void => {
    const camera = cellCamera(frame);
    const location = lonLatAt(frame, camera, [frame.width / 2, frame.height * 0.72]);
    const style: PinStyle = { ...(options.design?.components.pin ?? printPinStyle) };
    delete style.metres;
    frame.pin(location, undefined, {
      ...style,
      camera,
      size: (style.size ?? 96) * options.scale * spec.factor,
      ...(spec.pulse === undefined ? {} : { pulse: spec.pulse }),
      ...(spec.glow === undefined ? {} : { glow: spec.glow }),
    });
  };
}

function lineColor(frame: Frame, design: DesignSystem | undefined): string {
  const role = design?.colour.role;
  const first = role === undefined ? undefined : Object.values(role.line)[0];
  return first ?? role?.route ?? frame.theme.accent;
}

function trackVariant(spec: { factor: number; casing: boolean }) {
  return (frame: Frame, options: SpecimenOptions): void => {
    const factor = options.scale * spec.factor;
    const camera = cellCamera(frame);
    const { width, height } = frame;
    const screenPoints: Vec2[] = [
      [width * 0.15, height * 0.62],
      [width * 0.42, height * 0.38],
      [width * 0.68, height * 0.56],
      [width * 0.86, height * 0.36],
    ];
    const points = screenPoints.map((point) => lonLatAt(frame, camera, point));
    const design = options.design;
    const track = design?.components.track ?? {
      width: 12,
      casing: { color: '#ffffff', width: 18 },
    };
    const trackWidth = track.width * factor;
    const casingWidth = (track.casing?.width ?? track.width + 6) * factor;
    frame.track(points, {
      camera,
      color: lineColor(frame, design),
      width: trackWidth,
      casing: spec.casing ? { color: track.casing?.color ?? '#ffffff', width: casingWidth } : false,
      progress: 1,
    });
  };
}

function markerVariant(spec: { factor: number; pulse?: number }) {
  return (frame: Frame, options: SpecimenOptions): void => {
    const camera = cellCamera(frame);
    const location = lonLatAt(frame, camera, [frame.width / 2, frame.height / 2]);
    const color = options.design?.colour.role.accent ?? frame.theme.accent;
    frame.marker(location, undefined, {
      camera,
      radius: 24 * options.scale * spec.factor,
      color,
      ...(spec.pulse === undefined ? {} : { pulse: spec.pulse }),
    });
  };
}

interface PillEntry {
  label: string;
  colour: string;
}

function pillEntries(frame: Frame, design: DesignSystem | undefined): PillEntry[] {
  const role = design?.colour.role;
  const lines = role?.line ?? {};
  const keys = Object.keys(lines);
  if (keys.length === 0) {
    return [
      { label: 'ACCENT', colour: frame.theme.accent },
      { label: 'ROUTE', colour: frame.theme.muted },
      { label: 'INK', colour: frame.theme.foreground },
    ];
  }
  return keys.map((key) => ({
    label: key.toUpperCase(),
    colour: lines[key] ?? role?.muted ?? frame.theme.muted,
  }));
}

interface PillCard {
  x: number;
  y: number;
  gap: number;
  cardPad: number;
}

interface SpecimenPillLayout {
  card: PillCard;
  fitOptions: (colour: string) => FitBoxOptions;
}

function drawSpecimenPills(
  frame: Frame,
  entries: readonly PillEntry[],
  style: TextStyle,
  layout: SpecimenPillLayout,
): void {
  const { card } = layout;
  let cursor = card.x + card.cardPad;
  for (const entry of entries) {
    const drawn = frame.fitBox(
      [cursor, card.y + card.cardPad],
      { text: entry.label, style },
      layout.fitOptions(entry.colour),
    );
    cursor += drawn.width + card.gap;
  }
}

function drawPillStrip(
  frame: Frame,
  options: SpecimenOptions,
  spec: { count?: number; factor: number },
): void {
  const design = options.design;
  const factor = options.scale * spec.factor;
  const all = pillEntries(frame, design);
  const entries = all.slice(0, spec.count ?? all.length);
  const base = roleStyle(design, 'code', { fontSize: 20, weight: 700, fontFamily: MONO });
  const style = scaleStyle({ ...base, fontSize: 20, color: '#ffffff' }, factor);
  const pillHeight = (Number(design?.components.marker.pillHeight ?? 44) || 44) * factor;
  const pillRadius = (Number(design?.components.marker.pillRadius ?? 22) || 22) * factor;
  const padX = 18 * factor;
  const gap = 10 * factor;
  const cardPad = 12 * factor;
  const fitOptions = (colour: string) => ({
    paddingX: padX,
    minHeight: pillHeight,
    radius: pillRadius,
    fill: colour,
  });
  const widths = entries.map(
    (entry) => frame.measureFitBox({ text: entry.label, style }, fitOptions(entry.colour)).width,
  );
  const total =
    widths.reduce((sum, width) => sum + width, 0) + gap * Math.max(0, entries.length - 1);
  const width = total + cardPad * 2;
  const height = pillHeight + cardPad * 2;
  const x = (frame.width - width) / 2;
  const y = (frame.height - height) / 2;
  frame.plate([x, y, width, height], {}, () =>
    drawSpecimenPills(frame, entries, style, { card: { x, y, gap, cardPad }, fitOptions }),
  );
}

function pillVariant(spec: { count?: number; factor: number }) {
  return (frame: Frame, options: SpecimenOptions): void => drawPillStrip(frame, options, spec);
}

function creditVariant(spec: { factor: number; plate: boolean }) {
  return (frame: Frame, options: SpecimenOptions): void => {
    const { design } = options;
    const factor = options.scale * spec.factor;
    const style = roleStyle(design, 'credit', {
      fontSize: 24,
      weight: 500,
      fontFamily: SANS,
      color: frame.theme.muted,
    });
    frame.credit({ text: '© OpenStreetMap contributors', licence: 'ODbL' });
    frame.drawCredits({
      position: 'bottom-right',
      margin: 22 * factor,
      fontSize: (style.fontSize ?? 24) * factor,
      color: pick(design?.colour.role.credit, frame.theme.muted),
      alpha: 0.95,
      plate: spec.plate,
    });
  };
}

function titleStyles(frame: Frame, design: DesignSystem | undefined, scale: number) {
  return {
    eyebrow: scaleStyle(
      roleStyle(design, 'eyebrow', {
        fontSize: 22,
        weight: 700,
        fontFamily: MONO,
        color: frame.theme.muted,
        letterSpacing: 3,
      }),
      scale,
    ),
    display: scaleStyle(
      roleStyle(design, 'display', {
        fontSize: 68,
        weight: 800,
        fontFamily: SANS,
        color: frame.theme.foreground,
      }),
      scale,
    ),
  };
}

function titleBlock(frame: Frame, options: SpecimenOptions, factor: number): void {
  const { design } = options;
  const scale = options.scale * factor;
  const { eyebrow, display } = titleStyles(frame, design, scale);
  const accent = pick(design?.colour.role.accent, frame.theme.accent);
  const ink = pick(design?.colour.role.ink, frame.theme.foreground);
  const ruleHeight = pick(design?.space.ruleHeight, 2) * scale;
  const x = frame.width * 0.12;
  const y = frame.height * 0.22;
  frame.rect([x, y, 64 * scale, 6 * scale], { fill: accent });
  frame.rect([x, y + 18 * scale, Math.min(260 * scale, frame.width * 0.62), ruleHeight], {
    fill: ink,
    alpha: 0.22,
  });
  frame.text('DESIGN SYSTEM · SPECIMEN', x, y + 32 * scale, {
    ...eyebrow,
    align: 'left',
    baseline: 'top',
  });
  frame.text('Place & Route', x, y + 32 * scale + pick(eyebrow.fontSize, 22) * 1.9, {
    ...display,
    align: 'left',
    baseline: 'top',
  });
}

function fallbackLegendColours(frame: Frame, design: DesignSystem | undefined): string[] {
  const role = design?.colour.role;
  return [
    pick(role?.accent, frame.theme.accent),
    pick(role?.emphasis, pick(role?.route, frame.theme.muted)),
    pick(role?.route, pick(role?.border, frame.theme.border)),
  ];
}

function legendColours(frame: Frame, design: DesignSystem | undefined): string[] {
  const categorical = design?.chart.categorical;
  if (categorical !== undefined && categorical.length >= 3) {
    return [categorical[0]!, categorical[1]!, categorical[2]!];
  }
  return fallbackLegendColours(frame, design);
}

function legendStyles(frame: Frame, design: DesignSystem | undefined, scale: number) {
  return {
    title: scaleStyle(
      roleStyle(design, 'eyebrow', {
        fontSize: 20,
        weight: 700,
        fontFamily: MONO,
        color: frame.theme.muted,
        letterSpacing: 2.4,
      }),
      scale,
    ),
    row: scaleStyle(
      roleStyle(design, 'caption', {
        fontSize: 24,
        weight: 500,
        fontFamily: SANS,
        color: frame.theme.foreground,
      }),
      scale,
    ),
  };
}

const LEGEND_ROWS = ['Line 1', 'Line 2', 'Route'] as const;

function drawLegendRows(
  frame: Frame,
  card: { x: number; y: number; pad: number; scale: number; rowHeight: number; titleSize: number },
  options: { colours: string[]; rowStyle: TextStyle },
): void {
  let rowY = card.y + card.pad + card.titleSize * 1.6 + card.rowHeight / 2;
  for (const [index, label] of LEGEND_ROWS.entries()) {
    const colour = options.colours[index % options.colours.length] ?? frame.theme.accent;
    frame.circle([card.x + card.pad + 9 * card.scale, rowY], 9 * card.scale, { fill: colour });
    frame.text(label, card.x + card.pad + 30 * card.scale, rowY, {
      ...options.rowStyle,
      align: 'left',
      baseline: 'middle',
    });
    rowY += card.rowHeight;
  }
}

function legendVariant(factor: number) {
  return (frame: Frame, options: SpecimenOptions): void => {
    const { design } = options;
    const scale = options.scale * factor;
    const { title, row } = legendStyles(frame, design, scale);
    const width = 360 * scale;
    const rowHeight = 46 * scale;
    const pad = 24 * scale;
    const titleSize = pick(title.fontSize, 20);
    const height = pad * 2 + titleSize * 1.6 + LEGEND_ROWS.length * rowHeight;
    const x = (frame.width - width) / 2;
    const y = (frame.height - height) / 2;
    frame.plate([x, y, width, height], {}, () => {
      frame.text('LEGEND', x + pad, y + pad, { ...title, align: 'left', baseline: 'top' });
      drawLegendRows(
        frame,
        { x, y, pad, scale, rowHeight, titleSize },
        { colours: legendColours(frame, design), rowStyle: row },
      );
    });
  };
}

function dotVariant(spec: { factor: number; count: number; hollow?: number; pulse?: boolean }) {
  return (frame: Frame, options: SpecimenOptions): void => {
    const scale = options.scale * spec.factor;
    const center: Vec2 = [frame.width / 2, frame.height / 2];
    const colour =
      options.design?.colour.role.emphasis ??
      options.design?.colour.role.accent ??
      frame.theme.accent;
    if (spec.pulse === true) {
      frame.circle(center, 78 * scale, { stroke: colour, lineWidth: 3 * scale, alpha: 0.55 });
      frame.circle(center, 42 * scale, { stroke: colour, lineWidth: 2 * scale, alpha: 0.75 });
    }
    frame.dots({
      center,
      radius: 110 * scale,
      count: spec.count,
      seed: 7,
      color: colour,
      size: 4.5 * scale,
      alpha: 0.9,
      ...(spec.hollow === undefined ? {} : { hollow: spec.hollow }),
    });
  };
}

export const SPECIMEN_COMPONENTS: readonly SpecimenComponent[] = [
  {
    name: 'place-label',
    variants: [
      { label: 'plate · default', draw: (frame, options) => plateLabel(frame, options, 1) },
      { label: 'plate · featured', draw: (frame, options) => plateLabel(frame, options, 1.28) },
      { label: 'no plate · default', draw: (frame, options) => plainLabel(frame, options, 1) },
      { label: 'no plate · small', draw: (frame, options) => plainLabel(frame, options, 0.75) },
    ],
  },
  {
    name: 'station-badge',
    variants: [
      { label: 'default', draw: stationVariant({ factor: 1.8 }) },
      { label: 'with code', draw: stationVariant({ code: 'NS25', factor: 1.8 }) },
      {
        label: 'pulse · highlight',
        draw: stationVariant({ code: 'EW28', pulse: 0.35, factor: 1.8 }),
      },
    ],
  },
  {
    name: 'station-code-chip',
    variants: [
      { label: 'default', draw: codeChipVariant({ text: 'NS25', factor: 1.8 }) },
      { label: 'long code', draw: codeChipVariant({ text: 'DT35', factor: 1.8 }) },
      { label: 'large', draw: codeChipVariant({ text: 'EW28', factor: 2.8 }) },
    ],
  },
  {
    name: 'pin',
    variants: [
      { label: 'default', draw: pinVariant({ factor: 1 }) },
      { label: 'large', draw: pinVariant({ factor: 1.45 }) },
      { label: 'pulse · highlight', draw: pinVariant({ factor: 1, pulse: 0.35, glow: true }) },
    ],
  },
  {
    name: 'track',
    variants: [
      { label: 'line · casing', draw: trackVariant({ factor: 1.6, casing: true }) },
      { label: 'line · plain', draw: trackVariant({ factor: 1.6, casing: false }) },
      { label: 'large', draw: trackVariant({ factor: 2.2, casing: true }) },
    ],
  },
  {
    name: 'marker',
    variants: [
      { label: 'default', draw: markerVariant({ factor: 1 }) },
      { label: 'large', draw: markerVariant({ factor: 1.5 }) },
      { label: 'pulse · highlight', draw: markerVariant({ factor: 1, pulse: 0.4 }) },
    ],
  },
  {
    name: 'pill-strip',
    columns: 1,
    variants: [
      { label: 'strip · all lines', draw: pillVariant({ factor: 1.3 }) },
      { label: 'strip · compact', draw: pillVariant({ count: 2, factor: 1.3 }) },
      { label: 'strip · large', draw: pillVariant({ factor: 1.9 }) },
    ],
  },
  {
    name: 'credit-line',
    variants: [
      { label: 'plain', draw: creditVariant({ factor: 1, plate: false }) },
      { label: 'plate', draw: creditVariant({ factor: 1, plate: true }) },
      { label: 'large', draw: creditVariant({ factor: 1.4, plate: false }) },
    ],
  },
  {
    name: 'title-block',
    columns: 2,
    variants: [
      { label: 'default', draw: (frame, options) => titleBlock(frame, options, 1) },
      { label: 'compact', draw: (frame, options) => titleBlock(frame, options, 0.8) },
      { label: 'large', draw: (frame, options) => titleBlock(frame, options, 1.25) },
    ],
  },
  {
    name: 'legend-card',
    variants: [
      { label: 'default', draw: legendVariant(1) },
      { label: 'compact', draw: legendVariant(0.8) },
      { label: 'large', draw: legendVariant(1.25) },
    ],
  },
  {
    name: 'dot-marker',
    variants: [
      { label: 'dot cloud', draw: dotVariant({ factor: 1, count: 90 }) },
      { label: 'dense · small', draw: dotVariant({ factor: 0.85, count: 180, hollow: 0.4 }) },
      { label: 'quake pulse', draw: dotVariant({ factor: 1.1, count: 120, pulse: true }) },
    ],
  },
];

export function specimenComponentNames(): readonly string[] {
  return SPECIMEN_COMPONENTS.map((component) => component.name);
}

export function findSpecimenComponent(name: string): SpecimenComponent {
  const found = SPECIMEN_COMPONENTS.find((component) => component.name === name);
  if (!found) {
    throw new Error(
      `Unknown specimen component "${name}" (available: ${specimenComponentNames().join(', ')})`,
    );
  }
  return found;
}

interface CellLayout {
  left: number;
  top: number;
  width: number;
  height: number;
  gap: number;
  cols: number;
}

function cellLayout(frame: Frame, component: SpecimenComponent, scale: number): CellLayout {
  const margin = 44 * scale;
  const gap = 26 * scale;
  const header = 96 * scale;
  const count = component.variants.length;
  const cols = component.columns ?? (count === 4 ? 2 : Math.min(count, 3));
  const rows = Math.ceil(count / cols);
  const width = (frame.width - margin * 2 - gap * (cols - 1)) / cols;
  const height = (frame.height - header - margin - gap * (rows - 1)) / rows;
  return { left: margin, top: header, width, height, gap, cols };
}

interface CellRect {
  x: number;
  y: number;
  width: number;
  height: number;
}

function cellRect(layout: CellLayout, index: number): CellRect {
  const col = index % layout.cols;
  const row = Math.floor(index / layout.cols);
  return {
    x: layout.left + col * (layout.width + layout.gap),
    y: layout.top + row * (layout.height + layout.gap),
    width: layout.width,
    height: layout.height,
  };
}

function drawHeader(frame: Frame, component: SpecimenComponent, options: SpecimenOptions): void {
  const scale = options.scale;
  const margin = 44 * scale;
  frame.text(component.name, margin, 40 * scale, {
    fontSize: 30 * scale,
    weight: 700,
    fontFamily: frame.theme.fontSans,
    color: frame.theme.foreground,
    align: 'left',
    baseline: 'top',
  });
  const designName = options.design?.name ?? 'default theme';
  frame.text(`specimen · ${designName}`, margin, 78 * scale, {
    fontSize: 17 * scale,
    weight: 500,
    fontFamily: frame.theme.fontMono,
    color: frame.theme.muted,
    align: 'left',
    baseline: 'top',
  });
}

function drawVariantCell(
  root: Frame,
  variant: SpecimenVariant,
  rect: CellRect,
  options: SpecimenOptions,
): void {
  const scale = options.scale;
  root.roundedRect([rect.x, rect.y, rect.width, rect.height], 14 * scale, {
    stroke: root.theme.border,
    lineWidth: Math.max(1, scale),
    alpha: 0.55,
  });
  const labelHeight = 34 * scale;
  root.text(variant.label, rect.x + 16 * scale, rect.y + 10 * scale, {
    fontSize: 15 * scale,
    weight: 600,
    fontFamily: root.theme.fontMono,
    color: root.theme.muted,
    align: 'left',
    baseline: 'top',
  });
  const ctx = root.ctx;
  ctx.save();
  ctx.translate(rect.x, rect.y + labelHeight);
  ctx.beginPath();
  ctx.rect(0, 0, rect.width, rect.height - labelHeight);
  ctx.clip();
  const child = root.child(ctx, root.camera, {
    width: rect.width,
    height: rect.height - labelHeight,
  });
  variant.draw(child, options);
  ctx.restore();
}

export function drawSpecimen(frame: Frame, componentName: string, options: SpecimenOptions): void {
  const component = findSpecimenComponent(componentName);
  const background = options.design === undefined ? '#1b1e24' : '#d9d9d6';
  frame.rect([0, 0, frame.width, frame.height], { fill: background });
  drawHeader(frame, component, options);
  const layout = cellLayout(frame, component, options.scale);
  component.variants.forEach((variant, index) => {
    drawVariantCell(frame, variant, cellRect(layout, index), options);
  });
}
