import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { createCanvas } from '@napi-rs/canvas';
import { renderFrame, type VideoSpec } from '../core/video.ts';

export interface SampleOptions {
  /** Explicit times in seconds; overrides automatic sampling. */
  times?: number[];
  /** Number of evenly spaced samples (default 8; 0 disables). */
  samples?: number;
  /** Include `video.markers` in the samples (default true). */
  includeMarkers?: boolean;
}

export interface VerifyIssue {
  severity: 'error' | 'warning';
  time: number;
  kind: 'render-error' | 'non-finite' | 'nondeterministic' | 'blank';
  message: string;
}

export interface VerifyReport {
  /** True when no errors were found (warnings do not fail verification). */
  ok: boolean;
  frames: number;
  times: number[];
  issues: VerifyIssue[];
}

export interface VerifyOptions extends SampleOptions {
  /** Resolution multiplier for verification renders (default 1). */
  scale?: number;
}

export interface ContactSheetOptions extends SampleOptions {
  /** Output PNG path relative to `projectDir` (default `output/contact-sheet.png`). */
  out?: string;
  columns?: number;
  tileWidth?: number;
}

/** Evenly spaced samples plus timeline markers, deduplicated and in ascending order. */
export function sampleTimes(video: VideoSpec, options: SampleOptions = {}): number[] {
  const last = Math.max(0, video.duration - 1 / video.fps);
  const raw: number[] = [];
  if (options.times) {
    raw.push(...options.times);
  } else {
    const count = Math.max(0, options.samples ?? 8);
    for (let i = 0; i <= count; i++) raw.push((last * i) / Math.max(1, count));
    if (options.includeMarkers !== false) raw.push(...Object.values(video.markers ?? {}));
  }
  const clamped = raw
    .filter(Number.isFinite)
    .map((t) => Math.round(Math.max(0, Math.min(last, t)) * 1000) / 1000);
  return [...new Set(clamped)].sort((a, b) => a - b);
}

/** Wrap a Skia context to report non-finite numbers passed to Canvas2D. */
function instrument(
  ctx: CanvasRenderingContext2D,
  onNonFinite: (where: string) => void,
): CanvasRenderingContext2D {
  return new Proxy(ctx, {
    get(target, prop) {
      const value: unknown = Reflect.get(target, prop, target);
      if (typeof value !== 'function') return value;
      return (...args: unknown[]) => {
        args.forEach((arg, index) => {
          if (typeof arg === 'number' && !Number.isFinite(arg)) {
            onNonFinite(`${String(prop)}(arg ${index})`);
          }
        });
        return (value as (...a: unknown[]) => unknown).apply(target, args);
      };
    },
    set(target, prop, value) {
      if (typeof value === 'number' && !Number.isFinite(value)) {
        onNonFinite(`set ${String(prop)}`);
      }
      return Reflect.set(target, prop, value, target);
    },
  }) as CanvasRenderingContext2D;
}

function isUniform(data: Buffer): boolean {
  let min = 255;
  let max = 0;
  for (let i = 0; i < data.length; i += 4) {
    for (let c = 0; c < 3; c++) {
      const value = data[i + c]!;
      if (value < min) min = value;
      if (value > max) max = value;
    }
  }
  return max - min <= 2;
}

/**
 * Verify sampled frames: render errors, non-finite coordinates/styles,
 * non-determinism, and uniform (accidentally blank) frames.
 */
export function verifyVideo(video: VideoSpec, options: VerifyOptions = {}): VerifyReport {
  const scale = options.scale ?? 1;
  const width = Math.max(1, Math.round(video.width * scale));
  const height = Math.max(1, Math.round(video.height * scale));
  const canvasA = createCanvas(width, height);
  const ctxA = canvasA.getContext('2d') as unknown as CanvasRenderingContext2D;
  const canvasB = createCanvas(width, height);
  const ctxB = canvasB.getContext('2d') as unknown as CanvasRenderingContext2D;
  const times = sampleTimes(video, options);
  const issues: VerifyIssue[] = [];

  for (const time of times) {
    const nonFinite = new Set<string>();
    const checked = instrument(ctxA, (where) => nonFinite.add(where));
    let dataA: Buffer;
    try {
      renderFrame(video, checked, time);
      dataA = canvasA.data();
    } catch (error) {
      issues.push({
        severity: 'error',
        time,
        kind: 'render-error',
        message: error instanceof Error ? error.message : String(error),
      });
      continue;
    }
    for (const where of nonFinite) {
      issues.push({
        severity: 'error',
        time,
        kind: 'non-finite',
        message: `Non-finite number passed to ${where}`,
      });
    }
    try {
      renderFrame(video, ctxB, time);
      if (Buffer.compare(dataA, canvasB.data()) !== 0) {
        issues.push({
          severity: 'error',
          time,
          kind: 'nondeterministic',
          message: 'Frame differed between two identical renders',
        });
      }
    } catch (error) {
      issues.push({
        severity: 'error',
        time,
        kind: 'render-error',
        message: error instanceof Error ? error.message : String(error),
      });
    }
    if (isUniform(dataA)) {
      issues.push({
        severity: 'warning',
        time,
        kind: 'blank',
        message: 'Frame is a single uniform color',
      });
    }
  }

  return {
    ok: !issues.some((issue) => issue.severity === 'error'),
    frames: times.length,
    times,
    issues,
  };
}

/**
 * Render sampled frames into a labeled PNG grid for fast visual inspection.
 * Intended as the primary way to check a whole timeline in one image.
 */
export function contactSheet(
  video: VideoSpec,
  projectDir: string,
  options: ContactSheetOptions = {},
): { path: string; times: number[] } {
  const times = sampleTimes(video, options);
  const tileWidth = options.tileWidth ?? 480;
  const tileHeight = Math.max(1, Math.round((tileWidth * video.height) / video.width));
  const columns = Math.max(1, options.columns ?? 3);
  const rows = Math.max(1, Math.ceil(times.length / columns));
  const gutter = 12;
  const labelHeight = 28;
  const cellWidth = tileWidth + gutter;
  const cellHeight = tileHeight + labelHeight + gutter;

  const sheet = createCanvas(columns * cellWidth + gutter, rows * cellHeight + gutter);
  const sctx = sheet.getContext('2d');
  sctx.fillStyle = '#0b0f19';
  sctx.fillRect(0, 0, sheet.width, sheet.height);

  const scratch = createCanvas(video.width, video.height);
  const scratchCtx = scratch.getContext('2d') as unknown as CanvasRenderingContext2D;
  const markers = video.markers ?? {};

  times.forEach((time, index) => {
    renderFrame(video, scratchCtx, time);
    const x = gutter + (index % columns) * cellWidth;
    const y = gutter + Math.floor(index / columns) * cellHeight;
    sctx.drawImage(scratch, x, y + labelHeight, tileWidth, tileHeight);
    sctx.fillStyle = '#1e293b';
    sctx.fillRect(x, y, tileWidth, labelHeight);
    const cue = Object.entries(markers)
      .filter(([, at]) => Math.abs(at - time) < 0.08)
      .map(([name]) => name)
      .join(', ');
    sctx.fillStyle = '#e2e8f0';
    sctx.font = '600 14px system-ui, sans-serif';
    sctx.textBaseline = 'middle';
    sctx.fillText(`${time.toFixed(2)}s${cue ? `  ·  ${cue}` : ''}`, x + 8, y + labelHeight / 2);
    sctx.strokeStyle = '#334155';
    sctx.lineWidth = 1;
    sctx.strokeRect(x + 0.5, y + labelHeight + 0.5, tileWidth - 1, tileHeight - 1);
  });

  const path = resolve(projectDir, options.out ?? 'output/contact-sheet.png');
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, sheet.toBuffer('image/png'));
  return { path, times };
}
