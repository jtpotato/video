import type { Camera, Vec2 } from '../core/camera.ts';
import { screenToWorld } from '../core/camera.ts';
import type { Frame } from '../core/frame.ts';
import type { ShapeStyle } from '../draw/shapes.ts';
import { type LonLat, lonLatToWorld } from './projection.ts';

export type Position = [number, number] | [number, number, number];
export type GeoJSONGeometry =
  | { type: 'Point'; coordinates: Position }
  | { type: 'MultiPoint'; coordinates: Position[] }
  | { type: 'LineString'; coordinates: Position[] }
  | { type: 'MultiLineString'; coordinates: Position[][] }
  | { type: 'Polygon'; coordinates: Position[][] }
  | { type: 'MultiPolygon'; coordinates: Position[][][] }
  | { type: 'GeometryCollection'; geometries: GeoJSONGeometry[] };

export interface GeoJSONFeature {
  type: 'Feature';
  id?: string | number;
  properties?: Record<string, unknown>;
  geometry: GeoJSONGeometry | null;
}

export interface GeoJSONFeatureCollection {
  type: 'FeatureCollection';
  features: GeoJSONFeature[];
}

export type GeoJSON = GeoJSONFeatureCollection | GeoJSONFeature | GeoJSONGeometry;

export interface GeoJSONStyle extends ShapeStyle {
  /** Apply this camera before drawing (otherwise caller must set the transform). */
  camera?: Camera;
  /** Per-feature style override, e.g. to highlight one country. */
  featureStyle?: (feature: GeoJSONFeature, index: number) => ShapeStyle | undefined;
}

function project(position: Position): Vec2 {
  return lonLatToWorld([position[0] as number, position[1] as number]);
}

function projectRing(ring: Position[]): Vec2[] {
  return ring.map(project);
}

function drawGeometry(frame: Frame, geometry: GeoJSONGeometry, style: ShapeStyle): void {
  switch (geometry.type) {
    case 'Point': {
      const [x, y] = project(geometry.coordinates);
      frame.circle(x, y, (style.lineWidth ?? 6) / frame.camera.zoom, style);
      break;
    }
    case 'MultiPoint': {
      for (const position of geometry.coordinates) {
        const [x, y] = project(position);
        frame.circle(x, y, (style.lineWidth ?? 6) / frame.camera.zoom, style);
      }
      break;
    }
    case 'LineString': {
      frame.polyline(projectRing(geometry.coordinates), style);
      break;
    }
    case 'MultiLineString': {
      for (const line of geometry.coordinates) frame.polyline(projectRing(line), style);
      break;
    }
    case 'Polygon': {
      frame.polygon(geometry.coordinates.map(projectRing), style);
      break;
    }
    case 'MultiPolygon': {
      for (const polygon of geometry.coordinates) {
        frame.polygon(polygon.map(projectRing), style);
      }
      break;
    }
    case 'GeometryCollection': {
      for (const child of geometry.geometries) drawGeometry(frame, child, style);
      break;
    }
  }
}

/** Project and draw GeoJSON (FeatureCollection, Feature, or bare geometry). */
export function drawGeoJSON(frame: Frame, data: GeoJSON, style: GeoJSONStyle = {}): void {
  const draw = () => {
    const zoom = frame.camera.zoom;
    const { camera: _camera, featureStyle: _featureStyle, ...screenStroke } = style;
    // Keep stroke widths constant in screen pixels regardless of zoom.
    if (screenStroke.lineWidth !== undefined) {
      screenStroke.lineWidth /= zoom;
    }

    const drawOne = (geometry: GeoJSONGeometry | null, override?: ShapeStyle) => {
      if (!geometry) return;
      const merged: ShapeStyle = { ...screenStroke, ...override };
      if (override?.lineWidth !== undefined) merged.lineWidth = override.lineWidth / zoom;
      drawGeometry(frame, geometry, merged);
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

export interface GraticuleOptions {
  camera?: Camera;
  /** Degrees between meridians/parallels (default 15). */
  step?: number;
  stroke?: string;
  lineWidth?: number;
  alpha?: number;
  labels?: boolean;
}

/** Draw a latitude/longitude grid with optional degree labels. */
export function drawGraticule(frame: Frame, options: GraticuleOptions = {}): void {
  const {
    step = 15,
    stroke = frame.theme.grid,
    lineWidth = 1,
    alpha = 0.7,
    labels = false,
  } = options;
  const camera = options.camera ?? frame.camera;

  const screenCorners: Vec2[] = [
    [0, 0],
    [frame.width, 0],
    [0, frame.height],
    [frame.width, frame.height],
  ];
  const corners = screenCorners.map((p) => screenToWorld(p, camera, frame.size));
  const minX = Math.min(...corners.map((p) => p[0]));
  const maxX = Math.max(...corners.map((p) => p[0]));
  const minY = Math.min(...corners.map((p) => p[1]));
  const maxY = Math.max(...corners.map((p) => p[1]));

  const draw = () => {
    const worldStyle: ShapeStyle = {
      stroke,
      lineWidth: lineWidth / camera.zoom,
      alpha,
    };
    for (let lon = -180; lon <= 180; lon += step) {
      const x = lonLatToWorld([lon, 0] satisfies LonLat)[0];
      if (x >= minX && x <= maxX) {
        frame.line([x, minY], [x, maxY], worldStyle);
      }
    }
    for (let lat = -75; lat <= 75; lat += step) {
      const y = lonLatToWorld([0, lat] satisfies LonLat)[1];
      if (y >= minY && y <= maxY) {
        frame.line([minX, y], [maxX, y], worldStyle);
      }
    }
  };

  frame.withCamera(camera, draw);

  if (labels) {
    const labelStyle = {
      fontSize: frame.theme.fontSize.label,
      color: frame.theme.muted,
      alpha,
    };
    for (let lon = -180; lon <= 180; lon += step) {
      const [sx] = frame.toScreen(lonLatToWorld([lon, 0] as LonLat), camera);
      if (sx > 30 && sx < frame.width - 30) {
        frame.text(
          `${Math.abs(lon)}°${lon < 0 ? 'W' : lon > 0 ? 'E' : ''}`,
          sx,
          frame.height - 28,
          labelStyle,
        );
      }
    }
    for (let lat = -75; lat <= 75; lat += step) {
      const [, sy] = frame.toScreen(lonLatToWorld([0, lat] as LonLat), camera);
      if (sy > 30 && sy < frame.height - 30) {
        frame.text(`${Math.abs(lat)}°${lat < 0 ? 'S' : lat > 0 ? 'N' : ''}`, 48, sy, {
          ...labelStyle,
          align: 'left',
        });
      }
    }
  }
}
