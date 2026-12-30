/** @layout Demo: code-to-video — a video that types out its own source and counts its lines */

import { type Frame, timeline, video } from '@video/renderer';

import SOURCE from './video.ts' with { type: 'text' };

const W = 1920;
const FPS = 60;
const FONT_MONO = '"Noto Sans Mono", monospace';

const LINES = SOURCE.replace(/\n$/, '').split('\n');
const LINE_COUNT = LINES.length;
const MAX_LEN = Math.max(1, ...LINES.map((line) => line.length));

const TYPING_AT = 3.45;
const LINE_STEP = 0.028;
const LINE_TAIL = 0.16;
const RENDER_AT = TYPING_AT + LINE_COUNT * LINE_STEP + 0.55;

const cues = timeline({
  intro: 0,
  count: 0.9,
  editor: 3.1,
  render: RENDER_AT,
  outro: ['render', 3.6],
});
const DURATION = cues.end(1.6);
const FRAMES = Math.round(DURATION * FPS);

const PANEL = { x: 92, y: 88, w: 1736, h: 904 };
const HEADER_H = 66;
const STATUS_H = 46;
const CODE_X = PANEL.x + 166;
const CODE_W = PANEL.x + PANEL.w - 44 - CODE_X;
const CODE_TOP = PANEL.y + 112;
const LINE_H = 38;
const VISIBLE = 18;
const CODE_SIZE = Math.min(27, Math.floor(CODE_W / MAX_LEN / 0.61));
const GUTTER_X = PANEL.x + 128;
const STATUS_Y = PANEL.y + PANEL.h - STATUS_H;

const INK = {
  keyword: '#c792ea',
  string: '#c3e88d',
  number: '#f78c6c',
  type: '#ffcb6b',
  call: '#58d5ff',
  comment: '#5c7291',
  punctuation: '#8aa0c0',
  plain: '#dbe6f7',
  panel: '#0b1322',
  chrome: '#0a1120',
  gutter: '#485c7c',
  green: '#7ee787',
};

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

const TOKEN_RE =
  /(\/\/.*$)|('[^']*'|"[^"]*"|`[^`]*`)|(\d[\d._]*)|([A-Za-z_$][\w$]*)|(\s+)|([^\s\w$]+)/g;

interface Token {
  text: string;
  col: number;
  color: string;
}

const clamp01 = (value: number): number => Math.max(0, Math.min(1, value));
const easeOut = (value: number): number => 1 - (1 - clamp01(value)) ** 3;

const QUOTES = new Set(["'", '"', '`']);
const isDigit = (ch: string): boolean => ch >= '0' && ch <= '9';
const isUpper = (ch: string): boolean => ch >= 'A' && ch <= 'Z';

function tokenColor(text: string, line: string, col: number): string {
  const first = text[0] ?? '';
  if (text.startsWith('//')) {
    return INK.comment;
  }
  if (QUOTES.has(first)) {
    return INK.string;
  }
  if (isDigit(first)) {
    return INK.number;
  }
  if (KEYWORDS.has(text)) {
    return INK.keyword;
  }
  if (isUpper(first)) {
    return INK.type;
  }
  return line[col + text.length] === '(' ? INK.call : INK.plain;
}

function tokenize(line: string): Token[] {
  const tokens: Token[] = [];
  for (const match of line.matchAll(TOKEN_RE)) {
    const text = match[0];
    const col = match.index ?? 0;
    if (!/^\s+$/.test(text)) {
      tokens.push({ text, col, color: tokenColor(text, line, col) });
    }
  }
  return tokens;
}

const TOKENIZED = LINES.map(tokenize);

function revealAt(time: number, index: number): number {
  return clamp01((time - TYPING_AT - index * LINE_STEP) / LINE_TAIL);
}

function activeIndex(time: number): number {
  const index = Math.floor((time - TYPING_AT) / LINE_STEP);
  return Math.max(0, Math.min(LINE_COUNT - 1, index));
}

function editorScroll(time: number): number {
  const typed = (time - TYPING_AT) / LINE_STEP;
  return Math.max(0, Math.min(Math.max(0, LINE_COUNT - VISIBLE), typed - VISIBLE * 0.62));
}

function drawGlow(f: Frame, center: [number, number], radius: number, color: string): void {
  const steps = 26;
  for (let step = steps; step >= 1; step -= 1) {
    f.circle(center, (radius * step) / steps, { fill: color, alpha: 0.015 });
  }
}

function drawBackdrop(f: Frame): void {
  drawGlow(f, [260, 60], 760, '#2f6fe0');
  drawGlow(f, [1780, 1060], 840, '#6a45c8');
}

function drawIntro(f: Frame): void {
  const count = Math.round(f.tween('count', 1.8) * LINE_COUNT);
  const hint = easeOut(f.tween('count', 1.4));
  f.text('CODE-TO-VIDEO', 164, 300, {
    align: 'left',
    font: FONT_MONO,
    size: 26,
    color: f.theme.accent,
    letterSpacing: 6,
    baseline: 'middle',
  });
  f.text(String(count), 440, 470, {
    size: 112,
    weight: 800,
    color: f.theme.accent,
    align: 'right',
    baseline: 'middle',
  });
  f.text(' lines of TypeScript.', 460, 470, {
    align: 'left',
    size: 112,
    weight: 800,
    color: f.theme.foreground,
    baseline: 'middle',
  });
  drawIntroFooter(f, hint);
}

function drawIntroFooter(f: Frame, hint: number): void {
  f.text('demos/code-to-video/src/video.ts', 164, 560, {
    align: 'left',
    font: FONT_MONO,
    size: 30,
    color: f.theme.muted,
    baseline: 'middle',
  });
  f.rect([164, 604, 1592 * f.tween('count', 1.2), 3], { fill: f.theme.accent, alpha: 0.7 });
  f.text('No images. No data files. One TypeScript file.', 164, 662, {
    align: 'left',
    size: 36,
    color: f.theme.muted,
    baseline: 'middle',
    alpha: hint,
  });
}

function drawChrome(f: Frame): void {
  f.roundedRect([PANEL.x, PANEL.y, PANEL.w, PANEL.h], 22, {
    fill: INK.panel,
    stroke: f.theme.border,
    lineWidth: 2,
    shadowColor: '#000000',
    shadowBlur: 48,
    shadowOffsetY: 18,
  });
  const dots = ['#ff5f57', '#febc2e', '#28c840'];
  dots.forEach((color, index) => {
    f.circle([PANEL.x + 40 + index * 26, PANEL.y + 33], 7, { fill: color, alpha: 0.85 });
  });
  f.text('demos/code-to-video/src/video.ts', PANEL.x + 122, PANEL.y + 33, {
    align: 'left',
    font: FONT_MONO,
    size: 23,
    color: f.theme.muted,
    baseline: 'middle',
  });
  f.text('TypeScript', PANEL.x + PANEL.w - 36, PANEL.y + 33, {
    font: FONT_MONO,
    size: 23,
    color: f.theme.accent,
    align: 'right',
    baseline: 'middle',
  });
  const y = PANEL.y + HEADER_H;
  f.line([PANEL.x, y], [PANEL.x + PANEL.w, y], { stroke: f.theme.border, width: 1.5 });
}

interface RowSpec {
  index: number;
  row: number;
  charW: number;
  size: number;
}

function drawCursor(f: Frame, x: number, midY: number, size: number): void {
  if ((f.time * 2) % 1 < 0.62) {
    f.rect([x + 2, midY - size * 0.62, 3, size * 1.24], f.theme.accent);
  }
}

function drawTokens(f: Frame, spec: RowSpec, chars: number): number {
  let shown = 0;
  for (const token of TOKENIZED[spec.index] ?? []) {
    if (shown >= chars) {
      break;
    }
    const slice = token.text.slice(0, chars - shown);
    f.text(slice, CODE_X + token.col * spec.charW, spec.row + LINE_H * 0.55, {
      align: 'left',
      font: FONT_MONO,
      size: spec.size,
      color: token.color,
      baseline: 'middle',
    });
    shown += slice.length;
  }
  return shown;
}

function drawRow(f: Frame, spec: RowSpec): void {
  const reveal = revealAt(f.time, spec.index);
  if (reveal <= 0) {
    return;
  }
  const active = spec.index === activeIndex(f.time) && reveal < 1;
  const midY = spec.row + LINE_H * 0.55;
  if (active) {
    f.rect([PANEL.x + 14, spec.row - 2, PANEL.w - 28, LINE_H], {
      fill: f.theme.accent,
      alpha: 0.08,
    });
    f.rect([PANEL.x + 14, spec.row - 2, 3, LINE_H], f.theme.accent);
  }
  f.text(String(spec.index + 1).padStart(3, ' '), GUTTER_X, midY, {
    font: FONT_MONO,
    size: spec.size - 3,
    color: active ? f.theme.accent : INK.gutter,
    align: 'right',
    baseline: 'middle',
  });
  const chars = Math.ceil((LINES[spec.index] ?? '').length * reveal);
  const shown = drawTokens(f, spec, chars);
  if (active) {
    drawCursor(f, CODE_X + shown * spec.charW, midY, spec.size);
  }
}

function drawCode(f: Frame): void {
  const charW = f.measureText('0', { font: FONT_MONO, size: CODE_SIZE });
  const top = editorScroll(f.time);
  const first = Math.floor(top);
  for (let offset = 0; offset <= VISIBLE + 1; offset += 1) {
    const index = first + offset;
    if (index >= LINE_COUNT) {
      break;
    }
    const row = CODE_TOP + (index - top) * LINE_H;
    if (row > CODE_TOP + (VISIBLE - 1) * LINE_H + 4) {
      break;
    }
    drawRow(f, { index, row, charW, size: CODE_SIZE });
  }
}

function drawStatus(f: Frame): void {
  f.rect([PANEL.x, STATUS_Y, PANEL.w, STATUS_H], { fill: INK.chrome });
  f.line([PANEL.x, STATUS_Y], [PANEL.x + PANEL.w, STATUS_Y], {
    stroke: f.theme.border,
    width: 1.5,
  });
  const midY = STATUS_Y + STATUS_H / 2;
  f.text('main  TypeScript', PANEL.x + 32, midY, {
    align: 'left',
    font: FONT_MONO,
    size: 21,
    color: f.theme.muted,
    baseline: 'middle',
  });
  const line = Math.min(activeIndex(f.time) + 1, LINE_COUNT);
  const label = 'ln ' + String(line).padStart(3, ' ') + ' / ' + LINE_COUNT + '   UTF-8';
  f.text(label, PANEL.x + PANEL.w - 32, midY, {
    font: FONT_MONO,
    size: 21,
    color: f.theme.muted,
    align: 'right',
    baseline: 'middle',
  });
  const progress = clamp01((f.time - TYPING_AT) / (LINE_COUNT * LINE_STEP));
  const barX = W / 2 - 180;
  f.roundedRect([barX, midY - 4, 360, 8], 4, { fill: '#1b2a42' });
  if (progress > 0) {
    f.roundedRect([barX, midY - 4, Math.max(8, 360 * progress), 8], 4, {
      fill: f.theme.accent,
    });
  }
}

function drawEditor(f: Frame): void {
  drawChrome(f);
  drawCode(f);
  drawStatus(f);
}

interface StatSpec {
  at: number;
  x: number;
  value: string;
  label: string;
}

function drawStat(f: Frame, spec: StatSpec): void {
  const p = easeOut((f.time - spec.at) / 0.5);
  if (p <= 0) {
    return;
  }
  f.text(spec.value, spec.x, 285 + (1 - p) * 18, {
    size: 104,
    weight: 800,
    color: f.theme.accent,
    align: 'center',
    baseline: 'middle',
    alpha: p,
  });
  f.text(spec.label, spec.x, 372, {
    size: 29,
    color: f.theme.muted,
    align: 'center',
    baseline: 'middle',
    alpha: p,
  });
}

function drawReceipt(f: Frame): void {
  const t = cues.render;
  const lead = easeOut((f.time - t - 0.1) / 0.5);
  f.text('One file in. Every frame out.', W / 2, 150, {
    size: 46,
    weight: 700,
    align: 'center',
    baseline: 'middle',
    alpha: lead,
  });
  const stats: StatSpec[] = [
    { at: t + 0.25, x: 390, value: String(LINE_COUNT), label: 'lines of TypeScript' },
    { at: t + 0.5, x: 960, value: FRAMES.toLocaleString('en-US'), label: 'frames rendered' },
    { at: t + 0.75, x: 1530, value: DURATION.toFixed(1) + ' s', label: 'one function of time' },
  ];
  for (const stat of stats) {
    drawStat(f, stat);
  }
  const arrows = easeOut((f.time - t - 0.6) / 0.4);
  f.arrow([600, 285], [700, 285], { stroke: f.theme.muted, width: 3, alpha: arrows }, 12);
  f.arrow([1170, 285], [1270, 285], { stroke: f.theme.muted, width: 3, alpha: arrows }, 12);
  drawTerminal(f);
}

const RECEIPT: [string, string, string][] = [
  ['demo', 'code-to-video', INK.plain],
  ['source', LINE_COUNT + ' lines of TypeScript', INK.plain],
  ['frames', FRAMES.toLocaleString('en-US') + ' frames @ ' + FPS + ' fps', INK.plain],
  ['duration', DURATION.toFixed(1) + ' s', INK.plain],
  ['output', 'output/code-to-video.mp4', INK.plain],
  ['status', 'done', INK.green],
];

function drawTerminal(f: Frame): void {
  const t0 = cues.render + 0.45;
  f.roundedRect([340, 500, 1240, 392], 20, {
    fill: INK.chrome,
    stroke: f.theme.border,
    lineWidth: 2,
    shadowColor: '#000000',
    shadowBlur: 40,
    shadowOffsetY: 14,
  });
  f.text('$ bun run demo:render code-to-video', 386, 552, {
    align: 'left',
    font: FONT_MONO,
    size: 28,
    color: f.theme.accent,
    baseline: 'middle',
  });
  f.line([340, 588], [1580, 588], { stroke: f.theme.border, width: 1.5 });
  RECEIPT.forEach((row, index) => drawReceiptRow(f, row, { index, t0 }));
}

function drawReceiptRow(
  f: Frame,
  [key, value, color]: [string, string, string],
  { index, t0 }: { index: number; t0: number },
): void {
  const alpha = easeOut((f.time - t0 - index * 0.22) / 0.3);
  if (alpha <= 0) {
    return;
  }
  const y = 632 + index * 40;
  f.text(key.padEnd(9, ' '), 386, y, {
    align: 'left',
    font: FONT_MONO,
    size: 25,
    color: f.theme.muted,
    baseline: 'middle',
    alpha,
  });
  f.text(value, 596, y, {
    align: 'left',
    font: FONT_MONO,
    size: 25,
    color,
    baseline: 'middle',
    alpha,
  });
}

function drawOutro(f: Frame): void {
  f.text('@video/renderer', W / 2, 410, {
    size: 104,
    weight: 800,
    align: 'center',
    baseline: 'middle',
  });
  f.text('video = f(time)', W / 2, 520, {
    font: FONT_MONO,
    size: 46,
    color: f.theme.accent,
    align: 'center',
    baseline: 'middle',
  });
  f.rect([W / 2 - 120, 586, 240, 3], { fill: f.theme.accent, alpha: 0.7 });
  f.text('This entire video is ' + LINE_COUNT + ' lines of TypeScript.', W / 2, 662, {
    size: 40,
    color: f.theme.muted,
    align: 'center',
    baseline: 'middle',
  });
  f.text('github.com/jtpotato/video', W / 2, 738, {
    font: FONT_MONO,
    size: 27,
    color: f.theme.muted,
    align: 'center',
    baseline: 'middle',
    alpha: 0.8,
  });
}

export default video({
  name: 'code-to-video',
  width: W,
  height: 1080,
  fps: FPS,
  duration: DURATION,
  markers: cues,
  theme: {
    background: '#060a14',
    foreground: '#e9f0ff',
    muted: '#8094b4',
    accent: '#58d5ff',
    border: '#21314c',
  },
  render: [
    (f) => drawBackdrop(f),
    ['intro', 'editor', drawIntro, [0.5, 0.4]],
    ['editor', 'render', drawEditor, [0.5, 0.45]],
    ['render', 'outro', drawReceipt, [0.5, 0.4]],
    ['outro', drawOutro],
  ],
});
