/** @layout Source attribution metadata and credit line rendering */

import type { Frame } from '../core/frame.ts';
import type { Draw } from '../core/scene.ts';
import type { TextStyle } from './text.ts';

/**
 * Credit metadata for a data source, attached to loaded data by `@video/data`
 * loaders and rendered by `Frame.attribution()` / automatic credits.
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
  /** Overall opacity multiplier (default 0.9). */
  alpha?: number;
  /** Separator between entries (default `' · '`). */
  separator?: string;
  /** Wrap the credit line to this width in pixels (default canvas width minus margins). */
  maxWidth?: number;
  /** Include each entry's licence in parentheses (default true). */
  showLicence?: boolean;
  /** Outline color for legibility over maps (default `theme.background`). */
  outlineColor?: string;
  /** Outline width in pixels (default 2); 0 disables it. */
  outlineWidth?: number;
  /** Draw a frosted plate behind the credit line (default false). */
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

/**
 * True when `value` is a non-null object carrying an `attribution` array
 * (including arrays tagged non-enumerably by `@video/data`).
 *
 * @param value Value to inspect.
 */
export function isAttributed(value: unknown): value is AttributedSource {
  return (
    typeof value === 'object' &&
    value !== null &&
    Array.isArray((value as { attribution?: unknown }).attribution)
  );
}

function isEntry(value: unknown): value is Attribution {
  return (
    typeof value === 'object' &&
    value !== null &&
    !Array.isArray(value) &&
    typeof (value as { text?: unknown }).text === 'string'
  );
}

function sameEntry(a: Attribution, b: Attribution): boolean {
  return a.text === b.text && a.url === b.url && a.licence === b.licence;
}

function pushEntry(result: Attribution[], entry: Attribution): void {
  if (!result.some((seen) => sameEntry(seen, entry))) {
    result.push(entry);
  }
}

function collectInto(result: Attribution[], value: unknown): void {
  if (isAttributed(value)) {
    for (const entry of value.attribution) {
      if (isEntry(entry)) {
        pushEntry(result, entry);
      }
    }
    return;
  }
  if (Array.isArray(value)) {
    for (const child of value) {
      collectInto(result, child);
    }
    return;
  }
  if (isEntry(value)) {
    pushEntry(result, value);
  }
}

/**
 * Collect deduplicated attribution entries from entries, lists, and loaded sources.
 * Trailing `AttributionOptions` objects are ignored.
 *
 * @param items Attribution entries, lists, or attributed data sources.
 */
export function collectAttribution(items: readonly AttributionItem[]): Attribution[] {
  const result: Attribution[] = [];
  collectInto(result, items);
  return result;
}

/** A draw layer that reports the attributed data sources it draws (for diagnostics). */
export interface SourcedDraw extends Draw {
  /** Attributed data sources drawn by this layer (static sources plus any resolved during draw). */
  readonly sources: readonly AttributedSource[];
}

function collectSources(value: unknown, result: AttributedSource[]): void {
  if (isAttributed(value)) {
    if (!result.includes(value)) {
      result.push(value);
    }
    return;
  }
  if (Array.isArray(value)) {
    for (const child of value) {
      collectSources(child, result);
    }
  }
}

/**
 * Attach attributed sources to a layer function under a non-enumerable `sources`
 * property. Non-attributed values (and nested arrays of values) are ignored; static
 * sources are listed immediately, and dynamic layers (per-frame resolvers/baked
 * basemaps) append resolved attributed data to the same array when drawn.
 *
 * @param layer Draw layer to tag.
 * @param sources Attributed sources (or nested arrays) the layer may draw.
 */
export function attachSources<T extends Draw>(
  layer: T,
  sources: readonly (unknown | undefined)[] = [],
): T & SourcedDraw {
  const list: AttributedSource[] = [];
  collectSources(sources, list);
  Object.defineProperty(layer, 'sources', {
    value: list,
    enumerable: false,
    configurable: true,
  });
  return layer as T & SourcedDraw;
}

function isOptions(item: AttributionItem): item is AttributionOptions {
  return (
    typeof item === 'object' &&
    item !== null &&
    !Array.isArray(item) &&
    !isEntry(item) &&
    !isAttributed(item)
  );
}

function splitItems(items: readonly AttributionItem[]): {
  entries: Attribution[];
  options: AttributionOptions;
} {
  const last = items.at(-1);
  const hasOptions = last !== undefined && isOptions(last);
  return {
    entries: collectAttribution(hasOptions ? items.slice(0, -1) : items),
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
  step: number;
  align: CanvasTextAlign;
}

function creditText(entries: Attribution[], options: AttributionOptions): string {
  const showLicence = options.showLicence ?? true;
  const separator = options.separator ?? ' · ';
  return entries.map((entry) => formatEntry(entry, showLicence)).join(separator);
}

function creditStyle(frame: Frame, options: AttributionOptions): TextStyle {
  const outlineWidth = options.outlineWidth ?? 2;
  const style: TextStyle = {
    fontSize: options.fontSize ?? ATTRIBUTION_FONT_SIZE,
    fontFamily: frame.theme.fontSans,
    fontWeight: 500,
    color: options.color ?? frame.theme.muted,
    alpha: options.alpha ?? 0.9,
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
  const step = Math.round(fontSize * 1.3);
  const textWidth = Math.max(...lines.map((line) => frame.measureText(line, style)));
  const width = textWidth;
  const height = (lines.length - 1) * step + fontSize;
  const x = align === 'left' ? margin : frame.width - margin - width;
  const y = position.startsWith('top') ? margin : frame.height - margin - height;
  return { x, y, width, height, step, align };
}

function drawCreditLines(
  frame: Frame,
  lines: string[],
  style: TextStyle,
  anchor: CreditAnchor,
): void {
  const x = anchor.align === 'left' ? anchor.x : anchor.x + anchor.width;
  lines.forEach((line, index) => {
    frame.text(line, x, anchor.y + index * anchor.step, {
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
const PLATE_PAD_X = 14;
const PLATE_PAD_Y = 9;

/**
 * Draw a compact credit line for one or more source attributions, anchored in a
 * corner as plain muted text (one size, one style, kept clear of the frame edges).
 * Pass `{ plate: true }` to draw it on a frosted plate instead.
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
  if (options.plate !== true) {
    drawCreditLines(frame, lines, style, anchor);
    return;
  }
  const rect: [number, number, number, number] = [
    anchor.x - PLATE_PAD_X,
    anchor.y - PLATE_PAD_Y,
    anchor.width + PLATE_PAD_X * 2,
    anchor.height + PLATE_PAD_Y * 2,
  ];
  frame.plate(rect, { ...CREDIT_PLATE }, () => drawCreditLines(frame, lines, style, anchor));
}
