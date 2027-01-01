/** @layout Screen-space geology labels: place names, peak markers, and highlighted peak plates */

import {
  type Camera3D,
  type Draw,
  drawPeakMarker,
  drawPlaceLabel,
  type Frame,
  type GroundPlaceSpec,
  type LonLat,
  type PeakLabelSpec,
  type Vec2,
} from '@video/renderer';

import { design } from './design.ts';
import type { GeologyBlend } from './geology-layer.ts';

export interface GeologyLabelOptions {
  places: readonly GroundPlaceSpec[];
  peaks: readonly PeakLabelSpec[];
  blends: (time: number) => readonly GeologyBlend[];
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

const PLACE_SIZE = 26;
const PEAK_SIZE = 26;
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

function placeStyle() {
  return {
    fontSize: PLACE_SIZE,
    weight: 500,
    fontFamily: design.type.family.korean,
    color: design.colour.role.ink,
    strokeColor: design.colour.role.canvas,
    strokeWidth: 5,
    align: 'center' as const,
    baseline: 'bottom' as const,
  };
}

function placeBox(frame: Frame, place: GroundPlaceSpec, at: Vec2): Box {
  const width = frame.measureText(placeText(place), placeStyle());
  const height = PLACE_SIZE * 1.15;
  return { x: at[0] - width / 2, y: at[1] - 12 - height, width, height };
}

function peakTextStyle() {
  return {
    fontSize: PEAK_SIZE,
    weight: 700,
    fontFamily: design.type.family.korean,
    color: design.colour.role.ink,
    strokeColor: design.colour.role.canvas,
    strokeWidth: 5,
    align: 'center' as const,
  };
}

function peakBox(frame: Frame, peak: PeakLabelSpec, at: Vec2): Box {
  const width = frame.measureText(peak.name, peakTextStyle());
  const height = PEAK_SIZE * 1.15;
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
  return parts.length > 0 ? parts.join(' · ') : (peak.detail ?? '');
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

function plateOptions(alpha: number) {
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
    plate: design.components.plate,
  };
}

function drawPeakPlate(frame: Frame, draw: PeakDraw): void {
  const size = plateSize(frame, draw.peak);
  const raw: Box = {
    x: draw.at[0] - size.width / 2,
    y: draw.at[1] - PLATE_LIFT - size.height / 2,
    width: size.width,
    height: size.height,
  };
  const alpha = draw.weight * boxEdgeAlpha(frame, raw);
  if (alpha <= 0.004) {
    return;
  }
  const box = clampBox(frame, raw);
  drawPlaceLabel(
    frame,
    [box.x + box.width / 2, box.y + box.height / 2],
    { primary: draw.peak.name, secondary: peakDetail(draw.peak) },
    plateOptions(alpha),
  );
}

function drawPeakText(frame: Frame, draw: PeakDraw): void {
  const box = peakBox(frame, draw.peak, draw.at);
  const alpha = draw.weight * boxEdgeAlpha(frame, box);
  if (alpha <= 0.004) {
    return;
  }
  frame.components.textLabel({
    text: draw.peak.name,
    at: [draw.at[0], draw.at[1] - PEAK_LIFT],
    style: peakTextStyle(),
    alpha,
  })(frame);
}

function drawPeakSymbols(
  frame: Frame,
  peaks: readonly PeakLabelSpec[],
  blend: GeologyBlend,
): PeakDraw[] {
  const active = blend.view.target;
  const labelAlpha = blend.labelAlpha;
  const draws: PeakDraw[] = [];
  for (const peak of peaks) {
    const at = screenOf(frame, peak.at, blend.view.camera);
    if (!at) {
      continue;
    }
    const state = peakState(peak, active, labelAlpha);
    const radius = state.primary ? 12 : state.active ? 10 : 7;
    const alpha = state.active ? state.weight : PEAK_DIM * labelAlpha;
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
  labelAlpha: number,
): void {
  for (const place of places) {
    if (place.major === false) {
      continue;
    }
    const at = screenOf(frame, place.at, camera);
    if (!at) {
      continue;
    }
    const box = placeBox(frame, place, at);
    const alpha = labelAlpha * boxEdgeAlpha(frame, box);
    if (alpha <= 0.004) {
      continue;
    }
    frame.circle(at, 4, { fill: design.colour.role.muted, alpha: 0.85 * alpha });
    frame.components.textLabel({
      text: placeText(place),
      at: [at[0], at[1] - 12],
      style: placeStyle(),
      alpha,
    })(frame);
  }
}

export function createGeologyLabels(options: GeologyLabelOptions): Draw {
  const { places, peaks, blends } = options;
  return (frame: Frame): void => {
    for (const blend of blends(frame.time)) {
      if (blend.labelAlpha <= 0.004) {
        continue;
      }
      const draws = drawPeakSymbols(frame, peaks, blend);
      for (const draw of draws) {
        if (draw.primary) {
          drawPeakPlate(frame, draw);
        } else {
          drawPeakText(frame, draw);
        }
      }
      drawPlaces(frame, places, blend.view.camera, blend.labelAlpha);
    }
  };
}
