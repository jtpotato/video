/** @layout Ground-anchored 3D labels for towns and peaks */

import type { Vec2 } from '../core/camera.ts';
import type { Frame } from '../core/frame.ts';
import { drawPeakMarker } from '../map/overlay.ts';
import type { LonLat } from '../map/projection.ts';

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
  /** Base font size in pixels at the target plane (default 21). */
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

function drawPlace(
  frame: Frame,
  label: GroundLabel,
  anchor: Anchor,
  options: GroundLabelsOptions,
): void {
  const { at, scale } = anchor;
  const fontSize = (options.fontSize ?? 21) * scale;
  frame.circle(at, 4 * scale, { fill: frame.theme.muted, alpha: 0.85 });
  frame.text(
    label.detail ? `${label.name} ${label.detail}` : label.name,
    at[0],
    at[1] - 12 * scale,
    {
      fontSize,
      weight: 500,
      color: options.color ?? frame.theme.muted,
      strokeColor: options.outline ?? frame.theme.background,
      strokeWidth: 6 * scale,
      align: 'center',
      baseline: 'bottom',
    },
  );
}

function drawPrimaryPeak(
  frame: Frame,
  label: GroundLabel,
  anchor: Anchor,
  state: LabelState,
): void {
  const { at, scale } = anchor;
  const [ox, oy] = label.offset ?? [0, -132];
  frame.placeLabel(
    at,
    { primary: label.name, secondary: label.detail ?? '' },
    {
      offset: [ox * scale, oy * scale],
      alpha: state.alpha,
      paddingX: 28 * scale,
      paddingY: 18 * scale,
      gap: 8 * scale,
      primaryStyle: { fontSize: 46 * scale },
      secondaryStyle: { fontSize: 24 * scale, letterSpacing: 2.6 * scale },
      plate: { radius: 16 * scale, shadowBlur: 16 * scale, shadowOffsetY: 5 * scale },
    },
  );
}

interface PeakStyle {
  state: LabelState;
  options: GroundLabelsOptions;
}

function drawPeakLabel(frame: Frame, label: GroundLabel, anchor: Anchor, style: PeakStyle): void {
  const { at, scale } = anchor;
  const { state, options } = style;
  if (state.primary) {
    drawPrimaryPeak(frame, label, anchor, state);
    return;
  }
  const [ox, oy] = label.offset ?? [0, -44];
  frame.text(label.name, at[0] + ox * scale, at[1] + oy * scale, {
    fontSize: 26 * scale,
    weight: 700,
    color: options.color ?? frame.theme.foreground,
    strokeColor: options.outline ?? frame.theme.background,
    strokeWidth: 6 * scale,
    align: 'center',
    alpha: state.alpha,
  });
}

function drawPeak(
  frame: Frame,
  label: GroundLabel,
  anchor: Anchor,
  options: GroundLabelsOptions,
): void {
  const state = labelState(label, options);
  const radius = (state.primary ? 13 : state.active ? 10 : 8) * anchor.scale;
  drawPeakMarker(frame, anchor.at, { alpha: state.alpha, radius });
  drawPeakLabel(frame, label, anchor, { state, options });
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
  for (const label of labels) {
    const anchor = anchorFor(frame, label.at);
    if (!anchor) {
      continue;
    }
    if (label.kind === 'peak') {
      drawPeak(frame, label, anchor, options);
    } else {
      drawPlace(frame, label, anchor, options);
    }
  }
}
