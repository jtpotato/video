/** @layout Shrink-then-truncate text fitting for plate and label panels */

import type { Frame } from '../core/frame.ts';
import { resolveTextStyle, type TextStyle } from './text.ts';

export const MIN_CAPTION_PX = 20;

export function minCaptionSize(height: number): number {
  return (MIN_CAPTION_PX * height) / 1080;
}

export interface FitTextOptions {
  style: TextStyle;
  maxWidth: number;
  minSize?: number;
  ellipsis?: string;
}

export interface FittedText {
  text: string;
  style: TextStyle;
  width: number;
  size: number;
  truncated: boolean;
}

interface TruncateSpec {
  frame: Frame;
  text: string;
  style: TextStyle;
  maxWidth: number;
  ellipsis: string;
}

function withSize(style: TextStyle, size: number): TextStyle {
  return { ...style, fontSize: size };
}

function shrunkSize(size: number, width: number, maxWidth: number, floor: number): number {
  const target = Math.floor((size * maxWidth * 10) / width) / 10;
  return Math.max(floor, Math.min(size - 0.1, target));
}

function truncateToWidth(spec: TruncateSpec): { text: string; width: number } {
  const { frame, text, style, maxWidth, ellipsis } = spec;
  const chars = Array.from(text);
  let low = 0;
  let high = chars.length;
  while (low < high) {
    const mid = Math.ceil((low + high) / 2);
    const candidate = chars.slice(0, mid).join('').trimEnd() + ellipsis;
    if (frame.measureText(candidate, style) <= maxWidth) {
      low = mid;
    } else {
      high = mid - 1;
    }
  }
  const fitted = low > 0 ? chars.slice(0, low).join('').trimEnd() + ellipsis : ellipsis;
  return { text: fitted, width: frame.measureText(fitted, style) };
}

export function fitText(frame: Frame, text: string, options: FitTextOptions): FittedText {
  const base = resolveTextStyle(options.style);
  const baseSize = base.fontSize ?? 48;
  const floor = Math.min(baseSize, options.minSize ?? minCaptionSize(frame.height));
  let size = baseSize;
  let style = base;
  let width = frame.measureText(text, style);
  if (width <= options.maxWidth) {
    return { text, style, width, size, truncated: false };
  }
  while (size > floor) {
    size = shrunkSize(size, width, options.maxWidth, floor);
    style = withSize(base, size);
    width = frame.measureText(text, style);
    if (width <= options.maxWidth) {
      return { text, style, width, size, truncated: false };
    }
  }
  const minStyle = withSize(base, floor);
  const fitted = truncateToWidth({
    frame,
    text,
    style: minStyle,
    maxWidth: options.maxWidth,
    ellipsis: options.ellipsis ?? '…',
  });
  return { text: fitted.text, style: minStyle, width: fitted.width, size: floor, truncated: true };
}
