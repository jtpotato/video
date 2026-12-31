/** @layout Demo: code-to-video — a snippet types itself out beside the frame it renders */

import { loadWorldMap, type WorldMap } from '@video/data';
import {
  type Camera,
  cameraForBounds,
  darkMapPalette,
  defineScene,
  demoKit,
  demoTheme,
  type Frame,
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

const { palette, fonts } = demoKit;
const MONO = fonts.mono;
const SANS = fonts.sans;
const SERIF = fonts.display;
const HAIRLINE = '#23262d';
const MAP = darkMapPalette({ water: palette.ink, land: '#273047', coast: '#2a2e37' });

const LINES = SNIPPET.replace(/\n$/, '').split('\n');
const LINE_COUNT = LINES.length;
const MAX_LEN = Math.max(1, ...LINES.map((line) => line.length));

const TYPE_AT = 0.5;
const LINE_STEP = 0.22;
const LINE_TAIL = 0.2;
const TYPE_END = TYPE_AT + LINE_COUNT * LINE_STEP + LINE_TAIL;
const PLATE_AT = 9.5;
const ROUTE_DUR = 2.6;
const END_AT = Math.max(TYPE_END + 0.8, PLATE_AT + 1.6);
const DURATION = END_AT + 2.6;

const cues = timeline({
  intro: 0,
  map: 1,
  push: 5.1,
  route: 6.7,
  plate: PLATE_AT,
  outro: END_AT,
});

const MARGIN = 72;
const RULE_Y = 104;
const EDITOR = { x: MARGIN, y: 132, w: 860, h: 796 };
const PREVIEW = { x: 980, y: 132, w: 868, h: 796 };
const CAPTION_Y = 964;
const FOOTER_Y = 996;
const PROGRESS_Y = 1048;

const FILE_Y = EDITOR.y + 34;
const FILE_RULE_Y = EDITOR.y + 62;
const CODE_TOP = EDITOR.y + 78;
const CODE_CLIP_Y = FILE_RULE_Y + 8;
const LINE_H = 44;
const VISIBLE = 16;
const GUTTER_X = EDITOR.x + 48;
const CODE_X = EDITOR.x + 72;
const CODE_W = EDITOR.x + EDITOR.w - 16 - CODE_X;
const CODE_SIZE = Math.min(28, Math.floor(CODE_W / MAX_LEN / 0.61));
const FOCUS_ALPHA = 0.74;

const ROUTE: [number, number][] = [
  [-0.1276, 51.5072],
  [2.3522, 48.8566],
  [8.5417, 47.3769],
  [12.4964, 41.9028],
];

interface StopSpec {
  name: string;
  at: [number, number];
  offset: number;
  dx: number;
  align: CanvasTextAlign;
}

const STOPS: StopSpec[] = [
  { name: 'London', at: ROUTE[0]!, offset: 0, dx: -18, align: 'right' },
  { name: 'Paris', at: ROUTE[1]!, offset: 0.7, dx: -22, align: 'right' },
  { name: 'Zurich', at: ROUTE[2]!, offset: 1.5, dx: 20, align: 'left' },
  { name: 'Rome', at: ROUTE[3]!, offset: 2.2, dx: 20, align: 'left' },
];

function panelCamera(bounds: [number, number, number, number, number]): Camera {
  const base = cameraForBounds(bounds, { width: PREVIEW.w, height: PREVIEW.h });
  const shiftX = PREVIEW.x + PREVIEW.w / 2 - W / 2;
  const shiftY = PREVIEW.y + PREVIEW.h / 2 - H / 2;
  return { ...base, x: base.x - shiftX / base.zoom, y: base.y - shiftY / base.zoom };
}

const CAM_WORLD = panelCamera([-30, 15, 55, 70, 0.04]);
const CAM_EUROPE = panelCamera([-12, 36, 24, 58, 0.14]);
const CAM_EUROPE_END = { ...CAM_EUROPE, zoom: CAM_EUROPE.zoom * 1.05 };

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

function tokenColor(text: string): string {
  if (text.startsWith('//')) {
    return palette.muted;
  }
  if (text.startsWith("'") || text.startsWith('"')) {
    return palette.hot;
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

function revealAt(time: number, index: number): number {
  return clamp01((time - TYPE_AT - index * LINE_STEP) / LINE_TAIL);
}

function activeIndex(time: number): number {
  const index = Math.floor((time - TYPE_AT) / LINE_STEP);
  return Math.max(0, Math.min(LINE_COUNT - 1, index));
}

function editorScroll(time: number): number {
  const typed = (time - TYPE_AT) / LINE_STEP;
  const maxScroll = Math.max(0, LINE_COUNT - VISIBLE);
  return Math.max(0, Math.min(maxScroll, typed - VISIBLE * 0.72));
}

function drawRule(f: Frame, rect: [number, number, number], color: string): void {
  f.rect([rect[0], rect[1], rect[2], 1], color);
}

function drawMasthead(f: Frame): void {
  f.text('Code to video', MARGIN, 62, {
    align: 'left',
    font: SERIF,
    size: 44,
    color: palette.paper,
    baseline: 'middle',
  });
  f.text('@video/renderer', W - MARGIN, 62, {
    align: 'right',
    font: MONO,
    size: 24,
    color: palette.muted,
    baseline: 'middle',
  });
  drawRule(f, [MARGIN, RULE_Y, W - MARGIN * 2], HAIRLINE);
}

function drawBreadcrumb(f: Frame): void {
  const path = 'demos/code-to-video/';
  const file = 'src/source.ts';
  const style = { align: 'left' as const, font: MONO, size: 24, baseline: 'middle' as const };
  const pathW = f.measureText(path, { ...style, color: palette.muted });
  f.text(path, EDITOR.x, FILE_Y, { ...style, color: palette.muted });
  f.text(file, EDITOR.x + pathW, FILE_Y, { ...style, color: palette.paper });
  f.text('TypeScript', EDITOR.x + EDITOR.w, FILE_Y, {
    align: 'right',
    font: MONO,
    size: 24,
    color: palette.muted,
    baseline: 'middle',
  });
  drawRule(f, [EDITOR.x, FILE_RULE_Y, EDITOR.w], HAIRLINE);
}

function drawPreviewFrame(f: Frame): void {
  f.rect([PREVIEW.x, PREVIEW.y, PREVIEW.w, PREVIEW.h], {
    stroke: HAIRLINE,
    lineWidth: 1,
  });
}

function drawScrim(f: Frame): void {
  const ink = palette.ink;
  f.rect([0, 0, W, PREVIEW.y], ink);
  f.rect([0, PREVIEW.y + PREVIEW.h, W, H - PREVIEW.y - PREVIEW.h], ink);
  f.rect([0, PREVIEW.y, PREVIEW.x, PREVIEW.h], ink);
  f.rect([PREVIEW.x + PREVIEW.w, PREVIEW.y, W - PREVIEW.x - PREVIEW.w, PREVIEW.h], ink);
}

interface RowSpec {
  index: number;
  row: number;
  charW: number;
  size: number;
}

function drawCursor(f: Frame, x: number, midY: number, size: number): void {
  if ((f.time * 1.8) % 1 >= 0.62) {
    return;
  }
  const height = size * 1.32;
  f.rect([x + 2, midY - height / 2, 3, height], palette.accent);
}

function drawTokens(f: Frame, spec: RowSpec, chars: number, alpha: number): number {
  f.withAlpha(alpha, () => drawTokenSpans(f, spec, chars));
  return Math.min(chars, (LINES[spec.index] ?? '').length);
}

function drawTokenSpans(f: Frame, spec: RowSpec, chars: number): void {
  let shown = 0;
  for (const token of TOKENIZED[spec.index] ?? []) {
    if (shown >= chars) {
      break;
    }
    const slice = token.text.slice(0, chars - shown);
    f.text(slice, CODE_X + token.col * spec.charW, spec.row + LINE_H * 0.55, {
      align: 'left',
      font: MONO,
      size: spec.size,
      color: token.color,
      baseline: 'middle',
    });
    shown += slice.length;
  }
}

function drawActiveLine(f: Frame, row: number): void {
  f.rect([EDITOR.x, row - 3, EDITOR.w, LINE_H], { fill: palette.paper, alpha: 0.045 });
  f.rect([EDITOR.x, row - 3, 3, LINE_H], palette.accent);
}

function drawRow(f: Frame, spec: RowSpec): void {
  const active = spec.index === activeIndex(f.time);
  const reveal = revealAt(f.time, spec.index);
  if (reveal <= 0 && !active) {
    return;
  }
  const midY = spec.row + LINE_H * 0.55;
  if (active) {
    drawActiveLine(f, spec.row);
  }
  f.text(String(spec.index + 1).padStart(2, ' '), GUTTER_X, midY, {
    align: 'right',
    font: MONO,
    size: 24,
    color: active ? palette.paper : '#484c54',
    baseline: 'middle',
  });
  const chars = Math.ceil((LINES[spec.index] ?? '').length * reveal);
  const shown = drawTokens(f, spec, chars, active ? 1 : FOCUS_ALPHA);
  if (active) {
    drawCursor(f, CODE_X + shown * spec.charW, midY, spec.size);
  }
}

function drawCode(f: Frame): void {
  const charW = f.measureText('0', { font: MONO, size: CODE_SIZE });
  const top = editorScroll(f.time);
  const first = Math.floor(top);
  f.withClip({ rect: [EDITOR.x, CODE_CLIP_Y, EDITOR.w, VISIBLE * LINE_H + 12] }, () => {
    for (let offset = 0; offset <= VISIBLE; offset += 1) {
      const index = first + offset;
      if (index >= LINE_COUNT) {
        break;
      }
      const row = CODE_TOP + (index - top) * LINE_H;
      drawRow(f, { index, row, charW, size: CODE_SIZE });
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
  const caption = { font: MONO, size: 24, color: palette.muted, baseline: 'middle' as const };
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
  const caption = { font: MONO, size: 24, color: palette.muted, baseline: 'middle' as const };
  f.text('1920 × 1080 · 60 fps', PREVIEW.x, CAPTION_Y, { ...caption, align: 'left' });
  const frame = String(Math.floor(f.time * FPS)).padStart(4, '0');
  f.text(`frame ${frame}`, PREVIEW.x + PREVIEW.w, CAPTION_Y, { ...caption, align: 'right' });
}

function drawFooter(f: Frame): void {
  const caption = { font: MONO, size: 24, color: palette.muted, baseline: 'middle' as const };
  f.text('deterministic · one function of time', MARGIN, FOOTER_Y, {
    ...caption,
    align: 'left',
  });
  f.drawCredits({
    position: 'bottom-right',
    margin: MARGIN,
    fontSize: 24,
    color: palette.muted,
    outlineWidth: 0,
    showLicence: false,
    alpha: 1,
  });
  const track = W - MARGIN * 2;
  f.rect([MARGIN, PROGRESS_Y, track, 2], { fill: HAIRLINE });
  const bar = clamp01(f.time / DURATION);
  if (bar > 0) {
    f.rect([MARGIN, PROGRESS_Y, Math.max(2, track * bar), 2], palette.accent);
  }
}

function drawMapTitle(f: Frame): void {
  const alpha = clamp01((f.time - cues.plate) / 0.4);
  if (alpha <= 0) {
    return;
  }
  const x = PREVIEW.x + 30;
  const y = PREVIEW.y + PREVIEW.h - 62;
  f.withAlpha(alpha, () => {
    f.text('London to Rome', x, y, {
      align: 'left',
      font: SERIF,
      size: 62,
      color: palette.paper,
      baseline: 'middle',
    });
  });
}

function drawStage(f: Frame): void {
  drawScrim(f);
  drawPreviewFrame(f);
  drawMasthead(f);
  drawBreadcrumb(f);
  drawCode(f);
  drawEditorCaption(f);
  drawPreviewCaption(f);
  drawFooter(f);
  drawMapTitle(f);
}

function drawStop(f: Frame, stop: StopSpec): number {
  const appear = clamp01((f.time - cues.route - stop.offset) / 0.25);
  if (appear <= 0) {
    return 0;
  }
  const [x, y] = f.screen(stop.at);
  f.circle([x, y], 7, { fill: palette.paper, stroke: palette.ink, lineWidth: 3, alpha: appear });
  f.text(stop.name, x + stop.dx, y + 1, {
    align: stop.align,
    font: MONO,
    size: 26,
    weight: 500,
    color: palette.paper,
    strokeColor: palette.ink,
    strokeWidth: 5,
    baseline: 'middle',
    alpha: appear,
  });
  return appear;
}

function drawStops(f: Frame): void {
  for (const stop of STOPS) {
    drawStop(f, stop);
  }
}

function drawPulse(f: Frame): void {
  const p = f.tween('route', ROUTE_DUR);
  if (p <= 0 || p >= 1) {
    return;
  }
  const [x, y] = f.screen(pointAlongRoute(ROUTE, p));
  const phase = (f.time * 1.5) % 1;
  f.circle([x, y], 12 + phase * 26, {
    stroke: palette.accent,
    width: 2.5,
    alpha: (1 - phase) * 0.6,
  });
}

function drawDim(f: Frame): void {
  const progress = clamp01((f.time - cues.outro) / 0.35);
  if (progress <= 0) {
    return;
  }
  const alpha = progress;
  f.rect([0, 0, W, PREVIEW.y], { fill: palette.ink, alpha });
  f.rect([0, PREVIEW.y + PREVIEW.h, W, H - PREVIEW.y - PREVIEW.h], { fill: palette.ink, alpha });
  f.rect([0, PREVIEW.y, PREVIEW.x, PREVIEW.h], { fill: palette.ink, alpha });
  f.rect([PREVIEW.x + PREVIEW.w, PREVIEW.y, W - PREVIEW.x - PREVIEW.w, PREVIEW.h], {
    fill: palette.ink,
    alpha,
  });
  f.rect([PREVIEW.x, PREVIEW.y, PREVIEW.w, PREVIEW.h], {
    fill: palette.ink,
    alpha: progress * 0.66,
  });
}

function fadeIn(f: Frame, delay: number, draw: () => void): void {
  const alpha = clamp01((f.time - cues.outro - delay) / 0.5);
  if (alpha > 0) {
    f.withAlpha(alpha, draw);
  }
}

function drawEndTitle(f: Frame): void {
  const head = `${LINE_COUNT} lines`;
  const arrow = ' → ';
  const tail = '1080p60 MP4';
  const style = {
    align: 'left' as const,
    font: SERIF,
    size: 152,
    color: palette.paper,
    baseline: 'middle' as const,
  };
  const headW = f.measureText(head, style);
  const arrowW = f.measureText(arrow, style);
  const tailW = f.measureText(tail, style);
  const x = W / 2 - (headW + arrowW + tailW) / 2;
  f.rect([W / 2 - 48, 342, 96, 4], palette.accent);
  f.text(head, x, 470, style);
  f.text(arrow, x + headW, 470, { ...style, color: palette.accent });
  f.text(tail, x + headW + arrowW, 470, style);
}

function drawEndCommand(f: Frame): void {
  const prompt = '$ ';
  const command = 'bun run demo:render code-to-video';
  const style = {
    align: 'left' as const,
    font: MONO,
    size: 34,
    color: palette.paper,
    baseline: 'middle' as const,
  };
  const promptW = f.measureText(prompt, style);
  const commandW = f.measureText(command, style);
  const x = W / 2 - (promptW + commandW) / 2;
  f.text(prompt, x, 612, { ...style, color: palette.accent });
  f.text(command, x + promptW, 612, style);
}

function drawEndNote(f: Frame): void {
  f.text('one TypeScript file · every frame a function of time', W / 2, 688, {
    align: 'center',
    font: SANS,
    size: 28,
    color: palette.muted,
    baseline: 'middle',
  });
}

function drawEndCard(f: Frame): void {
  fadeIn(f, 0, () => drawEndTitle(f));
  fadeIn(f, 0.16, () => drawEndCommand(f));
  fadeIn(f, 0.3, () => drawEndNote(f));
}

function drawPanel(f: Frame, world: WorldMap): void {
  worldLayer(world, {
    grid: false,
    land: { fill: MAP.land },
    borders: { stroke: MAP.coast, width: 1 },
    alpha: f.tween('map', 1.4),
  })(f);
}

function mapLayers(world: WorldMap): SceneLayer[] {
  return [
    (f) => drawPanel(f, world),
    route(ROUTE, {
      progress: progress('route', ROUTE_DUR),
      width: 5,
      color: palette.accent,
      head: true,
      until: 'outro',
      exit: 'fade',
    }),
    (f) => drawFaded(f, { inAt: 0, outAt: cues.outro, fade: 0.3, draw: drawStops }),
    (f) => drawFaded(f, { inAt: cues.route, outAt: cues.outro, fade: 0.3, draw: drawPulse }),
  ];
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
  if (alpha > 0) {
    f.withAlpha(alpha, () => spec.draw(f));
  }
}

function overlayLayers(): SceneLayer[] {
  return [(f) => drawStage(f), (f) => drawDim(f), (f) => drawEndCard(f)];
}

const THEME = demoTheme({
  water: palette.ink,
  land: MAP.land,
  border: MAP.coast,
  plate: palette.ink,
});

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
      camera: [
        ['intro', CAM_WORLD],
        ['push', CAM_WORLD],
        ['plate', CAM_EUROPE],
        ['outro', CAM_EUROPE],
        [DURATION, CAM_EUROPE_END],
      ],
      render: [...mapLayers(world), ...overlayLayers()],
    }),
});
