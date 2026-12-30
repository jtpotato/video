/** @layout Journey stop model: symbols, labels, station stops, and stop draw helpers */

import { type Camera, mapScale, type Vec2 } from '../core/camera.ts';
import type { Frame } from '../core/frame.ts';
import { drawLabel, type LabelConfig, type StopLabelTiming } from '../draw/label.ts';
import type { PeakMarkerOptions } from './overlay.ts';
import { drawPeakMarker } from './overlay.ts';
import type { LonLat } from './projection.ts';
import {
  type BusOptions,
  drawBusStop,
  drawStation,
  type StationBadge,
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
 */
export interface StationStopOptions extends StationSpec, StopLabelTiming {
  /** Override the inferred `'station'` symbol. */
  symbol?: JourneyStopSymbol;
  /** Arrival pulse period in seconds, or `false` to disable (default: arrival 1.8, origin/via off). Non-finite or `<= 0` disables. */
  pulse?: number | false;
  /** Reveal the whole stop only once the leg has arrived (default true shows the symbol early). */
  showBeforeArrival?: boolean;
}

/**
 * Build a `JourneyStop` from a station spec: station badge style (minus `alpha`) and
 * `code` go to `stop.station`, while `alpha`, `label`, placement/style options, and
 * label timing are hoisted onto the stop (the stop owns its single label slot and
 * overall opacity).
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
  const fields: [keyof JourneyStop, unknown][] = [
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
  ];
  const defined = Object.fromEntries(fields.filter(([, value]) => value !== undefined));
  return {
    ...defined,
    station: { ...style, ...(code === undefined ? {} : { code }) },
  } as JourneyStop;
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
  /** Overall stop opacity. */
  alpha: number;
  /** True once the leg has arrived (gates the arrival pulse). */
  arrived: boolean;
  /** Label reveal opacity in 0..1. */
  labelAlpha: number;
  /** Which stop role is being drawn. */
  role: 'origin' | 'stop' | 'via';
}

function pulsePeriod(
  stop: JourneyStop,
  symbol: JourneyStopSymbol,
  role: StopDrawContext['role'],
): number | undefined {
  if (stop.pulse === false) {
    return undefined;
  }
  if (stop.pulse !== undefined) {
    return stop.pulse;
  }
  const isArrivalSymbol = role === 'stop' && (symbol === 'station' || symbol === 'bus');
  return isArrivalSymbol ? 1.8 : undefined;
}

function stopPulse(ctx: StopDrawContext, symbol: JourneyStopSymbol): number | undefined {
  if (!ctx.arrived) {
    return undefined;
  }
  const period = pulsePeriod(ctx.stop, symbol, ctx.role);
  return period !== undefined && Number.isFinite(period) && period > 0
    ? ctx.frame.pulse(period)
    : undefined;
}

/** Draw the stop symbol (station badge, peak marker, bus-stop badge, or nothing). */
export function drawStopSymbol(ctx: StopDrawContext): Vec2 {
  const { frame, camera, location, stop, alpha } = ctx;
  const symbol = resolveStopSymbol(stop);
  const pulse = stopPulse(ctx, symbol);
  const pulseOption = pulse === undefined ? {} : { pulse };
  if (symbol === 'station') {
    return drawStation(frame, {
      ...stop.station,
      location,
      camera,
      alpha,
      ...pulseOption,
    });
  }
  const at = frame.screen(location, camera);
  if (symbol === 'peak') {
    drawPeakMarker(frame, at, { ...stop.peak, alpha });
    return at;
  }
  if (symbol === 'bus') {
    return drawBusStop(frame, {
      ...stop.bus,
      location,
      camera,
      alpha,
      ...pulseOption,
    });
  }
  return at;
}

function stationTop(stop: JourneyStop, scale: number): number {
  const radius = (stop.station?.radius ?? 13) * scale;
  if (!stop.station?.code) {
    return radius;
  }
  const codeHeight = Math.round((stop.station.codeStyle?.fontSize ?? 20) * scale * 1.7);
  return Math.max(radius, radius * 0.7 + codeHeight);
}

function labelTop(stop: JourneyStop, symbol: JourneyStopSymbol, camera: Camera): number {
  const scale = mapScale(camera);
  if (symbol === 'station') {
    return stationTop(stop, scale);
  }
  if (symbol === 'peak') {
    return (stop.peak?.radius ?? 12) * scale;
  }
  if (symbol === 'bus') {
    return ((stop.bus?.size ?? 28) / 2 + 3) * scale;
  }
  return 0;
}

/** Draw the stop label with unified auto placement / offset contract. */
export function drawStopLabel(ctx: StopDrawContext, anchor: Vec2): void {
  const { frame, camera, stop, alpha, labelAlpha } = ctx;
  if (stop.label === undefined) {
    return;
  }
  const symbol = resolveStopSymbol(stop);
  const top = labelTop(stop, symbol, camera);
  drawLabel(frame, { at: anchor, top }, stop.label, {
    labelOffset: stop.labelOffset,
    labelSpace: stop.labelSpace,
    labelStyle: stop.labelStyle,
    labelOptions: stop.labelOptions,
    alpha: alpha * labelAlpha,
    scale: mapScale(camera),
    labelKind: 'station',
  });
}
