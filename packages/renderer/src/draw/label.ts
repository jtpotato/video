/** @layout Unified symbol label placement and drawing (strings and frosted plates) */

import type { Vec2 } from '../core/camera.ts';
import type { Frame } from '../core/frame.ts';
import {
  drawPlaceLabel,
  type LabelSpace,
  type PlaceLabel,
  type PlaceLabelOptions,
  type StopLabel,
} from './place-label.ts';
import { resolveTextStyle, type TextStyle } from './text.ts';

/** Plate-only label options managed by a containing symbol (offset, gap, alpha, scale are owned by the container). */
export type PlateLabelOptions = Omit<
  PlaceLabelOptions,
  'offset' | 'offsetSpace' | 'offsetGap' | 'alpha' | 'scale'
>;

/** Shared label placement/style options mixed into stations, stops, markers, and pins. */
export interface LabelPlacement {
  /**
   * Explicit label offset from the symbol anchor. Screen pixels by default; see
   * `labelSpace`. Omit to place the label automatically above the symbol's bounding box.
   */
  labelOffset?: Vec2;
  /** Coordinate space of `labelOffset` (default `'screen'`; `'map'` multiplies by map scale). */
  labelSpace?: LabelSpace;
  /** Inline text style overrides for string labels; font size and outline scale with the symbol's map scale. */
  labelStyle?: TextStyle;
  /** Plate options for `PlaceLabel` labels; offset, gap, alpha, and scale are managed by the container. */
  labelOptions?: PlateLabelOptions;
}

/** A label slot plus its placement/style. */
export interface LabelConfig extends LabelPlacement {
  /** Label content: string = inline stroked text; `PlaceLabel` = frosted plate. */
  label?: StopLabel;
}

/** Label reveal timing for journey stops (seconds relative to arrival). */
export interface StopLabelTiming {
  /** Seconds relative to arrival when the label starts fading in (default -0.35). */
  labelReveal?: number;
  /** Label fade-in duration in seconds (default 0.6). */
  labelFade?: number;
}

/** Where a label attaches to its symbol. */
export interface LabelAnchor {
  /** Symbol anchor in screen pixels (station/marker center, pin tip). */
  at: Vec2;
  /** Screen distance from `at` to the symbol's top edge (positive = above); used when `labelOffset` is omitted. */
  top: number;
}

/** Options for `drawLabel()`. */
export interface LabelDrawOptions extends LabelPlacement {
  /** Overall opacity multiplier (default 1). */
  alpha?: number;
  /** Map scale used for text/plate sizing and `'map'` offsets (default `frame.mapScale`). */
  scale?: number;
  /**
   * Label kind recorded for a string label (default `'marker'`; stations and stops pass
   * `'station'`).
   *
   * @internal D5 recording metadata.
   */
  labelKind?: 'station' | 'marker';
}

/** Screen-pixel gap between a symbol's top edge and an automatically placed label. */
export const LABEL_GAP = 12;

function stringStyle(frame: Frame, options: LabelDrawOptions, scale: number): TextStyle {
  const override = resolveTextStyle(options.labelStyle, frame.theme.background);
  const base: TextStyle = {
    fontSize: frame.theme.fontSize.label,
    color: frame.theme.foreground,
    strokeColor: frame.theme.background,
    strokeWidth: 6,
    ...override,
  };
  return {
    ...base,
    fontSize: (base.fontSize ?? frame.theme.fontSize.label) * scale,
    strokeWidth: (base.strokeWidth ?? 6) * scale,
  };
}

function stringPosition(
  anchor: LabelAnchor,
  options: LabelDrawOptions,
  fontSize: number,
  scale: number,
): Vec2 {
  const offset = options.labelOffset;
  if (offset !== undefined) {
    const factor = options.labelSpace === 'map' ? scale : 1;
    return [anchor.at[0] + offset[0] * factor, anchor.at[1] + offset[1] * factor];
  }
  return [anchor.at[0], anchor.at[1] - anchor.top - LABEL_GAP - fontSize / 2];
}

function horizontalStart(align: CanvasTextAlign, x: number, width: number): number {
  if (align === 'center') {
    return x - width / 2;
  }
  return align === 'right' || align === 'end' ? x - width : x;
}

function verticalStart(baseline: CanvasTextBaseline, y: number, height: number): number {
  if (baseline === 'middle') {
    return y - height / 2;
  }
  return baseline === 'top' || baseline === 'hanging' ? y : y - height;
}

interface LabelBox {
  x: number;
  y: number;
  width: number;
  height: number;
}

function stringLabelRect(box: LabelBox, style: TextStyle): LabelBox {
  const align = style.align ?? 'center';
  const baseline = style.baseline ?? 'middle';
  return {
    x: horizontalStart(align, box.x, box.width),
    y: verticalStart(baseline, box.y, box.height),
    width: box.width,
    height: box.height,
  };
}

function rectFullyOffscreen(frame: Frame, rect: LabelBox): boolean {
  return (
    rect.x + rect.width <= 0 ||
    rect.x >= frame.width ||
    rect.y + rect.height <= 0 ||
    rect.y >= frame.height
  );
}

function drawStringLabel(
  frame: Frame,
  anchor: LabelAnchor,
  label: string,
  options: LabelDrawOptions,
): void {
  const scale = options.scale ?? frame.mapScale;
  const style = stringStyle(frame, options, scale);
  const [x, y] = stringPosition(anchor, options, style.fontSize ?? 0, scale);
  const width = frame.measureText(label, style);
  const height = (style.fontSize ?? 0) * 1.2;
  const rect = stringLabelRect({ x, y, width, height }, style);
  frame.text(label, x, y, style);
  if (!rectFullyOffscreen(frame, rect)) {
    frame.noteLabel({
      text: label,
      kind: options.labelKind ?? 'marker',
      rect,
    });
  }
}

function plateLabelText(label: PlaceLabel): string {
  return label.secondary !== undefined && label.secondary.length > 0
    ? `${label.primary} / ${label.secondary}`
    : label.primary;
}

function drawPlateLabel(
  frame: Frame,
  anchor: LabelAnchor,
  label: PlaceLabel,
  options: LabelDrawOptions,
): void {
  const scale = options.scale ?? frame.mapScale;
  const base = { ...options.labelOptions, scale };
  const rect =
    options.labelOffset !== undefined
      ? drawPlaceLabel(frame, anchor.at, label, {
          ...base,
          offset: options.labelOffset,
          offsetSpace: options.labelSpace ?? 'screen',
          recordLabel: false,
        })
      : drawPlaceLabel(frame, [anchor.at[0], anchor.at[1] - anchor.top], label, {
          ...base,
          offsetGap: LABEL_GAP,
          recordLabel: false,
        });
  if (rect !== undefined) {
    frame.noteLabel({ text: plateLabelText(label), kind: 'plate', rect });
  }
}

/**
 * Draw a symbol label with unified placement: a string draws inline stroked text, a
 * `PlaceLabel` draws a frosted plate. Omitted `labelOffset` places the label above the
 * symbol's bounding box with `LABEL_GAP` screen pixels of clearance.
 *
 * @param frame Current frame.
 * @param anchor Symbol anchor and top clearance in screen pixels.
 * @param label Label content, or undefined to skip drawing.
 * @param options Placement, style, opacity, and map-scale overrides.
 */
export function drawLabel(
  frame: Frame,
  anchor: LabelAnchor,
  label: StopLabel | undefined,
  options: LabelDrawOptions = {},
): void {
  if (label === undefined) {
    return;
  }
  const alpha = options.alpha ?? 1;
  if (alpha <= 0) {
    return;
  }
  frame.withAlpha(alpha, () => {
    if (typeof label === 'string') {
      drawStringLabel(frame, anchor, label, options);
    } else {
      drawPlateLabel(frame, anchor, label, options);
    }
  });
}
