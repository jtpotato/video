/** @layout Declarative typography layers: title cards, counters, and kinetic titles */

import { keys, resolveAnimatable } from '../core/animatable.ts';
import { easeOutBack, easeOutCubic, type Easing, linear, tween } from '../core/animation.ts';
import type { Frame } from '../core/frame.ts';
import { type ElementLayer, LAYER_ELEMENT, type LayerTimingOptions } from '../core/layer.ts';
import type { TimeRef } from '../core/timeline.ts';
import type { TextStyle } from '../draw/text.ts';

export type TextAlign = 'left' | 'center' | 'right';

const LAYER_OPTIONS = Symbol.for('video.layer.options');
const TIMING_KEYS = new Set(['at', 'dur', 'until', 'enter', 'exit', 'alpha', 'name', 'when']);
const WORD_DURATION = 0.45;
const RISE_DURATION = 0.5;
const MASK_DURATION = 0.5;

export interface TitleCardOptions<K extends string = string> extends LayerTimingOptions<K> {
  title: string;
  subtitle?: string;
  x?: number;
  y?: number;
  align?: TextAlign;
  size?: number;
  weight?: number | string;
  color?: string;
  subtitleSize?: number;
  subtitleColor?: string;
  subtitleWeight?: number | string;
  gap?: number;
  font?: string;
}

export interface CounterOptions<K extends string = string> extends LayerTimingOptions<K> {
  from: number;
  to: number;
  decimals?: number;
  prefix?: string;
  suffix?: string;
  thousands?: boolean;
  ease?: Easing;
  x?: number;
  y?: number;
  size?: number;
  align?: TextAlign;
  color?: string;
  weight?: number | string;
  font?: string;
}

export type KineticPreset =
  'word-pop' | 'letter-stagger' | 'typewriter' | 'mask-reveal' | 'rise-words';

export interface KineticTitleOptions<K extends string = string> extends LayerTimingOptions<K> {
  text: string;
  preset: KineticPreset;
  stagger?: number;
  x?: number;
  y?: number;
  size?: number;
  weight?: number | string;
  align?: TextAlign;
  color?: string;
  font?: string;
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

function startOf(frame: Frame, at: TimeRef | undefined): number {
  return at === undefined ? 0 : frame.at(at);
}

function titleStyle(frame: Frame, options: TitleCardOptions): TextStyle {
  return {
    font: options.font ?? frame.theme.fontSans,
    size: options.size ?? frame.theme.fontSize.title,
    weight: options.weight ?? 700,
    color: options.color ?? frame.theme.foreground,
    align: options.align ?? 'center',
  };
}

function subtitleStyle(frame: Frame, options: TitleCardOptions): TextStyle {
  return {
    font: options.font ?? frame.theme.fontSans,
    size: options.subtitleSize ?? frame.theme.fontSize.body,
    weight: options.subtitleWeight ?? 400,
    color: options.subtitleColor ?? frame.theme.muted,
    align: options.align ?? 'center',
  };
}

function drawTitleCard(frame: Frame, options: TitleCardOptions): void {
  const title = titleStyle(frame, options);
  const subtitle = subtitleStyle(frame, options);
  const size = title.fontSize ?? 48;
  const subtitleSize = subtitle.fontSize ?? 36;
  const gap = options.gap ?? size * 0.35;
  const block = size + (options.subtitle === undefined ? 0 : gap + subtitleSize);
  const x = options.x ?? frame.width / 2;
  const y = options.y ?? frame.height / 2;
  frame.text(options.title, x, y - block / 2 + size / 2, title);
  if (options.subtitle === undefined) {
    return;
  }
  frame.text(options.subtitle, x, y + block / 2 - subtitleSize / 2, subtitle);
}

function offsetRef<K extends string>(ref: TimeRef<K>, offset: number): TimeRef<K> {
  if (typeof ref === 'number') {
    return ref + offset;
  }
  if (typeof ref === 'string') {
    return [ref, offset];
  }
  return [ref[0], ref[1] + offset];
}

function formatCounter(value: number, options: CounterOptions): string {
  const decimals = Math.max(0, options.decimals ?? 0);
  const formatter = new Intl.NumberFormat('en-US', {
    minimumFractionDigits: decimals,
    maximumFractionDigits: decimals,
    useGrouping: options.thousands !== false,
  });
  const safe = Object.is(value, -0) ? 0 : value;
  return `${options.prefix ?? ''}${formatter.format(safe)}${options.suffix ?? ''}`;
}

function counterTrack(options: CounterOptions) {
  const start = options.at ?? 0;
  const duration = options.dur ?? 1.5;
  return keys<number>(
    [
      [start, options.from],
      [offsetRef(start, duration), options.to],
    ],
    { ease: options.ease ?? easeOutCubic },
  );
}

function counterStyle(frame: Frame, options: CounterOptions): TextStyle {
  return {
    font: options.font ?? frame.theme.fontSans,
    size: options.size ?? frame.theme.fontSize.title,
    weight: options.weight ?? 700,
    color: options.color ?? frame.theme.foreground,
    align: options.align ?? 'center',
    fontFeatureSettings: '"tnum"',
  };
}

function drawCounter(frame: Frame, options: CounterOptions): void {
  const value = resolveAnimatable(counterTrack(options), frame);
  const x = options.x ?? frame.width / 2;
  const y = options.y ?? frame.height / 2;
  frame.text(formatCounter(value, options), x, y, counterStyle(frame, options));
}

const DEFAULT_STAGGER: Record<KineticPreset, number> = {
  'word-pop': 0.09,
  'letter-stagger': 0.03,
  typewriter: 0.05,
  'mask-reveal': 0.12,
  'rise-words': 0.08,
};

const TOKEN_MODE: Partial<Record<KineticPreset, 'words' | 'letters'>> = {
  'word-pop': 'words',
  'letter-stagger': 'letters',
  'rise-words': 'words',
};

interface KineticToken {
  text: string;
  width: number;
  gap: number;
}

interface KineticLine {
  tokens: KineticToken[];
  text: string;
  width: number;
  left: number;
  y: number;
}

interface KineticLayout {
  lines: KineticLine[];
  style: TextStyle;
  align: TextAlign;
  x: number;
  y: number;
}

interface LineOptions {
  x: number;
  y: number;
  align: TextAlign;
  index: number;
  count: number;
  step: number;
  mode?: 'words' | 'letters';
}

function tokenize(
  frame: Frame,
  text: string,
  mode: 'words' | 'letters',
  style: TextStyle,
): KineticToken[] {
  const space = frame.measureText(' ', style);
  const words = text.split(/\s+/).filter((word) => word !== '');
  if (mode === 'words') {
    return words.map((word, index) => ({
      text: word,
      width: frame.measureText(word, style),
      gap: index === 0 ? 0 : space,
    }));
  }
  const tokens: KineticToken[] = [];
  words.forEach((word, wordIndex) => {
    Array.from(word).forEach((char, charIndex) => {
      tokens.push({
        text: char,
        width: frame.measureText(char, style),
        gap: charIndex === 0 && wordIndex > 0 ? space : 0,
      });
    });
  });
  return tokens;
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

function lineWidth(frame: Frame, text: string, style: TextStyle, tokens: KineticToken[]): number {
  if (tokens.length === 0) {
    return frame.measureText(text, style);
  }
  return tokens.reduce((sum, token) => sum + token.gap + token.width, 0);
}

function kineticLine(
  frame: Frame,
  text: string,
  style: TextStyle,
  options: LineOptions,
): KineticLine {
  const tokens = options.mode === undefined ? [] : tokenize(frame, text, options.mode, style);
  const width = lineWidth(frame, text, style, tokens);
  const y = options.y + (options.index - (options.count - 1) / 2) * options.step;
  return { tokens, text, width, left: alignedLeft(options.x, options.align, width), y };
}

function kineticStyle(frame: Frame, options: KineticTitleOptions): TextStyle {
  return {
    font: options.font ?? frame.theme.fontSans,
    size: options.size ?? frame.theme.fontSize.title,
    weight: options.weight ?? 700,
    color: options.color ?? frame.theme.foreground,
  };
}

function buildKineticLayout(frame: Frame, options: KineticTitleOptions): KineticLayout {
  const style = kineticStyle(frame, options);
  const align = options.align ?? 'center';
  const x = options.x ?? frame.width / 2;
  const y = options.y ?? frame.height / 2;
  const paragraphs = options.text.split('\n');
  const step = (style.fontSize ?? 48) * 1.15;
  const mode = TOKEN_MODE[options.preset];
  const lines = paragraphs.map((text, index) =>
    kineticLine(frame, text, style, {
      x,
      y,
      align,
      index,
      count: paragraphs.length,
      step,
      mode,
    }),
  );
  return { lines, style, align, x, y };
}

interface TokenPoint {
  x: number;
  y: number;
  progress: number;
}

function drawRiseToken(
  frame: Frame,
  style: TextStyle,
  token: KineticToken,
  point: TokenPoint,
): void {
  if (point.progress <= 0) {
    return;
  }
  const rise = (style.fontSize ?? 48) * 0.45;
  frame.text(token.text, point.x, point.y + (1 - point.progress) * rise, {
    ...style,
    align: 'left',
    alpha: point.progress,
  });
}

function drawPopToken(
  frame: Frame,
  style: TextStyle,
  token: KineticToken,
  point: TokenPoint,
): void {
  if (point.progress <= 0) {
    return;
  }
  const origin: [number, number] = [point.x + token.width / 2, point.y];
  frame.withTransform({ scale: 0.55 + 0.45 * point.progress, origin }, () => {
    frame.text(token.text, point.x, point.y, {
      ...style,
      align: 'left',
      alpha: Math.min(1, point.progress),
    });
  });
}

interface TokenRun {
  frame: Frame;
  layout: KineticLayout;
  preset: KineticPreset;
  timing: { start: number; stagger: number };
  baseIndex: number;
}

function drawTokenLine(run: TokenRun, line: KineticLine): number {
  let cursor = line.left;
  line.tokens.forEach((token, index) => {
    cursor += token.gap;
    const delay = run.timing.start + (run.baseIndex + index) * run.timing.stagger;
    const point: TokenPoint = {
      x: cursor,
      y: line.y,
      progress: tween(
        run.frame.time,
        delay,
        run.preset === 'word-pop' ? WORD_DURATION : RISE_DURATION,
        run.preset === 'word-pop' ? easeOutBack : easeOutCubic,
      ),
    };
    if (run.preset === 'word-pop') {
      drawPopToken(run.frame, run.layout.style, token, point);
    } else {
      drawRiseToken(run.frame, run.layout.style, token, point);
    }
    cursor += token.width;
  });
  return run.baseIndex + line.tokens.length;
}

function drawTokens(
  frame: Frame,
  layout: KineticLayout,
  preset: KineticPreset,
  timing: { start: number; stagger: number },
): void {
  let baseIndex = 0;
  for (const line of layout.lines) {
    baseIndex = drawTokenLine({ frame, layout, preset, timing, baseIndex }, line);
  }
}

function drawTypewriter(frame: Frame, layout: KineticLayout, start: number, stagger: number): void {
  const text = layout.lines.map((line) => line.text).join('\n');
  const chars = Array.from(text).length;
  const progress = tween(frame.time, start, chars * stagger, linear);
  if (progress <= 0) {
    return;
  }
  frame.text(text, layout.x, layout.y, {
    ...layout.style,
    align: layout.align,
    reveal: progress,
  });
}

function drawMaskReveal(frame: Frame, layout: KineticLayout, start: number, stagger: number): void {
  const size = layout.style.fontSize ?? 48;
  layout.lines.forEach((line, index) => {
    const progress = tween(frame.time, start + index * stagger, MASK_DURATION, easeOutCubic);
    if (progress <= 0) {
      return;
    }
    const rect: [number, number, number, number] = [
      line.left - 4,
      line.y - size * 0.75,
      line.width * progress + 8,
      size * 1.5,
    ];
    frame.withClip({ rect }, () => {
      frame.text(line.text, layout.x, line.y, { ...layout.style, align: layout.align });
    });
  });
}

function drawKineticTitle(frame: Frame, options: KineticTitleOptions): void {
  const layout = buildKineticLayout(frame, options);
  const start = startOf(frame, options.at);
  const stagger = options.stagger ?? DEFAULT_STAGGER[options.preset];
  if (options.preset === 'typewriter') {
    drawTypewriter(frame, layout, start, stagger);
    return;
  }
  if (options.preset === 'mask-reveal') {
    drawMaskReveal(frame, layout, start, stagger);
    return;
  }
  drawTokens(frame, layout, options.preset, { start, stagger });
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
