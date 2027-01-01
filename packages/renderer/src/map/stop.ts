/** @layout Journey stop model: symbols, labels, station stops, and stop draw helpers */

import { type Camera, mapScale, type Vec2 } from '../core/camera.ts';
import type { Frame } from '../core/frame.ts';
import {
  drawLabel,
  type LabelAnchor,
  type LabelConfig,
  type StopLabelTiming,
} from '../draw/label.ts';
import { isWorldLabel, worldLabelHeight } from '../draw/place-label.ts';
import { mapLabelFootprint } from '../scene/ledger.ts';
import type { PeakMarkerOptions } from './overlay.ts';
import { drawPeakMarker } from './overlay.ts';
import type { LonLat } from './projection.ts';
import {
  type BusOptions,
  busStopLabelAnchor,
  drawBusStop,
  drawStation,
  type StationBadge,
  stationLabelAnchor,
  type StationSpec,
} from './transit.ts';

export type JourneyStopSymbol = 'station' | 'peak' | 'bus' | 'none';

export interface JourneyStop extends LabelConfig, StopLabelTiming {
  symbol?: JourneyStopSymbol;
  station?: StationBadge;
  peak?: PeakMarkerOptions;
  bus?: Omit<BusOptions, 'location' | 'camera' | 'pulse'>;
  alpha?: number;
  pulse?: number | false;
  showBeforeArrival?: boolean;
}

export interface JourneyVia extends JourneyStop {
  fraction: number;
  lead?: number;
  fadeAfter?: number;
  fade?: number;
}

export interface StationStopOptions extends StationSpec, StopLabelTiming {
  symbol?: JourneyStopSymbol;
  pulse?: number | false;
  showBeforeArrival?: boolean;
}

function definedStopFields(fields: [keyof JourneyStop, unknown][]): Partial<JourneyStop> {
  return Object.fromEntries(
    fields.filter(([, value]) => value !== undefined),
  ) as Partial<JourneyStop>;
}

const STOP_FIELD_KEYS = [
  'symbol',
  'alpha',
  'label',
  'labelOffset',
  'labelSpace',
  'labelStyle',
  'labelOptions',
  'labelReveal',
  'labelFade',
  'pulse',
  'showBeforeArrival',
  'mode',
  'height',
  'referenceZoom',
] as const;

export function stationStop(options: StationStopOptions): JourneyStop {
  const { code, ...rest } = options;
  const fields = definedStopFields(STOP_FIELD_KEYS.map((key) => [key, rest[key]]));
  const style = Object.fromEntries(
    Object.entries(rest).filter(([key]) => !(STOP_FIELD_KEYS as readonly string[]).includes(key)),
  );
  return {
    ...fields,
    station: { ...style, ...(code === undefined ? {} : { code }) },
  };
}

export function resolveStopSymbol(stop: JourneyStop): JourneyStopSymbol {
  if (stop.symbol !== undefined) {
    return stop.symbol;
  }
  if (stop.station !== undefined) {
    return 'station';
  }
  if (stop.peak !== undefined) {
    return 'peak';
  }
  if (stop.bus !== undefined) {
    return 'bus';
  }
  return 'none';
}

export interface StopDrawContext {
  frame: Frame;
  camera: Camera;
  location: LonLat;
  stop: JourneyStop;
  alpha: number;
  arrived: boolean;
  labelAlpha: number;
  role: 'origin' | 'stop' | 'via';
}

function stopAlpha(stop: JourneyStop, symbol: JourneyStopSymbol): number {
  const badge =
    symbol === 'station'
      ? stop.station
      : symbol === 'peak'
        ? stop.peak
        : symbol === 'bus'
          ? stop.bus
          : undefined;
  return (stop.alpha ?? 1) * (badge?.alpha ?? 1);
}

function defaultPulse(
  role: StopDrawContext['role'],
  symbol: JourneyStopSymbol,
): number | undefined {
  if (role !== 'stop' || (symbol !== 'station' && symbol !== 'bus')) {
    return undefined;
  }
  return 1.8;
}

function stopPulse(ctx: StopDrawContext, symbol: JourneyStopSymbol): number | undefined {
  if (!ctx.arrived || ctx.stop.pulse === false) {
    return undefined;
  }
  const period = ctx.stop.pulse ?? defaultPulse(ctx.role, symbol);
  if (period === undefined || !Number.isFinite(period) || period <= 0) {
    return undefined;
  }
  return ctx.frame.pulse(period);
}

function drawStationSymbol(ctx: StopDrawContext, alpha: number, pulse: number | undefined): Vec2 {
  return drawStation(ctx.frame, {
    ...ctx.stop.station,
    location: ctx.location,
    camera: ctx.camera,
    alpha,
    ...(pulse === undefined ? {} : { pulse }),
  });
}

function worldFields(stop: JourneyStop) {
  return {
    mode: stop.mode,
    ...(stop.height === undefined ? {} : { height: stop.height }),
    ...(stop.referenceZoom === undefined ? {} : { referenceZoom: stop.referenceZoom }),
  };
}

function stopDrawScale(ctx: StopDrawContext): number {
  return isWorldLabel(ctx.stop)
    ? ctx.frame.mapLabelScale(worldLabelHeight(ctx.stop), ctx.stop.referenceZoom, ctx.camera)
    : mapScale(ctx.camera);
}

function drawPeakSymbol(ctx: StopDrawContext, anchor: Vec2, alpha: number): void {
  const scale = stopDrawScale(ctx);
  const peak = ctx.stop.peak;
  drawPeakMarker(ctx.frame, anchor, {
    ...peak,
    radius: (peak?.radius ?? 12) * scale,
    lineWidth: (peak?.lineWidth ?? 3.5) * scale,
    alpha,
  });
}

function drawBusSymbol(ctx: StopDrawContext, alpha: number, pulse: number | undefined): Vec2 {
  return drawBusStop(ctx.frame, {
    ...ctx.stop.bus,
    location: ctx.location,
    camera: ctx.camera,
    ...worldFields(ctx.stop),
    alpha,
    ...(pulse === undefined ? {} : { pulse }),
  });
}

export function drawStopSymbol(ctx: StopDrawContext): Vec2 {
  const symbol = resolveStopSymbol(ctx.stop);
  const alpha = ctx.alpha * stopAlpha(ctx.stop, symbol);
  const pulse = stopPulse(ctx, symbol);
  if (symbol === 'station') {
    return drawStationSymbol(ctx, alpha, pulse);
  }
  const at = ctx.frame.screen(ctx.location, ctx.camera);
  if (symbol === 'peak') {
    drawPeakSymbol(ctx, at, alpha);
  } else if (symbol === 'bus') {
    return drawBusSymbol(ctx, alpha, pulse);
  }
  return at;
}

function stopLabelAnchor(
  ctx: StopDrawContext,
  anchor: Vec2,
  symbol: JourneyStopSymbol,
): LabelAnchor {
  const scale = stopDrawScale(ctx);
  if (symbol === 'station') {
    return stationLabelAnchor(ctx.frame, anchor, {
      ...ctx.stop.station,
      ...worldFields(ctx.stop),
      camera: ctx.camera,
    });
  }
  if (symbol === 'peak') {
    return { at: anchor, top: (ctx.stop.peak?.radius ?? 12) * scale };
  }
  if (symbol === 'bus') {
    return busStopLabelAnchor(anchor, ctx.stop.bus ?? {}, scale);
  }
  return { at: anchor, top: 0 };
}

export function drawStopLabel(ctx: StopDrawContext, anchor: Vec2): void {
  const { frame, camera, stop, alpha, labelAlpha } = ctx;
  if (stop.label === undefined) {
    return;
  }
  const symbol = resolveStopSymbol(stop);
  const labelAnchor = stopLabelAnchor(ctx, anchor, symbol);
  const world = isWorldLabel(stop);
  const result = drawLabel(frame, labelAnchor, stop.label, {
    labelOffset: stop.labelOffset,
    labelSpace: stop.labelSpace,
    labelStyle: stop.labelStyle,
    labelOptions: stop.labelOptions,
    ...worldFields(stop),
    alpha: alpha * stopAlpha(stop, symbol) * labelAlpha,
    scale: world ? undefined : mapScale(camera),
    labelKind: 'station',
  });
  if (result !== undefined) {
    const footprint = mapLabelFootprint(frame.size, result.rect, result.anchor);
    if (footprint !== undefined) {
      frame.recordFootprint(footprint);
    }
  }
}
