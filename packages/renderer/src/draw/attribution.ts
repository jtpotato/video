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

/** Options for `drawAttribution()` and `Frame.attribution()`. */
export interface AttributionOptions {
  /** Screen corner to anchor the credit line in (default `'bottom-right'`). */
  position?: AttributionPosition;
  /** Gap from the canvas edges in pixels (default 18). */
  margin?: number;
  /** Font size in pixels (default `theme.fontSize.label * 0.72`). */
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
  /** Outline width in pixels (default 3); 0 disables it. */
  outlineWidth?: number;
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
  align: CanvasTextAlign;
  x: number;
  y: number;
  step: number;
}

function creditText(entries: Attribution[], options: AttributionOptions): string {
  const showLicence = options.showLicence ?? true;
  const separator = options.separator ?? ' · ';
  return entries.map((entry) => formatEntry(entry, showLicence)).join(separator);
}

function creditAnchor(
  frame: Frame,
  options: AttributionOptions,
  lineCount: number,
  fontSize: number,
): CreditAnchor {
  const position = options.position ?? 'bottom-right';
  const margin = options.margin ?? 18;
  const align: CanvasTextAlign = position.endsWith('left') ? 'left' : 'right';
  const step = fontSize * 1.3;
  const y = position.startsWith('top') ? margin : frame.height - margin - lineCount * step;
  return { align, x: align === 'left' ? margin : frame.width - margin, y, step };
}

function drawCreditLines(
  frame: Frame,
  lines: string[],
  style: TextStyle,
  anchor: CreditAnchor,
): void {
  lines.forEach((line, index) => {
    frame.text(line, anchor.x, anchor.y + index * anchor.step, {
      ...style,
      align: anchor.align,
      baseline: 'top',
    });
  });
}

function creditStyle(frame: Frame, options: AttributionOptions): TextStyle {
  const outlineWidth = options.outlineWidth ?? 3;
  const style: TextStyle = {
    fontSize: options.fontSize ?? Math.max(14, Math.round(frame.theme.fontSize.label * 0.72)),
    fontFamily: frame.theme.fontSans,
    fontWeight: 500,
    color: options.color ?? frame.theme.muted,
    alpha: options.alpha ?? 0.85,
  };
  if (outlineWidth > 0) {
    style.strokeColor = options.outlineColor ?? frame.theme.background;
    style.strokeWidth = outlineWidth;
  }
  return style;
}

/**
 * Draw a small credit line for one or more source attributions, anchored in a corner.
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
  const maxWidth = options.maxWidth ?? frame.width - (options.margin ?? 18) * 2;
  const lines = wrapCredit(frame, creditText(entries, options), maxWidth, style);
  const anchor = creditAnchor(frame, options, lines.length, style.fontSize ?? 16);
  drawCreditLines(frame, lines, style, anchor);
}
