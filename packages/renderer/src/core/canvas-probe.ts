/** @layout Canvas2D draw-call probe: records text runs, clips, and non-finite arguments */

import { parseCssColor, type RgbaColor } from './color.ts';
import type { IssueBBox } from './diagnostics.ts';

export type TextObserver = (text: string, size: number) => void;

const TEXT_DRAW_CALLS = new Set(['fillText', 'strokeText']);

function parseFontSize(font: string): number | undefined {
  const match = /(\d+(?:\.\d+)?)px/.exec(font);
  return match ? Number(match[1]) : undefined;
}

function observeText(
  target: CanvasRenderingContext2D,
  name: string,
  text: unknown,
  onText: TextObserver | undefined,
): void {
  if (!onText || !TEXT_DRAW_CALLS.has(name) || typeof text !== 'string') {
    return;
  }
  const size = parseFontSize(target.font);
  if (size !== undefined) {
    onText(text, size);
  }
}

interface TextMetricsBox {
  left: number;
  right: number;
  ascent: number;
  descent: number;
}

interface StrokeRecord {
  text: string;
  x: number;
  y: number;
  color?: RgbaColor;
  alpha: number;
}

export interface TextRunRecord {
  id: number;
  text: string;
  x: number;
  y: number;
  width: number;
  height: number;
  size: number;
  alpha: number;
  clipped: boolean;
  color?: RgbaColor;
  stroke?: RgbaColor;
}

export interface TextRecorder {
  runs: TextRunRecord[];
  counts: Map<string, number>;
  metrics: Map<string, TextMetricsBox>;
  clipStack: (IssueBBox | undefined)[];
  pathBox?: IssueBBox;
  nextId: number;
  pendingStroke?: StrokeRecord;
}

export function createTextRecorder(): TextRecorder {
  return {
    runs: [],
    counts: new Map(),
    metrics: new Map(),
    clipStack: [undefined],
    nextId: 1,
  };
}

export function resetRecorder(recorder: TextRecorder): void {
  recorder.runs.length = 0;
  recorder.counts.clear();
  recorder.pendingStroke = undefined;
  recorder.clipStack.length = 0;
  recorder.clipStack.push(undefined);
  recorder.pathBox = undefined;
}

function finiteMetric(value: number | undefined, fallback: number): number {
  return value !== undefined && Number.isFinite(value) ? value : fallback;
}

function textMetricsFor(
  target: CanvasRenderingContext2D,
  text: string,
  recorder: TextRecorder,
): TextMetricsBox {
  const key = `${target.font}\u0000${text}`;
  const cached = recorder.metrics.get(key);
  if (cached !== undefined) {
    return cached;
  }
  const measured = target.measureText(text);
  const size = parseFontSize(target.font) ?? 24;
  const box: TextMetricsBox = {
    left: finiteMetric(measured.actualBoundingBoxLeft, 0),
    right: finiteMetric(measured.actualBoundingBoxRight, measured.width),
    ascent: finiteMetric(measured.actualBoundingBoxAscent, size * 0.8),
    descent: finiteMetric(measured.actualBoundingBoxDescent, size * 0.2),
  };
  if (recorder.metrics.size > 16384) {
    const oldest = recorder.metrics.keys().next().value;
    if (oldest !== undefined) {
      recorder.metrics.delete(oldest);
    }
  }
  recorder.metrics.set(key, box);
  return box;
}

interface MatrixLike {
  a: number;
  b: number;
  c: number;
  d: number;
  e: number;
  f: number;
}

function currentMatrix(target: CanvasRenderingContext2D): MatrixLike {
  const getTransform = (target as unknown as { getTransform?: () => MatrixLike }).getTransform;
  if (typeof getTransform !== 'function') {
    return { a: 1, b: 0, c: 0, d: 1, e: 0, f: 0 };
  }
  return getTransform.call(target);
}

function transformedBox(
  matrix: MatrixLike,
  corners: readonly [number, number, number, number],
): IssueBBox {
  const [x0, y0, x1, y1] = corners;
  const xs: number[] = [];
  const ys: number[] = [];
  for (const [px, py] of [
    [x0, y0],
    [x1, y0],
    [x1, y1],
    [x0, y1],
  ] as const) {
    xs.push(matrix.a * px + matrix.c * py + matrix.e);
    ys.push(matrix.b * px + matrix.d * py + matrix.f);
  }
  const minX = Math.min(...xs);
  const minY = Math.min(...ys);
  return { x: minX, y: minY, width: Math.max(...xs) - minX, height: Math.max(...ys) - minY };
}

function parseStyleColor(style: unknown): RgbaColor | undefined {
  return typeof style === 'string' ? parseCssColor(style) : undefined;
}

function recordStrokeCall(
  target: CanvasRenderingContext2D,
  text: string,
  at: readonly [number, number],
  recorder: TextRecorder,
): void {
  const color = parseStyleColor(target.strokeStyle);
  recorder.pendingStroke = {
    text,
    x: at[0],
    y: at[1],
    ...(color === undefined ? {} : { color }),
    alpha: (color?.a ?? 1) * target.globalAlpha,
  };
}

function optionalField<K extends string, V>(key: K, value: V | undefined): Partial<Record<K, V>> {
  return value === undefined ? {} : ({ [key]: value } as Record<K, V>);
}

function takeStrokeColor(
  recorder: TextRecorder,
  text: string,
  at: readonly [number, number],
): RgbaColor | undefined {
  const pending = recorder.pendingStroke;
  recorder.pendingStroke = undefined;
  if (pending === undefined || pending.text !== text) {
    return undefined;
  }
  return pending.x === at[0] && pending.y === at[1] ? pending.color : undefined;
}

function intersectBox(a: IssueBBox | undefined, b: IssueBBox): IssueBBox | undefined {
  const x0 = a === undefined ? b.x : Math.max(a.x, b.x);
  const y0 = a === undefined ? b.y : Math.max(a.y, b.y);
  const x1 = a === undefined ? b.x + b.width : Math.min(a.x + a.width, b.x + b.width);
  const y1 = a === undefined ? b.y + b.height : Math.min(a.y + a.height, b.y + b.height);
  if (x1 <= x0 || y1 <= y0) {
    return undefined;
  }
  return { x: x0, y: y0, width: x1 - x0, height: y1 - y0 };
}

function currentClip(recorder: TextRecorder): IssueBBox | undefined {
  return recorder.clipStack[recorder.clipStack.length - 1];
}

function unionBox(a: IssueBBox | undefined, b: IssueBBox): IssueBBox {
  if (a === undefined) {
    return b;
  }
  const x0 = Math.min(a.x, b.x);
  const y0 = Math.min(a.y, b.y);
  const x1 = Math.max(a.x + a.width, b.x + b.width);
  const y1 = Math.max(a.y + a.height, b.y + b.height);
  return { x: x0, y: y0, width: x1 - x0, height: y1 - y0 };
}

function pathBoxFor(matrix: MatrixLike, name: string, args: unknown[]): IssueBBox | undefined {
  if (name === 'rect') {
    const x = Number(args[0]);
    const y = Number(args[1]);
    return transformedBox(matrix, [x, y, x + Number(args[2]), y + Number(args[3])]);
  }
  if (name === 'arc') {
    const cx = Number(args[0]);
    const cy = Number(args[1]);
    const radius = Number(args[2]);
    return transformedBox(matrix, [cx - radius, cy - radius, cx + radius, cy + radius]);
  }
  if (name === 'moveTo' || name === 'lineTo') {
    const x = Number(args[0]);
    const y = Number(args[1]);
    return transformedBox(matrix, [x, y, x, y]);
  }
  return undefined;
}

function updateClipPath(
  target: CanvasRenderingContext2D,
  name: string,
  args: unknown[],
  recorder: TextRecorder,
): void {
  if (name === 'beginPath') {
    recorder.pathBox = undefined;
    return;
  }
  const box = pathBoxFor(currentMatrix(target), name, args);
  if (box !== undefined) {
    recorder.pathBox = unionBox(recorder.pathBox, box);
  }
}

function applyClip(
  target: CanvasRenderingContext2D,
  name: string,
  args: unknown[],
  recorder: TextRecorder,
): void {
  if (name === 'save') {
    recorder.clipStack.push(currentClip(recorder));
    return;
  }
  if (name === 'restore') {
    if (recorder.clipStack.length > 1) {
      recorder.clipStack.pop();
    }
    return;
  }
  if (name === 'clip' && recorder.pathBox !== undefined) {
    recorder.clipStack[recorder.clipStack.length - 1] = intersectBox(
      currentClip(recorder),
      recorder.pathBox,
    );
    return;
  }
  updateClipPath(target, name, args, recorder);
}

interface VisibleBox {
  box: IssueBBox;
  clipped: boolean;
}

function rawTextBox(
  target: CanvasRenderingContext2D,
  text: string,
  at: readonly [number, number],
  recorder: TextRecorder,
): IssueBBox | undefined {
  const metrics = textMetricsFor(target, text, recorder);
  const box = transformedBox(currentMatrix(target), [
    at[0] - metrics.left,
    at[1] - metrics.ascent,
    at[0] + metrics.right,
    at[1] + metrics.descent,
  ]);
  return box.width > 0 && box.height > 0 ? box : undefined;
}

function visibleTextBox(
  target: CanvasRenderingContext2D,
  text: string,
  at: readonly [number, number],
  recorder: TextRecorder,
): VisibleBox | undefined {
  const raw = rawTextBox(target, text, at, recorder);
  if (raw === undefined) {
    return undefined;
  }
  const clip = currentClip(recorder);
  const clipped = clip === undefined ? raw : intersectBox(clip, raw);
  if (clipped === undefined) {
    return undefined;
  }
  const viewport = {
    x: 0,
    y: 0,
    width: target.canvas.width,
    height: target.canvas.height,
  };
  const box = intersectBox(clipped, viewport);
  if (box === undefined) {
    return undefined;
  }
  return { box, clipped: box.width < raw.width - 0.5 || box.height < raw.height - 0.5 };
}

function recordFillCall(
  target: CanvasRenderingContext2D,
  text: string,
  at: readonly [number, number],
  recorder: TextRecorder,
): void {
  const visible = visibleTextBox(target, text, at, recorder);
  if (visible === undefined) {
    return;
  }
  const color = parseStyleColor(target.fillStyle);
  const count = recorder.counts.get(text) ?? 0;
  recorder.counts.set(text, count + 1);
  const stroke = takeStrokeColor(recorder, text, at);
  recorder.runs.push({
    id: 0,
    text,
    ...visible.box,
    size: parseFontSize(target.font) ?? 0,
    alpha: (color?.a ?? 1) * target.globalAlpha,
    clipped: visible.clipped,
    ...optionalField('color', color),
    ...optionalField('stroke', stroke),
  });
}

function recordTextCall(
  target: CanvasRenderingContext2D,
  name: string,
  args: unknown[],
  recorder: TextRecorder,
): void {
  if (!TEXT_DRAW_CALLS.has(name) || typeof args[0] !== 'string') {
    return;
  }
  const x = Number(args[1]);
  const y = Number(args[2]);
  if (!Number.isFinite(x) || !Number.isFinite(y)) {
    return;
  }
  if (name === 'strokeText') {
    recordStrokeCall(target, args[0], [x, y], recorder);
    return;
  }
  recordFillCall(target, args[0], [x, y], recorder);
}

interface InstrumentHooks {
  sink: Set<string>;
  onText?: TextObserver;
  recorder?: TextRecorder;
}

function instrumentMethod(
  target: CanvasRenderingContext2D,
  name: string,
  call: (...args: unknown[]) => unknown,
  hooks: InstrumentHooks,
): (...args: unknown[]) => unknown {
  return (...args: unknown[]) => {
    for (let i = 0; i < args.length; i++) {
      const arg = args[i];
      if (typeof arg === 'number' && !Number.isFinite(arg)) {
        hooks.sink.add(`${name}(arg ${i})`);
      }
    }
    observeText(target, name, args[0], hooks.onText);
    if (hooks.recorder) {
      applyClip(target, name, args, hooks.recorder);
      recordTextCall(target, name, args, hooks.recorder);
    }
    return call.apply(target, args);
  };
}

export function instrument(
  ctx: CanvasRenderingContext2D,
  sink: Set<string>,
  onText?: TextObserver,
  recorder?: TextRecorder,
): CanvasRenderingContext2D {
  const cache = new Map<string | symbol, unknown>();
  const hooks: InstrumentHooks = { sink, onText, recorder };
  return new Proxy(ctx, {
    get(target, prop) {
      const value: unknown = Reflect.get(target, prop, target);
      if (typeof value !== 'function') {
        return value;
      }
      const cached = cache.get(prop);
      if (cached) {
        return cached;
      }
      const wrapped = instrumentMethod(
        target,
        String(prop),
        value as (...args: unknown[]) => unknown,
        hooks,
      );
      cache.set(prop, wrapped);
      return wrapped;
    },
    set(target, prop, value) {
      if (typeof value === 'number' && !Number.isFinite(value)) {
        sink.add(`set ${String(prop)}`);
      }
      return Reflect.set(target, prop, value, target);
    },
  }) as CanvasRenderingContext2D;
}
