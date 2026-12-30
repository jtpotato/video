/** @layout Declarative typography layers: title cards, animated counters, and kinetic titles */

import { easeOutCubic, type Easing, lerp, tween } from '../core/animation.ts';
import type { Frame } from '../core/frame.ts';
import { type ElementLayer, LAYER_ELEMENT, type LayerTimingOptions } from '../core/layer.ts';
import type { TextStyle } from '../draw/text.ts';

export type TextAlign = 'left' | 'center' | 'right';

const LAYER_OPTIONS = Symbol.for('video.layer.options');
const TIMING_KEYS = new Set(['at', 'dur', 'until', 'enter', 'exit', 'alpha', 'name', 'when']);

export interface TitleCardOptions<K extends string = string> extends LayerTimingOptions<K> {
  title: string;
  subtitle?: string;
  kicker?: string;
  x?: number;
  y?: number;
  align?: TextAlign;
  size?: number;
  subtitleSize?: number;
  kickerSize?: number;
  color?: string;
  subtitleColor?: string;
  accent?: string;
  weight?: number | string;
  subtitleWeight?: number | string;
  font?: string;
  rule?: boolean;
  ruleWidth?: number;
  ruleThickness?: number;
  duration?: number;
  stagger?: number;
  rise?: number;
  ease?: Easing;
}

export interface CounterOptions<K extends string = string> extends LayerTimingOptions<K> {
  to: number;
  from?: number;
  x?: number;
  y?: number;
  size?: number;
  color?: string;
  align?: TextAlign;
  weight?: number | string;
  font?: string;
  decimals?: number;
  prefix?: string;
  suffix?: string;
  separator?: string;
  decimalMark?: string;
  tabular?: boolean;
  countDuration?: number;
  ease?: Easing;
  label?: string;
  labelPosition?: 'above' | 'below';
  labelSize?: number;
  labelColor?: string;
  labelGap?: number;
}

export type HighlightTarget = string | number | ReadonlyArray<string | number>;

export interface KineticTitleOptions<K extends string = string> extends LayerTimingOptions<K> {
  text: string;
  x?: number;
  y?: number;
  size?: number;
  color?: string;
  accent?: string;
  highlight?: HighlightTarget;
  align?: TextAlign;
  weight?: number | string;
  font?: string;
  mode?: 'words' | 'letters';
  uppercase?: boolean;
  letterSpacing?: number;
  lineHeight?: number;
  maxWidth?: number;
  stagger?: number;
  duration?: number;
  rise?: number;
  ease?: Easing;
}

function makeElement<K extends string>(
  kind: string,
  options: Record<string, unknown>,
  draw: (frame: Frame) => void,
): ElementLayer<K> {
  const timing: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(options)) {
    if (TIMING_KEYS.has(key)) {
      timing[key] = value;
    }
  }
  const element: ElementLayer<K> = {
    ...(timing as LayerTimingOptions<K>),
    [LAYER_ELEMENT]: true,
    kind,
    draw,
  };
  Object.defineProperty(element, LAYER_OPTIONS, { value: options, enumerable: false });
  return element;
}

function startOf(frame: Frame, at: TitleCardOptions['at']): number {
  return at === undefined ? 0 : frame.at(at);
}

interface CardRow {
  role: 'kicker' | 'title' | 'subtitle' | 'rule';
  height: number;
  text?: string;
  style?: TextStyle;
  accent?: string;
  align?: TextAlign;
  width?: number;
}

interface CardBase {
  align: TextAlign;
  font: string;
}

function cardTextRow(role: CardRow['role'], text: string, style: TextStyle): CardRow {
  return { role, height: style.fontSize ?? 48, text, style };
}

function kickerRow(frame: Frame, options: TitleCardOptions, base: CardBase): CardRow | undefined {
  if (options.kicker === undefined) {
    return undefined;
  }
  const size = options.kickerSize ?? frame.theme.fontSize.label;
  return cardTextRow('kicker', options.kicker.toUpperCase(), {
    font: base.font,
    size,
    weight: 600,
    letterSpacing: size * 0.14,
    color: options.accent ?? frame.theme.accent,
    align: base.align,
  });
}

function titleRow(frame: Frame, options: TitleCardOptions, base: CardBase): CardRow {
  return cardTextRow('title', options.title, {
    font: base.font,
    size: options.size ?? frame.theme.fontSize.title,
    weight: options.weight ?? 700,
    color: options.color ?? frame.theme.foreground,
    align: base.align,
  });
}

function ruleRow(frame: Frame, options: TitleCardOptions, base: CardBase): CardRow {
  return {
    role: 'rule',
    height: options.ruleThickness ?? 4,
    accent: options.accent ?? frame.theme.accent,
    align: base.align,
    width: options.ruleWidth ?? 88,
  };
}

function subtitleRow(frame: Frame, options: TitleCardOptions, base: CardBase): CardRow | undefined {
  if (options.subtitle === undefined) {
    return undefined;
  }
  return cardTextRow('subtitle', options.subtitle, {
    font: base.font,
    size: options.subtitleSize ?? frame.theme.fontSize.body,
    weight: options.subtitleWeight ?? 400,
    color: options.subtitleColor ?? frame.theme.muted,
    align: base.align,
  });
}

function cardRows(frame: Frame, options: TitleCardOptions): CardRow[] {
  const base: CardBase = {
    align: options.align ?? 'center',
    font: options.font ?? frame.theme.fontSans,
  };
  const rows: CardRow[] = [];
  const kicker = kickerRow(frame, options, base);
  if (kicker !== undefined) {
    rows.push(kicker);
  }
  rows.push(titleRow(frame, options, base));
  if (options.rule !== false) {
    rows.push(ruleRow(frame, options, base));
  }
  const subtitle = subtitleRow(frame, options, base);
  if (subtitle !== undefined) {
    rows.push(subtitle);
  }
  return rows;
}

const ROW_GAP = 0.34;

function rowGap(previous: CardRow, current: CardRow): number {
  return Math.max(previous.height, current.height) * ROW_GAP;
}

function layoutCardRows(rows: readonly CardRow[], centerY: number): number[] {
  const gaps = rows.map((row, index) => (index === 0 ? 0 : rowGap(rows[index - 1]!, row)));
  const total = rows.reduce((sum, row, index) => sum + row.height + gaps[index]!, 0);
  let cursor = centerY - total / 2;
  return rows.map((row, index) => {
    cursor += gaps[index]!;
    const center = cursor + row.height / 2;
    cursor += row.height;
    return center;
  });
}

interface CardPoint {
  x: number;
  centerY: number;
  progress: number;
}

function ruleLeft(row: CardRow, point: CardPoint, width: number): number {
  if (row.align === 'left') {
    return point.x;
  }
  if (row.align === 'right') {
    return point.x - width;
  }
  return point.x - width / 2;
}

function drawCardRule(frame: Frame, row: CardRow, point: CardPoint): void {
  const width = (row.width ?? 88) * point.progress;
  if (width <= 0) {
    return;
  }
  const left = ruleLeft(row, point, width);
  frame.roundedRect([left, point.centerY - row.height / 2, width, row.height], row.height / 2, {
    fill: row.accent ?? frame.theme.accent,
  });
}

function drawCardRow(frame: Frame, row: CardRow, point: CardPoint & { rise: number }): void {
  if (point.progress <= 0) {
    return;
  }
  if (row.role === 'rule') {
    drawCardRule(frame, row, point);
    return;
  }
  frame.text(row.text ?? '', point.x, point.centerY + (1 - point.progress) * point.rise, {
    ...row.style,
    alpha: point.progress,
  });
}

function drawTitleCard(frame: Frame, options: TitleCardOptions): void {
  const rows = cardRows(frame, options);
  const x = options.x ?? frame.width / 2;
  const centers = layoutCardRows(rows, options.y ?? frame.height / 2);
  const start = startOf(frame, options.at);
  const duration = options.duration ?? 0.5;
  const stagger = options.stagger ?? 0.08;
  const rise = options.rise ?? 24;
  const ease = options.ease ?? easeOutCubic;
  rows.forEach((row, index) => {
    const progress = tween(frame.time, start + index * stagger, duration, ease);
    drawCardRow(frame, row, { x, centerY: centers[index]!, progress, rise });
  });
}

function groupDigits(digits: string, separator: string): string {
  if (separator === '') {
    return digits;
  }
  const parts: string[] = [];
  for (let index = 0; index < digits.length; index++) {
    if (index > 0 && (digits.length - index) % 3 === 0) {
      parts.push(separator);
    }
    parts.push(digits[index]!);
  }
  return parts.join('');
}

function formatCounterBody(
  whole: string,
  fraction: string | undefined,
  options: CounterOptions,
): string {
  const grouped = groupDigits(whole, options.separator ?? ',');
  return fraction === undefined ? grouped : `${grouped}${options.decimalMark ?? '.'}${fraction}`;
}

function formatCounter(value: number, options: CounterOptions): string {
  const fixed = Math.abs(value).toFixed(Math.max(0, options.decimals ?? 0));
  const [whole = '0', fraction] = fixed.split('.');
  const body = formatCounterBody(whole, fraction, options);
  const sign = value < 0 && Number(fixed) !== 0 ? '-' : '';
  return `${sign}${options.prefix ?? ''}${body}${options.suffix ?? ''}`;
}

function counterStyle(frame: Frame, options: CounterOptions): TextStyle {
  return {
    font: options.font ?? frame.theme.fontSans,
    size: options.size ?? frame.theme.fontSize.title,
    weight: options.weight ?? 700,
    color: options.color ?? frame.theme.foreground,
    align: options.align ?? 'center',
    fontFeatureSettings: options.tabular === false ? undefined : '"tnum"',
  };
}

function drawCounterLabel(
  frame: Frame,
  options: CounterOptions,
  anchor: { x: number; y: number; size: number },
): void {
  if (options.label === undefined) {
    return;
  }
  const labelSize = options.labelSize ?? frame.theme.fontSize.label;
  const gap = options.labelGap ?? anchor.size * 0.34;
  const offset = anchor.size / 2 + gap + labelSize / 2;
  const y = options.labelPosition === 'above' ? anchor.y - offset : anchor.y + offset;
  frame.text(options.label, anchor.x, y, {
    font: options.font ?? frame.theme.fontSans,
    size: labelSize,
    weight: 500,
    color: options.labelColor ?? frame.theme.muted,
    align: options.align ?? 'center',
  });
}

function drawCounter(frame: Frame, options: CounterOptions): void {
  const x = options.x ?? frame.width / 2;
  const y = options.y ?? frame.height / 2;
  const style = counterStyle(frame, options);
  const start = startOf(frame, options.at);
  const progress = tween(
    frame.time,
    start,
    options.countDuration ?? 1.2,
    options.ease ?? easeOutCubic,
  );
  const value = lerp(options.from ?? 0, options.to, progress);
  frame.text(formatCounter(value, options), x, y, style);
  drawCounterLabel(frame, options, { x, y, size: style.fontSize ?? 48 });
}

interface KineticToken {
  text: string;
  accent: boolean;
  width: number;
  gap: number;
  drawable: boolean;
}

interface KineticRun {
  tokens: KineticToken[];
  y: number;
  left: number;
}

interface TokenLine {
  tokens: KineticToken[];
  words: number;
}

interface KineticContext {
  frame: Frame;
  style: TextStyle;
  options: KineticTitleOptions;
  space: number;
}

interface KineticTiming {
  start: number;
  duration: number;
  stagger: number;
  rise: number;
  ease: Easing;
  accent: string;
  style: TextStyle;
}

function kineticStyle(frame: Frame, options: KineticTitleOptions): TextStyle {
  return {
    font: options.font ?? frame.theme.fontSans,
    size: options.size ?? frame.theme.fontSize.title,
    weight: options.weight ?? 700,
    color: options.color ?? frame.theme.foreground,
    letterSpacing: options.letterSpacing ?? 0,
  };
}

function wrapKineticLines(
  frame: Frame,
  text: string,
  style: TextStyle,
  maxWidth: number | undefined,
): string[] {
  const paragraphs = text.split('\n');
  if (maxWidth === undefined) {
    return paragraphs;
  }
  const space = frame.measureText(' ', style);
  const lines: string[] = [];
  for (const paragraph of paragraphs) {
    let current = '';
    let width = 0;
    for (const word of paragraph.split(/\s+/).filter((item) => item !== '')) {
      const wordWidth = frame.measureText(word, style);
      const addition = current === '' ? wordWidth : space + wordWidth;
      if (current !== '' && width + addition > maxWidth) {
        lines.push(current);
        current = word;
        width = wordWidth;
      } else {
        current = current === '' ? word : `${current} ${word}`;
        width += addition;
      }
    }
    lines.push(current);
  }
  return lines;
}

function normalizeWord(word: string): string {
  return word.toLowerCase().replace(/^[^a-z0-9]+|[^a-z0-9]+$/g, '');
}

function wordAccented(
  word: string,
  index: number,
  highlight: HighlightTarget | undefined,
): boolean {
  if (highlight === undefined) {
    return false;
  }
  const items = Array.isArray(highlight) ? highlight : [highlight];
  const normalized = normalizeWord(word);
  return items.some((item) =>
    typeof item === 'number' ? item === index : normalizeWord(item) === normalized,
  );
}

function makeToken(
  ctx: KineticContext,
  parts: { text: string; gap: number; accent: boolean },
): KineticToken {
  return {
    text: parts.text,
    accent: parts.accent,
    width: ctx.frame.measureText(parts.text, ctx.style),
    gap: parts.gap,
    drawable: parts.text.trim() !== '',
  };
}

function wordTokens(ctx: KineticContext, line: string, wordOffset: number): TokenLine {
  const words = line.split(/\s+/).filter((word) => word !== '');
  const tokens = words.map((word, index) =>
    makeToken(ctx, {
      text: word,
      gap: index === 0 ? 0 : ctx.space,
      accent: wordAccented(word, wordOffset + index, ctx.options.highlight),
    }),
  );
  return { tokens, words: words.length };
}

function letterTokens(ctx: KineticContext, line: string, wordOffset: number): TokenLine {
  const words = line.split(/\s+/).filter((word) => word !== '');
  const tokens: KineticToken[] = [];
  words.forEach((word, wordIndex) => {
    const accent = wordAccented(word, wordOffset + wordIndex, ctx.options.highlight);
    Array.from(word).forEach((char, charIndex) => {
      const gap = charIndex === 0 && wordIndex > 0 ? ctx.space : 0;
      tokens.push(makeToken(ctx, { text: char, gap, accent }));
    });
  });
  return { tokens, words: words.length };
}

function alignedLeft(x: number, align: TextAlign, width: number): number {
  if (align === 'left') {
    return x;
  }
  if (align === 'right') {
    return x - width;
  }
  return x - width / 2;
}

function buildKineticRuns(
  frame: Frame,
  options: KineticTitleOptions,
  style: TextStyle,
): KineticRun[] {
  const text = options.uppercase === true ? options.text.toUpperCase() : options.text;
  const lines = wrapKineticLines(frame, text, style, options.maxWidth);
  const ctx: KineticContext = {
    frame,
    style,
    options,
    space: frame.measureText(' ', style),
  };
  const tokenize = options.mode === 'letters' ? letterTokens : wordTokens;
  let wordOffset = 0;
  const tokenLines = lines.map((line) => {
    const built = tokenize(ctx, line, wordOffset);
    wordOffset += built.words;
    return built.tokens;
  });
  const step = (style.fontSize ?? 48) * (options.lineHeight ?? 1.15);
  const centerX = options.x ?? frame.width / 2;
  const centerY = options.y ?? frame.height / 2;
  return tokenLines.map((tokens, index) => {
    const width = tokens.reduce((sum, token) => sum + token.gap + token.width, 0);
    const y = centerY + (index - (tokenLines.length - 1) / 2) * step;
    return { tokens, y, left: alignedLeft(centerX, options.align ?? 'center', width) };
  });
}

function kineticTiming(
  frame: Frame,
  options: KineticTitleOptions,
  style: TextStyle,
): KineticTiming {
  const mode = options.mode ?? 'words';
  return {
    start: startOf(frame, options.at),
    duration: options.duration ?? 0.5,
    stagger: options.stagger ?? (mode === 'letters' ? 0.035 : 0.08),
    rise: options.rise ?? 36,
    ease: options.ease ?? easeOutCubic,
    accent: options.accent ?? frame.theme.accent,
    style,
  };
}

function drawKineticRun(
  frame: Frame,
  run: KineticRun,
  baseIndex: number,
  timing: KineticTiming,
): void {
  let cursor = run.left;
  run.tokens.forEach((token, index) => {
    cursor += token.gap;
    const at = timing.start + (baseIndex + index) * timing.stagger;
    const progress = tween(frame.time, at, timing.duration, timing.ease);
    if (progress > 0 && token.drawable) {
      const color = token.accent ? timing.accent : timing.style.color;
      frame.text(token.text, cursor, run.y + (1 - progress) * timing.rise, {
        ...timing.style,
        color,
        alpha: progress,
      });
    }
    cursor += token.width;
  });
}

function drawKineticTitle(frame: Frame, options: KineticTitleOptions): void {
  const style = kineticStyle(frame, options);
  const runs = buildKineticRuns(frame, options, style);
  const timing = kineticTiming(frame, options, style);
  let baseIndex = 0;
  for (const run of runs) {
    drawKineticRun(frame, run, baseIndex, timing);
    baseIndex += run.tokens.length;
  }
}

export function titleCard<K extends string = string>(
  options: TitleCardOptions<K>,
): ElementLayer<K> {
  return makeElement<K>('titleCard', options as unknown as Record<string, unknown>, (frame) =>
    drawTitleCard(frame, options),
  );
}

export function counter<K extends string = string>(options: CounterOptions<K>): ElementLayer<K> {
  return makeElement<K>('counter', options as unknown as Record<string, unknown>, (frame) =>
    drawCounter(frame, options),
  );
}

export function kineticTitle<K extends string = string>(
  options: KineticTitleOptions<K>,
): ElementLayer<K> {
  return makeElement<K>('kineticTitle', options as unknown as Record<string, unknown>, (frame) =>
    drawKineticTitle(frame, options),
  );
}
