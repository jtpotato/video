/** @layout Chart drawing: bars, bar race, line/area charts, donut, color scales, and choropleth styles */

import { type Animatable, resolveAnimatable } from '../core/animatable.ts';
import {
  clamp01,
  easeInOutCubic,
  type Easing,
  lerp,
  MOTION_EASE,
  tween,
} from '../core/animation.ts';
import type { Vec2 } from '../core/camera.ts';
import type { Frame } from '../core/frame.ts';
import type { LayerTimingOptions } from '../core/layer.ts';
import { resolveMarkerTime, type TimeRef } from '../core/timeline.ts';
import type { GeoJSONStyle } from '../map/geojson.ts';
import type { PlateOptions } from './plate.ts';
import { applyShapeStyle, type Rect, type RectLike, type ShapeStyle, toRect } from './shapes.ts';

export interface ChartReveal<K extends string = string> {
  at: TimeRef<K>;
  duration?: number;
  stagger?: number;
  ease?: Easing;
}

export type RevealInput<K extends string = string> = Animatable<number, K> | ChartReveal<K>;

export interface ChartRevealOptions<K extends string = string> {
  reveal?: RevealInput<K>;
  stagger?: number;
}

export interface ChartPadding {
  top?: number;
  right?: number;
  bottom?: number;
  left?: number;
}

export type ChartCorner = 'top-left' | 'top-right' | 'bottom-left' | 'bottom-right' | 'center';

export interface ChartPlacementOptions {
  rect?: RectLike;
  corner?: ChartCorner;
  inset?: number;
  width?: number;
  height?: number;
  card?: boolean | PlateOptions;
}

export type ValueFormatter = (value: number) => string;

export interface BarDatum {
  label: string;
  value: number;
  color?: string;
}

export interface RaceRow {
  key: string;
  label: string;
  values: Record<string, number>;
  color?: string;
}

export type ChartPoint = readonly [number, number];

export interface ChartSeries {
  name: string;
  points: readonly ChartPoint[];
  color?: string;
}

export interface BarsOptions<K extends string = string>
  extends LayerTimingOptions<K>, ChartRevealOptions<K>, ChartPlacementOptions {
  data: readonly BarDatum[];
  unit?: string;
  orientation?: 'horizontal' | 'vertical';
  valueFormat?: ValueFormatter;
  palette?: readonly string[];
  showLabels?: boolean;
  showValues?: boolean;
  showGrid?: boolean;
  max?: number;
  gap?: number;
  radius?: number;
  fontSize?: number;
  padding?: ChartPadding;
}

export interface BarRaceOptions<K extends string = string>
  extends LayerTimingOptions<K>, ChartPlacementOptions {
  rows: readonly RaceRow[];
  years: readonly (string | number)[];
  duration?: number;
  top?: number;
  max?: number;
  valueFormat?: ValueFormatter;
  palette?: readonly string[];
  showValues?: boolean;
  showGrid?: boolean;
  stepLabel?: boolean;
  fontSize?: number;
  padding?: ChartPadding;
}

export interface LineChartOptions<K extends string = string>
  extends LayerTimingOptions<K>, ChartRevealOptions<K>, ChartPlacementOptions {
  series: readonly ChartSeries[];
  axes?: { x?: string; y?: string };
  smooth?: boolean;
  points?: boolean;
  palette?: readonly string[];
  showLegend?: boolean;
  showGrid?: boolean;
  area?: boolean;
  min?: number;
  max?: number;
  lineWidth?: number;
  fontSize?: number;
  valueFormat?: ValueFormatter;
  padding?: ChartPadding;
}

export type AreaChartOptions<K extends string = string> = LineChartOptions<K>;

export interface DonutOptions<K extends string = string>
  extends LayerTimingOptions<K>, ChartRevealOptions<K> {
  data: readonly BarDatum[];
  center?: Vec2;
  radius?: number;
  thickness?: number;
  startAngle?: number;
  gap?: number;
  unit?: string;
  valueFormat?: ValueFormatter;
  palette?: readonly string[];
  centerLabel?: string;
  centerValue?: string;
  legend?: boolean;
  legendAt?: Vec2;
  fontSize?: number;
  card?: boolean | PlateOptions;
}

export interface ChoroplethOptions {
  key?: string;
  scale: (value: number) => string;
  missing?: string;
}

interface AxisDomain {
  min: number;
  max: number;
  step: number;
}

interface Paint {
  frame: Frame;
  labelSize: number;
  format: ValueFormatter;
}

interface AxisPaint {
  frame: Frame;
  box: Rect;
  domain: AxisDomain;
  size: number;
  format: ValueFormatter;
}

const DEFAULT_PALETTE = ['#ffcf5c', '#ff6b8b', '#7be3a1', '#b58cff', '#ff9f6b', '#7aa2ff'];

function chartColor(
  frame: Frame,
  palette: readonly string[] | undefined,
  index: number,
  own?: string,
): string {
  if (own !== undefined) {
    return own;
  }
  const colors = palette ?? [frame.theme.accent, ...DEFAULT_PALETTE];
  return colors[index % colors.length]!;
}

function labelSize(frame: Frame, size?: number): number {
  return size ?? Math.min(34, Math.max(13, Math.round(frame.height * 0.036)));
}

function orNumber(value: number | undefined, fallback: number): number {
  return value === undefined ? fallback : value;
}

function resolvePadding(
  padding: ChartPadding | undefined,
  defaults: Required<ChartPadding>,
): Required<ChartPadding> {
  return {
    top: orNumber(padding?.top, defaults.top),
    right: orNumber(padding?.right, defaults.right),
    bottom: orNumber(padding?.bottom, defaults.bottom),
    left: orNumber(padding?.left, defaults.left),
  };
}

function insetRect(rect: Rect, padding: Required<ChartPadding>): Rect {
  return {
    x: rect.x + padding.left,
    y: rect.y + padding.top,
    width: Math.max(0, rect.width - padding.left - padding.right),
    height: Math.max(0, rect.height - padding.top - padding.bottom),
  };
}

function alignOf(corner: ChartCorner, axis: 'x' | 'y'): 'start' | 'center' | 'end' {
  if (corner === 'center') {
    return 'center';
  }
  return axis === 'x'
    ? corner.endsWith('left')
      ? 'start'
      : 'end'
    : corner.startsWith('top')
      ? 'start'
      : 'end';
}

function placeAxis(
  mode: 'start' | 'center' | 'end',
  available: number,
  size: number,
  inset: number,
): number {
  if (mode === 'start') {
    return inset;
  }
  if (mode === 'center') {
    return Math.round((available - size) / 2);
  }
  return available - inset - size;
}

function chartRect(frame: Frame, options: ChartPlacementOptions): Rect {
  if (options.rect !== undefined) {
    return toRect(options.rect);
  }
  const width = options.width ?? Math.round(frame.width * 0.46);
  const height = options.height ?? Math.round(frame.height * 0.68);
  const inset = options.inset ?? Math.round(Math.min(frame.width, frame.height) * 0.055);
  const corner = options.corner ?? 'center';
  return {
    x: placeAxis(alignOf(corner, 'x'), frame.width, width, inset),
    y: placeAxis(alignOf(corner, 'y'), frame.height, height, inset),
    width,
    height,
  };
}

function drawCard(frame: Frame, rect: Rect, card: boolean | PlateOptions | undefined): void {
  if (card === false) {
    return;
  }
  const options: PlateOptions = typeof card === 'object' ? { radius: 18, ...card } : { radius: 18 };
  frame.plate(rect, options);
}

function cardMargin(card: boolean, size: number): number {
  return card ? Math.round(size * 0.8) : 0;
}

function isTimedReveal<K extends string>(reveal: RevealInput<K>): reveal is ChartReveal<K> {
  return typeof reveal === 'object' && reveal !== null && 'at' in reveal;
}

function timedProgress<K extends string>(
  reveal: ChartReveal<K>,
  frame: Frame,
  placement: { index: number; count: number; stagger?: number },
): number {
  const start = resolveMarkerTime(reveal.at, frame.markers);
  const duration = reveal.duration ?? 0.9;
  const step = reveal.stagger ?? placement.stagger ?? 0;
  frame.recordTimeUse({
    kind: 'tween',
    ref: reveal.at,
    start,
    end: start + duration + step * Math.max(0, placement.count - 1),
  });
  return tween(frame.time, start + placement.index * step, duration, reveal.ease ?? MOTION_EASE);
}

function itemProgress<K extends string>(
  source: ChartRevealOptions<K>,
  frame: Frame,
  index: number,
  count: number,
): number {
  if (source.reveal === undefined) {
    return 1;
  }
  if (isTimedReveal(source.reveal)) {
    return timedProgress(source.reveal, frame, { index, count, stagger: source.stagger });
  }
  const value = clamp01(resolveAnimatable(source.reveal, frame));
  const step = source.stagger ?? 0;
  return step <= 0 ? value : clamp01(value * (1 + step * (count - 1)) - index * step);
}

function niceFraction(fraction: number): number {
  if (fraction <= 1) {
    return 1;
  }
  if (fraction <= 2) {
    return 2;
  }
  if (fraction <= 2.5) {
    return 2.5;
  }
  if (fraction <= 5) {
    return 5;
  }
  return 10;
}

function niceStep(range: number, ticks: number): number {
  const raw = range / Math.max(1, ticks);
  if (!(raw > 0)) {
    return 1;
  }
  const power = 10 ** Math.floor(Math.log10(raw));
  return niceFraction(raw / power) * power;
}

function niceDomain(min: number, max: number, ticks = 4): AxisDomain {
  if (!(max > min)) {
    return { min, max: min + 1, step: niceStep(1, ticks) };
  }
  const step = niceStep(max - min, ticks);
  return {
    min: Math.floor(min / step) * step,
    max: Math.ceil(max / step) * step,
    step,
  };
}

function trimDecimal(value: number): string {
  const fixed = value.toFixed(Math.abs(value) < 10 ? 1 : 0);
  return fixed.endsWith('.0') ? fixed.slice(0, -2) : fixed;
}

function formatCompact(value: number): string {
  const abs = Math.abs(value);
  if (abs >= 1e9) {
    return `${trimDecimal(value / 1e9)}B`;
  }
  if (abs >= 1e6) {
    return `${trimDecimal(value / 1e6)}M`;
  }
  if (abs >= 1e3) {
    return `${trimDecimal(value / 1e3)}K`;
  }
  return trimDecimal(value);
}

function valueFormatter(settings: { unit?: string; valueFormat?: ValueFormatter }): ValueFormatter {
  if (settings.valueFormat !== undefined) {
    return settings.valueFormat;
  }
  if (settings.unit === undefined) {
    return formatCompact;
  }
  const suffix = settings.unit;
  return (value) => `${formatCompact(value)}${suffix}`;
}

function decimalsOf(step: number): number {
  const text = String(step);
  const dot = text.indexOf('.');
  return dot < 0 || text.includes('e') ? 0 : text.length - dot - 1;
}

function tickLabel(value: number, step: number): string {
  const decimals = decimalsOf(step);
  return decimals > 0 ? value.toFixed(decimals) : formatCompact(Math.round(value));
}

function plainTick(value: number, step: number): string {
  const decimals = decimalsOf(step);
  return decimals > 0 ? value.toFixed(decimals) : String(Math.round(value));
}

function valueToY(box: Rect, domain: AxisDomain, value: number): number {
  const t = (value - domain.min) / (domain.max - domain.min || 1);
  return box.y + box.height * (1 - t);
}

function valueToX(box: Rect, domain: AxisDomain, value: number): number {
  const t = (value - domain.min) / (domain.max - domain.min || 1);
  return box.x + box.width * t;
}

function tickValues(domain: AxisDomain): number[] {
  const count = Math.max(0, Math.floor((domain.max - domain.min) / domain.step + 1e-9));
  return Array.from({ length: count + 1 }, (_, index) => domain.min + index * domain.step);
}

function drawValueGridY(paint: Paint, box: Rect, domain: AxisDomain): void {
  const { frame, labelSize: size } = paint;
  tickValues(domain).forEach((value, index) => {
    const y = valueToY(box, domain, value);
    if (index > 0) {
      frame.line([box.x, y], [box.x + box.width, y], {
        stroke: frame.theme.grid,
        width: 1.5,
        lineDash: [4, 8],
      });
    }
    frame.text(tickLabel(value, domain.step), box.x - 12, y, {
      size,
      color: frame.theme.muted,
      align: 'right',
      baseline: 'middle',
    });
  });
  frame.line([box.x, box.y + box.height], [box.x + box.width, box.y + box.height], {
    stroke: frame.theme.border,
    width: 2,
  });
}

function drawValueGridX(paint: Paint, box: Rect, domain: AxisDomain): void {
  const { frame, labelSize: size } = paint;
  tickValues(domain).forEach((value, index) => {
    const x = valueToX(box, domain, value);
    if (index > 0) {
      frame.line([x, box.y], [x, box.y + box.height], {
        stroke: frame.theme.grid,
        width: 1.5,
        lineDash: [4, 8],
      });
    }
    frame.text(tickLabel(value, domain.step), x, box.y + box.height + 12, {
      size,
      color: frame.theme.muted,
      align: 'center',
      baseline: 'top',
    });
  });
}

function barsDomain(data: readonly BarDatum[], max?: number): AxisDomain {
  const values = data.map((datum) => datum.value);
  const lo = Math.min(0, ...values);
  const hi = max ?? Math.max(0, ...values);
  return niceDomain(lo, hi, 4);
}

interface BarPaint<K extends string> {
  options: BarsOptions<K>;
  box: Rect;
  domain: AxisDomain;
  format: ValueFormatter;
  size: number;
  slot: number;
  gap: number;
  thickness: number;
  zero: number;
  radius: number;
}

function longestLabel(frame: Frame, labels: readonly { label: string }[], size: number): number {
  const widest = labels.reduce(
    (width, item) => Math.max(width, frame.measureText(item.label, { size })),
    0,
  );
  return Math.max(48, widest + 24);
}

function barPaint<K extends string>(
  options: BarsOptions<K>,
  layout: { box: Rect; domain: AxisDomain; size: number },
): BarPaint<K> {
  const { box, domain, size } = layout;
  const vertical = options.orientation === 'vertical';
  const slot = (vertical ? box.width : box.height) / options.data.length;
  const gap = clamp01(options.gap ?? 0.3);
  const thickness = slot * (1 - gap);
  return {
    options,
    box,
    domain,
    format: valueFormatter(options),
    size,
    slot,
    gap,
    thickness,
    radius: options.radius ?? Math.min(8, thickness * 0.22),
    zero: vertical ? valueToY(box, domain, 0) : valueToX(box, domain, 0),
  };
}

function drawVerticalBar<K extends string>(
  frame: Frame,
  datum: BarDatum,
  index: number,
  paint: BarPaint<K>,
): void {
  const p = itemProgress(paint.options, frame, index, paint.options.data.length);
  const height = Math.abs(valueToY(paint.box, paint.domain, datum.value) - paint.zero) * p;
  if (height <= 0.5) {
    return;
  }
  const x = paint.box.x + index * paint.slot + (paint.gap * paint.slot) / 2;
  const y = datum.value >= 0 ? paint.zero - height : paint.zero;
  const color = chartColor(frame, paint.options.palette, index, datum.color);
  frame.roundedRect([x, y, paint.thickness, height], paint.radius, { fill: color });
  if (paint.options.showValues !== false) {
    frame.withAlpha(p, () =>
      frame.text(paint.format(datum.value), x + paint.thickness / 2, y - 10, {
        size: paint.size,
        weight: 600,
        align: 'center',
        baseline: 'bottom',
      }),
    );
  }
}

function drawHorizontalBar<K extends string>(
  frame: Frame,
  datum: BarDatum,
  index: number,
  paint: BarPaint<K>,
): void {
  const p = itemProgress(paint.options, frame, index, paint.options.data.length);
  const length = Math.abs(valueToX(paint.box, paint.domain, datum.value) - paint.zero) * p;
  if (length <= 0.5) {
    return;
  }
  const x = datum.value >= 0 ? paint.zero : paint.zero - length;
  const y = paint.box.y + index * paint.slot + (paint.gap * paint.slot) / 2;
  const middle = y + paint.thickness / 2;
  const color = chartColor(frame, paint.options.palette, index, datum.color);
  frame.roundedRect([x, y, length, paint.thickness], paint.radius, { fill: color });
  if (paint.options.showValues !== false) {
    frame.withAlpha(p, () =>
      frame.text(paint.format(datum.value), x + length + 10, middle, {
        size: paint.size,
        weight: 600,
        align: 'left',
        baseline: 'middle',
      }),
    );
  }
  if (paint.options.showLabels !== false) {
    frame.text(datum.label, paint.box.x - 12, middle, {
      size: paint.size,
      color: frame.theme.muted,
      align: 'right',
      baseline: 'middle',
    });
  }
}

function verticalBarPadding<K extends string>(
  options: BarsOptions<K>,
  size: number,
  margin: number,
): Required<ChartPadding> {
  const bottom = options.showLabels === false ? size * 0.8 : size + 26;
  const left = options.showGrid === false ? size * 0.8 : size * 2.6;
  return resolvePadding(options.padding, {
    top: size * 1.2 + margin,
    right: size + margin,
    bottom: bottom + margin,
    left: left + margin,
  });
}

function horizontalBarPadding<K extends string>(
  options: BarsOptions<K>,
  frame: Frame,
  size: number,
  margin: number,
): Required<ChartPadding> {
  const left = options.showLabels === false ? size * 0.8 : longestLabel(frame, options.data, size);
  const bottom = options.showGrid === false ? size * 0.8 : size + 26;
  const right = options.showValues === false ? size : size * 3.4;
  return resolvePadding(options.padding, {
    top: size * 1.2 + margin,
    right: right + margin,
    bottom: bottom + margin,
    left: left + margin,
  });
}

function drawVerticalBars<K extends string>(frame: Frame, options: BarsOptions<K>): void {
  const data = options.data;
  if (data.length === 0) {
    return;
  }
  const full = chartRect(frame, options);
  const card = options.card !== false;
  drawCard(frame, full, options.card);
  const size = labelSize(frame, options.fontSize);
  const padding = verticalBarPadding(options, size, cardMargin(card, size));
  const box = insetRect(full, padding);
  const domain = barsDomain(data, options.max);
  const paint = barPaint(options, { box, domain, size });
  const showGrid = options.showGrid !== false;
  const showLabels = options.showLabels !== false;
  if (showGrid) {
    drawValueGridY({ frame, labelSize: size, format: paint.format }, box, domain);
  }
  data.forEach((datum, index) => drawVerticalBar(frame, datum, index, paint));
  if (showLabels) {
    const slot = box.width / data.length;
    data.forEach((datum, index) => {
      frame.text(datum.label, box.x + index * slot + slot / 2, box.y + box.height + 12, {
        size,
        color: frame.theme.muted,
        align: 'center',
        baseline: 'top',
      });
    });
  }
}

function drawHorizontalBars<K extends string>(frame: Frame, options: BarsOptions<K>): void {
  const data = options.data;
  if (data.length === 0) {
    return;
  }
  const full = chartRect(frame, options);
  const card = options.card !== false;
  drawCard(frame, full, options.card);
  const size = labelSize(frame, options.fontSize);
  const padding = horizontalBarPadding(options, frame, size, cardMargin(card, size));
  const box = insetRect(full, padding);
  const domain = barsDomain(data, options.max);
  const paint = barPaint(options, { box, domain, size });
  if (options.showGrid !== false) {
    drawValueGridX({ frame, labelSize: size, format: paint.format }, box, domain);
  }
  data.forEach((datum, index) => drawHorizontalBar(frame, datum, index, paint));
}

export function drawBars<K extends string>(frame: Frame, options: BarsOptions<K>): void {
  if (options.orientation === 'vertical') {
    drawVerticalBars(frame, options);
    return;
  }
  drawHorizontalBars(frame, options);
}

interface RaceClock {
  index: number;
  k: number;
  position: number;
}

interface RaceStyle {
  box: Rect;
  domain: AxisDomain;
  k: number;
  top: number;
  rowHeight: number;
  barHeight: number;
  valuesA: readonly number[];
  valuesB: readonly number[];
  ranksA: readonly number[];
  ranksB: readonly number[];
  format: ValueFormatter;
  size: number;
  palette?: readonly string[];
  showValues: boolean;
}

function raceClock<K extends string>(
  options: BarRaceOptions<K>,
  frame: Frame,
  count: number,
): RaceClock {
  const startRef = options.at ?? 0;
  const start = resolveMarkerTime(startRef, frame.markers);
  const duration = options.duration ?? Math.max(1, (count - 1) * 1.2);
  frame.recordTimeUse({ kind: 'tween', ref: startRef, start, end: start + duration });
  const raw =
    count <= 1 || duration <= 0 ? 0 : clamp01((frame.time - start) / duration) * (count - 1);
  const index = Math.max(0, Math.min(Math.floor(raw), count - 2));
  return { index, k: easeInOutCubic(raw - index), position: raw };
}

function raceValues(rows: readonly RaceRow[], year: string | number): number[] {
  const key = String(year);
  return rows.map((row) => row.values[key] ?? 0);
}

function ranksOf(values: readonly number[]): number[] {
  const order = values
    .map((value, index) => ({ value, index }))
    .sort((a, b) => b.value - a.value || a.index - b.index);
  const ranks = new Array<number>(values.length).fill(0);
  order.forEach((entry, rank) => {
    ranks[entry.index] = rank;
  });
  return ranks;
}

function raceAlpha(rankA: number, rankB: number, top: number, k: number): number {
  if (rankA < top && rankB < top) {
    return 1;
  }
  return rankA < top ? 1 - k : k;
}

function drawRaceRow(frame: Frame, row: RaceRow, index: number, style: RaceStyle): void {
  const rankA = style.ranksA[index] ?? 0;
  const rankB = style.ranksB[index] ?? 0;
  if (rankA >= style.top && rankB >= style.top) {
    return;
  }
  const rank = lerp(Math.min(rankA, style.top), Math.min(rankB, style.top), style.k);
  const y = style.box.y + rank * style.rowHeight + (style.rowHeight - style.barHeight) / 2;
  const alpha = raceAlpha(rankA, rankB, style.top, style.k);
  const value = lerp(style.valuesA[index] ?? 0, style.valuesB[index] ?? 0, style.k);
  const width = Math.max(0, (value / style.domain.max) * style.box.width);
  const color = chartColor(frame, style.palette, index, row.color);
  const middle = y + style.barHeight / 2;
  frame.withAlpha(alpha, () => {
    frame.roundedRect([style.box.x, y, width, style.barHeight], style.barHeight * 0.22, {
      fill: color,
    });
    if (style.showValues) {
      frame.text(style.format(value), style.box.x + width + 12, middle, {
        size: style.size,
        weight: 600,
        align: 'left',
        baseline: 'middle',
      });
    }
    frame.text(row.label, style.box.x - 14, middle, {
      size: style.size,
      weight: 600,
      align: 'right',
      baseline: 'middle',
    });
  });
}

function raceStyle<K extends string>(
  options: BarRaceOptions<K>,
  layout: { box: Rect; size: number; clock: RaceClock },
): RaceStyle {
  const { box, size, clock } = layout;
  const valuesA = raceValues(options.rows, options.years[clock.index] ?? '');
  const valuesB = raceValues(options.rows, options.years[clock.index + 1] ?? '');
  const current = valuesA.map((value, index) => lerp(value, valuesB[index] ?? 0, clock.k));
  const top = options.top ?? 8;
  const rowHeight = box.height / top;
  return {
    box,
    domain: niceDomain(0, options.max ?? Math.max(0, ...current) * 1.06, 4),
    k: clock.k,
    top,
    rowHeight,
    barHeight: rowHeight * 0.7,
    valuesA,
    valuesB,
    ranksA: ranksOf(valuesA),
    ranksB: ranksOf(valuesB),
    format: valueFormatter(options),
    size,
    palette: options.palette,
    showValues: options.showValues !== false,
  };
}

function racePadding<K extends string>(
  frame: Frame,
  options: BarRaceOptions<K>,
  size: number,
  margin: number,
): Required<ChartPadding> {
  const labelled = options.stepLabel !== false;
  const top = size * (labelled ? 2.4 : 1.2) + margin;
  const bottom = options.showGrid === false ? size * 0.8 : size + 26;
  const left = longestLabel(frame, options.rows, size);
  return resolvePadding(options.padding, {
    top,
    right: size * 4 + margin,
    bottom: bottom + margin,
    left: left + margin,
  });
}

function drawRaceStepLabel(
  frame: Frame,
  years: readonly (string | number)[],
  clock: RaceClock,
  layout: { full: Rect; size: number; margin: number },
): void {
  const index = Math.min(years.length - 1, Math.max(0, Math.round(clock.position)));
  frame.text(
    String(years[index]),
    layout.full.x + layout.full.width - layout.margin,
    layout.full.y + layout.margin,
    {
      size: layout.size * 2,
      weight: 700,
      align: 'right',
      baseline: 'top',
      alpha: 0.92,
    },
  );
}

export function drawBarRace<K extends string>(frame: Frame, options: BarRaceOptions<K>): void {
  const rows = options.rows;
  const years = options.years;
  if (rows.length === 0 || years.length === 0) {
    return;
  }
  const full = chartRect(frame, options);
  const card = options.card !== false;
  drawCard(frame, full, options.card);
  const size = labelSize(frame, options.fontSize);
  const margin = cardMargin(card, size);
  const box = insetRect(full, racePadding(frame, options, size, margin));
  const clock = raceClock(options, frame, years.length);
  const style = raceStyle(options, { box, size, clock });
  if (options.showGrid !== false) {
    drawValueGridX({ frame, labelSize: size, format: style.format }, box, style.domain);
  }
  const clip = { x: full.x + 2, y: box.y, width: full.width - 4, height: box.height };
  frame.withClip({ rect: clip }, () => {
    rows.forEach((row, index) => drawRaceRow(frame, row, index, style));
  });
  if (options.stepLabel !== false) {
    drawRaceStepLabel(frame, years, clock, { full, size, margin });
  }
}

interface LineExtent {
  x: [number, number];
  y: [number, number];
  empty: boolean;
}

function lineExtent(series: readonly ChartSeries[]): LineExtent {
  let minX = Infinity;
  let maxX = -Infinity;
  let minY = Infinity;
  let maxY = -Infinity;
  for (const entry of series) {
    for (const [x, y] of entry.points) {
      minX = Math.min(minX, x);
      maxX = Math.max(maxX, x);
      minY = Math.min(minY, y);
      maxY = Math.max(maxY, y);
    }
  }
  if (!Number.isFinite(minX)) {
    return { x: [0, 1], y: [0, 1], empty: true };
  }
  return { x: [minX, maxX], y: [minY, maxY], empty: false };
}

function xDomainOf(extent: LineExtent): AxisDomain {
  const [min, max] = extent.x;
  if (!(max > min)) {
    return { min, max: min + 1, step: 1 };
  }
  return { min, max, step: niceStep(max - min, 4) };
}

function yDomainOf<K extends string>(options: LineChartOptions<K>, extent: LineExtent): AxisDomain {
  if (extent.empty) {
    return { min: 0, max: 1, step: 0.25 };
  }
  if (options.min === undefined && options.max === undefined) {
    return niceDomain(Math.min(0, extent.y[0]), extent.y[1], 4);
  }
  const start = options.min ?? Math.min(0, extent.y[0]);
  const end = options.max ?? extent.y[1];
  return { min: start, max: end, step: niceStep(end - start, 4) };
}

interface LineContext<K extends string> {
  frame: Frame;
  options: LineChartOptions<K>;
  full: Rect;
  box: Rect;
  xDomain: AxisDomain;
  yDomain: AxisDomain;
  size: number;
  margin: number;
  format: ValueFormatter;
  showLegend: boolean;
}

function lineLegendWidth<K extends string>(
  frame: Frame,
  options: LineChartOptions<K>,
  size: number,
): number {
  return options.series.reduce((width, entry) => {
    const textWidth = frame.measureText(entry.name, { size, weight: 600 });
    return width + size * 1.05 + textWidth + size * 1.4;
  }, 0);
}

function linePadding<K extends string>(
  options: LineChartOptions<K>,
  size: number,
  margin: number,
  legend: boolean,
): Required<ChartPadding> {
  const xTitle = options.axes?.x === undefined ? 0 : size * 1.4;
  const yTitle = options.axes?.y === undefined ? 0 : size * 1.5;
  return resolvePadding(options.padding, {
    top: margin + (legend ? size * 2.2 : size * 0.5),
    right: margin + size,
    bottom: margin + size * 1.9 + xTitle,
    left: margin + size * 2.6 + yTitle,
  });
}

function lineLayout<K extends string>(frame: Frame, options: LineChartOptions<K>): LineContext<K> {
  const full = chartRect(frame, options);
  const size = labelSize(frame, options.fontSize);
  const margin = cardMargin(options.card !== false, size);
  const showLegend = options.showLegend !== false && options.series.length > 1;
  const extent = lineExtent(options.series);
  return {
    frame,
    options,
    full,
    box: insetRect(full, linePadding(options, size, margin, showLegend)),
    xDomain: xDomainOf(extent),
    yDomain: yDomainOf(options, extent),
    size,
    margin,
    format: valueFormatter(options),
    showLegend,
  };
}

function drawLineLegend<K extends string>(context: LineContext<K>): void {
  const { frame, options, full, size, margin } = context;
  let x = full.x + margin + size * 0.3;
  const y = full.y + margin + size * 0.75;
  const style = {
    size,
    weight: 600,
    align: 'left' as const,
    baseline: 'middle' as const,
    color: frame.theme.foreground,
  };
  options.series.forEach((entry, index) => {
    const color = chartColor(frame, options.palette, index, entry.color);
    frame.circle([x + size * 0.35, y], size * 0.35, color);
    frame.text(entry.name, x + size * 1.05, y, style);
    x += size * 1.05 + frame.measureText(entry.name, style) + size * 1.4;
  });
}

function drawLineAxes<K extends string>(context: LineContext<K>): void {
  const { frame, options, box, xDomain, yDomain, size, format } = context;
  if (options.showGrid !== false) {
    drawValueGridY({ frame, labelSize: size, format }, box, yDomain);
  }
  tickValues(xDomain).forEach((value) => {
    frame.text(
      plainTick(value, xDomain.step),
      valueToX(box, xDomain, value),
      box.y + box.height + 10,
      {
        size,
        color: frame.theme.muted,
        align: 'center',
        baseline: 'top',
      },
    );
  });
  const axes = options.axes;
  if (axes?.x !== undefined) {
    frame.text(axes.x, box.x + box.width / 2, box.y + box.height + size * 1.9, {
      size,
      weight: 600,
      color: frame.theme.muted,
      align: 'center',
      baseline: 'top',
    });
  }
  if (axes?.y !== undefined) {
    drawYTitle(context, axes.y);
  }
}

function drawYTitle<K extends string>(context: LineContext<K>, title: string): void {
  const { frame, full, box, size, margin } = context;
  const { ctx } = frame;
  ctx.save();
  ctx.translate(full.x + margin + size * 0.65, box.y + box.height / 2);
  ctx.rotate(-Math.PI / 2);
  frame.text(title, 0, 0, {
    size,
    weight: 600,
    color: frame.theme.muted,
    align: 'center',
    baseline: 'middle',
  });
  ctx.restore();
}

function seriesPoints<K extends string>(context: LineContext<K>, entry: ChartSeries): Vec2[] {
  const { box, xDomain, yDomain } = context;
  return entry.points.map(([x, y]) => [valueToX(box, xDomain, x), valueToY(box, yDomain, y)]);
}

function traceCurve(ctx: CanvasRenderingContext2D, points: readonly Vec2[], smooth: boolean): void {
  if (points.length === 0) {
    return;
  }
  ctx.moveTo(points[0]![0], points[0]![1]);
  if (!smooth || points.length < 3) {
    for (let index = 1; index < points.length; index++) {
      ctx.lineTo(points[index]![0], points[index]![1]);
    }
    return;
  }
  for (let index = 0; index < points.length - 1; index++) {
    const previous = points[Math.max(0, index - 1)]!;
    const from = points[index]!;
    const to = points[index + 1]!;
    const after = points[Math.min(points.length - 1, index + 2)]!;
    ctx.bezierCurveTo(
      from[0] + (to[0] - previous[0]) / 6,
      from[1] + (to[1] - previous[1]) / 6,
      to[0] - (after[0] - from[0]) / 6,
      to[1] - (after[1] - from[1]) / 6,
      to[0],
      to[1],
    );
  }
}

function fillUnderCurve(area: {
  frame: Frame;
  points: readonly Vec2[];
  baseline: number;
  color: string;
  smooth: boolean;
}): void {
  const { frame, points, baseline, color, smooth } = area;
  if (points.length === 0) {
    return;
  }
  const { ctx } = frame;
  ctx.save();
  applyShapeStyle(ctx, { fill: color, alpha: 0.18 });
  ctx.beginPath();
  traceCurve(ctx, points, smooth);
  for (let index = points.length - 1; index >= 0; index--) {
    ctx.lineTo(points[index]![0], baseline);
  }
  ctx.closePath();
  ctx.fill();
  ctx.restore();
}

function strokeCurve(
  frame: Frame,
  points: readonly Vec2[],
  style: ShapeStyle,
  smooth: boolean,
): void {
  if (points.length === 0) {
    return;
  }
  const { ctx } = frame;
  ctx.save();
  applyShapeStyle(ctx, style);
  ctx.beginPath();
  traceCurve(ctx, points, smooth);
  ctx.stroke();
  ctx.restore();
}

function drawLinePoints(frame: Frame, points: readonly Vec2[], color: string, size: number): void {
  for (const point of points) {
    frame.circle(point, Math.max(3, size * 0.24), {
      fill: color,
      stroke: frame.theme.background,
      lineWidth: 2,
    });
  }
}

function chartClip(box: Rect, progress: number): Rect {
  return { x: box.x - 6, y: box.y - 12, width: box.width * progress + 6, height: box.height + 24 };
}

function drawSeries<K extends string>(
  context: LineContext<K>,
  entry: ChartSeries,
  index: number,
): void {
  const { frame, options, box, size } = context;
  const p = itemProgress(options, frame, index, options.series.length);
  if (p <= 0) {
    return;
  }
  const color = chartColor(frame, options.palette, index, entry.color);
  const points = seriesPoints(context, entry);
  const smooth = options.smooth === true;
  const paint = (): void => {
    if (options.area === true) {
      fillUnderCurve({ frame, points, baseline: box.y + box.height, color, smooth });
    }
    strokeCurve(frame, points, { stroke: color, width: options.lineWidth ?? 4 }, smooth);
    if (options.points === true) {
      drawLinePoints(frame, points, color, size);
    }
  };
  if (p >= 1) {
    paint();
    return;
  }
  frame.withClip({ rect: chartClip(box, p) }, paint);
}

export function drawLineChart<K extends string>(frame: Frame, options: LineChartOptions<K>): void {
  const context = lineLayout(frame, options);
  if (lineExtent(options.series).empty) {
    return;
  }
  drawCard(frame, context.full, options.card);
  if (context.showLegend) {
    drawLineLegend(context);
  }
  drawLineAxes(context);
  options.series.forEach((entry, index) => drawSeries(context, entry, index));
}

export function drawAreaChart<K extends string>(frame: Frame, options: AreaChartOptions<K>): void {
  drawLineChart(frame, { ...options, area: true });
}

interface DonutGeometry {
  center: Vec2;
  radius: number;
  thickness: number;
}

function drawDonutSlice(
  frame: Frame,
  geometry: DonutGeometry,
  arc: { from: number; to: number },
  color: string,
): void {
  if (arc.to <= arc.from) {
    return;
  }
  const [cx, cy] = geometry.center;
  const inner = geometry.radius * (1 - geometry.thickness);
  const { ctx } = frame;
  ctx.save();
  ctx.beginPath();
  ctx.arc(cx, cy, geometry.radius, arc.from, arc.to);
  if (inner > 0.5) {
    ctx.arc(cx, cy, inner, arc.to, arc.from, true);
  } else {
    ctx.lineTo(cx, cy);
  }
  ctx.closePath();
  ctx.fillStyle = color;
  ctx.fill();
  ctx.restore();
}

function donutLegendValue(
  datum: BarDatum,
  total: number,
  options: { unit?: string; valueFormat?: ValueFormatter },
): string {
  if (options.valueFormat !== undefined) {
    return options.valueFormat(datum.value);
  }
  if (options.unit !== undefined) {
    return `${formatCompact(datum.value)}${options.unit}`;
  }
  return `${Math.round((datum.value / total) * 100)}%`;
}

function donutLegendAt<K extends string>(
  options: DonutOptions<K>,
  size: number,
  center: Vec2,
  radius: number,
): Vec2 {
  return options.legendAt ?? [center[0] + radius + size * 2.2, center[1]];
}

function donutLegendWidth<K extends string>(
  frame: Frame,
  options: DonutOptions<K>,
  size: number,
): number {
  const labelWidth = Math.max(
    ...options.data.map((datum) => frame.measureText(datum.label, { size, weight: 600 })),
  );
  return size * 1.5 + labelWidth + size * 0.9 + size * 3.2;
}

function drawDonutCard<K extends string>(
  frame: Frame,
  options: DonutOptions<K>,
  geometry: DonutGeometry,
  size: number,
): void {
  if (options.card === false) {
    return;
  }
  const pad = size * 1.2;
  const legend = options.legend !== false;
  const at = donutLegendAt(options, size, geometry.center, geometry.radius);
  const left = geometry.center[0] - geometry.radius - pad;
  const right = legend
    ? at[0] + donutLegendWidth(frame, options, size)
    : geometry.center[0] + geometry.radius + pad;
  const top = geometry.center[1] - geometry.radius - pad;
  const bottom = geometry.center[1] + geometry.radius + pad;
  drawCard(frame, { x: left, y: top, width: right - left, height: bottom - top }, options.card);
}

function drawDonutCenter<K extends string>(
  frame: Frame,
  options: DonutOptions<K>,
  size: number,
): void {
  const center = options.center ?? [frame.width * 0.36, frame.height * 0.56];
  const [cx, cy] = center;
  if (options.centerValue !== undefined) {
    frame.text(
      options.centerValue,
      cx,
      cy + (options.centerLabel === undefined ? 0 : size * 0.65),
      {
        size: size * 2.3,
        weight: 700,
        align: 'center',
        baseline: 'middle',
      },
    );
  }
  if (options.centerLabel !== undefined) {
    frame.text(options.centerLabel, cx, cy - (options.centerValue === undefined ? 0 : size * 1.1), {
      size,
      color: frame.theme.muted,
      align: 'center',
      baseline: 'middle',
    });
  }
}

function drawDonutLegend<K extends string>(
  frame: Frame,
  options: DonutOptions<K>,
  layout: { total: number; size: number; geometry: DonutGeometry },
): void {
  const { total, size, geometry } = layout;
  const data = options.data;
  const [x, centerY] = donutLegendAt(options, size, geometry.center, geometry.radius);
  const rowHeight = size * 2.1;
  const top = centerY - ((data.length - 1) * rowHeight) / 2;
  const labelWidth = Math.max(
    ...data.map((datum) => frame.measureText(datum.label, { size, weight: 600 })),
  );
  const valueX = x + size * 1.5 + labelWidth + size * 0.9;
  data.forEach((datum, index) => {
    const y = top + index * rowHeight;
    const color = chartColor(frame, options.palette, index, datum.color);
    frame.roundedRect([x, y - size * 0.5, size, size], size * 0.25, { fill: color });
    frame.text(datum.label, x + size * 1.5, y, {
      size,
      weight: 600,
      align: 'left',
      baseline: 'middle',
    });
    frame.text(donutLegendValue(datum, total, options), valueX, y, {
      size,
      color: frame.theme.muted,
      align: 'left',
      baseline: 'middle',
    });
  });
}

function donutGeometry<K extends string>(frame: Frame, options: DonutOptions<K>): DonutGeometry {
  return {
    center: options.center ?? [frame.width * 0.36, frame.height * 0.56],
    radius: options.radius ?? Math.round(Math.min(frame.width, frame.height) * 0.22),
    thickness: clamp01(options.thickness ?? 0.36),
  };
}

function drawDonutSlices<K extends string>(
  frame: Frame,
  options: DonutOptions<K>,
  layout: { geometry: DonutGeometry; total: number },
): void {
  const { geometry, total } = layout;
  const gap = options.gap ?? 0.025;
  let angle = options.startAngle ?? -Math.PI / 2;
  options.data.forEach((datum, index) => {
    const sweep = (datum.value / total) * Math.PI * 2;
    const p = itemProgress(options, frame, index, options.data.length);
    const from = angle + gap / 2;
    const to = angle + sweep - gap / 2;
    const arc = { from, to: from + Math.max(0, to - from) * p };
    drawDonutSlice(frame, geometry, arc, chartColor(frame, options.palette, index, datum.color));
    angle += sweep;
  });
}

export function drawDonut<K extends string>(frame: Frame, options: DonutOptions<K>): void {
  const data = options.data;
  if (data.length === 0) {
    return;
  }
  const total = data.reduce((sum, datum) => sum + datum.value, 0);
  if (total <= 0) {
    return;
  }
  const size = labelSize(frame, options.fontSize);
  const geometry = donutGeometry(frame, options);
  drawDonutCard(frame, options, geometry, size);
  drawDonutSlices(frame, options, { geometry, total });
  drawDonutCenter(frame, options, size);
  if (options.legend !== false) {
    drawDonutLegend(frame, options, { total, size, geometry });
  }
}

type RGB = [number, number, number];

function parseHexColor(value: string): RGB | undefined {
  const raw = value.slice(1);
  if (raw.length === 3) {
    const [r, g, b] = raw.split('').map((part) => Number.parseInt(part + part, 16));
    return r === undefined || g === undefined || b === undefined ? undefined : [r, g, b];
  }
  if (raw.length === 6) {
    const value6 = Number.parseInt(raw, 16);
    return Number.isNaN(value6)
      ? undefined
      : [(value6 >> 16) & 255, (value6 >> 8) & 255, value6 & 255];
  }
  return undefined;
}

function parseRgbColor(value: string): RGB | undefined {
  const match = /^rgba?\(([^)]+)\)$/.exec(value.trim());
  if (match === null) {
    return undefined;
  }
  const parts = match[1]!.split(',').map((part) => Number.parseFloat(part));
  if (parts.length < 3 || parts.some((part) => Number.isNaN(part))) {
    return undefined;
  }
  return [parts[0]!, parts[1]!, parts[2]!];
}

function parseColor(value: string): RGB | undefined {
  const text = value.trim();
  return text.startsWith('#') ? parseHexColor(text) : parseRgbColor(text);
}

function mixColors(from: string, to: string, k: number): string {
  const a = parseColor(from);
  const b = parseColor(to);
  if (a === undefined || b === undefined) {
    return k < 0.5 ? from : to;
  }
  const channel = (index: number): number => Math.round(a[index]! + (b[index]! - a[index]!) * k);
  return `rgb(${channel(0)}, ${channel(1)}, ${channel(2)})`;
}

function sampleStops(stops: readonly [number, string][], t: number): string {
  const first = stops[0]!;
  if (t <= first[0]) {
    return first[1];
  }
  for (let index = 1; index < stops.length; index++) {
    const previous = stops[index - 1]!;
    const next = stops[index]!;
    if (t <= next[0]) {
      const span = next[0] - previous[0];
      return mixColors(previous[1], next[1], span <= 0 ? 1 : (t - previous[0]) / span);
    }
  }
  return stops[stops.length - 1]![1];
}

export function colorScale(
  stops: readonly [number, string][],
  domain: readonly [number, number],
): (value: number) => string {
  if (stops.length === 0) {
    throw new Error('colorScale needs at least one stop');
  }
  const sorted = [...stops].sort((a, b) => a[0] - b[0]);
  const span = domain[1] - domain[0];
  return (value) => {
    const t = span === 0 ? 0 : clamp01((value - domain[0]) / span);
    return sampleStops(sorted, t);
  };
}

export function choroplethStyle(
  values: Record<string, number>,
  options: ChoroplethOptions,
): GeoJSONStyle {
  const key = options.key ?? 'name';
  const missing = options.missing ?? 'rgba(128, 140, 160, 0.35)';
  return {
    featureStyle: (feature) => {
      const raw = feature.properties?.[key] ?? feature.id;
      const value =
        raw === undefined || raw === null || !Object.hasOwn(values, String(raw))
          ? undefined
          : values[String(raw)];
      return { fill: value === undefined ? missing : options.scale(value) };
    },
  };
}
