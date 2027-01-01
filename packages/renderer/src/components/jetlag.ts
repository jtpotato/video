/** @layout Jet Lag map graphics: avatar pin, hex badge, icon row, radius ring and shop strip */

import { clamp01 } from '../core/animation.ts';
import type { Camera, Vec2 } from '../core/camera.ts';
import type { Frame } from '../core/frame.ts';
import { type ColourToken, resolveColour, resolveSpace } from '../design/tokens.ts';
import type {
  DesignAvatarPin,
  DesignHexBadge,
  DesignIconRow,
  DesignRadiusRing,
  DesignShopStrip,
  DesignSystem,
} from '../design/types.ts';
import type { LonLat } from '../map/projection.ts';
import type { LayoutFootprint } from '../scene/ledger.ts';
import { concentricRadius } from './radius.ts';
import type { Component } from './types.ts';

export interface ShopColumn {
  readonly heading: string;
  readonly colour: ColourToken;
  readonly rows: readonly {
    readonly icon: string;
    readonly label: string;
    readonly cost: string;
  }[];
}

interface GlyphCtx {
  readonly cx: number;
  readonly cy: number;
  readonly s: number;
  readonly colour: string;
}

type GlyphDraw = (frame: Frame, g: GlyphCtx) => void;

function glyphTrain(frame: Frame, g: GlyphCtx): void {
  const { cx, cy, s, colour } = g;
  const w = s * 0.62;
  const h = s * 0.72;
  frame.roundedRect([cx - w / 2, cy - h / 2, w, h], s * 0.14, {
    stroke: colour,
    lineWidth: s * 0.09,
  });
  frame.rect([cx - w * 0.3, cy - h * 0.2, w * 0.6, h * 0.26], { fill: colour });
  frame.line([cx - w * 0.42, cy + h * 0.52], [cx - w * 0.62, cy + h * 0.78], {
    stroke: colour,
    lineWidth: s * 0.09,
  });
  frame.line([cx + w * 0.42, cy + h * 0.52], [cx + w * 0.62, cy + h * 0.78], {
    stroke: colour,
    lineWidth: s * 0.09,
  });
}

function glyphBus(frame: Frame, g: GlyphCtx): void {
  const { cx, cy, s, colour } = g;
  const w = s * 0.64;
  const h = s * 0.62;
  frame.roundedRect([cx - w / 2, cy - h / 2, w, h], s * 0.12, {
    stroke: colour,
    lineWidth: s * 0.09,
  });
  frame.rect([cx - w * 0.32, cy - h * 0.28, w * 0.64, h * 0.3], { fill: colour });
  frame.circle([cx - w * 0.28, cy + h * 0.42], s * 0.08, { fill: colour });
  frame.circle([cx + w * 0.28, cy + h * 0.42], s * 0.08, { fill: colour });
}

function glyphTram(frame: Frame, g: GlyphCtx): void {
  const { cx, cy, s, colour } = g;
  glyphTrain(frame, { cx, cy: cy + s * 0.06, s: s * 0.92, colour });
  frame.line([cx - s * 0.2, cy - s * 0.5], [cx, cy - s * 0.26], {
    stroke: colour,
    lineWidth: s * 0.08,
  });
  frame.line([cx + s * 0.2, cy - s * 0.5], [cx, cy - s * 0.26], {
    stroke: colour,
    lineWidth: s * 0.08,
  });
}

function glyphPlane(frame: Frame, g: GlyphCtx): void {
  const { cx, cy, s, colour } = g;
  frame.polygon(
    [
      [
        [cx, cy - s * 0.46],
        [cx + s * 0.12, cy - s * 0.12],
        [cx + s * 0.48, cy + s * 0.08],
        [cx + s * 0.48, cy + s * 0.22],
        [cx + s * 0.12, cy + s * 0.12],
        [cx + s * 0.1, cy + s * 0.36],
        [cx + s * 0.24, cy + s * 0.46],
        [cx + s * 0.24, cy + s * 0.54],
        [cx, cy + s * 0.46],
        [cx - s * 0.24, cy + s * 0.54],
        [cx - s * 0.24, cy + s * 0.46],
        [cx - s * 0.1, cy + s * 0.36],
        [cx - s * 0.12, cy + s * 0.12],
        [cx - s * 0.48, cy + s * 0.22],
        [cx - s * 0.48, cy + s * 0.08],
        [cx - s * 0.12, cy - s * 0.12],
      ],
    ],
    { fill: colour },
  );
}

function glyphFerry(frame: Frame, g: GlyphCtx): void {
  const { cx, cy, s, colour } = g;
  frame.polygon(
    [
      [
        [cx - s * 0.46, cy + s * 0.06],
        [cx + s * 0.46, cy + s * 0.06],
        [cx + s * 0.32, cy + s * 0.38],
        [cx - s * 0.32, cy + s * 0.38],
      ],
    ],
    { fill: colour },
  );
  frame.rect([cx - s * 0.24, cy - s * 0.22, s * 0.48, s * 0.24], {
    stroke: colour,
    lineWidth: s * 0.08,
  });
  frame.line([cx - s * 0.12, cy - s * 0.22], [cx - s * 0.12, cy - s * 0.42], {
    stroke: colour,
    lineWidth: s * 0.08,
  });
}

function glyphBike(frame: Frame, g: GlyphCtx): void {
  const { cx, cy, s, colour } = g;
  const r = s * 0.2;
  frame.circle([cx - s * 0.3, cy + s * 0.16], r, { stroke: colour, lineWidth: s * 0.08 });
  frame.circle([cx + s * 0.3, cy + s * 0.16], r, { stroke: colour, lineWidth: s * 0.08 });
  frame.line([cx - s * 0.3, cy + s * 0.16], [cx - s * 0.04, cy - s * 0.16], {
    stroke: colour,
    lineWidth: s * 0.08,
  });
  frame.line([cx - s * 0.04, cy - s * 0.16], [cx + s * 0.2, cy + s * 0.16], {
    stroke: colour,
    lineWidth: s * 0.08,
  });
  frame.line([cx + s * 0.3, cy + s * 0.16], [cx + s * 0.16, cy - s * 0.22], {
    stroke: colour,
    lineWidth: s * 0.08,
  });
}

function glyphStar(frame: Frame, g: GlyphCtx): void {
  const { cx, cy, s, colour } = g;
  const points: Vec2[] = [];
  for (let i = 0; i < 10; i++) {
    const r = i % 2 === 0 ? s * 0.46 : s * 0.2;
    const angle = -Math.PI / 2 + (i * Math.PI) / 5;
    points.push([cx + Math.cos(angle) * r, cy + Math.sin(angle) * r]);
  }
  frame.polygon([points], { fill: colour });
}

function glyphBolt(frame: Frame, g: GlyphCtx): void {
  const { cx, cy, s, colour } = g;
  frame.polygon(
    [
      [
        [cx + s * 0.08, cy - s * 0.46],
        [cx - s * 0.32, cy + s * 0.06],
        [cx - s * 0.02, cy + s * 0.06],
        [cx - s * 0.12, cy + s * 0.46],
        [cx + s * 0.32, cy - s * 0.08],
        [cx + s * 0.02, cy - s * 0.08],
      ],
    ],
    { fill: colour },
  );
}

function glyphCoin(frame: Frame, g: GlyphCtx): void {
  const { cx, cy, s, colour } = g;
  frame.circle([cx, cy], s * 0.42, { fill: colour });
  frame.circle([cx, cy], s * 0.28, { stroke: colour, lineWidth: s * 0.06, alpha: 0.5 });
}

const GLYPHS: Readonly<Record<string, GlyphDraw>> = {
  train: glyphTrain,
  bus: glyphBus,
  tram: glyphTram,
  plane: glyphPlane,
  ferry: glyphFerry,
  bike: glyphBike,
  star: glyphStar,
  bolt: glyphBolt,
  coin: glyphCoin,
};

function drawGlyph(frame: Frame, kind: string, g: GlyphCtx): void {
  (GLYPHS[kind] ?? glyphStar)(frame, g);
}

export interface AvatarPinProps {
  readonly at: LonLat;
  readonly colour: ColourToken;
  readonly initials: string;
  readonly ribbon: string;
  readonly progress?: number;
  readonly camera?: Camera;
  readonly scale?: number;
}

export interface HexBadgeProps {
  readonly at: LonLat;
  readonly colour: ColourToken;
  readonly label?: string;
  readonly progress?: number;
  readonly camera?: Camera;
  readonly scale?: number;
}

export interface IconRowProps {
  readonly at: Vec2;
  readonly icons: readonly string[];
  readonly colour?: ColourToken;
  readonly progress?: number;
  readonly active?: number;
  readonly scale?: number;
}

export interface RadiusRingProps {
  readonly at: LonLat;
  readonly colour: ColourToken;
  readonly sectors: readonly {
    readonly colour: ColourToken;
    readonly from: number;
    readonly to: number;
  }[];
  readonly icons?: readonly string[];
  readonly progress?: number;
  readonly camera?: Camera;
  readonly scale?: number;
}

export interface ShopStripProps {
  readonly title: string;
  readonly columns: readonly ShopColumn[];
  readonly progress?: number;
  readonly scale?: number;
}

function avatarTokens(design: DesignSystem): DesignAvatarPin {
  return (
    design.components.avatarPin ?? {
      radius: resolveSpace(design, 'space.8'),
      ringWidth: resolveSpace(design, 'space.1'),
      ribbonFontSize: design.type.role.eyebrow.fontSize,
      ribbonWeight: 700,
      ribbonPaddingX: resolveSpace(design, 'space.3'),
      ribbonHeight: resolveSpace(design, 'space.8'),
      ribbonGap: resolveSpace(design, 'space.1'),
      ribbonRadius: resolveSpace(design, 'space.2'),
      initialsFontSize: design.type.role.body.fontSize,
      initialsWeight: 800,
      fontFamily: design.type.family.text,
    }
  );
}

function hexTokens(design: DesignSystem): DesignHexBadge {
  return (
    design.components.hexBadge ?? {
      radius: resolveSpace(design, 'space.8'),
      borderWidth: resolveSpace(design, 'space.1'),
      innerRatio: 0.72,
      labelFontSize: design.type.role.eyebrow.fontSize,
      labelWeight: 700,
      labelPaddingX: resolveSpace(design, 'space.3'),
      labelHeight: resolveSpace(design, 'space.8'),
      labelGap: resolveSpace(design, 'space.2'),
      labelRadius: resolveSpace(design, 'space.2'),
      fontFamily: design.type.family.text,
    }
  );
}

function iconTokens(design: DesignSystem): DesignIconRow {
  return (
    design.components.iconRow ?? {
      size: resolveSpace(design, 'space.12'),
      gap: resolveSpace(design, 'space.2'),
      radius: resolveSpace(design, 'space.3'),
      borderWidth: resolveSpace(design, 'space.1'),
      glyphRatio: 0.56,
    }
  );
}

function ringTokens(design: DesignSystem): DesignRadiusRing {
  return (
    design.components.radiusRing ?? {
      radius: resolveSpace(design, 'space.12'),
      ringWidth: resolveSpace(design, 'space.2'),
      ringAlpha: 0.85,
      sectorAlpha: 0.32,
      iconScale: 1,
    }
  );
}

function shopTokens(design: DesignSystem): DesignShopStrip {
  return (
    design.components.shopStrip ?? {
      margin: resolveSpace(design, 'space.12'),
      padding: resolveSpace(design, 'space.6'),
      radius: resolveSpace(design, 'space.4'),
      titleFontSize: design.type.role.h3.fontSize,
      titleWeight: 800,
      titlePaddingX: resolveSpace(design, 'space.6'),
      titleHeight: resolveSpace(design, 'space.12'),
      titleRadius: resolveSpace(design, 'space.6'),
      headerFontSize: design.type.role.eyebrow.fontSize,
      headerWeight: 800,
      headerHeight: resolveSpace(design, 'space.8'),
      headerRadius: resolveSpace(design, 'space.3'),
      rowHeight: resolveSpace(design, 'space.8'),
      rowGap: resolveSpace(design, 'space.1'),
      columnGap: resolveSpace(design, 'space.4'),
      costFontSize: design.type.role.caption.fontSize,
      costWeight: 800,
      costPaddingX: resolveSpace(design, 'space.2'),
      costHeight: resolveSpace(design, 'space.8'),
      costRadius: resolveSpace(design, 'space.4'),
      bodyFontSize: design.type.role.caption.fontSize,
      bodyWeight: 600,
      iconSize: resolveSpace(design, 'space.8'),
      iconRadius: resolveSpace(design, 'space.2'),
      darkAlpha: 0.92,
      fontFamily: design.type.family.text,
    }
  );
}

function enterPose(design: DesignSystem, progress: number) {
  const p = clamp01(progress);
  return {
    alpha: clamp01(p * 3),
    scale: 0.65 + 0.35 * design.motion.ease.enter(p),
  };
}

function popPose(design: DesignSystem, progress: number) {
  const p = clamp01(progress);
  const settle = 1 + Math.sin(p * Math.PI * 2) * 0.06 * (1 - p);
  return { alpha: clamp01(p * 4), scale: design.motion.ease.enter(p) * settle };
}

interface AvatarDraw {
  readonly tokens: DesignAvatarPin;
  readonly props: AvatarPinProps;
  readonly colour: string;
  readonly factor: number;
}

function drawRibbon(
  frame: Frame,
  design: DesignSystem,
  ctx: { tokens: DesignAvatarPin; text: string; colour: string; factor: number; top: number },
): void {
  const { tokens, text, colour, factor, top } = ctx;
  const style = {
    fontSize: tokens.ribbonFontSize * factor,
    weight: tokens.ribbonWeight,
    fontFamily: tokens.fontFamily,
    color: resolveColour(design, 'onLine'),
  };
  const width = frame.measureText(text, style) + tokens.ribbonPaddingX * factor * 2;
  const height = tokens.ribbonHeight * factor;
  frame.roundedRect([-width / 2, top, width, height], tokens.ribbonRadius * factor, {
    fill: colour,
  });
  frame.text(text, 0, top + height / 2, { ...style, align: 'center', baseline: 'middle' });
}

function drawAvatarPortrait(
  frame: Frame,
  design: DesignSystem,
  ctx: { colour: string; radius: number },
): void {
  const { colour, radius } = ctx;
  frame.withClip({ circle: { center: [0, 0], radius } }, () => {
    frame.circle([0, 0], radius, { fill: resolveColour(design, 'plate') });
    frame.circle([0, radius * 0.62], radius * 0.54, { fill: colour, alpha: 0.5 });
    frame.circle([0, -radius * 0.12], radius * 0.3, { fill: colour, alpha: 0.62 });
  });
}

function drawAvatarBody(frame: Frame, design: DesignSystem, ctx: AvatarDraw): void {
  const { tokens, props, colour, factor } = ctx;
  const r = tokens.radius * factor;
  const ring = tokens.ringWidth * factor;
  frame.polygon(
    [
      [
        [-r * 0.34, r * 0.5],
        [r * 0.34, r * 0.5],
        [0, r * 2.0],
      ],
    ],
    { fill: colour },
  );
  frame.circle([0, 0], r, { fill: colour });
  drawAvatarPortrait(frame, design, { colour, radius: r - ring });
  const ribbonTop = r * 0.56;
  drawRibbon(frame, design, { tokens, text: props.ribbon, colour, factor, top: ribbonTop });
}

export const avatarPin: Component<AvatarPinProps> = ({ frame, design }, props) => {
  let footprint: LayoutFootprint | undefined;
  frame.screenSpace(() => {
    const tokens = avatarTokens(design);
    const factor = props.scale ?? 1;
    const [x, y] = frame.screen(props.at, props.camera);
    const pose = popPose(design, props.progress ?? 1);
    frame.withAlpha(pose.alpha, () => {
      frame.withTransform({ translate: [x, y], scale: pose.scale, origin: [x, y] }, () => {
        drawAvatarBody(frame, design, {
          tokens,
          props,
          colour: resolveColour(design, props.colour),
          factor,
        });
      });
    });
    const extent = tokens.radius * factor;
    const bottom = Math.max(extent * 2.0, extent * 0.56 + tokens.ribbonHeight * factor);
    footprint = {
      x: x - extent,
      y: y - extent,
      width: extent * 2,
      height: extent + bottom,
      role: 'marker',
      anchor: [x, y],
    };
  });
  return footprint;
};

function hexPoints(cx: number, cy: number, r: number): Vec2[] {
  const points: Vec2[] = [];
  for (let i = 0; i < 6; i++) {
    const angle = -Math.PI / 2 + (i * Math.PI) / 3;
    points.push([cx + Math.cos(angle) * r, cy + Math.sin(angle) * r]);
  }
  return points;
}

function drawHexLabel(
  frame: Frame,
  design: DesignSystem,
  ctx: { tokens: DesignHexBadge; label: string; colour: string; factor: number },
): void {
  const { tokens, label, colour, factor } = ctx;
  const style = {
    fontSize: tokens.labelFontSize * factor,
    weight: tokens.labelWeight,
    fontFamily: tokens.fontFamily,
    color: resolveColour(design, 'onLine'),
  };
  const width = frame.measureText(label, style) + tokens.labelPaddingX * factor * 2;
  const top = tokens.radius * factor + tokens.labelGap * factor;
  frame.roundedRect(
    [-width / 2, top, width, tokens.labelHeight * factor],
    tokens.labelRadius * factor,
    {
      fill: colour,
    },
  );
  frame.text(label, 0, top + (tokens.labelHeight * factor) / 2, {
    ...style,
    align: 'center',
    baseline: 'middle',
  });
}

function drawHexBadge(
  frame: Frame,
  design: DesignSystem,
  tokens: DesignHexBadge,
  ctx: { props: HexBadgeProps; factor: number },
): void {
  const { props, factor } = ctx;
  const r = tokens.radius * factor;
  const colour = resolveColour(design, props.colour);
  frame.polygon([hexPoints(0, 0, r)], { fill: colour });
  frame.polygon([hexPoints(0, 0, r * tokens.innerRatio)], {
    stroke: resolveColour(design, 'onLine'),
    lineWidth: tokens.borderWidth * factor,
    alpha: 0.8,
  });
  frame.circle([0, 0], r * tokens.innerRatio * 0.42, {
    fill: resolveColour(design, 'onLine'),
    alpha: 0.85,
  });
  if (props.label !== undefined) {
    drawHexLabel(frame, design, { tokens, label: props.label, colour, factor });
  }
}

export const hexBadge: Component<HexBadgeProps> = ({ frame, design }, props) => {
  let footprint: LayoutFootprint | undefined;
  frame.screenSpace(() => {
    const tokens = hexTokens(design);
    const factor = props.scale ?? 1;
    const [x, y] = frame.screen(props.at, props.camera);
    const pose = enterPose(design, props.progress ?? 1);
    frame.withAlpha(pose.alpha, () => {
      frame.withTransform({ translate: [x, y], scale: pose.scale, origin: [x, y] }, () => {
        drawHexBadge(frame, design, tokens, { props, factor });
      });
    });
    const extent = tokens.radius * factor;
    footprint = {
      x: x - extent,
      y: y - extent,
      width: extent * 2,
      height: extent * 2 + (tokens.labelGap + tokens.labelHeight) * factor,
      role: 'marker',
      anchor: [x, y],
    };
  });
  return footprint;
};

interface IconBadgeCtx {
  readonly tokens: DesignIconRow;
  readonly icon: string;
  readonly at: Vec2;
  readonly size: number;
}

function drawIconBadge(frame: Frame, design: DesignSystem, ctx: IconBadgeCtx): void {
  const { tokens, icon, at, size } = ctx;
  const half = size / 2;
  const ink = resolveColour(design, 'plate');
  frame.roundedRect([at[0] - half, at[1] - half, size, size], concentricRadius(tokens.radius, 0), {
    fill: resolveColour(design, 'ink'),
    stroke: ink,
    lineWidth: tokens.borderWidth,
    alpha: 0.94,
  });
  drawGlyph(frame, icon, { cx: at[0], cy: at[1], s: size * tokens.glyphRatio, colour: ink });
}

function drawIconRow(
  frame: Frame,
  design: DesignSystem,
  props: IconRowProps,
): { width: number; height: number } {
  const tokens = iconTokens(design);
  const factor = props.scale ?? 1;
  const size = tokens.size * factor;
  const gap = tokens.gap * factor;
  const count = props.icons.length;
  const total = count * size + Math.max(0, count - 1) * gap;
  const left = props.at[0] - total / 2;
  const progress = clamp01(props.progress ?? 1);
  props.icons.forEach((icon, index) => {
    const pop = clamp01((progress - index * 0.06) * 4);
    if (pop <= 0) {
      return;
    }
    const active = props.active === undefined || props.active === index;
    const badge = size * (active ? 1 : 0.86) * pop;
    frame.withAlpha(clamp01(pop * 2), () => {
      drawIconBadge(frame, design, {
        tokens,
        icon,
        at: [left + index * (size + gap) + size / 2, props.at[1]],
        size: badge,
      });
    });
  });
  return { width: total, height: size };
}

export const iconRow: Component<IconRowProps> = ({ frame, design }, props) => {
  let footprint: LayoutFootprint | undefined;
  frame.screenSpace(() => {
    const size = drawIconRow(frame, design, props);
    footprint = {
      x: props.at[0] - size.width / 2,
      y: props.at[1] - size.height / 2,
      width: size.width,
      height: size.height,
      role: 'marker',
      anchor: props.at,
    };
  });
  return footprint;
};

function sectorPoints(
  cx: number,
  cy: number,
  radius: number,
  span: { from: number; to: number },
): Vec2[] {
  const steps = 20;
  const points: Vec2[] = [[cx, cy]];
  for (let i = 0; i <= steps; i++) {
    const t = span.from + ((span.to - span.from) * i) / steps;
    const angle = -Math.PI / 2 + t * Math.PI * 2;
    points.push([cx + Math.cos(angle) * radius, cy + Math.sin(angle) * radius]);
  }
  return points;
}

interface RingDraw {
  readonly tokens: DesignRadiusRing;
  readonly props: RadiusRingProps;
  readonly centre: Vec2;
  readonly factor: number;
}

function drawRingSectors(frame: Frame, design: DesignSystem, ctx: RingDraw): void {
  const { tokens, props, centre, factor } = ctx;
  const radius = tokens.radius * factor;
  const progress = clamp01(props.progress ?? 1);
  props.sectors.forEach((sector, index) => {
    const local = clamp01((progress - index * 0.08) * 2.5);
    if (local <= 0) {
      return;
    }
    const to = sector.from + (sector.to - sector.from) * local;
    frame.polygon([sectorPoints(centre[0], centre[1], radius * 0.96, { from: sector.from, to })], {
      fill: resolveColour(design, sector.colour),
      alpha: tokens.sectorAlpha,
    });
  });
}

function drawRadiusRing(frame: Frame, design: DesignSystem, ctx: RingDraw): void {
  const { tokens, props, centre, factor } = ctx;
  const radius = tokens.radius * factor;
  const progress = clamp01(props.progress ?? 1);
  drawRingSectors(frame, design, ctx);
  frame.circle(centre, radius, {
    stroke: resolveColour(design, 'ink'),
    lineWidth: tokens.ringWidth * factor,
    alpha: tokens.ringAlpha * clamp01(progress * 3),
  });
  frame.circle(centre, radius * 0.94, {
    stroke: resolveColour(design, props.colour),
    lineWidth: tokens.ringWidth * factor * 0.25,
    alpha: tokens.ringAlpha * 0.7 * clamp01(progress * 3),
  });
  if (props.icons !== undefined && props.icons.length > 0) {
    drawIconRow(frame, design, {
      at: [centre[0], centre[1] + radius * 0.58],
      icons: props.icons,
      colour: props.colour,
      progress,
      scale: tokens.iconScale * factor,
    });
  }
}

export const radiusRing: Component<RadiusRingProps> = ({ frame, design }, props) => {
  let footprint: LayoutFootprint | undefined;
  frame.screenSpace(() => {
    const tokens = ringTokens(design);
    const factor = props.scale ?? 1;
    const centre = frame.screen(props.at, props.camera);
    drawRadiusRing(frame, design, { tokens, props, centre, factor });
    const extent = tokens.radius * factor;
    const iconHalf = (iconTokens(design).size * tokens.iconScale * factor) / 2;
    const iconBottom = props.icons === undefined ? extent : extent * 0.58 + iconHalf;
    footprint = {
      x: centre[0] - extent,
      y: centre[1] - extent,
      width: extent * 2,
      height: extent + Math.max(extent, iconBottom),
      role: 'marker',
      anchor: centre,
    };
  });
  return footprint;
};

function shopLayout(frame: Frame, design: DesignSystem, props: ShopStripProps, factor: number) {
  const tokens = shopTokens(design);
  const width = frame.width - tokens.margin * factor * 2;
  const rows = Math.max(1, ...props.columns.map((column) => column.rows.length));
  const height =
    tokens.padding * factor * 2 +
    tokens.headerHeight * factor +
    tokens.rowGap * factor +
    rows * tokens.rowHeight * factor +
    (rows - 1) * tokens.rowGap * factor;
  return {
    tokens,
    width,
    height,
    left: (frame.width - width) / 2,
    top: frame.height - tokens.margin * factor - height,
  };
}

interface ShopRowCtx {
  readonly tokens: DesignShopStrip;
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
  readonly factor: number;
}

function drawCostPill(
  frame: Frame,
  design: DesignSystem,
  ctx: { tokens: DesignShopStrip; cost: string; right: number; cy: number; factor: number },
): void {
  const { tokens, cost, right, cy, factor } = ctx;
  const style = {
    fontSize: tokens.costFontSize * factor,
    weight: tokens.costWeight,
    fontFamily: tokens.fontFamily,
    color: resolveColour(design, 'onLine'),
  };
  const coin = tokens.costHeight * factor * 0.62;
  const width = frame.measureText(cost, style) + tokens.costPaddingX * factor * 2 + coin * 1.6;
  const height = tokens.costHeight * factor;
  const left = right - width;
  frame.roundedRect([left, cy - height / 2, width, height], tokens.costRadius * factor, {
    fill: resolveColour(design, 'alert'),
  });
  drawGlyph(frame, 'coin', {
    cx: left + tokens.costPaddingX * factor + coin / 2,
    cy,
    s: coin,
    colour: resolveColour(design, 'emphasis'),
  });
  frame.text(cost, right - tokens.costPaddingX * factor, cy, {
    ...style,
    align: 'right',
    baseline: 'middle',
  });
}

function drawShopRow(
  frame: Frame,
  design: DesignSystem,
  spec: ShopRowCtx,
  row: { icon: string; label: string; cost: string },
): void {
  const { tokens, x, y, width, factor } = spec;
  const size = tokens.iconSize * factor;
  drawIconBadge(frame, design, {
    tokens: iconTokens(design),
    icon: row.icon,
    at: [x + size / 2, y + tokens.rowHeight * factor * 0.5],
    size,
  });
  const body = {
    fontSize: tokens.bodyFontSize * factor,
    weight: tokens.bodyWeight,
    fontFamily: tokens.fontFamily,
    color: resolveColour(design, 'ink'),
  };
  frame.text(
    row.label,
    x + size + tokens.rowGap * factor * 2,
    y + (tokens.rowHeight * factor) / 2,
    {
      ...body,
      align: 'left',
      baseline: 'middle',
    },
  );
  drawCostPill(frame, design, {
    tokens,
    cost: row.cost,
    right: x + width,
    cy: y + (tokens.rowHeight * factor) / 2,
    factor,
  });
}

function drawShopHeader(
  frame: Frame,
  design: DesignSystem,
  spec: ShopRowCtx,
  column: ShopColumn,
): void {
  const { tokens, x, y, width, factor } = spec;
  const style = {
    fontSize: tokens.headerFontSize * factor,
    weight: tokens.headerWeight,
    fontFamily: tokens.fontFamily,
    color: resolveColour(design, 'onLine'),
  };
  const headerHeight = tokens.headerHeight * factor;
  const pillWidth = frame.measureText(column.heading, style) + tokens.titlePaddingX * factor * 2;
  frame.roundedRect(
    [x + (width - pillWidth) / 2, y - headerHeight * 0.5, pillWidth, headerHeight],
    tokens.headerRadius * factor,
    { fill: resolveColour(design, column.colour) },
  );
  frame.text(column.heading, x + width / 2, y, {
    ...style,
    align: 'center',
    baseline: 'middle',
  });
}

function drawShopColumn(
  frame: Frame,
  design: DesignSystem,
  spec: ShopRowCtx,
  column: ShopColumn,
): void {
  const { tokens, x, y, width, height, factor } = spec;
  frame.roundedRect([x, y, width, height], tokens.radius * factor, {
    fill: resolveColour(design, 'emphasis'),
  });
  drawShopHeader(frame, design, spec, column);
  const headerHeight = tokens.headerHeight * factor;
  const innerPad = tokens.padding * factor * 0.5;
  const rowTop = y + headerHeight * 0.6 + tokens.rowGap * factor;
  column.rows.forEach((row, index) => {
    drawShopRow(
      frame,
      design,
      {
        tokens,
        x: x + innerPad,
        y: rowTop + index * (tokens.rowHeight + tokens.rowGap) * factor,
        width: width - innerPad * 2,
        height: tokens.rowHeight * factor,
        factor,
      },
      row,
    );
  });
}

function drawShopTitle(
  frame: Frame,
  design: DesignSystem,
  ctx: {
    tokens: DesignShopStrip;
    title: string;
    centreX: number;
    stripTop: number;
    factor: number;
  },
): void {
  const { tokens, title, centreX, stripTop, factor } = ctx;
  const style = {
    fontSize: tokens.titleFontSize * factor,
    weight: tokens.titleWeight,
    fontFamily: tokens.fontFamily,
    color: resolveColour(design, 'ink'),
  };
  const width = frame.measureText(title, style) + tokens.titlePaddingX * factor * 2;
  const height = tokens.titleHeight * factor;
  const top = stripTop - height / 2;
  frame.roundedRect([centreX - width / 2, top, width, height], tokens.titleRadius * factor, {
    fill: resolveColour(design, 'plate'),
  });
  frame.text(title, centreX, top + height / 2, { ...style, align: 'center', baseline: 'middle' });
}

function drawShopBody(
  frame: Frame,
  design: DesignSystem,
  ctx: { props: ShopStripProps; layout: ReturnType<typeof shopLayout>; factor: number },
): void {
  const { props, layout, factor } = ctx;
  const { tokens, width, height, left, top } = layout;
  drawShopTitle(frame, design, {
    tokens,
    title: props.title,
    centreX: left + width / 2,
    stripTop: top,
    factor,
  });
  const colWidth =
    (width - tokens.padding * factor * 2 - tokens.columnGap * factor * (props.columns.length - 1)) /
    Math.max(1, props.columns.length);
  props.columns.forEach((column, index) => {
    const x = left + tokens.padding * factor + index * (colWidth + tokens.columnGap * factor);
    drawShopColumn(
      frame,
      design,
      {
        tokens,
        x,
        y: top + tokens.padding * factor,
        width: colWidth,
        height: height - tokens.padding * factor * 2,
        factor,
      },
      column,
    );
  });
}

export const shopStrip: Component<ShopStripProps> = ({ frame, design }, props) => {
  const factor = props.scale ?? 1;
  const progress = clamp01(props.progress ?? 1);
  if (progress <= 0) {
    return undefined;
  }
  let footprint: LayoutFootprint | undefined;
  frame.screenSpace(() => {
    const layout = shopLayout(frame, design, props, factor);
    const { tokens, width, height, left, top } = layout;
    const slide = design.motion.ease.enter(clamp01(progress * 2));
    const offset = (1 - slide) * tokens.titleHeight * factor;
    frame.withAlpha(clamp01(progress * 3), () => {
      frame.withTransform({ translate: [0, offset] }, () => {
        frame.roundedRect(
          [left, top, width, height],
          concentricRadius(tokens.radius * factor, tokens.padding * factor),
          {
            fill: resolveColour(design, 'ink'),
            alpha: tokens.darkAlpha,
          },
        );
        drawShopBody(frame, design, { props, layout, factor });
      });
    });
    footprint = {
      x: left,
      y: top - tokens.titleHeight * factor * 0.5,
      width,
      height: height + tokens.titleHeight * factor * 0.5,
      role: 'legend',
    };
  });
  return footprint;
};
