/** @layout Declarative primitive layers mirroring Frame shape, text, plate, and image methods */

import { type Animatable, resolveAnimatable } from '../core/animatable.ts';
import type { Size, Vec2 } from '../core/camera.ts';
import type { Frame } from '../core/frame.ts';
import { type ElementLayer, group, LAYER_ELEMENT, type LayerTimingOptions } from '../core/layer.ts';
import type { Paint } from '../draw/paint.ts';
import type { PlateOptions } from '../draw/plate.ts';
import type { RectLike, Shape, ShapeStyle } from '../draw/shapes.ts';
import type { TextStyle } from '../draw/text.ts';

export { group };

const RESTYLE = Symbol.for('video.layer.restyle');
const LAYER_OPTIONS = Symbol.for('video.layer.options');
const TIMING_KEYS = new Set(['at', 'dur', 'until', 'enter', 'exit', 'alpha', 'name', 'when']);

export type ShapeLayerOptions<K extends string = string> = Omit<
  ShapeStyle,
  'fill' | 'stroke' | 'alpha'
> & {
  fill?: Animatable<Paint, K>;
  stroke?: Animatable<Paint, K>;
} & LayerTimingOptions<K>;

export type ShapeLayerStyle<K extends string = string> = Shape | ShapeLayerOptions<K>;

export type TextLayerOptions<K extends string = string> = Omit<
  TextStyle,
  'color' | 'alpha' | 'size' | 'fontSize' | 'outline' | 'strokeColor' | 'strokeWidth'
> & {
  x: Animatable<number, K>;
  y: Animatable<number, K>;
  size?: Animatable<number, K>;
  fontSize?: Animatable<number, K>;
  color?: Animatable<Paint, K>;
  outline?: Animatable<number, K>;
  strokeColor?: Animatable<Paint, K>;
  strokeWidth?: Animatable<number, K>;
} & LayerTimingOptions<K>;

export type PlateLayerOptions<K extends string = string> = Omit<PlateOptions, 'alpha'> &
  LayerTimingOptions<K>;

function makeElement<K extends string>(
  kind: string,
  timing: LayerTimingOptions<K>,
  draw: (frame: Frame) => void,
  options?: Record<string, unknown>,
): ElementLayer<K> {
  const element: ElementLayer<K> = { ...timing, [LAYER_ELEMENT]: true, kind, draw };
  if (options !== undefined) {
    Object.defineProperty(element, LAYER_OPTIONS, { value: options, enumerable: false });
  }
  return element;
}

function withRestyle<K extends string>(
  element: ElementLayer<K>,
  rebuild: (style: ShapeStyle & TextStyle) => ElementLayer<K>,
): ElementLayer<K> {
  Object.defineProperty(element, RESTYLE, { value: rebuild, enumerable: false });
  return element;
}

function extractTiming<K extends string>(
  options: Record<string, unknown>,
): {
  timing: LayerTimingOptions<K>;
  rest: Record<string, unknown>;
} {
  const timing: Record<string, unknown> = {};
  const rest: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(options)) {
    if (TIMING_KEYS.has(key)) {
      timing[key] = value;
    } else {
      rest[key] = value;
    }
  }
  return { timing: timing as LayerTimingOptions<K>, rest };
}

function resolveFields(fields: Record<string, unknown>, frame: Frame): Record<string, unknown> {
  const resolved: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(fields)) {
    if (value !== undefined) {
      resolved[key] = resolveAnimatable(value as Animatable<unknown>, frame);
    }
  }
  return resolved;
}

function shapeObject<K extends string>(
  style: ShapeLayerStyle<K> | undefined,
  kind: 'fill' | 'stroke',
): Record<string, unknown> {
  if (style === undefined) {
    return {};
  }
  if (typeof style === 'string') {
    return kind === 'fill' ? { fill: style } : { stroke: style };
  }
  return { ...style };
}

function buildShapeLayer<K extends string>(
  kind: string,
  own: Record<string, unknown>,
  drawShape: (frame: Frame, style: ShapeStyle, options: Record<string, unknown>) => void,
): ElementLayer<K> {
  const build = (options: Record<string, unknown>): ElementLayer<K> => {
    const { timing, rest } = extractTiming<K>(options);
    const element = makeElement(
      kind,
      timing,
      (frame) => {
        const resolved = resolveFields(rest, frame);
        const { headSize: _headSize, ...style } = resolved;
        drawShape(frame, style as ShapeStyle, resolved);
      },
      options,
    );
    return withRestyle(element, (style) => build({ ...style, ...own }));
  };
  return build(own);
}

export function text<K extends string = string>(
  value: string,
  options: TextLayerOptions<K>,
): ElementLayer<K> {
  const own = { ...options } as unknown as Record<string, unknown>;
  const build = (fields: Record<string, unknown>): ElementLayer<K> => {
    const { timing, rest } = extractTiming<K>(fields);
    const element = makeElement(
      'text',
      timing,
      (frame) => {
        const resolved = resolveFields(rest, frame);
        const x = Number(resolved.x ?? 0);
        const y = Number(resolved.y ?? 0);
        const { x: _x, y: _y, ...style } = resolved;
        frame.text(value, x, y, style as TextStyle);
      },
      fields,
    );
    return withRestyle(element, (style) => build({ ...style, ...own }));
  };
  return build(own);
}

export function rect<K extends string = string>(
  rectValue: RectLike,
  style?: ShapeLayerStyle<K>,
): ElementLayer<K> {
  const own = shapeObject(style, 'fill');
  return buildShapeLayer<K>('rect', own, (frame, shapeStyle) => {
    frame.rect(rectValue, shapeStyle);
  });
}

export function circle<K extends string = string>(
  at: Animatable<Vec2, K>,
  radius: Animatable<number, K>,
  style?: ShapeLayerStyle<K>,
): ElementLayer<K> {
  const own = shapeObject(style, 'fill');
  return buildShapeLayer<K>('circle', own, (frame, shapeStyle) => {
    frame.circle(resolveAnimatable(at, frame), resolveAnimatable(radius, frame), shapeStyle);
  });
}

export function ellipse<K extends string = string>(
  at: Animatable<Vec2, K>,
  radii: Animatable<Vec2, K>,
  style?: ShapeLayerStyle<K>,
): ElementLayer<K> {
  const own = shapeObject(style, 'fill');
  return buildShapeLayer<K>('ellipse', own, (frame, shapeStyle) => {
    frame.ellipse(resolveAnimatable(at, frame), resolveAnimatable(radii, frame), shapeStyle);
  });
}

export function line<K extends string = string>(
  from: Animatable<Vec2, K>,
  to: Animatable<Vec2, K>,
  style?: ShapeLayerStyle<K>,
): ElementLayer<K> {
  const own = shapeObject(style, 'stroke');
  return buildShapeLayer<K>('line', own, (frame, shapeStyle) => {
    frame.line(resolveAnimatable(from, frame), resolveAnimatable(to, frame), shapeStyle);
  });
}

export function polyline<K extends string = string>(
  points: Animatable<Vec2[], K>,
  style?: ShapeLayerStyle<K>,
): ElementLayer<K> {
  const own = shapeObject(style, 'stroke');
  return buildShapeLayer<K>('polyline', own, (frame, shapeStyle) => {
    frame.polyline(resolveAnimatable(points, frame), shapeStyle);
  });
}

export function polygon<K extends string = string>(
  rings: Vec2[][],
  style?: ShapeLayerStyle<K>,
): ElementLayer<K> {
  const own = shapeObject(style, 'fill');
  return buildShapeLayer<K>('polygon', own, (frame, shapeStyle) => {
    frame.polygon(rings, shapeStyle);
  });
}

export function arrow<K extends string = string>(
  from: Animatable<Vec2, K>,
  to: Animatable<Vec2, K>,
  style?: ShapeLayerStyle<K> & { headSize?: number },
): ElementLayer<K> {
  const own = shapeObject(style, 'stroke');
  if (typeof style === 'object' && style.headSize !== undefined) {
    own.headSize = style.headSize;
  }
  return buildShapeLayer<K>('arrow', own, (frame, shapeStyle, options) => {
    frame.arrow(
      resolveAnimatable(from, frame),
      resolveAnimatable(to, frame),
      shapeStyle,
      Number(options.headSize ?? 16),
    );
  });
}

export function plate<K extends string = string>(
  rectValue: RectLike,
  options: PlateLayerOptions<K> = {},
  draw?: (frame: Frame) => void,
): ElementLayer<K> {
  const own = { ...options } as unknown as Record<string, unknown>;
  const build = (fields: Record<string, unknown>): ElementLayer<K> => {
    const { timing, rest } = extractTiming<K>(fields);
    return makeElement(
      'plate',
      timing,
      (frame) => {
        frame.plate(
          rectValue,
          resolveFields(rest, frame) as PlateOptions,
          draw === undefined ? undefined : () => draw(frame),
        );
      },
      fields,
    );
  };
  return build(own);
}

export function image<K extends string = string>(
  source: CanvasImageSource,
  at: Animatable<Vec2, K>,
  size?: Size,
  timing: LayerTimingOptions<K> = {},
): ElementLayer<K> {
  return makeElement(
    'image',
    timing,
    (frame) => {
      if (source) {
        frame.image(source, resolveAnimatable(at, frame), size);
      }
    },
    { at, ...timing },
  );
}
