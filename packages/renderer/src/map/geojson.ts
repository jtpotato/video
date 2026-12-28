/** @layout GeoJSON and graticule rendering in world coordinates */

import type { Bounds, Camera, Vec2 } from '../core/camera.ts';
import { screenToWorld } from '../core/camera.ts';
import type { Frame } from '../core/frame.ts';
import { type ShapeStyle, toShapeStyle } from '../draw/shapes.ts';
import { type LonLat, lonLatToWorld } from './projection.ts';

/** GeoJSON position `[lon, lat]` or `[lon, lat, altitude]` in degrees. */
export type Position = [number, number] | [number, number, number];
/** GeoJSON geometry object (Point, MultiPoint, LineString, MultiLineString, Polygon, MultiPolygon, or GeometryCollection). */
export type GeoJSONGeometry =
  | { type: 'Point'; coordinates: Position }
  | { type: 'MultiPoint'; coordinates: Position[] }
  | { type: 'LineString'; coordinates: Position[] }
  | { type: 'MultiLineString'; coordinates: Position[][] }
  | { type: 'Polygon'; coordinates: Position[][] }
  | { type: 'MultiPolygon'; coordinates: Position[][][] }
  | { type: 'GeometryCollection'; geometries: GeoJSONGeometry[] };

/** GeoJSON Feature with optional properties and a nullable geometry. */
export interface GeoJSONFeature {
  /** Always `'Feature'`. */
  type: 'Feature';
  /** Optional feature id. */
  id?: string | number;
  /** Arbitrary feature properties (e.g. `layer` for OSM data). */
  properties?: Record<string, unknown>;
  /** Feature geometry, or `null` for an empty feature. */
  geometry: GeoJSONGeometry | null;
}

/** GeoJSON FeatureCollection. */
export interface GeoJSONFeatureCollection {
  /** Always `'FeatureCollection'`. */
  type: 'FeatureCollection';
  /** Features in the collection. */
  features: GeoJSONFeature[];
}

/** Any GeoJSON value accepted by `drawGeoJSON()` and `f.geo()`. */
export type GeoJSON = GeoJSONFeatureCollection | GeoJSONFeature | GeoJSONGeometry;

/** Style options for `drawGeoJSON()` / `f.geo()`. */
export interface GeoJSONStyle extends ShapeStyle {
  /** Apply this camera before drawing (otherwise caller must set the transform). */
  camera?: Camera;
  /** Per-feature style override, e.g. to highlight one country. */
  featureStyle?: (feature: GeoJSONFeature, index: number) => ShapeStyle | undefined;
  /** Point radius in screen pixels (default 6). */
  radius?: number;
}

function project(position: Position): Vec2 {
  return lonLatToWorld([position[0] as number, position[1] as number]);
}

function projectRing(ring: Position[]): Vec2[] {
  return ring.map(project);
}

function drawPoint(frame: Frame, position: Position, style: ShapeStyle, radius?: number): void {
  const [x, y] = project(position);
  frame.circle([x, y], (radius ?? 6) / frame.camera.zoom, style);
}

function drawPoints(frame: Frame, positions: Position[], style: ShapeStyle, radius?: number): void {
  for (const position of positions) {
    drawPoint(frame, position, style, radius);
  }
}

function drawLines(frame: Frame, lines: Position[][], style: ShapeStyle): void {
  for (const line of lines) {
    frame.polyline(projectRing(line), style);
  }
}

function drawPolygons(frame: Frame, polygons: Position[][][], style: ShapeStyle): void {
  for (const polygon of polygons) {
    frame.polygon(polygon.map(projectRing), style);
  }
}

function drawCollection(
  frame: Frame,
  geometries: GeoJSONGeometry[],
  style: ShapeStyle,
  radius?: number,
): void {
  for (const child of geometries) {
    drawGeometry(frame, child, style, radius);
  }
}

function drawMultiGeometry(
  frame: Frame,
  geometry: GeoJSONGeometry,
  style: ShapeStyle,
  radius?: number,
): void {
  switch (geometry.type) {
    case 'MultiPoint': {
      drawPoints(frame, geometry.coordinates, style, radius);
      return;
    }
    case 'MultiLineString': {
      drawLines(frame, geometry.coordinates, style);
      return;
    }
    case 'MultiPolygon': {
      drawPolygons(frame, geometry.coordinates, style);
      return;
    }
    case 'GeometryCollection': {
      drawCollection(frame, geometry.geometries, style, radius);
      return;
    }
  }
}

function drawGeometry(
  frame: Frame,
  geometry: GeoJSONGeometry,
  style: ShapeStyle,
  radius?: number,
): void {
  switch (geometry.type) {
    case 'Point': {
      drawPoint(frame, geometry.coordinates, style, radius);
      return;
    }
    case 'LineString': {
      frame.polyline(projectRing(geometry.coordinates), style);
      return;
    }
    case 'Polygon': {
      frame.polygon(geometry.coordinates.map(projectRing), style);
      return;
    }
    default: {
      drawMultiGeometry(frame, geometry, style, radius);
    }
  }
}

/**
 * Project and draw GeoJSON (FeatureCollection, Feature, or bare geometry).
 *
 * @param frame Current frame.
 * @param data GeoJSON FeatureCollection, Feature, or geometry.
 * @param style Style options; stroke widths are screen pixels.
 */
export function drawGeoJSON(frame: Frame, data: GeoJSON, style: GeoJSONStyle = {}): void {
  const draw = () => {
    const zoom = frame.camera.zoom;
    const { camera: _camera, featureStyle: _featureStyle, radius, ...rest } = style;
    const screenStroke = toShapeStyle(rest);
    // Keep stroke widths constant in screen pixels regardless of zoom.
    if (screenStroke.lineWidth !== undefined) {
      screenStroke.lineWidth /= zoom;
    }

    const drawOne = (geometry: GeoJSONGeometry | null, override?: ShapeStyle) => {
      if (!geometry) {
        return;
      }
      const normalized = toShapeStyle(override);
      const merged: ShapeStyle = { ...screenStroke, ...normalized };
      if (normalized.lineWidth !== undefined) {
        merged.lineWidth = normalized.lineWidth / zoom;
      }
      drawGeometry(frame, geometry, merged, radius);
    };

    if (data.type === 'FeatureCollection') {
      data.features.forEach((feature, i) => {
        drawOne(feature.geometry, style.featureStyle?.(feature, i));
      });
    } else if (data.type === 'Feature') {
      drawOne(data.geometry, style.featureStyle?.(data, 0));
    } else {
      drawOne(data);
    }
  };

  frame.withCamera(style.camera ?? frame.camera, draw);
}

/** Options for `drawGraticule()` / `f.grid()`. */
export interface GraticuleOptions {
  /** Camera to draw with (default `frame.camera`). */
  camera?: Camera;
  /** Degrees between meridians/parallels (default 15). */
  step?: number;
  /** Line color (default `theme.grid`). */
  stroke?: string;
  /** Line width in screen pixels (default 1). */
  lineWidth?: number;
  /** Shorter alias for `lineWidth`. */
  width?: number;
  /** Line opacity (default 0.7). */
  alpha?: number;
  /** Draw degree labels along the edges (default false). */
  labels?: boolean;
}

interface GraticuleGrid {
  step: number;
  stroke: string;
  lineWidth: number;
  alpha: number;
  labels: boolean;
  camera: Camera;
}

function resolveGrid(frame: Frame, options: GraticuleOptions): GraticuleGrid {
  return {
    step: options.step ?? 15,
    stroke: options.stroke ?? frame.theme.grid,
    lineWidth: options.lineWidth ?? options.width ?? 1,
    alpha: options.alpha ?? 0.7,
    labels: options.labels ?? false,
    camera: options.camera ?? frame.camera,
  };
}

function screenBounds(frame: Frame, camera: Camera): Bounds {
  const screenCorners: Vec2[] = [
    [0, 0],
    [frame.width, 0],
    [0, frame.height],
    [frame.width, frame.height],
  ];
  const corners = screenCorners.map((p) => screenToWorld(p, camera, frame.size));
  return {
    minX: Math.min(...corners.map((p) => p[0])),
    maxX: Math.max(...corners.map((p) => p[0])),
    minY: Math.min(...corners.map((p) => p[1])),
    maxY: Math.max(...corners.map((p) => p[1])),
  };
}

function drawMeridians(frame: Frame, grid: GraticuleGrid, bounds: Bounds): void {
  const style: ShapeStyle = {
    stroke: grid.stroke,
    lineWidth: grid.lineWidth / grid.camera.zoom,
    alpha: grid.alpha,
  };
  for (let lon = -180; lon <= 180; lon += grid.step) {
    const x = lonLatToWorld([lon, 0] satisfies LonLat)[0];
    if (x >= bounds.minX && x <= bounds.maxX) {
      frame.line([x, bounds.minY], [x, bounds.maxY], style);
    }
  }
}

function drawParallels(frame: Frame, grid: GraticuleGrid, bounds: Bounds): void {
  const style: ShapeStyle = {
    stroke: grid.stroke,
    lineWidth: grid.lineWidth / grid.camera.zoom,
    alpha: grid.alpha,
  };
  for (let lat = -75; lat <= 75; lat += grid.step) {
    const y = lonLatToWorld([0, lat] satisfies LonLat)[1];
    if (y >= bounds.minY && y <= bounds.maxY) {
      frame.line([bounds.minX, y], [bounds.maxX, y], style);
    }
  }
}

function hemisphere(value: number, negative: string, positive: string): string {
  return value < 0 ? negative : value > 0 ? positive : '';
}

function labelStyle(frame: Frame, grid: GraticuleGrid) {
  return {
    fontSize: frame.theme.fontSize.label,
    color: frame.theme.muted,
    alpha: grid.alpha,
  };
}

function drawLonLabels(frame: Frame, grid: GraticuleGrid): void {
  const style = labelStyle(frame, grid);
  for (let lon = -180; lon <= 180; lon += grid.step) {
    const [sx] = frame.toScreen(lonLatToWorld([lon, 0] as LonLat), grid.camera);
    if (sx > 30 && sx < frame.width - 30) {
      const suffix = hemisphere(lon, 'W', 'E');
      frame.text(`${Math.abs(lon)}°${suffix}`, sx, frame.height - 28, style);
    }
  }
}

function drawLatLabels(frame: Frame, grid: GraticuleGrid): void {
  const style = { ...labelStyle(frame, grid), align: 'left' as const };
  for (let lat = -75; lat <= 75; lat += grid.step) {
    const [, sy] = frame.toScreen(lonLatToWorld([0, lat] as LonLat), grid.camera);
    if (sy > 30 && sy < frame.height - 30) {
      const suffix = hemisphere(lat, 'S', 'N');
      frame.text(`${Math.abs(lat)}°${suffix}`, 48, sy, style);
    }
  }
}

/**
 * Draw a latitude/longitude grid with optional degree labels.
 *
 * @param frame Current frame.
 * @param options Step, stroke, label, and camera options.
 */
export function drawGraticule(frame: Frame, options: GraticuleOptions = {}): void {
  const grid = resolveGrid(frame, options);
  const bounds = screenBounds(frame, grid.camera);
  frame.withCamera(grid.camera, () => {
    drawMeridians(frame, grid, bounds);
    drawParallels(frame, grid, bounds);
  });
  if (grid.labels) {
    drawLonLabels(frame, grid);
    drawLatLabels(frame, grid);
  }
}
