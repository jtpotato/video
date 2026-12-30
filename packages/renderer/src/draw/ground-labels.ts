/** @layout Ground-anchored 3D labels for towns and peaks */

import type { Vec2 } from '../core/camera.ts';
import type { Frame } from '../core/frame.ts';
import { drawPeakMarker } from '../map/overlay.ts';
import type { LonLat } from '../map/projection.ts';
import { drawPlaceLabel } from './place-label.ts';

/** One ground-anchored label in a 3D scene. */
export interface GroundLabel {
  /** Location `[lon, lat]` in degrees. */
  at: LonLat;
  /** Primary name shown on the map. */
  name: string;
  /** Secondary text (transliteration, elevation, …). */
  detail?: string;
  /** `'place'` draws a dot and inline name; `'peak'` draws a summit marker and name. */
  kind?: 'place' | 'peak';
  /** Highlight group key; matches the active group to stay at full opacity. */
  group?: string;
  /** Draw the large plate card while the label's group is active. */
  primary?: boolean;
  /** Show a minor label outside the overview and outside its highlight group (default true). */
  major?: boolean;
  /** Label offset in target-plane pixels, scaled with camera distance. */
  offset?: Vec2;
}

/** Options for `drawGroundLabels()` / `f.groundLabels()`. */
export interface GroundLabelsOptions {
  /** Currently emphasized highlight group key. */
  active?: string;
  /** Fade weight 0..1 of the active group (default 1). */
  weight?: number;
  /** Alpha of peak labels outside the active group (default 0.42). */
  dim?: number;
  /** Base font size in pixels at the target plane (default 26). */
  fontSize?: number;
  /** Inline label color (default `theme.muted` for places, `theme.foreground` for peaks). */
  color?: string;
  /** Inline label outline color (default `theme.background`). */
  outline?: string;
}

interface Anchor {
  at: Vec2;
  scale: number;
}

interface LabelState {
  active: boolean;
  alpha: number;
  primary: boolean;
}

function anchorFor(frame: Frame, location: LonLat): Anchor | undefined {
  const projected = frame.screen3d(location, 0);
  const scale = frame.scale3d(location, 0);
  if (!projected.visible || !(scale > 0)) {
    return undefined;
  }
  return { at: [projected.x, projected.y], scale };
}

function labelState(label: GroundLabel, options: GroundLabelsOptions): LabelState {
  if (label.kind !== 'peak') {
    return { active: false, alpha: 1, primary: false };
  }
  const weight = options.weight ?? 1;
  const active = options.active !== undefined && label.group === options.active && weight > 0.01;
  if (!active) {
    return { active: false, alpha: options.dim ?? 0.42, primary: false };
  }
  return { active: true, alpha: weight, primary: label.primary === true };
}

interface LabelBox {
  x: number;
  y: number;
  width: number;
  height: number;
}

const LABEL_GAP = 6;

function overlaps(a: LabelBox, b: LabelBox): boolean {
  return (
    a.x < b.x + b.width + LABEL_GAP &&
    a.x + a.width + LABEL_GAP > b.x &&
    a.y < b.y + b.height + LABEL_GAP &&
    a.y + a.height + LABEL_GAP > b.y
  );
}

function insideSafe(frame: Frame, box: LabelBox): boolean {
  const { safe } = frame;
  return (
    box.x >= safe.left &&
    box.y >= safe.top &&
    box.x + box.width <= frame.width - safe.right &&
    box.y + box.height <= frame.height - safe.bottom
  );
}

function textBox(centre: Vec2, width: number, height: number): LabelBox {
  return { x: centre[0] - width / 2, y: centre[1] - height / 2, width, height };
}

function clampBox(frame: Frame, box: LabelBox): LabelBox {
  const { safe } = frame;
  const x = Math.min(
    Math.max(box.x, safe.left),
    Math.max(safe.left, frame.width - safe.right - box.width),
  );
  const y = Math.min(
    Math.max(box.y, safe.top),
    Math.max(safe.top, frame.height - safe.bottom - box.height),
  );
  return { ...box, x, y };
}

function placeText(label: GroundLabel): string {
  return label.detail ? `${label.name} ${label.detail}` : label.name;
}

function placeStyle(frame: Frame, options: GroundLabelsOptions, scale: number) {
  return {
    fontSize: (options.fontSize ?? 26) * scale,
    weight: 500,
    color: options.color ?? frame.theme.muted,
    strokeColor: options.outline ?? frame.theme.background,
    strokeWidth: 6 * scale,
    align: 'center' as const,
    baseline: 'bottom' as const,
  };
}

interface Candidate {
  label: GroundLabel;
  anchor: Anchor;
  state: LabelState;
  priority: number;
  index: number;
}

function candidatePriority(label: GroundLabel, state: LabelState): number {
  if (state.active) {
    return state.primary ? 5 : 4;
  }
  if (state.primary) {
    return 3;
  }
  return label.kind === 'peak' ? 2 : 1;
}

function visibleInOverview(label: GroundLabel): boolean {
  if (label.kind === 'peak') {
    return label.primary === true;
  }
  return label.major !== false;
}

function boxForPlace(
  frame: Frame,
  label: GroundLabel,
  anchor: Anchor,
  options: GroundLabelsOptions,
): LabelBox {
  const style = placeStyle(frame, options, anchor.scale);
  const width = frame.measureText(placeText(label), style);
  return textBox([anchor.at[0], anchor.at[1] - 12 * anchor.scale], width, style.fontSize * 1.2);
}

function drawPlace(
  frame: Frame,
  label: GroundLabel,
  anchor: Anchor,
  options: GroundLabelsOptions,
): void {
  const { at, scale } = anchor;
  frame.circle(at, 4 * scale, { fill: frame.theme.muted, alpha: 0.85 });
  frame.text(placeText(label), at[0], at[1] - 12 * scale, placeStyle(frame, options, scale));
}

function primaryPlateLayout(label: GroundLabel, anchor: Anchor) {
  const { scale } = anchor;
  const [ox, oy] = label.offset ?? [0, -132];
  const centre: Vec2 = [anchor.at[0] + ox * scale, anchor.at[1] + oy * scale];
  return { centre, primary: 40 * scale, secondary: 22 * scale, padX: 26 * scale, padY: 16 * scale };
}

function boxForPrimaryPeak(frame: Frame, label: GroundLabel, anchor: Anchor): LabelBox {
  const layout = primaryPlateLayout(label, anchor);
  const width =
    Math.max(
      frame.measureText(label.name, { fontSize: layout.primary, weight: 800 }),
      frame.measureText(label.detail ?? '', {
        fontSize: layout.secondary,
        weight: 500,
        letterSpacing: 2.6 * anchor.scale,
      }),
    ) +
    layout.padX * 2;
  const height = layout.primary + layout.secondary + 6 * anchor.scale + layout.padY * 2;
  return textBox(layout.centre, width, height);
}

function drawPrimaryPeak(draw: PeakDraw, box: LabelBox): LabelBox | undefined {
  const { frame, label, anchor, state } = draw;
  const layout = primaryPlateLayout(label, anchor);
  const { scale } = anchor;
  const centre: Vec2 = [box.x + box.width / 2, box.y + box.height / 2];
  return drawPlaceLabel(
    frame,
    centre,
    { primary: label.name, secondary: label.detail ?? '' },
    {
      offset: [0, 0],
      alpha: state.alpha,
      paddingX: layout.padX,
      paddingY: layout.padY,
      gap: 6 * scale,
      primaryStyle: { fontSize: layout.primary },
      secondaryStyle: { fontSize: layout.secondary, letterSpacing: 2.6 * scale },
      plate: { radius: 16 * scale, shadowBlur: 16 * scale, shadowOffsetY: 5 * scale },
      recordLabel: false,
    },
  );
}

function peakTextStyle(frame: Frame, options: GroundLabelsOptions, scale: number) {
  return {
    fontSize: 28 * scale,
    weight: 700,
    color: options.color ?? frame.theme.foreground,
    strokeColor: options.outline ?? frame.theme.background,
    strokeWidth: 6 * scale,
    align: 'center' as const,
  };
}

function peakTextOffset(label: GroundLabel, anchor: Anchor): Vec2 {
  const [ox, oy] = label.offset ?? [0, -44];
  return [anchor.at[0] + ox * anchor.scale, anchor.at[1] + oy * anchor.scale];
}

function boxForPeakText(
  frame: Frame,
  label: GroundLabel,
  anchor: Anchor,
  options: GroundLabelsOptions,
): LabelBox {
  const style = peakTextStyle(frame, options, anchor.scale);
  const width = frame.measureText(label.name, style);
  const [x, y] = peakTextOffset(label, anchor);
  return textBox([x, y], width, style.fontSize * 1.15);
}

interface PeakDraw {
  frame: Frame;
  label: GroundLabel;
  anchor: Anchor;
  state: LabelState;
  options: GroundLabelsOptions;
}

function peakRadius(state: LabelState, anchor: Anchor): number {
  const base = state.primary ? 13 : state.active ? 10 : 8;
  return base * anchor.scale;
}

function drawPeakSymbol({ frame, anchor, state }: PeakDraw): void {
  drawPeakMarker(frame, anchor.at, { alpha: state.alpha, radius: peakRadius(state, anchor) });
}

function drawPeak(draw: PeakDraw, box: LabelBox): LabelBox | undefined {
  const { frame, label, anchor, state, options } = draw;
  drawPeakSymbol(draw);
  if (state.primary) {
    return drawPrimaryPeak(draw, box);
  }
  const [x, y] = peakTextOffset(label, anchor);
  frame.text(label.name, x, y, {
    ...peakTextStyle(frame, options, anchor.scale),
    alpha: state.alpha,
  });
  return box;
}

function labelBox(frame: Frame, candidate: Candidate, options: GroundLabelsOptions): LabelBox {
  const { label, anchor, state } = candidate;
  if (label.kind === 'peak') {
    return state.primary
      ? boxForPrimaryPeak(frame, label, anchor)
      : boxForPeakText(frame, label, anchor, options);
  }
  return boxForPlace(frame, label, anchor, options);
}

function shouldShow(candidate: Candidate, overview: boolean): boolean {
  if (candidate.state.active || candidate.state.primary) {
    return true;
  }
  if (overview) {
    return visibleInOverview(candidate.label);
  }
  return candidate.label.kind !== 'peak' && candidate.label.major !== false;
}

function groundLabelText(label: GroundLabel, state: LabelState): string {
  if (label.kind !== 'peak') {
    return placeText(label);
  }
  if (state.primary && label.detail) {
    return `${label.name} / ${label.detail}`;
  }
  return label.name;
}

function noteGroundLabel(frame: Frame, label: GroundLabel, state: LabelState, box: LabelBox): void {
  if (state.alpha <= 0) {
    return;
  }
  frame.noteLabel({ text: groundLabelText(label, state), kind: 'ground', rect: { ...box } });
}

function drawPeakCandidate({
  frame,
  candidate,
  options,
  box,
  fits,
  placed,
}: {
  frame: Frame;
  candidate: Candidate;
  options: GroundLabelsOptions;
  box: LabelBox;
  fits: boolean;
  placed: LabelBox[];
}): void {
  const { label, anchor, state } = candidate;
  if (!state.primary && !fits) {
    drawPeakSymbol({ frame, label, anchor, state, options });
    return;
  }
  const drawn = drawPeak({ frame, label, anchor, state, options }, box);
  if (drawn) {
    noteGroundLabel(frame, label, state, drawn);
  }
  if (fits) {
    placed.push(drawn ?? box);
  }
}

function drawCandidate(
  frame: Frame,
  candidate: Candidate,
  options: GroundLabelsOptions,
  placed: LabelBox[],
): void {
  const { label, anchor, state } = candidate;
  const raw = labelBox(frame, candidate, options);
  const box = label.kind === 'peak' && state.primary ? clampBox(frame, raw) : raw;
  const fits = insideSafe(frame, box) && placed.every((other) => !overlaps(other, box));
  if (label.kind === 'peak') {
    drawPeakCandidate({ frame, candidate, options, box, fits, placed });
    return;
  }
  frame.circle(anchor.at, 4 * anchor.scale, { fill: frame.theme.muted, alpha: 0.85 });
  if (!fits) {
    return;
  }
  drawPlace(frame, label, anchor, options);
  noteGroundLabel(frame, label, state, box);
  placed.push(box);
}

function collectCandidates(
  frame: Frame,
  labels: readonly GroundLabel[],
  options: GroundLabelsOptions,
): Candidate[] {
  const overview = options.active === undefined || (options.weight ?? 1) <= 0.05;
  const candidates: Candidate[] = [];
  labels.forEach((label, index) => {
    const anchor = anchorFor(frame, label.at);
    if (!anchor) {
      return;
    }
    const state = labelState(label, options);
    const candidate: Candidate = {
      label,
      anchor,
      state,
      priority: candidatePriority(label, state),
      index,
    };
    if (shouldShow(candidate, overview)) {
      candidates.push(candidate);
    } else if (label.kind === 'peak') {
      drawPeakSymbol({ frame, label, anchor, state, options });
    }
  });
  return candidates.sort((a, b) => b.priority - a.priority || a.index - b.index);
}

/**
 * Draw ground-anchored labels in a 3D scene: each label projects its lon/lat location
 * through the camera, scales with depth, and skips anchors that are off-camera.
 * Peak labels belonging to the `active` highlight group stay emphasized while the
 * others dim; place labels always draw at full opacity.
 *
 * @param frame Current frame.
 * @param labels Ground labels to draw.
 * @param options Active group, dim, color, and font options.
 *
 * @example
 * f.groundLabels([
 *   { at: [126.978, 37.566], name: '서울', detail: 'Seoul' },
 *   { at: [126.988, 37.658], name: '북한산', detail: 'Bukhansan · 836 m', kind: 'peak', group: 'bukhansan', primary: true },
 * ]);
 */
export function drawGroundLabels(
  frame: Frame,
  labels: readonly GroundLabel[],
  options: GroundLabelsOptions = {},
): void {
  const placed: LabelBox[] = [];
  for (const candidate of collectCandidates(frame, labels, options)) {
    drawCandidate(frame, candidate, options, placed);
  }
}
