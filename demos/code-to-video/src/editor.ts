/** @layout Demo: code-to-video — tokenized editor pane, masthead, captions, and progress */

import type { Frame } from '@video/renderer';

import { fillLinear } from './paint.ts';
import {
  CAPTION_Y,
  EDITOR,
  HAIRLINE,
  MARGIN,
  MONO,
  palette,
  PREVIEW,
  PROGRESS_Y,
  RULE_Y,
  SERIF,
  W,
} from './stage.ts';
import {
  activeIndex,
  clamp01,
  DURATION,
  editorScroll,
  FPS,
  LINE_COUNT,
  LINE_STEP,
  LINE_TAIL,
  LINES,
  MAX_LEN,
  revealAt,
  TYPE_AT,
} from './timeline.ts';

const PAD = 24;
const FILE_Y = EDITOR.y + 34;
const FILE_RULE_Y = EDITOR.y + 62;
const CODE_TOP = EDITOR.y + 78;
const CODE_CLIP_Y = FILE_RULE_Y + 8;
const CODE_CLIP_H = 16 * 44 + 8;
const LINE_H = 44;
const VISIBLE = 16;
const GUTTER_X = EDITOR.x + 54;
const CODE_X = EDITOR.x + 80;
const CODE_W = EDITOR.x + EDITOR.w - 20 - CODE_X;
const CODE_SIZE = Math.min(28, Math.floor(CODE_W / MAX_LEN / 0.61));
const FOCUS_ALPHA = 0.72;
const COOL = '#8fb4e8';
const GUTTER = '#9aa4b5';
const CAPTION = 28;
const FADE = 0.24;
const TOKEN_FADE = 0.26;

const KEYWORDS = new Set([
  'import',
  'from',
  'export',
  'default',
  'const',
  'let',
  'type',
  'function',
  'return',
  'if',
  'else',
  'for',
  'of',
  'in',
  'new',
  'true',
  'false',
  'null',
  'undefined',
  'void',
  'number',
  'string',
  'boolean',
  'as',
  'satisfies',
  'interface',
  'extends',
  'continue',
  'break',
]);

const API = new Set([
  'defineScene',
  'filmLook',
  'photograph',
  'photoMapCamera',
  'progress',
  'route',
  'timeline',
  'video',
  'worldLayer',
  'loadWorldMap',
  'marker',
]);

const TOKEN_RE =
  /(\/\/.*$)|('[^']*'|"[^"]*"|`[^`]*`)|(\d[\d._]*)|([A-Za-z_$][\w$]*)|(\s+)|([^\s\w$])/g;

interface Token {
  text: string;
  col: number;
  color: string;
}

interface RowSpec {
  index: number;
  row: number;
  charW: number;
  size: number;
}

function tokenColor(text: string): string {
  if (text.startsWith('//')) {
    return palette.muted;
  }
  if (text.startsWith("'") || text.startsWith('"')) {
    return palette.hot;
  }
  if (/^\d/.test(text) || API.has(text)) {
    return COOL;
  }
  return KEYWORDS.has(text) ? palette.accent : palette.paper;
}

function tokenize(line: string): Token[] {
  const tokens: Token[] = [];
  for (const match of line.matchAll(TOKEN_RE)) {
    const text = match[0];
    if (!/^\s+$/.test(text)) {
      tokens.push({ text, col: match.index ?? 0, color: tokenColor(text) });
    }
  }
  return tokens;
}

const TOKENIZED = LINES.map(tokenize);

function drawMasthead(f: Frame): void {
  f.text('Code to video', MARGIN, 62, {
    align: 'left',
    font: SERIF,
    size: 46,
    color: palette.paper,
    baseline: 'middle',
  });
  f.text('@video/renderer · 90mm f/4 · 5219', W - MARGIN, 62, {
    align: 'right',
    font: MONO,
    size: CAPTION,
    color: palette.muted,
    baseline: 'middle',
  });
  fillLinear(f, [MARGIN, RULE_Y, W - MARGIN * 2, 1], {
    from: [MARGIN, 0],
    to: [W - MARGIN, 0],
    stops: [
      [0, 'rgba(245, 240, 230, 0.2)'],
      [1, 'rgba(245, 240, 230, 0.04)'],
    ],
  });
}

function drawBreadcrumb(f: Frame): void {
  const path = 'demos/code-to-video/';
  const file = 'src/source.ts';
  const style = { align: 'left' as const, font: MONO, size: CAPTION, baseline: 'middle' as const };
  const pathW = f.measureText(path, { ...style, color: palette.muted });
  f.text(path, EDITOR.x + PAD, FILE_Y, { ...style, color: palette.muted });
  f.text(file, EDITOR.x + PAD + pathW, FILE_Y, { ...style, color: palette.paper });
  f.text('TypeScript', EDITOR.x + EDITOR.w - PAD, FILE_Y, {
    align: 'right',
    font: MONO,
    size: CAPTION,
    color: palette.muted,
    baseline: 'middle',
  });
  f.rect([EDITOR.x + PAD, FILE_RULE_Y, EDITOR.w - PAD * 2, 1], HAIRLINE);
}

function drawCursor(f: Frame, x: number, midY: number, size: number): void {
  if ((f.time * 1.8) % 1 >= 0.62) {
    return;
  }
  const height = size * 1.32;
  f.rect([x + 2, midY - height / 2, 3, height], {
    fill: palette.accent,
    shadowColor: palette.accent,
    shadowBlur: 12,
  });
}

function lineStart(index: number): number {
  return TYPE_AT + index * LINE_STEP;
}

function rowEdgeAlpha(row: number): number {
  const edge = clamp01((row - (CODE_TOP - LINE_H)) / LINE_H);
  return edge * edge;
}

function lineEmphasis(time: number, index: number, active: boolean): number {
  if (active) {
    return 1;
  }
  const end = lineStart(index) + LINE_STEP;
  return FOCUS_ALPHA + (1 - FOCUS_ALPHA) * (1 - clamp01((time - end) / FADE));
}

interface TokenDraw {
  spec: RowSpec;
  chars: number;
  alpha: number;
}

function drawTokenSpans(f: Frame, { spec, chars, alpha }: TokenDraw): void {
  const lineLen = Math.max(1, (LINES[spec.index] ?? '').length);
  const start = lineStart(spec.index);
  for (const token of TOKENIZED[spec.index] ?? []) {
    if (token.col >= chars) {
      break;
    }
    const fade = clamp01((f.time - (start + (token.col / lineLen) * LINE_TAIL)) / TOKEN_FADE);
    const tokenAlpha = alpha * fade;
    if (tokenAlpha <= 0) {
      continue;
    }
    const slice = token.text.slice(0, chars - token.col);
    const drawn = slice.length === 1 ? `${slice} ` : slice;
    f.withAlpha(tokenAlpha, () => {
      f.text(drawn, CODE_X + token.col * spec.charW, spec.row + LINE_H * 0.55, {
        align: 'left',
        font: MONO,
        size: spec.size,
        color: token.color,
        baseline: 'middle',
      });
    });
  }
}

function drawActiveLine(f: Frame, row: number): void {
  f.rect([EDITOR.x + 1, row - 3, EDITOR.w - 2, LINE_H], { fill: palette.paper, alpha: 0.045 });
  f.rect([EDITOR.x + 1, row - 3, 3, LINE_H], {
    fill: palette.accent,
    shadowColor: palette.accent,
    shadowBlur: 14,
  });
}

function rowGutterAlpha(time: number, index: number, edge: number): number {
  const start = index === 0 ? 0 : lineStart(index);
  return clamp01((time - start) / FADE) * edge;
}

function drawGutter(f: Frame, spec: RowSpec, active: boolean, alpha: number): void {
  if (alpha <= 0) {
    return;
  }
  f.withAlpha(alpha, () => {
    f.text(String(spec.index + 1).padStart(2, ' '), GUTTER_X, spec.row + LINE_H * 0.55, {
      align: 'right',
      font: MONO,
      size: CAPTION,
      color: active ? palette.paper : GUTTER,
      baseline: 'middle',
    });
  });
}

function drawRow(f: Frame, spec: RowSpec, focus: number): void {
  const active = spec.index === activeIndex(f.time);
  const reveal = revealAt(f.time, spec.index);
  if (reveal <= 0 && !active) {
    return;
  }
  const edge = rowEdgeAlpha(spec.row);
  if (edge <= 0) {
    return;
  }
  const midY = spec.row + LINE_H * 0.55;
  if (active) {
    drawActiveLine(f, spec.row);
  }
  drawGutter(f, spec, active, rowGutterAlpha(f.time, spec.index, edge));
  const chars = Math.ceil((LINES[spec.index] ?? '').length * reveal);
  if (chars > 0) {
    const alpha = focus * lineEmphasis(f.time, spec.index, active) * edge;
    drawTokenSpans(f, { spec, chars, alpha });
  }
  if (active) {
    drawCursor(f, CODE_X + chars * spec.charW, midY, spec.size);
  }
}

function drawCode(f: Frame, focus: number): void {
  const charW = f.measureText('0', { font: MONO, size: CODE_SIZE });
  const scroll = editorScroll(f.time, VISIBLE);
  const first = Math.floor(scroll);
  const offsetPx = (scroll - first) * LINE_H;
  f.withClip({ rect: [EDITOR.x + 1, CODE_CLIP_Y, EDITOR.w - 2, CODE_CLIP_H] }, () => {
    for (let offset = 0; offset <= VISIBLE; offset += 1) {
      const index = first + offset;
      if (index >= LINE_COUNT) {
        break;
      }
      drawRow(
        f,
        { index, row: CODE_TOP + offset * LINE_H - offsetPx, charW, size: CODE_SIZE },
        focus,
      );
    }
  });
}

function currentColumn(time: number): number {
  const index = activeIndex(time);
  const reveal = revealAt(time, index);
  return Math.ceil((LINES[index] ?? '').length * reveal) + 1;
}

function drawEditorCaption(f: Frame): void {
  const line = activeIndex(f.time) + 1;
  const caption = { font: MONO, size: CAPTION, color: palette.muted, baseline: 'middle' as const };
  f.text(`ln ${line} · col ${currentColumn(f.time)}`, EDITOR.x, CAPTION_Y, {
    ...caption,
    align: 'left',
  });
  f.text(`${LINE_COUNT} lines`, EDITOR.x + EDITOR.w, CAPTION_Y, {
    ...caption,
    align: 'right',
  });
}

function drawPreviewCaption(f: Frame): void {
  const caption = { font: MONO, size: CAPTION, color: palette.muted, baseline: 'middle' as const };
  f.text('1920 × 1080 · 60 fps', PREVIEW.x, CAPTION_Y, { ...caption, align: 'left' });
  const frame = String(Math.floor(f.time * FPS)).padStart(4, '0');
  f.text(`frame ${frame}`, PREVIEW.x + PREVIEW.w, CAPTION_Y, { ...caption, align: 'right' });
}

function drawProgress(f: Frame): void {
  const track = W - MARGIN * 2;
  f.rect([MARGIN, PROGRESS_Y, track, 2], { fill: 'rgba(245, 240, 230, 0.1)' });
  const bar = clamp01(f.time / DURATION);
  if (bar > 0) {
    f.rect([MARGIN, PROGRESS_Y, Math.max(2, track * bar), 2], {
      fill: palette.accent,
      shadowColor: palette.accent,
      shadowBlur: 10,
    });
  }
}

export function drawEditor(f: Frame, focus: number): void {
  drawBreadcrumb(f);
  drawCode(f, focus);
  drawEditorCaption(f);
}

export function drawChrome(f: Frame): void {
  drawMasthead(f);
  drawPreviewCaption(f);
  drawProgress(f);
}
