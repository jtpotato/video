/** @layout Auto-fitting content box with ink-centred text */

import type { Vec2 } from '../core/camera.ts';
import type { Frame } from '../core/frame.ts';
import type { Paint } from './paint.ts';
import type { PlateOptions } from './plate.ts';
import { fitText } from './text-fit.ts';
import { resolveTextStyle, type TextInkMetrics, type TextStyle } from './text.ts';

export interface FitBoxLine {
  text: string;
  style?: TextStyle;
  gap?: number;
}

export type FitBoxContent = string | FitBoxLine | readonly FitBoxLine[];

export interface FitBoxOptions {
  paddingX?: number;
  paddingY?: number;
  minWidth?: number;
  minHeight?: number;
  maxWidth?: number;
  radius?: number;
  fill?: Paint;
  stroke?: Paint;
  lineWidth?: number;
  plate?: PlateOptions;
  lineGap?: number;
  alpha?: number;
}

export interface FitBoxLineLayout {
  text: string;
  style: TextStyle;
  x: number;
  baseline: number;
  width: number;
  ascent: number;
  descent: number;
}

export interface FitBoxLayout {
  x: number;
  y: number;
  width: number;
  height: number;
  lines: readonly FitBoxLineLayout[];
}

interface MeasuredLine {
  text: string;
  style: TextStyle;
  ink: TextInkMetrics;
  gap: number;
}

function contentLines(content: FitBoxContent): FitBoxLine[] {
  if (typeof content === 'string') {
    return [{ text: content }];
  }
  if ('text' in content) {
    return [content];
  }
  return content.length > 0 ? [...content] : [];
}

function fittedLine(
  frame: Frame,
  line: FitBoxLine,
  innerMaxWidth: number | undefined,
): { text: string; style: TextStyle } {
  const resolved = resolveTextStyle(line.style);
  const style: TextStyle = { textRendering: 'geometricPrecision', ...resolved };
  if (innerMaxWidth === undefined) {
    return { text: line.text, style };
  }
  const fitted = fitText(frame, line.text, { style, maxWidth: innerMaxWidth });
  return { text: fitted.text, style: fitted.style };
}

function measureContent(
  frame: Frame,
  content: FitBoxContent,
  options: FitBoxOptions,
): MeasuredLine[] {
  const padX = options.paddingX ?? 0;
  const innerMax =
    options.maxWidth === undefined ? undefined : Math.max(0, options.maxWidth - padX * 2);
  const gapDefault = options.lineGap ?? 0;
  return contentLines(content).map((line, index) => {
    const resolved = fittedLine(frame, line, innerMax);
    return {
      text: resolved.text,
      style: resolved.style,
      ink: frame.measureTextInk(resolved.text, resolved.style),
      gap: index === 0 ? 0 : (line.gap ?? gapDefault),
    };
  });
}

function contentSize(lines: MeasuredLine[]): { width: number; height: number } {
  let width = 0;
  let height = 0;
  for (const line of lines) {
    width = Math.max(width, line.ink.width);
    height += line.gap + line.ink.height;
  }
  return { width, height };
}

function boxWidth(contentWidth: number, options: FitBoxOptions): number {
  const natural = contentWidth + (options.paddingX ?? 0) * 2;
  const min = options.minWidth === undefined ? natural : Math.max(natural, options.minWidth);
  return options.maxWidth === undefined ? min : Math.min(min, options.maxWidth);
}

function boxHeight(contentHeight: number, options: FitBoxOptions): number {
  const natural = contentHeight + (options.paddingY ?? 0) * 2;
  return options.minHeight === undefined ? natural : Math.max(natural, options.minHeight);
}

function layoutLines(lines: MeasuredLine[], width: number, height: number): FitBoxLineLayout[] {
  const contentHeight = contentSize(lines).height;
  let cursor = (height - contentHeight) / 2;
  const placed: FitBoxLineLayout[] = [];
  for (const line of lines) {
    cursor += line.gap;
    placed.push({
      text: line.text,
      style: line.style,
      x: width / 2 - line.ink.offsetX - line.ink.advance / 2,
      baseline: cursor + line.ink.ascent,
      width: line.ink.width,
      ascent: line.ink.ascent,
      descent: line.ink.descent,
    });
    cursor += line.ink.height;
  }
  return placed;
}

export function inkBaseline(ink: TextInkMetrics, centreY: number): number {
  return centreY + (ink.ascent - ink.descent) / 2;
}

export function measureFitBox(
  frame: Frame,
  content: FitBoxContent,
  options: FitBoxOptions = {},
): FitBoxLayout {
  const measured = measureContent(frame, content, options);
  const size = contentSize(measured);
  const width = boxWidth(size.width, options);
  const height = boxHeight(size.height, options);
  return { x: 0, y: 0, width, height, lines: layoutLines(measured, width, height) };
}

function drawFitBoxShape(
  frame: Frame,
  layout: FitBoxLayout,
  at: Vec2,
  options: FitBoxOptions,
): void {
  if (options.fill === undefined && options.stroke === undefined) {
    return;
  }
  frame.roundedRect([at[0], at[1], layout.width, layout.height], options.radius ?? 0, {
    ...(options.fill === undefined ? {} : { fill: options.fill }),
    ...(options.stroke === undefined ? {} : { stroke: options.stroke }),
    ...(options.lineWidth === undefined ? {} : { lineWidth: options.lineWidth }),
  });
}

function drawFitBoxBackdrop(
  frame: Frame,
  layout: FitBoxLayout,
  at: Vec2,
  options: FitBoxOptions,
): void {
  const rect: [number, number, number, number] = [at[0], at[1], layout.width, layout.height];
  if (options.plate !== undefined) {
    const plate =
      options.radius === undefined ? options.plate : { ...options.plate, radius: options.radius };
    frame.plate(rect, plate);
    return;
  }
  drawFitBoxShape(frame, layout, at, options);
}

function drawFitBoxLines(frame: Frame, layout: FitBoxLayout, at: Vec2): void {
  for (const line of layout.lines) {
    frame.text(line.text, at[0] + line.x, at[1] + line.baseline, {
      ...line.style,
      align: 'left',
      baseline: 'alphabetic',
    });
  }
}

export function drawFitBox(
  frame: Frame,
  at: Vec2,
  content: FitBoxContent,
  options: FitBoxOptions = {},
): FitBoxLayout {
  const layout = measureFitBox(frame, content, options);
  frame.withAlpha(options.alpha ?? 1, () => {
    drawFitBoxBackdrop(frame, layout, at, options);
    drawFitBoxLines(frame, layout, at);
  });
  return { ...layout, x: at[0], y: at[1] };
}
