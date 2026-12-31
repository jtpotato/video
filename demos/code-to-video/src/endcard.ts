/** @layout Demo: code-to-video — outro scrim, title, self-typing render command, and credits */

import { easeOutCubic, type Frame } from '@video/renderer';

import { blitCached, paintLinear } from './paint.ts';
import { FRAME_RECT, H, MARGIN, MONO, palette, SANS, SERIF, W } from './stage.ts';
import { cues, DURATION, LINE_COUNT, ramp } from './timeline.ts';

const TITLE_AT = cues.outro + 0.35;
const TITLE_DUR = 0.45;
const COMMAND_AT = cues.outro + 0.2;
const COMMAND_DUR = 0.65;
const NOTE_AT = cues.outro + 0.55;
const NOTE_DUR = 0.35;
const FADE_OUT = 0.35;
const PROMPT = '$ ';
const COMMAND = 'bun run demo:render code-to-video';
const OUTRO_MUTED = '#a6abb5';
export const ENDCARD_HOLD_AT = NOTE_AT + NOTE_DUR;

function paintScrim(ctx: CanvasRenderingContext2D): void {
  ctx.fillStyle = 'rgba(11, 11, 14, 0.32)';
  ctx.fillRect(0, 0, W, H);
  paintLinear(ctx, [0, 0, W, H], {
    from: [0, 0],
    to: [W, 0],
    stops: [
      [0, 'rgba(11, 11, 14, 0.9)'],
      [0.5, 'rgba(11, 11, 14, 0.45)'],
      [1, 'rgba(11, 11, 14, 0.04)'],
    ],
  });
}

function drawScrim(f: Frame, dim: number): void {
  blitCached(f, { key: 'scrim', rect: FRAME_RECT, paint: paintScrim, alpha: dim });
}

function drawTitle(f: Frame): void {
  const t = easeOutCubic(ramp(f.time, TITLE_AT, TITLE_DUR));
  if (t <= 0) {
    return;
  }
  const head = `${LINE_COUNT} lines`;
  const arrow = ' → ';
  const tail = '1080p60 MP4';
  const style = {
    align: 'left' as const,
    font: SERIF,
    size: 150,
    color: palette.paper,
    baseline: 'middle' as const,
  };
  const headW = f.measureText(head, style);
  const arrowW = f.measureText(arrow, style);
  const tailW = f.measureText(tail, style);
  const x = W / 2 - (headW + arrowW + tailW) / 2;
  f.withAlpha(t, () => {
    f.withTransform({ translate: [0, (1 - t) * 14] }, () => {
      f.text('demos/code-to-video', W / 2, 296, {
        align: 'center',
        font: MONO,
        size: 28,
        color: OUTRO_MUTED,
        baseline: 'middle',
      });
      f.rect([W / 2 - 48 * t, 338, 96 * t, 4], palette.accent);
      f.text(head, x, 466, style);
      f.text(arrow, x + headW, 466, { ...style, color: palette.accent });
      f.text(tail, x + headW + arrowW, 466, style);
    });
  });
}

interface TypedSpec {
  x: number;
  typed: number;
  style: { font: string; size: number; color: string; align: 'left'; baseline: 'middle' };
}

function drawTyped(f: Frame, spec: TypedSpec): void {
  if (spec.typed <= 0) {
    return;
  }
  const shown = COMMAND.slice(0, spec.typed);
  f.text(shown, spec.x, 612, spec.style);
  const blink = spec.typed < COMMAND.length || (f.time * 1.6) % 1 < 0.55;
  if (!blink) {
    return;
  }
  const w = f.measureText(shown, spec.style);
  f.rect([spec.x + w + 4, 612 - 19, 15, 38], {
    fill: palette.accent,
    alpha: 0.92,
    shadowColor: palette.accent,
    shadowBlur: 12,
  });
}

function drawCommand(f: Frame): void {
  const style = {
    align: 'left' as const,
    font: MONO,
    size: 34,
    color: palette.paper,
    baseline: 'middle' as const,
  };
  const prompt = { ...style, color: palette.accent };
  const promptW = f.measureText(PROMPT, prompt);
  const fullW = f.measureText(COMMAND, style);
  const x = W / 2 - (promptW + fullW) / 2;
  const typed = Math.floor(ramp(f.time, COMMAND_AT, COMMAND_DUR) * COMMAND.length);
  const appear = ramp(f.time, COMMAND_AT - 0.15, 0.25);
  if (appear <= 0) {
    return;
  }
  f.withAlpha(appear, () => {
    f.text(PROMPT, x, 612, prompt);
    drawTyped(f, { x: x + promptW, typed, style });
  });
}

function drawNote(f: Frame): void {
  const alpha = easeOutCubic(ramp(f.time, NOTE_AT, NOTE_DUR));
  if (alpha <= 0) {
    return;
  }
  f.withAlpha(alpha, () => {
    f.text('one TypeScript file · every frame a function of time', W / 2, 690, {
      align: 'center',
      font: SANS,
      size: 30,
      color: OUTRO_MUTED,
      baseline: 'middle',
    });
  });
}

export function drawOutro(f: Frame): void {
  const dim = easeOutCubic(ramp(f.time, cues.outro, 0.55));
  if (dim > 0) {
    drawScrim(f, dim);
    drawTitle(f);
    drawCommand(f);
    drawNote(f);
  }
  f.drawCredits({
    position: 'bottom-right',
    margin: MARGIN,
    fontSize: 28,
    color: palette.muted,
    outlineWidth: 0,
    showLicence: false,
    alpha: 1,
  });
  const out = ramp(f.time, DURATION - FADE_OUT, FADE_OUT);
  if (out > 0) {
    f.rect([0, 0, W, H], { fill: palette.ink, alpha: out });
  }
}
