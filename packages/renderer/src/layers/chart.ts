/** @layout Declarative chart layers: bars, bar race, line/area charts, donut, color scales, choropleth */

import type { Frame } from '../core/frame.ts';
import { type ElementLayer, LAYER_ELEMENT, type LayerTimingOptions } from '../core/layer.ts';
import {
  type AreaChartOptions,
  type BarRaceOptions,
  type BarsOptions,
  type DonutOptions,
  drawAreaChart,
  drawBarRace,
  drawBars,
  drawDonut,
  drawLineChart,
  type LineChartOptions,
} from '../draw/chart.ts';

export * from '../draw/chart.ts';

const TIMING_KEYS = ['at', 'dur', 'until', 'enter', 'exit', 'alpha', 'name', 'when'] as const;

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

export function bars<K extends string = string>(options: BarsOptions<K>): ElementLayer<K> {
  return chartElement('bars', options, (frame) => drawBars(frame, options));
}

export function barRace<K extends string = string>(options: BarRaceOptions<K>): ElementLayer<K> {
  return chartElement('barRace', options, (frame) => drawBarRace(frame, options));
}

export function lineChart<K extends string = string>(
  options: LineChartOptions<K>,
): ElementLayer<K> {
  return chartElement('lineChart', options, (frame) => drawLineChart(frame, options));
}

export function areaChart<K extends string = string>(
  options: AreaChartOptions<K>,
): ElementLayer<K> {
  return chartElement('areaChart', options, (frame) => drawAreaChart(frame, options));
}

export function donut<K extends string = string>(options: DonutOptions<K>): ElementLayer<K> {
  return chartElement('donut', options, (frame) => drawDonut(frame, options));
}
