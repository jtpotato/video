/** @layout Specimen component registry: renders library components from COMPONENTS */

import type { DesignSystem, Frame } from '../packages/renderer/src/index.ts';
import {
  COMPONENTS,
  type ComponentVariant,
  printDesign,
} from '../packages/renderer/src/index.ts';

export const SPECIMEN_SIZE = { width: 1600, height: 900 } as const;

export interface SpecimenOptions {
  readonly design?: DesignSystem;
  readonly scale: number;
}

export interface SpecimenComponent {
  readonly name: string;
  readonly variants: readonly ComponentVariant[];
  readonly columns?: number;
}

export const SPECIMEN_COMPONENTS: readonly SpecimenComponent[] = Object.entries(COMPONENTS).map(
  ([name, entry]) => ({
    name,
    variants: entry.variants,
    ...(entry.columns === undefined ? {} : { columns: entry.columns }),
  }),
);

export function specimenComponentNames(): readonly string[] {
  return SPECIMEN_COMPONENTS.map((component) => component.name);
}

export function findSpecimenComponent(name: string): SpecimenComponent {
  const found = SPECIMEN_COMPONENTS.find((component) => component.name === name);
  if (!found) {
    throw new Error(
      `Unknown specimen component "${name}" (available: ${specimenComponentNames().join(', ')})`,
    );
  }
  return found;
}

interface CellLayout {
  left: number;
  top: number;
  width: number;
  height: number;
  gap: number;
  cols: number;
}

function cellLayout(frame: Frame, component: SpecimenComponent, scale: number): CellLayout {
  const margin = 44 * scale;
  const gap = 26 * scale;
  const header = 96 * scale;
  const count = component.variants.length;
  const cols = component.columns ?? (count === 4 ? 2 : Math.min(count, 3));
  const rows = Math.ceil(count / cols);
  const width = (frame.width - margin * 2 - gap * (cols - 1)) / cols;
  const height = (frame.height - header - margin - gap * (rows - 1)) / rows;
  return { left: margin, top: header, width, height, gap, cols };
}

interface CellRect {
  x: number;
  y: number;
  width: number;
  height: number;
}

function cellRect(layout: CellLayout, index: number): CellRect {
  const col = index % layout.cols;
  const row = Math.floor(index / layout.cols);
  return {
    x: layout.left + col * (layout.width + layout.gap),
    y: layout.top + row * (layout.height + layout.gap),
    width: layout.width,
    height: layout.height,
  };
}

function drawHeader(frame: Frame, component: SpecimenComponent, options: SpecimenOptions): void {
  const scale = options.scale;
  const margin = 44 * scale;
  frame.text(component.name, margin, 40 * scale, {
    fontSize: 30 * scale,
    weight: 700,
    fontFamily: frame.theme.fontSans,
    color: frame.theme.foreground,
    align: 'left',
    baseline: 'top',
  });
  const designName = options.design?.name ?? 'default theme';
  frame.text(`specimen · ${designName}`, margin, 78 * scale, {
    fontSize: 17 * scale,
    weight: 500,
    fontFamily: frame.theme.fontMono,
    color: frame.theme.muted,
    align: 'left',
    baseline: 'top',
  });
}

function drawVariantCell(
  root: Frame,
  variant: ComponentVariant,
  rect: CellRect,
  options: SpecimenOptions,
): void {
  const scale = options.scale;
  root.roundedRect([rect.x, rect.y, rect.width, rect.height], 14 * scale, {
    stroke: root.theme.border,
    lineWidth: Math.max(1, scale),
    alpha: 0.55,
  });
  const labelHeight = 34 * scale;
  root.text(variant.label, rect.x + 16 * scale, rect.y + 10 * scale, {
    fontSize: 15 * scale,
    weight: 600,
    fontFamily: root.theme.fontMono,
    color: root.theme.muted,
    align: 'left',
    baseline: 'top',
  });
  const ctx = root.ctx;
  ctx.save();
  ctx.translate(rect.x, rect.y + labelHeight);
  ctx.beginPath();
  ctx.rect(0, 0, rect.width, rect.height - labelHeight);
  ctx.clip();
  const child = root.child(ctx, root.camera, {
    width: rect.width,
    height: rect.height - labelHeight,
  });
  variant.draw({ frame: child, design: options.design ?? printDesign }, options.scale);
  ctx.restore();
}

export function drawSpecimen(frame: Frame, componentName: string, options: SpecimenOptions): void {
  const component = findSpecimenComponent(componentName);
  const background = options.design === undefined ? '#1b1e24' : '#d9d9d6';
  frame.rect([0, 0, frame.width, frame.height], { fill: background });
  drawHeader(frame, component, options);
  const layout = cellLayout(frame, component, options.scale);
  component.variants.forEach((variant, index) => {
    drawVariantCell(frame, variant, cellRect(layout, index), options);
  });
}
