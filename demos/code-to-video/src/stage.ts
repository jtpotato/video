/** @layout Demo: code-to-video — stage geometry, photographic framing, and lighting */

import {
  type Camera,
  cameraForBounds,
  darkMapPalette,
  demoKit,
  type Frame,
  type GeoBounds,
  photograph,
  photoMapCamera,
} from '@video/renderer';

import { blitCached, paintLinear, paintRadial, roundedRectPath } from './paint.ts';

export const W = 1920;
export const H = 1080;

const { palette, fonts } = demoKit;
export const MONO = fonts.mono;
export const SANS = fonts.sans;
export const SERIF = fonts.display;

export const MARGIN = 72;
export const RULE_Y = 104;
export const EDITOR = { x: MARGIN, y: 132, w: 860, h: 796 };
export const PREVIEW = { x: 980, y: 132, w: 868, h: 796 };
export const PANEL_RADIUS = 10;
export { palette };
export const CAPTION_Y = 952;
export const PROGRESS_Y = 1048;
export const PANEL_CENTER: [number, number] = [
  PREVIEW.x + PREVIEW.w / 2,
  PREVIEW.y + PREVIEW.h / 2,
];
export const FRAME_RECT: [number, number, number, number] = [0, 0, W, H];
export const PREVIEW_RECT: [number, number, number, number] = [
  PREVIEW.x,
  PREVIEW.y,
  PREVIEW.w,
  PREVIEW.h,
];

export const HAIRLINE = 'rgba(245, 240, 230, 0.12)';
export const EDITOR_STOPS: [string, string, string] = ['#161b26', '#0f1219', '#090a0e'];
export const PREVIEW_STOPS: [string, string, string] = ['#10141c', '#0b0d12', '#07080b'];
export const MAP = darkMapPalette({ water: '#0b0c10', land: '#2a3348', coast: '#2a2e37' });

const VIEWPORT = { width: PREVIEW.w, height: PREVIEW.h };
const LENS = { focal: 90, sensorHeight: 24, stop: 4 };

function focusForZoom(zoom: number): number {
  const probe = photograph({ eye: [0, 0, 1], target: [0, 0, 0], ...LENS, focus: 1 });
  const halfFov = Math.tan((probe.fov * Math.PI) / 360);
  return VIEWPORT.height / (2 * halfFov * zoom);
}

function lensCamera(center: [number, number], focus: number): Camera {
  const lens = photograph({
    eye: [center[0], center[1], focus],
    target: [center[0], center[1], 0],
    ...LENS,
    focus,
  });
  const base = photoMapCamera(lens, VIEWPORT);
  const dx = -(PANEL_CENTER[0] - W / 2) / base.zoom;
  const dy = -(PANEL_CENTER[1] - H / 2) / base.zoom;
  return { ...base, x: base.x + dx, y: base.y + dy };
}

interface Framing {
  camera: Camera;
  dolly: (scale: number) => Camera;
}

function photoFraming(bounds: GeoBounds): Framing {
  const fit = cameraForBounds(bounds, VIEWPORT);
  const focus = focusForZoom(fit.zoom);
  const center: [number, number] = [fit.x, fit.y];
  const dolly = (scale: number): Camera => lensCamera(center, focus / scale);
  return { camera: dolly(1), dolly };
}

const WORLD = photoFraming([-30, 15, 55, 70, 0.04]);
const EUROPE = photoFraming([-12, 36, 24, 58, 0.14]);

export const CAM_WORLD = WORLD.camera;
export const CAM_PLATE = EUROPE.dolly(0.985);
export const CAM_OUTRO = EUROPE.dolly(1);
export const CAM_END = EUROPE.dolly(1.04);

function paintBackdrop(ctx: CanvasRenderingContext2D): void {
  const local: [number, number, number, number] = [0, 0, W, H];
  paintLinear(ctx, local, {
    from: [0, 0],
    to: [W, H],
    stops: [
      [0, '#11141c'],
      [0.45, '#0b0c11'],
      [1, '#07080b'],
    ],
  });
  paintRadial(ctx, local, {
    center: [360, 0],
    radius: 1500,
    stops: [
      [0, 'rgba(255, 232, 196, 0.09)'],
      [0.4, 'rgba(255, 232, 196, 0.03)'],
      [1, 'rgba(0, 0, 0, 0)'],
    ],
    blend: 'screen',
  });
  paintRadial(ctx, local, {
    center: [W, H],
    radius: 1250,
    stops: [
      [0, 'rgba(92, 128, 196, 0.055)'],
      [1, 'rgba(0, 0, 0, 0)'],
    ],
    blend: 'screen',
  });
}

export function drawBackdrop(f: Frame): void {
  f.clear(palette.ink);
  blitCached(f, { key: 'backdrop', rect: FRAME_RECT, paint: paintBackdrop });
}

export interface PanelRect {
  x: number;
  y: number;
  w: number;
  h: number;
}

const PANEL_PAD = { left: 24, top: 20, right: 56, bottom: 56 };
const SHADOW_STEPS: readonly (readonly [number, number])[] = [
  [0, 0.2],
  [6, 0.12],
  [13, 0.07],
  [21, 0.04],
];

function paintPanelShadow(
  ctx: CanvasRenderingContext2D,
  rect: PanelRect,
  origin: [number, number],
): void {
  for (const [spread, alpha] of SHADOW_STEPS) {
    ctx.fillStyle = `rgba(0, 0, 0, ${alpha})`;
    roundedRectPath(ctx, {
      x: origin[0] + 8 - spread,
      y: origin[1] + 14 - spread * 0.6,
      w: rect.w + spread * 2,
      h: rect.h + spread * 2,
      r: PANEL_RADIUS + spread,
    });
    ctx.fill();
  }
}

function paintPanel(
  ctx: CanvasRenderingContext2D,
  rect: PanelRect,
  stops: [string, string, string],
): void {
  const ox = PANEL_PAD.left;
  const oy = PANEL_PAD.top;
  paintPanelShadow(ctx, rect, [ox, oy]);
  ctx.save();
  roundedRectPath(ctx, { x: ox, y: oy, w: rect.w, h: rect.h, r: PANEL_RADIUS });
  ctx.clip();
  paintLinear(ctx, [ox, oy, rect.w, rect.h], {
    from: [ox, oy],
    to: [ox + rect.w * 0.75, oy + rect.h],
    stops: [
      [0, stops[0]],
      [0.5, stops[1]],
      [1, stops[2]],
    ],
  });
  paintLinear(ctx, [ox, oy, rect.w, 110], {
    from: [0, oy],
    to: [0, oy + 110],
    stops: [
      [0, 'rgba(245, 240, 230, 0.06)'],
      [1, 'rgba(245, 240, 230, 0)'],
    ],
  });
  ctx.restore();
}

export function drawPanelBase(f: Frame, rect: PanelRect, stops: [string, string, string]): void {
  const key = `panel|${rect.x}|${rect.y}|${stops.join(',')}`;
  blitCached(f, {
    key,
    rect: [
      rect.x - PANEL_PAD.left,
      rect.y - PANEL_PAD.top,
      rect.w + PANEL_PAD.left + PANEL_PAD.right,
      rect.h + PANEL_PAD.top + PANEL_PAD.bottom,
    ],
    paint: (ctx) => paintPanel(ctx, rect, stops),
  });
}

export function drawPanelRim(f: Frame, rect: PanelRect): void {
  f.line([rect.x + PANEL_RADIUS, rect.y + 0.5], [rect.x + rect.w - PANEL_RADIUS, rect.y + 0.5], {
    stroke: 'rgba(245, 240, 230, 0.17)',
    lineWidth: 1,
  });
  f.line([rect.x + 0.5, rect.y + PANEL_RADIUS], [rect.x + 0.5, rect.y + rect.h - PANEL_RADIUS], {
    stroke: 'rgba(245, 240, 230, 0.09)',
    lineWidth: 1,
  });
  f.roundedRect([rect.x + 0.5, rect.y + 0.5, rect.w - 1, rect.h - 1], PANEL_RADIUS, {
    stroke: 'rgba(245, 240, 230, 0.1)',
    lineWidth: 1,
  });
}

function paintMapLight(ctx: CanvasRenderingContext2D): void {
  const local: [number, number, number, number] = [0, 0, PREVIEW.w, PREVIEW.h];
  const cx = PANEL_CENTER[0] - PREVIEW.x;
  const cy = PANEL_CENTER[1] - PREVIEW.y;
  paintRadial(ctx, local, {
    center: [cx + 6, cy + 12],
    radius: 600,
    stops: [
      [0, 'rgba(128, 158, 214, 0.24)'],
      [0.5, 'rgba(92, 114, 166, 0.09)'],
      [1, 'rgba(0, 0, 0, 0)'],
    ],
  });
  paintRadial(ctx, local, {
    center: [cx, cy],
    radius: 650,
    innerRadius: 270,
    stops: [
      [0, 'rgba(4, 5, 8, 0)'],
      [0.6, 'rgba(4, 5, 8, 0.16)'],
      [1, 'rgba(4, 5, 8, 0.62)'],
    ],
  });
  paintLinear(ctx, [0, PREVIEW.h - 250, PREVIEW.w, 250], {
    from: [0, PREVIEW.h - 250],
    to: [0, PREVIEW.h],
    stops: [
      [0, 'rgba(7, 8, 11, 0)'],
      [1, 'rgba(7, 8, 11, 0.78)'],
    ],
  });
}

export function drawMapLight(f: Frame, focus: number, chrome: number): void {
  blitCached(f, {
    key: 'maplight',
    rect: PREVIEW_RECT,
    paint: paintMapLight,
    alpha: (0.78 + 0.22 * focus) * (0.55 + 0.45 * chrome),
  });
}

function paintMapEdge(ctx: CanvasRenderingContext2D): void {
  const w = PREVIEW.w;
  const h = PREVIEW.h;
  const edge = 110;
  const ink = 'rgba(11, 11, 14, 0.97)';
  const clear = 'rgba(11, 11, 14, 0)';
  paintLinear(ctx, [0, 0, w, edge], {
    from: [0, 0],
    to: [0, edge],
    stops: [
      [0, ink],
      [1, clear],
    ],
  });
  paintLinear(ctx, [0, h - edge, w, edge], {
    from: [0, h - edge],
    to: [0, h],
    stops: [
      [0, clear],
      [1, ink],
    ],
  });
  paintLinear(ctx, [0, 0, edge, h], {
    from: [0, 0],
    to: [edge, 0],
    stops: [
      [0, ink],
      [1, clear],
    ],
  });
  paintLinear(ctx, [w - edge, 0, edge, h], {
    from: [w - edge, 0],
    to: [w, 0],
    stops: [
      [0, clear],
      [1, ink],
    ],
  });
}

export function drawMapEdge(f: Frame, chrome: number): void {
  const feather = 1 - chrome;
  if (feather <= 0) {
    return;
  }
  blitCached(f, { key: 'mapedge', rect: PREVIEW_RECT, paint: paintMapEdge, alpha: feather });
}
