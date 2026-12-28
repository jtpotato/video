/** @layout Source attribution metadata and credit line rendering */

import type { Frame } from '../core/frame.ts';
import type { TextStyle } from './text.ts';

/**
 * Credit metadata for a data source, attached to loaded data by `@video/data`
 * loaders and rendered by `Frame.attribution()`.
 */
export interface Attribution {
  /** Credit line text, e.g. `© OpenStreetMap contributors`. */
  text: string;
  /** Source URL (metadata; not drawn in the credit line). */
  url?: string;
  /** Licence name, e.g. `ODbL 1.0`; appended in parentheses when present. */
  licence?: string;
}

/** Corner where the credit line is anchored. */
export type AttributionPosition = 'bottom-right' | 'bottom-left' | 'top-right' | 'top-left';

/** Screen pixels reserved along the bottom of a frame that carries attribution. */
export const ATTRIBUTION_STRIP = 60;
/** Gap in pixels between the credit plate and the canvas edges (default). */
const ATTRIBUTION_MARGIN = 24;
/** Default credit text size in pixels. */
const ATTRIBUTION_FONT_SIZE = 17;

/** Options for `drawAttribution()` and `Frame.attribution()`. */
export interface AttributionOptions {
  /** Screen corner to anchor the credit line in (default `'bottom-right'`). */
  position?: AttributionPosition;
  /** Gap from the canvas edges in pixels (default 24). */
  margin?: number;
  /** Font size in pixels (default 17). */
  fontSize?: number;
  /** Text color (default `theme.muted`). */
  color?: string;
  /** Overall opacity multiplier (default 0.85). */
  alpha?: number;
  /** Separator between entries (default `' · '`). */
  separator?: string;
  /** Wrap the credit line to this width in pixels (default canvas width minus margins). */
  maxWidth?: number;
  /** Include each entry's licence in parentheses (default true). */
  showLicence?: boolean;
  /** Outline color for legibility over maps (default `theme.background`). */
  outlineColor?: string;
  /** Outline width in pixels (default 0); 0 disables it. */
  outlineWidth?: number;
  /** Draw a frosted plate behind the credit line (default true). */
  plate?: boolean;
}

/** An object carrying an attribution list, such as data returned by `@video/data` loaders. */
export interface AttributedSource {
  /** Attribution entries attached to the source. */
  readonly attribution: readonly Attribution[];
}

/** An attribution entry, a list of entries, a data source carrying `attribution`, or a trailing options object. */
export type AttributionItem =
  Attribution | readonly Attribution[] | AttributedSource | AttributionOptions;

function isOptions(item: AttributionItem): item is AttributionOptions {
  return (
    typeof item === 'object' &&
    !Array.isArray(item) &&
    !('text' in item) &&
    !('attribution' in item)
  );
}

function isSource(item: AttributionItem): item is AttributedSource {
  return typeof item === 'object' && !Array.isArray(item) && 'attribution' in item;
}

function flatten(items: readonly AttributionItem[]): Attribution[] {
  const result: Attribution[] = [];
  const push = (item: Attribution) => {
    const duplicate = result.some(
      (seen) => seen.text === item.text && seen.url === item.url && seen.licence === item.licence,
    );
    if (!duplicate) {
      result.push(item);
    }
  };
  for (const item of items) {
    if (Array.isArray(item)) {
      item.forEach(push);
    } else if (isSource(item)) {
      item.attribution.forEach(push);
    } else if (!isOptions(item)) {
      push(item as Attribution);
    }
  }
  return result;
}

function splitItems(items: readonly AttributionItem[]): {
  entries: Attribution[];
  options: AttributionOptions;
} {
  const last = items.at(-1);
  const hasOptions = last !== undefined && isOptions(last);
  return {
    entries: flatten(hasOptions ? items.slice(0, -1) : items),
    options: hasOptions ? (last as AttributionOptions) : {},
  };
}

function formatEntry(entry: Attribution, showLicence: boolean): string {
  return showLicence && entry.licence ? `${entry.text} (${entry.licence})` : entry.text;
}

function wrapCredit(frame: Frame, text: string, maxWidth: number, style: TextStyle): string[] {
  const lines: string[] = [];
  let line = '';
  for (const word of text.split(/\s+/)) {
    const candidate = line === '' ? word : `${line} ${word}`;
    if (line !== '' && frame.measureText(candidate, style) > maxWidth) {
      lines.push(line);
      line = word;
    } else {
      line = candidate;
    }
  }
  if (line !== '') {
    lines.push(line);
  }
  return lines;
}

interface CreditAnchor {
  x: number;
  y: number;
  width: number;
  height: number;
  padX: number;
  padY: number;
  step: number;
  align: CanvasTextAlign;
}

function creditText(entries: Attribution[], options: AttributionOptions): string {
  const showLicence = options.showLicence ?? true;
  const separator = options.separator ?? ' · ';
  return entries.map((entry) => formatEntry(entry, showLicence)).join(separator);
}

function creditStyle(frame: Frame, options: AttributionOptions): TextStyle {
  const outlineWidth = options.outlineWidth ?? 0;
  const style: TextStyle = {
    fontSize: options.fontSize ?? ATTRIBUTION_FONT_SIZE,
    fontFamily: frame.theme.fontSans,
    fontWeight: 500,
    color: options.color ?? frame.theme.muted,
    alpha: options.alpha ?? 0.95,
  };
  if (outlineWidth > 0) {
    style.strokeColor = options.outlineColor ?? frame.theme.background;
    style.strokeWidth = outlineWidth;
  }
  return style;
}

function creditAnchor(
  frame: Frame,
  options: AttributionOptions,
  lines: string[],
  style: TextStyle,
): CreditAnchor {
  const fontSize = style.fontSize ?? ATTRIBUTION_FONT_SIZE;
  const position = options.position ?? 'bottom-right';
  const margin = options.margin ?? ATTRIBUTION_MARGIN;
  const align: CanvasTextAlign = position.endsWith('left') ? 'left' : 'right';
  const padX = 14;
  const padY = 9;
  const step = Math.round(fontSize * 1.3);
  const textWidth = Math.max(...lines.map((line) => frame.measureText(line, style)));
  const width = textWidth + padX * 2;
  const height = (lines.length - 1) * step + fontSize + padY * 2;
  const x = align === 'left' ? margin : frame.width - margin - width;
  const y = position.startsWith('top') ? margin : frame.height - margin - height;
  return { x, y, width, height, padX, padY, step, align };
}

function drawCreditLines(
  frame: Frame,
  lines: string[],
  style: TextStyle,
  anchor: CreditAnchor,
): void {
  const x =
    anchor.align === 'left' ? anchor.x + anchor.padX : anchor.x + anchor.width - anchor.padX;
  lines.forEach((line, index) => {
    frame.text(line, x, anchor.y + anchor.padY + index * anchor.step, {
      ...style,
      align: anchor.align,
      baseline: 'top',
    });
  });
}

const CREDIT_PLATE = {
  radius: 10,
  blur: 14,
  tintAlpha: 0.72,
  shadowBlur: 10,
  shadowOffsetY: 2,
} as const;

/**
 * Draw a compact credit line for one or more source attributions, anchored in a
 * corner on a frosted plate (one size, one style, kept clear of the frame edges).
 *
 * Pass loaded data objects directly (`f.attribution(basemap, route)`), attribution
 * entries, lists of entries, and an optional trailing `AttributionOptions` object.
 * Duplicate entries are collapsed, and long lines wrap to the available width.
 *
 * @example
 * ```ts
 * f.attribution(basemap, route, { position: 'bottom-left' });
 * ```
 */
export function drawAttribution(frame: Frame, items: readonly AttributionItem[]): void {
  const { entries, options } = splitItems(items);
  if (entries.length === 0) {
    return;
  }
  const style = creditStyle(frame, options);
  const margin = options.margin ?? ATTRIBUTION_MARGIN;
  const maxWidth = options.maxWidth ?? frame.width - margin * 2 - 28;
  const lines = wrapCredit(frame, creditText(entries, options), maxWidth, style);
  const anchor = creditAnchor(frame, options, lines, style);
  if (options.plate === false) {
    drawCreditLines(frame, lines, style, anchor);
    return;
  }
  frame.plate([anchor.x, anchor.y, anchor.width, anchor.height], { ...CREDIT_PLATE }, () =>
    drawCreditLines(frame, lines, style, anchor),
  );
}
