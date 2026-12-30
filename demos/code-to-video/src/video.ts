/** @layout Demo: code-to-video — split screen: a snippet types itself out beside the frame it renders */

import { loadWorldMap, type WorldMap } from '@video/data';
import {
  type Camera,
  cameraForBounds,
  defineScene,
  type Frame,
  marker,
  plate,
  pointAlongRoute,
  progress,
  route,
  type SceneLayer,
  timeline,
  video,
  worldLayer,
} from '@video/renderer';

import { SNIPPET } from './source.ts';

const W = 1920;
const H = 1080;
const FPS = 60;
const FONT_MONO = '"Noto Sans Mono", monospace';

const LINES = SNIPPET.replace(/\n$/, '').split('\n');
const LINE_COUNT = LINES.length;
const MAX_LEN = Math.max(1, ...LINES.map((line) => line.length));

const TYPE_AT = 0.9;
const LINE_STEP = 0.4;
const LINE_TAIL = 0.28;
const TYPE_END = TYPE_AT + LINE_COUNT * LINE_STEP + LINE_TAIL;
const END_AT = TYPE_END + 0.9;
const DURATION = END_AT + 6.8;

const cues = timeline({
  intro: 0,
  map: 1.0,
  push: 4.2,
  route: 8.8,
  plate: 12.0,
  outro: END_AT,
});

const LEFT = { x: 52, y: 136, w: 860, h: 808 };
const RIGHT = { x: 942, y: 136, w: 926, h: 808 };
const MAP = { x: RIGHT.x + 8, y: RIGHT.y + 50, w: RIGHT.w - 16, h: RIGHT.h - 58 };
const HEADER_H = 50;
const STATUS_H = 38;
const STATUS_Y = LEFT.y + LEFT.h - STATUS_H;
const CODE_TOP = LEFT.y + HEADER_H + 38;
const LINE_H = 34;
const VISIBLE = 19;
const GUTTER_X = LEFT.x + 64;
const CODE_X = LEFT.x + 86;
const CODE_W = LEFT.x + LEFT.w - 22 - CODE_X;
const CODE_SIZE = Math.min(21, Math.floor(CODE_W / MAX_LEN / 0.61));

const ROUTE: [number, number][] = [
  [-0.1276, 51.5072],
  [2.3522, 48.8566],
  [8.5417, 47.3769],
  [12.4964, 41.9028],
];

const STOPS: [string, [number, number], number][] = [
  ['London', ROUTE[0]!, 0],
  ['Paris', ROUTE[1]!, 1.1],
  ['Zurich', ROUTE[2]!, 2.3],
  ['Rome', ROUTE[3]!, 3.8],
];

function panelCamera(bounds: [number, number, number, number, number]): Camera {
  const base = cameraForBounds(bounds, { width: MAP.w, height: MAP.h });
  const shiftX = MAP.x + MAP.w / 2 - W / 2;
  const shiftY = MAP.y + MAP.h / 2 - H / 2;
  return { ...base, x: base.x - shiftX / base.zoom, y: base.y - shiftY / base.zoom };
}

const CAM_WORLD = panelCamera([-30, 15, 55, 70, 0.04]);
const CAM_EUROPE = panelCamera([-12, 36, 24, 58, 0.14]);
const CAM_CLOSE = panelCamera([-6, 40, 18, 54, 0.18]);

const INK = {
  keyword: '#c792ea',
  string: '#c3e88d',
  number: '#f78c6c',
  type: '#ffcb6b',
  call: '#58d5ff',
  comment: '#5c7291',
  plain: '#dbe6f7',
  panel: '#0b1322',
  chrome: '#0a1120',
  gutter: '#485c7c',
  bg: '#060a14',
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
  return clamp01((time - TYPE_AT - index * LINE_STEP) / LINE_TAIL);
}

function activeIndex(time: number): number {
  const index = Math.floor((time - TYPE_AT) / LINE_STEP);
  return Math.max(0, Math.min(LINE_COUNT - 1, index));
}

function editorScroll(time: number): number {
  const typed = (time - TYPE_AT) / LINE_STEP;
  return Math.max(0, Math.min(Math.max(0, LINE_COUNT - VISIBLE), typed - VISIBLE * 0.62));
}

function drawGlow(f: Frame, center: [number, number], radius: number, color: string): void {
  const steps = 26;
  for (let step = steps; step >= 1; step -= 1) {
    f.circle(center, (radius * step) / steps, { fill: color, alpha: 0.015 });
  }
}

function drawBackdrop(f: Frame): void {
  drawGlow(f, [240, 40], 760, '#2f6fe0');
  drawGlow(f, [1820, 1060], 840, '#6a45c8');
}

function drawScrim(f: Frame): void {
  f.rect([0, 0, W, MAP.y], INK.bg);
  f.rect([0, MAP.y + MAP.h, W, H - MAP.y - MAP.h], INK.bg);
  f.rect([0, MAP.y, MAP.x, MAP.h], INK.bg);
  f.rect([MAP.x + MAP.w, MAP.y, W - MAP.x - MAP.w, MAP.h], INK.bg);
}

function drawPreviewChrome(f: Frame): void {
  f.rect([RIGHT.x, RIGHT.y, RIGHT.w, HEADER_H], { fill: INK.chrome });
  const midY = RIGHT.y + HEADER_H / 2;
  f.circle([RIGHT.x + 28, midY], 6, { fill: '#ff5f57' });
  f.text('preview', RIGHT.x + 48, midY, {
    align: 'left',
    font: FONT_MONO,
    size: 19,
    color: f.theme.muted,
    baseline: 'middle',
  });
  f.text('1920 x 1080 - 60 fps', RIGHT.x + RIGHT.w - 22, midY, {
    align: 'right',
    font: FONT_MONO,
    size: 19,
    color: f.theme.muted,
    baseline: 'middle',
  });
  f.rect([RIGHT.x, RIGHT.y, RIGHT.w, RIGHT.h], { stroke: f.theme.border, lineWidth: 2 });
}

function drawScreenChrome(f: Frame): void {
  const midY = 68;
  f.text('@video/renderer', 52, midY, {
    align: 'left',
    size: 30,
    weight: 700,
    baseline: 'middle',
  });
  f.text('code-to-video', W - 52, midY, {
    align: 'right',
    font: FONT_MONO,
    size: 22,
    color: f.theme.accent,
    baseline: 'middle',
  });
  const footY = 1002;
  f.text('deterministic - one function of time', 52, footY, {
    align: 'left',
    font: FONT_MONO,
    size: 19,
    color: f.theme.muted,
    baseline: 'middle',
  });
  f.text(LINE_COUNT + ' lines - no image assets', W - 52, footY, {
    align: 'right',
    font: FONT_MONO,
    size: 19,
    color: f.theme.muted,
    baseline: 'middle',
  });
  const bar = clamp01(f.time / DURATION);
  f.rect([52, 1032, W - 104, 3], { fill: '#1b2a42' });
  if (bar > 0) {
    f.rect([52, 1032, Math.max(3, (W - 104) * bar), 3], { fill: f.theme.accent });
  }
}

function drawEditorChrome(f: Frame): void {
  f.roundedRect([LEFT.x, LEFT.y, LEFT.w, LEFT.h], 18, {
    fill: INK.panel,
    stroke: f.theme.border,
    lineWidth: 2,
    shadowColor: '#000000',
    shadowBlur: 40,
    shadowOffsetY: 14,
  });
  const dots = ['#ff5f57', '#febc2e', '#28c840'];
  dots.forEach((color, index) => {
    f.circle([LEFT.x + 30 + index * 24, LEFT.y + 25], 6, { fill: color, alpha: 0.85 });
  });
  f.text('src/source.ts', LEFT.x + 108, LEFT.y + 25, {
    align: 'left',
    font: FONT_MONO,
    size: 20,
    color: f.theme.muted,
    baseline: 'middle',
  });
  f.text('TypeScript', LEFT.x + LEFT.w - 24, LEFT.y + 25, {
    align: 'right',
    font: FONT_MONO,
    size: 20,
    color: f.theme.accent,
    baseline: 'middle',
  });
  const y = LEFT.y + HEADER_H;
  f.line([LEFT.x, y], [LEFT.x + LEFT.w, y], { stroke: f.theme.border, width: 1.5 });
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
    f.rect([LEFT.x + 12, spec.row - 2, LEFT.w - 24, LINE_H], {
      fill: f.theme.accent,
      alpha: 0.09,
    });
    f.rect([LEFT.x + 12, spec.row - 2, 3, LINE_H], f.theme.accent);
  }
  f.text(String(spec.index + 1).padStart(3, ' '), GUTTER_X, midY, {
    align: 'right',
    font: FONT_MONO,
    size: spec.size - 3,
    color: active ? f.theme.accent : INK.gutter,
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

function drawEditorStatus(f: Frame): void {
  f.rect([LEFT.x + 1, STATUS_Y, LEFT.w - 2, STATUS_H], { fill: INK.chrome });
  f.line([LEFT.x, STATUS_Y], [LEFT.x + LEFT.w, STATUS_Y], {
    stroke: f.theme.border,
    width: 1.5,
  });
  const midY = STATUS_Y + STATUS_H / 2;
  f.text('main  TypeScript', LEFT.x + 24, midY, {
    align: 'left',
    font: FONT_MONO,
    size: 18,
    color: f.theme.muted,
    baseline: 'middle',
  });
  const line = Math.min(activeIndex(f.time) + 1, LINE_COUNT);
  const label = 'ln ' + String(line).padStart(3, ' ') + ' / ' + LINE_COUNT + '   UTF-8';
  f.text(label, LEFT.x + LEFT.w - 24, midY, {
    align: 'right',
    font: FONT_MONO,
    size: 18,
    color: f.theme.muted,
    baseline: 'middle',
  });
  const bar = clamp01((f.time - TYPE_AT) / (LINE_COUNT * LINE_STEP));
  const barX = LEFT.x + LEFT.w / 2 - 150;
  f.roundedRect([barX, midY - 4, 300, 8], 4, { fill: '#1b2a42' });
  if (bar > 0) {
    f.roundedRect([barX, midY - 4, Math.max(8, 300 * bar), 8], 4, { fill: f.theme.accent });
  }
}

function drawStage(f: Frame): void {
  drawScrim(f);
  drawPreviewChrome(f);
  drawScreenChrome(f);
  drawEditorChrome(f);
  drawCode(f);
  drawEditorStatus(f);
}

interface FadeSpec {
  inAt: number;
  outAt: number;
  fade: number;
  draw: (f: Frame) => void;
}

function drawFaded(f: Frame, spec: FadeSpec): void {
  const alpha =
    clamp01((f.time - spec.inAt) / spec.fade) * clamp01((spec.outAt - f.time) / spec.fade);
  if (alpha <= 0) {
    return;
  }
  f.withAlpha(alpha, () => spec.draw(f));
}

function drawPulse(f: Frame): void {
  const p = f.tween('route', 3.8);
  if (p <= 0 || p >= 1) {
    return;
  }
  const [x, y] = f.screen(pointAlongRoute(ROUTE, p));
  const phase = (f.time * 1.6) % 1;
  f.circle([x, y], 14 + phase * 28, {
    stroke: f.theme.accent,
    width: 3,
    alpha: (1 - phase) * 0.8,
  });
}

function drawTitlePlate(f: Frame): void {
  const x = MAP.x + 26;
  const baseY = MAP.y + MAP.h - 144;
  f.text('London → Rome', x, baseY + 40, {
    align: 'left',
    size: 44,
    weight: 800,
    baseline: 'middle',
  });
  f.text('four coordinates, one map', x, baseY + 86, {
    align: 'left',
    size: 24,
    color: f.theme.muted,
    baseline: 'middle',
  });
}

function drawDim(f: Frame): void {
  f.rect([0, 0, W, H], { fill: '#04070e', alpha: 0.78 });
}

function drawEndReceipt(f: Frame): void {
  const head = LINE_COUNT + ' lines';
  const tail = ' → 1080p60 MP4';
  const size = 92;
  const headW = f.measureText(head, { size, weight: 800 });
  const tailW = f.measureText(tail, { size, weight: 800 });
  const startX = W / 2 - (headW + tailW) / 2;
  f.text(head, startX, 478, {
    align: 'left',
    size,
    weight: 800,
    color: f.theme.accent,
    baseline: 'middle',
  });
  f.text(tail, startX + headW, 478, {
    align: 'left',
    size,
    weight: 800,
    color: f.theme.foreground,
    baseline: 'middle',
  });
}

function drawCommandChip(f: Frame): void {
  f.roundedRect([W / 2 - 420, 552, 840, 84], 16, {
    fill: INK.chrome,
    stroke: f.theme.border,
    lineWidth: 2,
  });
  f.text('$ bun run demo:render code-to-video', W / 2, 594, {
    align: 'center',
    font: FONT_MONO,
    size: 32,
    color: f.theme.accent,
    baseline: 'middle',
  });
}

function drawEndPlate(f: Frame): void {
  f.text('CODE-TO-VIDEO', W / 2, 380, {
    align: 'center',
    font: FONT_MONO,
    size: 24,
    color: f.theme.accent,
    letterSpacing: 6,
    baseline: 'middle',
  });
  drawEndReceipt(f);
  drawCommandChip(f);
  f.text('one file of TypeScript · every frame a function of time', W / 2, 700, {
    align: 'center',
    size: 27,
    color: f.theme.muted,
    baseline: 'middle',
  });
}

const THEME = {
  background: '#060a14',
  foreground: '#eef4ff',
  muted: '#8fa7c7',
  accent: '#58d5ff',
  border: '#27406a',
  water: '#0a1c34',
  land: '#1b3559',
};

const PLATE_SKIN = {
  tint: '#0b1322',
  border: '#2a4166',
  borderWidth: 1.5,
};

function mapLayers(world: WorldMap): SceneLayer[] {
  return [
    (f) => drawBackdrop(f),
    worldLayer(world, { grid: { labels: false }, alpha: (f) => f.tween('map', 1.6) }),
    route(ROUTE, {
      progress: progress('route', 3.8),
      width: 6,
      color: '#58d5ff',
      head: true,
      until: 'outro',
      exit: 'fade',
    }),
    ...STOPS.map(([name, at, offset]) =>
      marker(at, name, {
        at: ['route', offset],
        until: 'outro',
        exit: 'fade',
        enter: 'pop',
        color: '#58d5ff',
        labelStyle: { size: 22, weight: 600 },
      }),
    ),
    (f) => drawFaded(f, { inAt: cues.route, outAt: cues.outro, fade: 0.4, draw: drawPulse }),
  ];
}

function overlayLayers(): SceneLayer[] {
  return [
    (f) => drawFaded(f, { inAt: cues.intro, outAt: cues.outro, fade: 0.4, draw: drawStage }),
    plate(
      [MAP.x + 24, MAP.y + MAP.h - 152, 500, 128],
      {
        ...PLATE_SKIN,
        at: 'plate',
        until: 'outro',
        enter: 'rise',
        exit: 'fade',
        radius: 18,
        tintAlpha: 0.75,
      },
      drawTitlePlate,
    ),
    (f) =>
      drawFaded(f, { inAt: cues.outro, outAt: Number.POSITIVE_INFINITY, fade: 0.4, draw: drawDim }),
    plate(
      [300, 322, 1320, 440],
      { ...PLATE_SKIN, at: 'outro', enter: 'rise', radius: 26, tintAlpha: 0.82 },
      drawEndPlate,
    ),
  ];
}

export default defineScene({
  name: 'code-to-video',
  data: { world: () => loadWorldMap({ resolution: '50m' }) },
  build: ({ world }) =>
    video({
      name: 'code-to-video',
      width: W,
      height: H,
      fps: FPS,
      duration: DURATION,
      markers: cues,
      theme: THEME,
      attribution: [
        {
          text: 'Natural Earth',
          url: 'https://www.naturalearthdata.com',
          licence: 'Public domain',
        },
      ],
      camera: [
        ['intro', CAM_WORLD],
        ['push', CAM_WORLD],
        ['route', CAM_EUROPE],
        ['plate', CAM_CLOSE],
      ],
      render: [...mapLayers(world), ...overlayLayers()],
    }),
});
