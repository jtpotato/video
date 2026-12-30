/** @layout Journey stop model: symbols, labels, station stops, and stop draw helpers */

import { type Camera, mapScale, type Vec2 } from '../core/camera.ts';
import type { Frame } from '../core/frame.ts';
import {
  drawLabel,
  type LabelAnchor,
  type LabelConfig,
  type StopLabelTiming,
} from '../draw/label.ts';
import { printStationStyle } from '../draw/theme.ts';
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

/** Symbol drawn at a journey stop. */
export type JourneyStopSymbol = 'station' | 'peak' | 'bus' | 'none';

/** Decoration at a journey stop: symbol style + one label slot + reveal/pulse controls. */
export interface JourneyStop extends LabelConfig, StopLabelTiming {
  /**
   * Symbol drawn at the stop. Inferred when omitted: `station` field → `'station'`,
   * `peak` field → `'peak'`, `bus` field → `'bus'`, otherwise `'none'`. Travel mode
   * does not select stop symbols.
   */
  symbol?: JourneyStopSymbol;
  /** Station badge style and code; infers `'station'` when set. */
  station?: StationBadge;
  /** Peak marker options; infers `'peak'` when set. */
  peak?: PeakMarkerOptions;
  /** Bus-stop badge options; infers `'bus'` when set. */
  bus?: Omit<BusOptions, 'location' | 'camera' | 'pulse'>;
  /** Opacity multiplier for the stop symbol and label (default 1). */
  alpha?: number;
  /**
   * Arrival pulse period in seconds, or `false` to disable. Defaults: 1.8 for a
   * leg's arrival stop when the symbol is `station`/`bus`; `false` for origins and
   * via stops. An explicit number enables a pulse anywhere.
   */
  pulse?: number | false;
  /**
   * Draw the stop symbol and label before the leg arrives (default true; the
   * arrival pulse and label reveal still wait for arrival).
   */
  showBeforeArrival?: boolean;
}

/** An intermediate stop the traveller passes partway through a leg. */
export interface JourneyVia extends JourneyStop {
  /** Fraction along the leg path (0..1) where the traveller passes. */
  fraction: number;
  /** Seconds before the pass when the stop starts fading in (default 0.45). */
  lead?: number;
  /** Seconds after the pass when the stop starts fading out (default 0.9). */
  fadeAfter?: number;
  /** Fade-in and fade-out duration in seconds (default 0.4). */
  fade?: number;
}

/**
 * Options for `stationStop()`. Inherited `StationSpec.alpha` is hoisted to `stop.alpha`
 * (overall stop opacity); the station badge gets no `alpha` unless set on `JourneyStop.station`.
 * Station badge fields default to `printStationStyle` and can be overridden per field.
 */
export interface StationStopOptions extends StationSpec, StopLabelTiming {
  /** Override the inferred `'station'` symbol. */
  symbol?: JourneyStopSymbol;
  /** Arrival pulse period in seconds, or `false` to disable (default: arrival 1.8, origin/via off). Non-finite or `<= 0` disables. */
  pulse?: number | false;
  /** Reveal the whole stop only once the leg has arrived (default true shows the symbol early). */
  showBeforeArrival?: boolean;
}

function definedStopFields(fields: [keyof JourneyStop, unknown][]): Partial<JourneyStop> {
  return Object.fromEntries(
    fields.filter(([, value]) => value !== undefined),
  ) as Partial<JourneyStop>;
}

/**
 * Build a `JourneyStop` from a station spec: station badge style (minus `alpha`) and
 * `code` go to `stop.station`, while `alpha`, `label`, placement/style options, and
 * label timing are hoisted onto the stop (the stop owns its single label slot and
 * overall opacity). Badge fields default to `printStationStyle` (white fill, ink dot,
 * radius 14, ring 4, print code pill) and any passed station field overrides them, so
 * scenes can write `stationStop({ code, label })` without spreading `stationStyle`.
 */
export function stationStop(options: StationStopOptions): JourneyStop {
  const {
    code,
    alpha,
    label,
    labelOffset,
    labelSpace,
    labelStyle,
    labelOptions,
    labelReveal,
    labelFade,
    symbol,
    pulse,
    showBeforeArrival,
    ...style
  } = options;
  const fields = definedStopFields([
    ['symbol', symbol],
    ['alpha', alpha],
    ['label', label],
    ['labelOffset', labelOffset],
    ['labelSpace', labelSpace],
    ['labelStyle', labelStyle],
    ['labelOptions', labelOptions],
    ['labelReveal', labelReveal],
    ['labelFade', labelFade],
    ['pulse', pulse],
    ['showBeforeArrival', showBeforeArrival],
  ]);
  return {
    ...fields,
    station: { ...printStationStyle, ...style, ...(code === undefined ? {} : { code }) },
  };
}

/** Infer the stop symbol from an explicit `symbol` or the provided symbol field. */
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

/** Context for drawing one journey stop symbol and label. */
export interface StopDrawContext {
  /** Current frame. */
  frame: Frame;
  /** Camera used for projection and map scale. */
  camera: Camera;
  /** Stop location in lon/lat degrees. */
  location: LonLat;
  /** Stop decoration and label. */
  stop: JourneyStop;
  /** Overall journey opacity multiplier for this stop (before stop and symbol alpha). */
  alpha: number;
  /** True once the leg has arrived (gates the arrival pulse). */
  arrived: boolean;
  /** Label reveal opacity in 0..1. */
  labelAlpha: number;
  /** Which stop role is being drawn. */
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

function drawPeakSymbol(ctx: StopDrawContext, anchor: Vec2, alpha: number): void {
  const scale = mapScale(ctx.camera);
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
    alpha,
    ...(pulse === undefined ? {} : { pulse }),
  });
}

/** Draw the stop symbol (station badge, peak marker, bus-stop badge, or nothing). */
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
  const scale = mapScale(ctx.camera);
  if (symbol === 'station') {
    return stationLabelAnchor(ctx.frame, anchor, { ...ctx.stop.station, camera: ctx.camera });
  }
  if (symbol === 'peak') {
    return { at: anchor, top: (ctx.stop.peak?.radius ?? 12) * scale };
  }
  if (symbol === 'bus') {
    return busStopLabelAnchor(anchor, ctx.stop.bus ?? {}, scale);
  }
  return { at: anchor, top: 0 };
}

/** Draw the stop label with unified auto placement / offset contract. */
export function drawStopLabel(ctx: StopDrawContext, anchor: Vec2): void {
  const { frame, camera, stop, alpha, labelAlpha } = ctx;
  if (stop.label === undefined) {
    return;
  }
  const symbol = resolveStopSymbol(stop);
  const labelAnchor = stopLabelAnchor(ctx, anchor, symbol);
  drawLabel(frame, labelAnchor, stop.label, {
    labelOffset: stop.labelOffset,
    labelSpace: stop.labelSpace,
    labelStyle: stop.labelStyle,
    labelOptions: stop.labelOptions,
    alpha: alpha * stopAlpha(stop, symbol) * labelAlpha,
    scale: mapScale(camera),
    labelKind: 'station',
  });
}
