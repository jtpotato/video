/** @layout Screen-space geology labels: place names, peak markers, and highlighted peak plates */

import type { Vec2 } from '../../core/camera.ts';
import type { Camera3D } from '../../core/camera3d.ts';
import type { Frame } from '../../core/frame.ts';
import type { Draw } from '../../core/scene.ts';
import type { DesignSystem } from '../../design/types.ts';
import { drawPlaceLabel } from '../../draw/place-label.ts';
import type { GeologyStory, GroundPlaceSpec, PeakLabelSpec } from '../../map/geology-story.ts';
import { drawPeakMarker } from '../../map/overlay.ts';
import type { LonLat } from '../../map/projection.ts';

export interface GeologyLabelOptions {
  places: readonly GroundPlaceSpec[];
  peaks: readonly PeakLabelSpec[];
  activeAt: GeologyStory['activeAt'];
  design: DesignSystem;
}

interface Box {
  x: number;
  y: number;
  width: number;
  height: number;
}

interface PeakDraw {
  peak: PeakLabelSpec;
  at: Vec2;
  weight: number;
  primary: boolean;
}

const PLACE_OFFSET = 12;
const PLATE_PRIMARY = 30;
const PLATE_SECONDARY = 24;
const PLATE_PAD_X = 20;
const PLATE_PAD_Y = 12;
const PLATE_GAP = 4;
const PLATE_LIFT = 108;
const PEAK_LIFT = 38;
const PEAK_DIM = 0.45;
const EDGE_MARGIN = 90;
const SAFE_MARGIN = 28;

function ramp(value: number): number {
  const t = Math.max(0, Math.min(1, value));
  return t * t * (3 - 2 * t);
}

function screenOf(frame: Frame, at: LonLat, camera: Camera3D): Vec2 | undefined {
  const projected = frame.screen3d(at, 0, camera);
  return projected.visible ? [projected.x, projected.y] : undefined;
}

function boxEdgeAlpha(frame: Frame, box: Box): number {
  const distance = Math.min(
    box.x,
    box.y,
    frame.width - (box.x + box.width),
    frame.height - (box.y + box.height),
  );
  const margin = distance - SAFE_MARGIN;
  return margin <= 0 ? 0 : ramp(margin / EDGE_MARGIN);
}

function clampBox(frame: Frame, box: Box): Box {
  const maxX = Math.max(SAFE_MARGIN, frame.width - SAFE_MARGIN - box.width);
  const maxY = Math.max(SAFE_MARGIN, frame.height - SAFE_MARGIN - box.height);
  return {
    ...box,
    x: Math.min(Math.max(box.x, SAFE_MARGIN), maxX),
    y: Math.min(Math.max(box.y, SAFE_MARGIN), maxY),
  };
}

function placeText(place: GroundPlaceSpec): string {
  return place.detail ? `${place.name} ${place.detail}` : place.name;
}

function placeStyle(design: DesignSystem) {
  const role = design.type.role.h3;
  return {
    fontSize: role.fontSize,
    weight: role.weight,
    fontFamily: design.type.family.korean ?? role.fontFamily,
    color: design.colour.role.ink,
  };
}

function labelPlate(design: DesignSystem) {
  return { ...design.components.label.plate, tintAlpha: 1, blur: 0 };
}

function placeLabelOptions(design: DesignSystem, alpha: number) {
  return {
    offsetGap: PLACE_OFFSET,
    alpha,
    primaryStyle: placeStyle(design),
    plate: labelPlate(design),
  };
}

function placeBox(frame: Frame, place: GroundPlaceSpec, at: Vec2, design: DesignSystem): Box {
  const style = placeStyle(design);
  const width = frame.measureText(placeText(place), style);
  const height = style.fontSize * 1.4;
  return { x: at[0] - width / 2, y: at[1] - PLACE_OFFSET - height, width, height };
}

function peakTextStyle(design: DesignSystem) {
  return placeStyle(design);
}

function peakBox(frame: Frame, peak: PeakLabelSpec, at: Vec2, design: DesignSystem): Box {
  const style = peakTextStyle(design);
  const width = frame.measureText(peak.name, style);
  const height = style.fontSize * 1.4;
  return { x: at[0] - width / 2, y: at[1] - PEAK_LIFT - height / 2, width, height };
}

function peakState(peak: PeakLabelSpec, active: string | undefined, weight: number) {
  const isActive = active !== undefined && peak.group === active && weight > 0.01;
  return {
    active: isActive,
    weight: isActive ? weight : 0,
    primary: isActive && peak.primary === true,
  };
}

function peakDetail(peak: PeakLabelSpec): string {
  const parts: string[] = [];
  if (peak.latin) {
    parts.push(peak.latin);
  }
  if (peak.metres !== undefined) {
    parts.push(`${peak.metres} m`);
  }
  return parts.length > 0 ? parts.join('  ') : (peak.detail ?? '');
}

function plateSize(frame: Frame, peak: PeakLabelSpec): { width: number; height: number } {
  const primaryStyle = { fontSize: PLATE_PRIMARY, weight: 800 };
  const secondaryStyle = { fontSize: PLATE_SECONDARY, weight: 500, letterSpacing: 1.5 };
  const width =
    Math.max(
      frame.measureText(peak.name, primaryStyle),
      frame.measureText(peakDetail(peak), secondaryStyle),
    ) +
    PLATE_PAD_X * 2;
  const height = PLATE_PRIMARY + PLATE_GAP + PLATE_SECONDARY + PLATE_PAD_Y * 2;
  return { width, height };
}

function plateOptions(alpha: number, design: DesignSystem) {
  return {
    offset: [0, 0] as Vec2,
    alpha,
    scale: 1,
    paddingX: PLATE_PAD_X,
    paddingY: PLATE_PAD_Y,
    gap: PLATE_GAP,
    primaryStyle: {
      fontSize: PLATE_PRIMARY,
      weight: 800,
      fontFamily: design.type.family.korean,
      color: design.colour.role.ink,
    },
    secondaryStyle: {
      fontSize: PLATE_SECONDARY,
      weight: 500,
      fontFamily: design.type.family.mono,
      color: design.colour.role.muted,
      letterSpacing: 1.5,
    },
    plate: labelPlate(design),
  };
}

function drawPeakPlate(frame: Frame, draw: PeakDraw, design: DesignSystem): void {
  const size = plateSize(frame, draw.peak);
  const raw: Box = {
    x: draw.at[0] - size.width / 2,
    y: draw.at[1] - PLATE_LIFT - size.height / 2,
    width: size.width,
    height: size.height,
  };
  const alpha = Math.min(1, draw.weight * 1.8) * boxEdgeAlpha(frame, raw);
  if (alpha <= 0.004) {
    return;
  }
  const box = clampBox(frame, raw);
  drawPlaceLabel(
    frame,
    [box.x + box.width / 2, box.y + box.height / 2],
    { primary: draw.peak.name, secondary: peakDetail(draw.peak) },
    plateOptions(alpha, design),
  );
}

function drawPeakText(frame: Frame, draw: PeakDraw, design: DesignSystem): void {
  const box = peakBox(frame, draw.peak, draw.at, design);
  const alpha = Math.min(1, draw.weight * 1.8) * boxEdgeAlpha(frame, box);
  if (alpha <= 0.004) {
    return;
  }
  drawPlaceLabel(
    frame,
    [draw.at[0], draw.at[1] - PEAK_LIFT],
    { primary: draw.peak.name },
    {
      ...placeLabelOptions(design, alpha),
      offset: [0, 0],
      primaryStyle: peakTextStyle(design),
    },
  );
}

function drawPeakSymbols(
  frame: Frame,
  peaks: readonly PeakLabelSpec[],
  active: string | undefined,
  weight: number,
): PeakDraw[] {
  const draws: PeakDraw[] = [];
  for (const peak of peaks) {
    const at = screenOf(frame, peak.at, frame.camera3d);
    if (!at) {
      continue;
    }
    const state = peakState(peak, active, weight);
    const radius = state.primary ? 12 : state.active ? 10 : 7;
    const alpha = state.active ? state.weight : PEAK_DIM;
    drawPeakMarker(frame, at, { alpha, radius });
    if (state.active) {
      draws.push({ peak, at, weight: state.weight, primary: state.primary });
    }
  }
  return draws;
}

function drawPlaces(
  frame: Frame,
  places: readonly GroundPlaceSpec[],
  camera: Camera3D,
  design: DesignSystem,
): void {
  for (const place of places) {
    if (place.major === false) {
      continue;
    }
    const at = screenOf(frame, place.at, camera);
    if (!at) {
      continue;
    }
    const box = placeBox(frame, place, at, design);
    const alpha = boxEdgeAlpha(frame, box);
    if (alpha <= 0.004) {
      continue;
    }
    frame.circle(at, 4, { fill: design.colour.role.muted, alpha: 0.85 * alpha });
    drawPlaceLabel(frame, at, { primary: placeText(place) }, placeLabelOptions(design, alpha));
  }
}

export function createGeologyLabels(options: GeologyLabelOptions): Draw {
  const { places, peaks, activeAt, design } = options;
  return (frame: Frame): void => {
    const state = activeAt(frame.time);
    const active = state?.target.key;
    const weight = state?.weight ?? 0;
    const draws = drawPeakSymbols(frame, peaks, active, weight);
    for (const draw of draws) {
      if (draw.primary) {
        drawPeakPlate(frame, draw, design);
      } else {
        drawPeakText(frame, draw, design);
      }
    }
    drawPlaces(frame, places, frame.camera3d, design);
  };
}
