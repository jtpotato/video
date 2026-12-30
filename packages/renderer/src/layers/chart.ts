/** @layout Declarative chart layers: bars, bar race, line/area charts, donut, color scales, choropleth */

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
import { type ElementLayer, LAYER_ELEMENT, type LayerTimingOptions } from '../core/layer.ts';
import { resolveMarkerTime, type TimeRef } from '../core/timeline.ts';
import {
  applyShapeStyle,
  type Rect,
  type RectLike,
  type ShapeStyle,
  toRect,
} from '../draw/shapes.ts';
import type { GeoJSONFeature } from '../map/geojson.ts';

export interface ChartReveal<K extends string = string> {
  at: TimeRef<K>;
  duration?: number;
  stagger?: number;
  ease?: Easing;
}

export interface ChartPadding {
  top?: number;
  right?: number;
  bottom?: number;
  left?: number;
}

export type ValueFormatter = (value: number) => string;

export interface BarDatum {
  label: string;
  value: number;
  color?: string;
}

export interface SeriesSpec {
  label: string;
  color?: string;
  values: readonly number[];
}

interface ProgressSource<K extends string = string> {
  progress?: Animatable<number, K>;
  reveal?: ChartReveal<K>;
}

export interface BarsOptions<K extends string = string>
  extends LayerTimingOptions<K>, ProgressSource<K> {
  rect: RectLike;
  data: readonly BarDatum[];
  orientation?: 'vertical' | 'horizontal';
  palette?: readonly string[];
  showLabels?: boolean;
  showValues?: boolean;
  showGrid?: boolean;
  max?: number;
  gap?: number;
  radius?: number;
  fontSize?: number;
  valueFormat?: ValueFormatter;
  padding?: ChartPadding;
}

export interface BarRaceOptions<K extends string = string> extends LayerTimingOptions<K> {
  rect: RectLike;
  data: readonly SeriesSpec[];
  steps?: readonly string[];
  start?: TimeRef<K>;
  end?: TimeRef<K>;
  pace?: number;
  top?: number;
  max?: number;
  showValues?: boolean;
  showGrid?: boolean;
  stepLabel?: boolean;
  palette?: readonly string[];
  fontSize?: number;
  valueFormat?: ValueFormatter;
  padding?: ChartPadding;
}

export interface LineChartOptions<K extends string = string>
  extends LayerTimingOptions<K>, ProgressSource<K> {
  rect: RectLike;
  series: readonly SeriesSpec[];
  labels?: readonly string[];
  smooth?: boolean;
  palette?: readonly string[];
  points?: boolean;
  showLabels?: boolean;
  showGrid?: boolean;
  showLegend?: boolean;
  area?: boolean;
  stacked?: boolean;
  min?: number;
  max?: number;
  lineWidth?: number;
  fontSize?: number;
  valueFormat?: ValueFormatter;
  padding?: ChartPadding;
}

export type AreaChartOptions<K extends string = string> = LineChartOptions<K>;

export interface DonutOptions<K extends string = string>
  extends LayerTimingOptions<K>, ProgressSource<K> {
  center: Vec2;
  radius: number;
  data: readonly BarDatum[];
  thickness?: number;
  startAngle?: number;
  gap?: number;
  palette?: readonly string[];
  centerLabel?: string;
  centerValue?: string;
  legend?: boolean;
  legendAt?: Vec2;
  fontSize?: number;
  valueFormat?: ValueFormatter;
}

export interface ChoroplethOptions {
  stops?: readonly [number, string][];
  domain?: readonly [number, number];
  property?: string | ((feature: GeoJSONFeature) => string | number | undefined);
  missing?: string;
  base?: ShapeStyle;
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

const TIMING_KEYS = ['at', 'dur', 'until', 'enter', 'exit', 'alpha', 'name', 'when'] as const;
const DEFAULT_PALETTE = ['#ffcf5c', '#ff6b8b', '#7be3a1', '#b58cff', '#ff9f6b', '#7aa2ff'];
const DEFAULT_STOPS: readonly [number, string][] = [
  [0, '#16305c'],
  [0.55, '#2f86d3'],
  [1, '#8fe9ff'],
];

function extractTiming<K extends string>(options: object): LayerTimingOptions<K> {
  const record = options as Record<string, unknown>;
  const timing: Record<string, unknown> = {};
  for (const key of TIMING_KEYS) {
    if (record[key] !== undefined) {
      timing[key] = record[key];
    }
  }
  return timing as LayerTimingOptions<K>;
}

function chartElement<K extends string>(
  kind: string,
  options: object,
  draw: (frame: Frame) => void,
): ElementLayer<K> {
  return { ...extractTiming<K>(options), [LAYER_ELEMENT]: true, kind, draw };
}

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
  return size ?? Math.max(12, Math.round(frame.theme.fontSize.label * 0.8));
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

function itemProgress<K extends string>(
  source: ProgressSource<K>,
  frame: Frame,
  index: number,
  count: number,
): number {
  if (source.reveal !== undefined) {
    const { at, duration = 0.9, stagger = 0, ease } = source.reveal;
    const start = resolveMarkerTime(at, frame.markers);
    frame.recordTimeUse({
      kind: 'tween',
      ref: at,
      start,
      end: start + duration + stagger * Math.max(0, count - 1),
    });
    return tween(frame.time, start + index * stagger, duration, ease ?? MOTION_EASE);
  }
  if (source.progress !== undefined) {
    return clamp01(resolveAnimatable(source.progress, frame));
  }
  return 1;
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

function decimalsOf(step: number): number {
  const text = String(step);
  const dot = text.indexOf('.');
  return dot < 0 || text.includes('e') ? 0 : text.length - dot - 1;
}

function tickLabel(value: number, step: number): string {
  const decimals = decimalsOf(step);
  return decimals > 0 ? value.toFixed(decimals) : formatCompact(Math.round(value));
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

function drawBarLabelsX(axis: {
  frame: Frame;
  data: readonly BarDatum[];
  box: Rect;
  size: number;
}): void {
  const { frame, data, box, size } = axis;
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

function barPaint<K extends string>(
  options: BarsOptions<K>,
  layout: { box: Rect; domain: AxisDomain; size: number },
): BarPaint<K> {
  const { box, domain, size } = layout;
  const vertical = options.orientation !== 'horizontal';
  const slot = (vertical ? box.width : box.height) / options.data.length;
  const gap = clamp01(options.gap ?? 0.3);
  const thickness = slot * (1 - gap);
  return {
    options,
    box,
    domain,
    format: options.valueFormat ?? formatCompact,
    size,
    slot,
    gap,
    thickness,
    radius: options.radius ?? Math.min(8, thickness * 0.22),
    zero: vertical ? valueToY(box, domain, 0) : valueToX(box, domain, 0),
  };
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

function verticalBarPadding(
  settings: { padding?: ChartPadding; showGrid: boolean; showLabels: boolean },
  size: number,
): Required<ChartPadding> {
  const bottom = settings.showLabels ? size + 26 : size * 0.8;
  const left = settings.showGrid ? size * 2.6 : size * 0.8;
  return resolvePadding(settings.padding, { top: size * 1.2, right: size, bottom, left });
}

function horizontalBarPadding<K extends string>(
  options: BarsOptions<K>,
  frame: Frame,
  size: number,
  showGrid: boolean,
): Required<ChartPadding> {
  const left = options.showLabels === false ? size * 0.8 : longestLabel(frame, options.data, size);
  const bottom = showGrid ? size + 26 : size * 0.8;
  const right = options.showValues === false ? size : size * 3.4;
  return resolvePadding(options.padding, { top: size * 1.2, right, bottom, left });
}

function longestLabel(frame: Frame, data: readonly BarDatum[], size: number): number {
  const widest = data.reduce(
    (width, datum) => Math.max(width, frame.measureText(datum.label, { size })),
    0,
  );
  return Math.max(48, widest + 24);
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

function drawVerticalBars<K extends string>(frame: Frame, options: BarsOptions<K>): void {
  const data = options.data;
  if (data.length === 0) {
    return;
  }
  const size = labelSize(frame, options.fontSize);
  const showGrid = options.showGrid !== false;
  const showLabels = options.showLabels !== false;
  const padding = verticalBarPadding({ padding: options.padding, showGrid, showLabels }, size);
  const box = insetRect(toRect(options.rect), padding);
  const domain = barsDomain(data, options.max);
  const paint = barPaint(options, { box, domain, size });
  if (showGrid) {
    drawValueGridY({ frame, labelSize: size, format: paint.format }, box, domain);
  }
  data.forEach((datum, index) => drawVerticalBar(frame, datum, index, paint));
  if (showLabels) {
    drawBarLabelsX({ frame, data, box, size });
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

function drawHorizontalBars<K extends string>(frame: Frame, options: BarsOptions<K>): void {
  const data = options.data;
  if (data.length === 0) {
    return;
  }
  const size = labelSize(frame, options.fontSize);
  const showGrid = options.showGrid !== false;
  const padding = horizontalBarPadding(options, frame, size, showGrid);
  const box = insetRect(toRect(options.rect), padding);
  const domain = barsDomain(data, options.max);
  const paint = barPaint(options, { box, domain, size });
  if (showGrid) {
    drawValueGridX({ frame, labelSize: size, format: paint.format }, box, domain);
  }
  data.forEach((datum, index) => drawHorizontalBar(frame, datum, index, paint));
}

export function bars<K extends string = string>(options: BarsOptions<K>): ElementLayer<K> {
  return chartElement('bars', options, (frame) =>
    options.orientation === 'horizontal'
      ? drawHorizontalBars(frame, options)
      : drawVerticalBars(frame, options),
  );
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

function seriesCount(series: readonly SeriesSpec[]): number {
  return series.reduce((count, entry) => Math.max(count, entry.values.length), 0);
}

function raceValues(data: readonly SeriesSpec[], step: number): number[] {
  return data.map((entry) => entry.values[step] ?? 0);
}

function raceClock<K extends string>(
  options: BarRaceOptions<K>,
  frame: Frame,
  steps: number,
): RaceClock {
  const startRef = options.start ?? options.at ?? 0;
  const start = resolveMarkerTime(startRef, frame.markers);
  const pace = options.pace ?? 1.2;
  const end =
    options.end !== undefined
      ? resolveMarkerTime(options.end, frame.markers)
      : start + Math.max(0, steps - 1) * pace;
  frame.recordTimeUse({ kind: 'tween', ref: startRef, start, end });
  const span = end - start;
  const raw = steps <= 1 || span <= 0 ? 0 : clamp01((frame.time - start) / span) * (steps - 1);
  const index = Math.max(0, Math.min(Math.floor(raw), steps - 2));
  return { index, k: easeInOutCubic(raw - index), position: raw };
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

function drawRaceRow(frame: Frame, datum: SeriesSpec, index: number, style: RaceStyle): void {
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
  const color = chartColor(frame, style.palette, index, datum.color);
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
    frame.text(datum.label, style.box.x - 14, middle, {
      size: style.size,
      weight: 600,
      align: 'right',
      baseline: 'middle',
    });
  });
}

function raceLabelWidth(frame: Frame, data: readonly SeriesSpec[], size: number): number {
  const widest = data.reduce(
    (width, entry) => Math.max(width, frame.measureText(entry.label, { size })),
    0,
  );
  return Math.max(64, widest + 28);
}

function drawRaceStepLabel(
  frame: Frame,
  steps: readonly string[],
  clock: RaceClock,
  layout: { full: Rect; size: number },
): void {
  const index = Math.min(steps.length - 1, Math.max(0, Math.round(clock.position)));
  frame.text(steps[index]!, layout.full.x + layout.full.width, layout.full.y, {
    size: layout.size * 2.1,
    weight: 700,
    align: 'right',
    baseline: 'top',
    alpha: 0.92,
  });
}

function raceStyle<K extends string>(
  options: BarRaceOptions<K>,
  layout: { data: readonly SeriesSpec[]; box: Rect; size: number; clock: RaceClock },
): RaceStyle {
  const { data, box, size, clock } = layout;
  const valuesA = raceValues(data, clock.index);
  const valuesB = raceValues(data, clock.index + 1);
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
    format: options.valueFormat ?? formatCompact,
    size,
    palette: options.palette,
    showValues: options.showValues !== false,
  };
}

function racePadding(
  frame: Frame,
  metrics: { size: number; showGrid: boolean; steps?: readonly string[]; padding?: ChartPadding },
  data: readonly SeriesSpec[],
): Required<ChartPadding> {
  const top = metrics.steps === undefined ? metrics.size * 1.4 : metrics.size * 2.4;
  const bottom = metrics.showGrid ? metrics.size + 26 : metrics.size * 0.8;
  const left = raceLabelWidth(frame, data, metrics.size);
  return resolvePadding(metrics.padding, {
    top,
    right: metrics.size * 4,
    bottom,
    left,
  });
}

function drawBarRace<K extends string>(frame: Frame, options: BarRaceOptions<K>): void {
  const data = options.data;
  const steps = seriesCount(data);
  if (steps === 0) {
    return;
  }
  const full = toRect(options.rect);
  const size = labelSize(frame, options.fontSize);
  const showGrid = options.showGrid !== false;
  const padding = racePadding(
    frame,
    { size, showGrid, steps: options.steps, padding: options.padding },
    data,
  );
  const box = insetRect(full, padding);
  const clock = raceClock(options, frame, steps);
  const style = raceStyle(options, { data, box, size, clock });
  if (showGrid) {
    drawValueGridX({ frame, labelSize: size, format: style.format }, box, style.domain);
  }
  const clip = { x: full.x, y: box.y, width: full.width, height: box.height };
  frame.withClip({ rect: clip }, () => {
    data.forEach((datum, index) => drawRaceRow(frame, datum, index, style));
  });
  if (options.steps !== undefined && options.stepLabel !== false) {
    drawRaceStepLabel(frame, options.steps, clock, { full, size });
  }
}

export function barRace<K extends string = string>(options: BarRaceOptions<K>): ElementLayer<K> {
  return chartElement('barRace', options, (frame) => drawBarRace(frame, options));
}

interface LineFlags {
  grid: boolean;
  labels: boolean;
  legend: boolean;
}

interface LineContext<K extends string> {
  frame: Frame;
  options: LineChartOptions<K>;
  full: Rect;
  box: Rect;
  domain: AxisDomain;
  count: number;
  size: number;
  flags: LineFlags;
}

function xPosition(box: Rect, count: number, index: number): number {
  return count <= 1 ? box.x + box.width / 2 : box.x + (index / (count - 1)) * box.width;
}

function drawCategoryLabels(axis: {
  frame: Frame;
  labels: readonly string[];
  box: Rect;
  count: number;
  size: number;
}): void {
  const { frame, labels, box, count, size } = axis;
  if (labels.length === 0) {
    return;
  }
  const widest = labels.reduce(
    (width, label) => Math.max(width, frame.measureText(label, { size })),
    0,
  );
  const step = Math.max(1, Math.ceil(((widest + 16) * labels.length) / Math.max(1, box.width)));
  labels.forEach((label, index) => {
    if (index % step !== 0) {
      return;
    }
    frame.text(label, xPosition(box, count, index), box.y + box.height + 14, {
      size,
      color: frame.theme.muted,
      align: 'center',
      baseline: 'top',
    });
  });
}

function stackedRows(series: readonly SeriesSpec[]): number[][] {
  const count = seriesCount(series);
  const totals = new Array<number>(count).fill(0);
  return series.map((entry) => {
    for (let index = 0; index < count; index++) {
      totals[index] = totals[index]! + (entry.values[index] ?? 0);
    }
    return [...totals];
  });
}

function extentOf(rows: readonly (readonly number[])[]): [number, number] | undefined {
  let lo = Infinity;
  let hi = -Infinity;
  for (const row of rows) {
    for (const value of row) {
      lo = Math.min(lo, value);
      hi = Math.max(hi, value);
    }
  }
  return Number.isFinite(lo) ? [lo, hi] : undefined;
}

function lineDomain<K extends string>(options: LineChartOptions<K>): AxisDomain {
  const rows =
    options.stacked === true ? stackedRows(options.series) : options.series.map((s) => s.values);
  const extent = extentOf(rows);
  if (extent === undefined) {
    return { min: 0, max: 1, step: 0.25 };
  }
  if (options.min === undefined && options.max === undefined) {
    return niceDomain(Math.min(0, extent[0]), extent[1], 4);
  }
  const start = options.min ?? Math.min(0, extent[0]);
  const end = options.max ?? extent[1];
  return { min: start, max: end, step: niceStep(end - start, 4) };
}

function seriesPoints<K extends string>(context: LineContext<K>, index: number): Vec2[] {
  const { options, box, domain, count } = context;
  const series = options.series[index]!;
  const stacked = options.stacked === true ? stackedRows(options.series) : undefined;
  const values = stacked === undefined ? series.values : (stacked[index] ?? []);
  return values.map((value, i) => [xPosition(box, count, i), valueToY(box, domain, value)]);
}

function areaBaseline<K extends string>(context: LineContext<K>, index: number): Vec2[] {
  const { options, box, domain, count } = context;
  if (options.stacked === true && index > 0) {
    const previous = stackedRows(options.series)[index - 1] ?? [];
    return previous.map((value, i) => [xPosition(box, count, i), valueToY(box, domain, value)]);
  }
  const zeroY = valueToY(box, domain, 0);
  const length = options.series[index]!.values.length;
  return Array.from({ length }, (_, i) => [xPosition(box, count, i), zeroY]);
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

function fillArea(area: {
  frame: Frame;
  top: readonly Vec2[];
  bottom: readonly Vec2[];
  color: string;
  smooth: boolean;
}): void {
  const { frame, top, bottom, color, smooth } = area;
  if (top.length === 0 || bottom.length === 0) {
    return;
  }
  const { ctx } = frame;
  ctx.save();
  applyShapeStyle(ctx, { fill: color, alpha: 0.18 });
  ctx.beginPath();
  traceCurve(ctx, top, smooth);
  for (let index = bottom.length - 1; index >= 0; index--) {
    ctx.lineTo(bottom[index]![0], bottom[index]![1]);
  }
  ctx.closePath();
  ctx.fill();
  ctx.restore();
}

function strokeSeries(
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
    frame.circle(point, Math.max(3, size * 0.26), {
      fill: color,
      stroke: frame.theme.background,
      lineWidth: 2,
    });
  }
}

function drawSeries<K extends string>(
  context: LineContext<K>,
  series: SeriesSpec,
  index: number,
): void {
  const { frame, options, box, size } = context;
  const p = itemProgress(options, frame, index, options.series.length);
  if (p <= 0) {
    return;
  }
  const color = chartColor(frame, options.palette, index, series.color);
  const points = seriesPoints(context, index);
  const smooth = options.smooth === true;
  const paint = (): void => {
    if (options.area === true) {
      fillArea({ frame, top: points, bottom: areaBaseline(context, index), color, smooth });
    }
    strokeSeries(frame, points, { stroke: color, width: options.lineWidth ?? 4 }, smooth);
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

function chartClip(box: Rect, progress: number): Rect {
  return { x: box.x - 6, y: box.y - 12, width: box.width * progress + 6, height: box.height + 24 };
}

function drawLineLegend<K extends string>(context: LineContext<K>): void {
  const { frame, options, full, size } = context;
  let x = full.x;
  const y = full.y + size * 0.7;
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
    frame.text(entry.label, x + size * 1.05, y, style);
    x += size * 1.05 + frame.measureText(entry.label, style) + size * 1.4;
  });
}

function hasLabels<K extends string>(options: LineChartOptions<K>): boolean {
  return options.showLabels !== false && (options.labels?.length ?? 0) > 0;
}

function lineFlags<K extends string>(options: LineChartOptions<K>): LineFlags {
  return {
    grid: options.showGrid !== false,
    labels: hasLabels(options),
    legend: options.showLegend !== false && options.series.length > 1,
  };
}

function linePadding<K extends string>(
  options: LineChartOptions<K>,
  size: number,
  flags: LineFlags,
): Required<ChartPadding> {
  const top = flags.legend ? size * 2.4 : size * 1.2;
  const bottom = flags.labels ? size + 26 : size * 0.8;
  const left = flags.grid ? size * 2.6 : size * 0.8;
  return resolvePadding(options.padding, { top, right: size, bottom, left });
}

function lineLayout<K extends string>(frame: Frame, options: LineChartOptions<K>): LineContext<K> {
  const full = toRect(options.rect);
  const size = labelSize(frame, options.fontSize);
  const flags = lineFlags(options);
  const box = insetRect(full, linePadding(options, size, flags));
  return {
    frame,
    options,
    full,
    box,
    domain: lineDomain(options),
    count: seriesCount(options.series),
    size,
    flags,
  };
}

function drawLineChart<K extends string>(frame: Frame, options: LineChartOptions<K>): void {
  const context = lineLayout(frame, options);
  if (context.count === 0) {
    return;
  }
  const { box, domain, count, size, flags } = context;
  if (flags.legend) {
    drawLineLegend(context);
  }
  const format = options.valueFormat ?? formatCompact;
  if (flags.grid) {
    drawValueGridY({ frame, labelSize: size, format }, box, domain);
  }
  if (flags.labels) {
    drawCategoryLabels({ frame, labels: options.labels ?? [], box, count, size });
  }
  options.series.forEach((series, index) => drawSeries(context, series, index));
}

export function lineChart<K extends string = string>(
  options: LineChartOptions<K>,
): ElementLayer<K> {
  return chartElement('lineChart', options, (frame) => drawLineChart(frame, options));
}

export function areaChart<K extends string = string>(
  options: AreaChartOptions<K>,
): ElementLayer<K> {
  const merged = { ...options, area: true };
  return chartElement('areaChart', merged, (frame) => drawLineChart(frame, merged));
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

function drawDonutCenter<K extends string>(
  frame: Frame,
  options: DonutOptions<K>,
  size: number,
): void {
  const [cx, cy] = options.center;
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
  total: number,
  size: number,
): void {
  const data = options.data;
  const [x, centerY] = options.legendAt ?? [
    options.center[0] + options.radius + size * 2.4,
    options.center[1],
  ];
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
    const value = options.valueFormat
      ? options.valueFormat(datum.value)
      : `${Math.round((datum.value / total) * 100)}%`;
    frame.text(value, valueX, y, {
      size,
      color: frame.theme.muted,
      align: 'left',
      baseline: 'middle',
    });
  });
}

function drawDonut<K extends string>(frame: Frame, options: DonutOptions<K>): void {
  const data = options.data;
  if (data.length === 0) {
    return;
  }
  const total = data.reduce((sum, datum) => sum + datum.value, 0);
  if (total <= 0) {
    return;
  }
  const size = labelSize(frame, options.fontSize);
  const geometry: DonutGeometry = {
    center: options.center,
    radius: options.radius,
    thickness: clamp01(options.thickness ?? 0.36),
  };
  const gap = options.gap ?? 0.025;
  let angle = options.startAngle ?? -Math.PI / 2;
  data.forEach((datum, index) => {
    const sweep = (datum.value / total) * Math.PI * 2;
    const p = itemProgress(options, frame, index, data.length);
    const from = angle + gap / 2;
    const to = angle + sweep - gap / 2;
    const arc = { from, to: from + Math.max(0, to - from) * p };
    drawDonutSlice(frame, geometry, arc, chartColor(frame, options.palette, index, datum.color));
    angle += sweep;
  });
  drawDonutCenter(frame, options, size);
  if (options.legend !== false) {
    drawDonutLegend(frame, options, total, size);
  }
}

export function donut<K extends string = string>(options: DonutOptions<K>): ElementLayer<K> {
  return chartElement('donut', options, (frame) => drawDonut(frame, options));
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

function featureKey(
  feature: GeoJSONFeature,
  property: ChoroplethOptions['property'],
): string | undefined {
  if (typeof property === 'function') {
    const value = property(feature);
    return value === undefined ? undefined : String(value);
  }
  const value = feature.properties?.[property ?? 'name'] ?? feature.id;
  return value === undefined || value === null ? undefined : String(value);
}

export function choroplethStyle(
  values: Record<string, number>,
  options: ChoroplethOptions = {},
): (feature: GeoJSONFeature, index: number) => ShapeStyle {
  const numbers = Object.values(values);
  const fallback: readonly [number, number] = [0, 1];
  const extent: readonly [number, number] =
    numbers.length === 0 ? fallback : [Math.min(...numbers), Math.max(...numbers)];
  const scale = colorScale(options.stops ?? DEFAULT_STOPS, options.domain ?? extent);
  const missing = options.missing ?? '#22304b';
  return (feature) => {
    const key = featureKey(feature, options.property);
    const value = key !== undefined && Object.hasOwn(values, key) ? values[key] : undefined;
    return { ...options.base, fill: value === undefined ? missing : scale(value) };
  };
}
