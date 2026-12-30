/** @layout Declarative primitive layers mirroring Frame shape, text, plate, and image methods */

import { type Animatable, resolveAnimatable } from '../core/animatable.ts';
import type { Size, Vec2 } from '../core/camera.ts';
import type { Frame } from '../core/frame.ts';
import { type ElementLayer, group, LAYER_ELEMENT, type LayerTimingOptions } from '../core/layer.ts';
import type { PlateOptions } from '../draw/plate.ts';
import type { RectLike, Shape, ShapeStyle } from '../draw/shapes.ts';
import type { TextStyle } from '../draw/text.ts';

export { group };

const RESTYLE = Symbol.for('video.layer.restyle');
const LAYER_OPTIONS = Symbol.for('video.layer.options');
const TIMING_KEYS = new Set(['at', 'dur', 'until', 'enter', 'exit', 'alpha', 'name', 'when']);

/** Shape style with animatable fill/stroke and layer timing options merged in. */
export type ShapeLayerOptions<K extends string = string> = Omit<
  ShapeStyle,
  'fill' | 'stroke' | 'alpha'
> & {
  /** Fill color or animatable color track. */
  fill?: Animatable<string, K>;
  /** Stroke color or animatable color track. */
  stroke?: Animatable<string, K>;
} & LayerTimingOptions<K>;

/** A bare color shorthand or a `ShapeLayerOptions` object with timing. */
export type ShapeLayerStyle<K extends string = string> = Shape | ShapeLayerOptions<K>;

/** Options for the `text()` layer: text position, style, animatable colors/sizes, and timing. */
export type TextLayerOptions<K extends string = string> = Omit<
  TextStyle,
  'color' | 'alpha' | 'size' | 'fontSize' | 'outline' | 'strokeColor' | 'strokeWidth'
> & {
  /** Horizontal anchor in pixels (animatable). */
  x: Animatable<number, K>;
  /** Vertical anchor in pixels (animatable). */
  y: Animatable<number, K>;
  /** Font size in pixels (animatable). */
  size?: Animatable<number, K>;
  /** Font size in pixels (animatable; `size` wins when both are set). */
  fontSize?: Animatable<number, K>;
  /** Fill color (animatable). */
  color?: Animatable<string, K>;
  /** Outline stroke width (animatable). */
  outline?: Animatable<number, K>;
  /** Outline stroke color (animatable). */
  strokeColor?: Animatable<string, K>;
  /** Outline stroke width in pixels (animatable). */
  strokeWidth?: Animatable<number, K>;
} & LayerTimingOptions<K>;

/** Options for the `plate()` layer: plate styling plus layer timing. */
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

/**
 * Declarative text layer: draws text at animatable `x`/`y` with animatable color/size and
 * enter/exit timing.
 *
 * @param value Text to draw.
 * @param options Position, text style, animatable values, and layer timing.
 */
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

/**
 * Declarative rectangle layer.
 *
 * @param rect Rectangle as `{ x, y, width, height }` or `[x, y, width, height]`.
 * @param style Shape style or bare color plus layer timing.
 */
export function rect<K extends string = string>(
  rectValue: RectLike,
  style?: ShapeLayerStyle<K>,
): ElementLayer<K> {
  const own = shapeObject(style, 'fill');
  return buildShapeLayer<K>('rect', own, (frame, shapeStyle) => {
    frame.rect(rectValue, shapeStyle);
  });
}

/**
 * Declarative circle layer with animatable center and radius.
 *
 * @param at Center point `[x, y]` or animatable position.
 * @param radius Radius in pixels or animatable track.
 * @param style Shape style or bare color plus layer timing.
 */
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

/**
 * Declarative ellipse layer with animatable center and radii.
 *
 * @param at Center point `[x, y]` or animatable position.
 * @param radii `[radiusX, radiusY]` or animatable radii.
 * @param style Shape style or bare color plus layer timing.
 */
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

/**
 * Declarative straight line layer.
 *
 * @param from Start point `[x, y]` or animatable position.
 * @param to End point `[x, y]` or animatable position.
 * @param style Shape style or bare color plus layer timing.
 */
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

/**
 * Declarative open polyline layer.
 *
 * @param points Ordered points or animatable point array.
 * @param style Shape style or bare color plus layer timing.
 */
export function polyline<K extends string = string>(
  points: Animatable<Vec2[], K>,
  style?: ShapeLayerStyle<K>,
): ElementLayer<K> {
  const own = shapeObject(style, 'stroke');
  return buildShapeLayer<K>('polyline', own, (frame, shapeStyle) => {
    frame.polyline(resolveAnimatable(points, frame), shapeStyle);
  });
}

/**
 * Declarative polygon layer (first ring outer, remaining rings holes).
 *
 * @param rings Polygon rings in pixels.
 * @param style Shape style or bare color plus layer timing.
 */
export function polygon<K extends string = string>(
  rings: Vec2[][],
  style?: ShapeLayerStyle<K>,
): ElementLayer<K> {
  const own = shapeObject(style, 'fill');
  return buildShapeLayer<K>('polygon', own, (frame, shapeStyle) => {
    frame.polygon(rings, shapeStyle);
  });
}

/**
 * Declarative arrow layer with an optional arrowhead size.
 *
 * @param from Tail point `[x, y]` or animatable position.
 * @param to Tip point `[x, y]` or animatable position.
 * @param style Shape style or bare color plus layer timing and optional `headSize`.
 */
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

/**
 * Declarative frosted-glass plate layer with optional content drawn on top.
 *
 * @param rect Plate rectangle.
 * @param options Plate styling plus layer timing.
 * @param draw Optional content callback drawn over the plate.
 */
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

/**
 * Declarative image layer drawn at an animatable top-left position.
 *
 * @param source Loaded image or raster.
 * @param at Top-left `[x, y]` or animatable position.
 * @param size Optional target size in pixels.
 * @param timing Layer timing and transitions.
 */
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
