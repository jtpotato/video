/** @layout Unified symbol label placement and drawing (strings and frosted plates) */

import type { Vec2 } from '../core/camera.ts';
import type { Frame } from '../core/frame.ts';
import {
  drawPlaceLabel,
  isWorldLabel,
  type LabelSpace,
  type LabelWorldOptions,
  type PlaceLabel,
  type PlaceLabelOptions,
  type StopLabel,
  worldLabelFactor,
  worldLabelLift,
} from './place-label.ts';
import { resolveTextStyle, type TextStyle } from './text.ts';

export type PlateLabelOptions = Omit<
  PlaceLabelOptions,
  'offset' | 'offsetSpace' | 'offsetGap' | 'alpha' | 'scale'
>;

export interface LabelPlacement extends LabelWorldOptions {
  labelOffset?: Vec2;
  labelSpace?: LabelSpace;
  labelStyle?: TextStyle;
  labelOptions?: PlateLabelOptions;
}

export interface LabelConfig extends LabelPlacement {
  label?: StopLabel;
}

export interface StopLabelTiming {
  labelReveal?: number;
  labelFade?: number;
}

export interface LabelAnchor {
  at: Vec2;
  top: number;
}

export interface LabelDrawOptions extends LabelPlacement {
  alpha?: number;
  scale?: number;
  labelKind?: 'station' | 'marker';
}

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

function labelScale(frame: Frame, options: LabelDrawOptions): number {
  if (options.scale !== undefined) {
    return options.scale;
  }
  return isWorldLabel(options) ? worldLabelFactor(frame, options) : frame.mapScale;
}

function labelBase(frame: Frame, anchor: LabelAnchor, options: LabelDrawOptions): Vec2 {
  const lift = isWorldLabel(options) ? worldLabelLift(frame, options) : 0;
  return [anchor.at[0], anchor.at[1] - anchor.top - lift];
}

function stringPosition(
  base: Vec2,
  options: LabelDrawOptions,
  fontSize: number,
  scale: number,
): Vec2 {
  const offset = options.labelOffset;
  if (offset !== undefined) {
    const factor = options.labelSpace === 'map' || isWorldLabel(options) ? scale : 1;
    return [base[0] + offset[0] * factor, base[1] + offset[1] * factor];
  }
  const gap = LABEL_GAP * (isWorldLabel(options) ? scale : 1);
  return [base[0], base[1] - gap - fontSize / 2];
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

export interface LabelBox {
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface LabelDrawResult {
  readonly rect: LabelBox;
  readonly anchor: Vec2;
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
): LabelBox {
  const scale = labelScale(frame, options);
  const style = stringStyle(frame, options, scale);
  const [x, y] = stringPosition(
    labelBase(frame, anchor, options),
    options,
    style.fontSize ?? 0,
    scale,
  );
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
  return rect;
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
): LabelBox | undefined {
  const scale = labelScale(frame, options);
  const ground: Vec2 = [anchor.at[0], anchor.at[1] - anchor.top];
  const base = {
    ...options.labelOptions,
    scale,
    mode: options.mode,
    height: options.height,
    referenceZoom: options.referenceZoom,
  };
  const rect =
    options.labelOffset !== undefined
      ? drawPlaceLabel(frame, ground, label, {
          ...base,
          offset: options.labelOffset,
          offsetSpace: options.labelSpace ?? 'screen',
          recordLabel: false,
        })
      : drawPlaceLabel(frame, ground, label, {
          ...base,
          offsetGap: LABEL_GAP,
          recordLabel: false,
        });
  if (rect !== undefined) {
    frame.noteLabel({ text: plateLabelText(label), kind: 'plate', rect });
  }
  return rect;
}

export function drawLabel(
  frame: Frame,
  anchor: LabelAnchor,
  label: StopLabel | undefined,
  options: LabelDrawOptions = {},
): LabelDrawResult | undefined {
  if (label === undefined) {
    return undefined;
  }
  const alpha = options.alpha ?? 1;
  if (alpha <= 0) {
    return undefined;
  }
  let rect: LabelBox | undefined;
  frame.withAlpha(alpha, () => {
    rect =
      typeof label === 'string'
        ? drawStringLabel(frame, anchor, label, options)
        : drawPlateLabel(frame, anchor, label, options);
  });
  return rect === undefined ? undefined : { rect, anchor: anchor.at };
}
