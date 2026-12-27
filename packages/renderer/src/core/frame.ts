import {
  applyShapeStyle,
  drawArrow,
  roundedRectPath,
  type ShapeStyle,
  tracePolygon,
  tracePolyline,
} from '../draw/shapes.ts';
import { drawText, fontString, type TextStyle } from '../draw/text.ts';
import { createTheme, defaultTheme, type Theme, type ThemeOverrides } from '../draw/theme.ts';
import {
  applyCamera,
  type Camera,
  identityCamera,
  type Size,
  type Vec2,
  worldToScreen,
} from './camera.ts';

export interface FrameOptions {
  width: number;
  height: number;
  time: number;
  theme?: ThemeOverrides;
  camera?: Camera;
  markers?: Record<string, number>;
}

/**
 * The single drawing surface passed to a video's `render(frame)` function.
 *
 * All methods delegate to Canvas2D, so the same video code runs in the browser
 * preview and in headless Skia rendering. Nothing in `Frame` stores animation
 * state: every frame is a pure function of `frame.time`.
 */
export class Frame {
  readonly ctx: CanvasRenderingContext2D;
  readonly width: number;
  readonly height: number;
  readonly time: number;
  readonly theme: Theme;
  readonly markers: Record<string, number>;
  camera: Camera;

  constructor(ctx: CanvasRenderingContext2D, options: FrameOptions) {
    this.ctx = ctx;
    this.width = options.width;
    this.height = options.height;
    this.time = options.time;
    this.theme = options.theme ? createTheme(options.theme) : defaultTheme;
    this.markers = options.markers ?? {};
    this.camera = options.camera ?? { ...identityCamera };
  }

  get size(): Size {
    return { width: this.width, height: this.height };
  }

  /** Look up a named timeline marker (throws a clear error if missing). */
  at(name: string): number {
    const value = this.markers[name];
    if (value === undefined) {
      throw new Error(`Timeline marker "${name}" is not defined`);
    }
    return value;
  }

  /** Reset the transform and paint the full canvas. */
  clear(color?: string): void {
    const { ctx } = this;
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.globalAlpha = 1;
    ctx.shadowBlur = 0;
    ctx.shadowColor = 'transparent';
    ctx.setLineDash([]);
    ctx.fillStyle = color ?? this.theme.background;
    ctx.fillRect(0, 0, this.width, this.height);
  }

  /** Draw inside a temporary alpha multiplier (composes with existing alpha). */
  withAlpha(alpha: number, draw: () => void): void {
    this.ctx.save();
    this.ctx.globalAlpha *= Math.max(0, Math.min(1, alpha));
    try {
      draw();
    } finally {
      this.ctx.restore();
    }
  }

  /** Draw in world coordinates using a camera transform. */
  withCamera(camera: Camera, draw: () => void): void {
    const previous = this.camera;
    this.ctx.save();
    this.camera = camera;
    applyCamera(this.ctx, camera, this.size);
    try {
      draw();
    } finally {
      this.camera = previous;
      this.ctx.restore();
    }
  }

  /** Project a world-space point to screen pixels using `camera` (default current). */
  toScreen(point: Vec2, camera: Camera = this.camera): Vec2 {
    return worldToScreen(point, camera, this.size);
  }

  rect(x: number, y: number, width: number, height: number, style: ShapeStyle = {}): void {
    const { ctx } = this;
    ctx.save();
    applyShapeStyle(ctx, style);
    if (style.fill && style.fill !== 'transparent') ctx.fillRect(x, y, width, height);
    if (style.stroke && style.stroke !== 'transparent') ctx.strokeRect(x, y, width, height);
    ctx.restore();
  }

  roundedRect(
    x: number,
    y: number,
    width: number,
    height: number,
    radius: number,
    style: ShapeStyle = {},
  ): void {
    const { ctx } = this;
    ctx.save();
    applyShapeStyle(ctx, style);
    roundedRectPath(ctx, x, y, width, height, radius);
    if (style.fill && style.fill !== 'transparent') ctx.fill();
    if (style.stroke && style.stroke !== 'transparent') ctx.stroke();
    ctx.restore();
  }

  circle(x: number, y: number, radius: number, style: ShapeStyle = {}): void {
    const { ctx } = this;
    ctx.save();
    applyShapeStyle(ctx, style);
    ctx.beginPath();
    ctx.arc(x, y, radius, 0, Math.PI * 2);
    if (style.fill && style.fill !== 'transparent') ctx.fill();
    if (style.stroke && style.stroke !== 'transparent') ctx.stroke();
    ctx.restore();
  }

  ellipse(x: number, y: number, radiusX: number, radiusY: number, style: ShapeStyle = {}): void {
    const { ctx } = this;
    ctx.save();
    applyShapeStyle(ctx, style);
    ctx.beginPath();
    ctx.ellipse(x, y, radiusX, radiusY, 0, 0, Math.PI * 2);
    if (style.fill && style.fill !== 'transparent') ctx.fill();
    if (style.stroke && style.stroke !== 'transparent') ctx.stroke();
    ctx.restore();
  }

  line(from: Vec2, to: Vec2, style: ShapeStyle = {}): void {
    const { ctx } = this;
    ctx.save();
    applyShapeStyle(ctx, style);
    tracePolyline(ctx, [from, to]);
    if (style.stroke && style.stroke !== 'transparent') ctx.stroke();
    ctx.restore();
  }

  polyline(points: Vec2[], style: ShapeStyle = {}): void {
    const { ctx } = this;
    ctx.save();
    applyShapeStyle(ctx, style);
    tracePolyline(ctx, points);
    if (style.stroke && style.stroke !== 'transparent') ctx.stroke();
    ctx.restore();
  }

  /** Draw one or more polygon rings (first = outer, rest = holes). */
  polygon(rings: Vec2[][], style: ShapeStyle = {}): void {
    const { ctx } = this;
    ctx.save();
    applyShapeStyle(ctx, style);
    tracePolygon(ctx, rings);
    if (style.fill && style.fill !== 'transparent') ctx.fill('evenodd');
    if (style.stroke && style.stroke !== 'transparent') ctx.stroke();
    ctx.restore();
  }

  arrow(from: Vec2, to: Vec2, style: ShapeStyle = {}, headSize = 16): void {
    this.ctx.save();
    applyShapeStyle(this.ctx, style);
    drawArrow(this.ctx, from, to, style, headSize);
    this.ctx.restore();
  }

  text(text: string, x: number, y: number, style: TextStyle = {}): void {
    drawText(this.ctx, text, x, y, {
      fontFamily: style.fontFamily ?? this.theme.fontSans,
      color: style.color ?? this.theme.foreground,
      ...style,
    });
  }

  measureText(text: string, style: TextStyle = {}): number {
    this.ctx.save();
    this.ctx.font = fontString({
      fontFamily: this.theme.fontSans,
      ...style,
    });
    const width = this.ctx.measureText(text).width;
    this.ctx.restore();
    return width;
  }

  image(image: CanvasImageSource, x: number, y: number, width?: number, height?: number): void {
    if (width !== undefined && height !== undefined) {
      this.ctx.drawImage(image, x, y, width, height);
    } else {
      this.ctx.drawImage(image, x, y);
    }
  }
}
