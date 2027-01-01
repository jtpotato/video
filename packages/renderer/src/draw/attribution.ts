/** @layout Source attribution metadata and credit line rendering */

import type { Frame } from '../core/frame.ts';
import type { Draw } from '../core/scene.ts';
import { printDesign } from '../design/print.ts';
import { type SlotName, slotPlacement } from '../scene/slots.ts';
import { drawFitBox, type FitBoxLine, type FitBoxOptions, measureFitBox } from './fit-box.ts';
import type { TextStyle } from './text.ts';

export interface Attribution {
  text: string;
  url?: string;
  licence?: string;
}

export type AttributionPosition = 'bottom-right' | 'bottom-left' | 'top-right' | 'top-left';

export const ATTRIBUTION_STRIP = 60;
const ATTRIBUTION_MARGIN = 24;
const ATTRIBUTION_FONT_SIZE = 17;

export interface AttributionOptions {
  position?: AttributionPosition;
  slot?: SlotName;
  margin?: number;
  fontSize?: number;
  color?: string;
  alpha?: number;
  separator?: string;
  maxWidth?: number;
  showLicence?: boolean;
  outlineColor?: string;
  outlineWidth?: number;
  plate?: boolean;
}

export interface AttributedSource {
  readonly attribution: readonly Attribution[];
}

export type AttributionItem =
  Attribution | readonly Attribution[] | AttributedSource | AttributionOptions;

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

export function collectAttribution(items: readonly AttributionItem[]): Attribution[] {
  const result: Attribution[] = [];
  collectInto(result, items);
  return result;
}

export interface SourcedDraw extends Draw {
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

function creditText(entries: Attribution[], options: AttributionOptions): string {
  const showLicence = options.showLicence ?? true;
  const separator = options.separator ?? ' · ';
  return entries.map((entry) => formatEntry(entry, showLicence)).join(separator);
}

function creditRole(frame: Frame): TextStyle {
  return frame.design?.type.role.credit ?? {};
}

function creditDefaults(frame: Frame): {
  fontSize: number;
  fontFamily: string;
  fontWeight: number | string;
  color: TextStyle['color'];
} {
  const credit = creditRole(frame);
  return {
    fontSize: credit.fontSize ?? ATTRIBUTION_FONT_SIZE,
    fontFamily: credit.fontFamily ?? frame.theme.fontSans,
    fontWeight: credit.weight ?? 500,
    color: credit.color ?? frame.theme.muted,
  };
}

function creditStyle(frame: Frame, options: AttributionOptions): TextStyle {
  const outlineWidth = options.outlineWidth ?? 2;
  const defaults = creditDefaults(frame);
  const style: TextStyle = {
    fontSize: options.fontSize ?? defaults.fontSize,
    fontFamily: defaults.fontFamily,
    fontWeight: defaults.fontWeight,
    color: options.color ?? defaults.color,
    alpha: options.alpha ?? creditRole(frame).alpha ?? 0.9,
  };
  if (outlineWidth > 0) {
    style.strokeColor = options.outlineColor ?? frame.theme.background;
    style.strokeWidth = outlineWidth;
  }
  return style;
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

function creditFitOptions(options: AttributionOptions, style: TextStyle): FitBoxOptions {
  const fontSize = style.fontSize ?? ATTRIBUTION_FONT_SIZE;
  const base: FitBoxOptions = { lineGap: fontSize * 0.5 };
  if (options.plate !== true) {
    return base;
  }
  return {
    ...base,
    paddingX: PLATE_PAD_X,
    paddingY: PLATE_PAD_Y,
    radius: CREDIT_PLATE.radius,
    plate: CREDIT_PLATE,
  };
}

function creditOrigin(
  frame: Frame,
  options: AttributionOptions,
  layout: { width: number; height: number },
  margin: number,
): [number, number] {
  if (options.slot !== undefined) {
    const placed = slotPlacement(frame.design ?? printDesign, frame, options.slot, layout);
    return [placed.x, placed.y];
  }
  const designMargin = frame.design?.space.margin ?? 0;
  const position = options.position ?? 'bottom-right';
  const leftInset = Math.max(margin, designMargin, frame.safe.left);
  const rightInset = Math.max(margin, designMargin, frame.safe.right);
  const topInset = Math.max(margin, designMargin, frame.safe.top);
  const bottomInset = Math.max(margin, designMargin, frame.safe.bottom);
  const x = position.endsWith('left') ? leftInset : frame.width - rightInset - layout.width;
  const y = position.startsWith('top') ? topInset : frame.height - bottomInset - layout.height;
  return [x, y];
}

export function drawAttribution(
  frame: Frame,
  items: readonly AttributionItem[],
): { x: number; y: number; width: number; height: number } | undefined {
  const { entries, options } = splitItems(items);
  if (entries.length === 0) {
    return undefined;
  }
  const style = creditStyle(frame, options);
  const margin = options.margin ?? ATTRIBUTION_MARGIN;
  const maxWidth = options.maxWidth ?? frame.width - margin * 2 - 28;
  const lines = wrapCredit(frame, creditText(entries, options), maxWidth, style);
  const content: FitBoxLine[] = lines.map((text) => ({ text, style }));
  const fitOptions = creditFitOptions(options, style);
  const layout = measureFitBox(frame, content, fitOptions);
  const [x, y] = creditOrigin(frame, options, layout, margin);
  drawFitBox(frame, [x, y], content, fitOptions);
  return { x, y, width: layout.width, height: layout.height };
}
