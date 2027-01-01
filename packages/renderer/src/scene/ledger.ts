/** @layout Layout ledger: component footprints recorded per frame and checked for safe area and overlap */

import type { Size } from '../core/camera.ts';

export type LayoutFootprintRole =
  'title' | 'label' | 'callout' | 'legend' | 'pill' | 'credit' | 'map' | 'other';

export interface LayoutFootprint {
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
  readonly role: LayoutFootprintRole;
}

export function isHudLayoutFootprint(footprint: LayoutFootprint): boolean {
  return footprint.role !== 'map';
}

export function formatLayoutFootprint(footprint: LayoutFootprint): string {
  const round = (value: number) => Math.round(value * 10) / 10;
  return `${footprint.role} [${round(footprint.x)},${round(footprint.y)} ${round(footprint.width)}x${round(footprint.height)}]`;
}

function isFiniteLayoutFootprint(footprint: LayoutFootprint): boolean {
  return (
    Number.isFinite(footprint.x) &&
    Number.isFinite(footprint.y) &&
    Number.isFinite(footprint.width) &&
    Number.isFinite(footprint.height)
  );
}

export function emptyLayoutFootprints(footprints: readonly LayoutFootprint[]): LayoutFootprint[] {
  return footprints.filter(
    (footprint) =>
      !isFiniteLayoutFootprint(footprint) || footprint.width <= 0 || footprint.height <= 0,
  );
}

export function outsideSafeArea(
  footprints: readonly LayoutFootprint[],
  viewport: Size,
  margin: number,
): LayoutFootprint[] {
  return footprints.filter(
    (footprint) =>
      !isFiniteLayoutFootprint(footprint) ||
      footprint.x < margin - 0.5 ||
      footprint.y < margin - 0.5 ||
      footprint.x + footprint.width > viewport.width - margin + 0.5 ||
      footprint.y + footprint.height > viewport.height - margin + 0.5,
  );
}

export function overlappingLayoutFootprints(
  footprints: readonly LayoutFootprint[],
): [LayoutFootprint, LayoutFootprint][] {
  const pairs: [LayoutFootprint, LayoutFootprint][] = [];
  for (let i = 0; i < footprints.length; i++) {
    const a = footprints[i]!;
    for (let j = i + 1; j < footprints.length; j++) {
      const b = footprints[j]!;
      if (!isFiniteLayoutFootprint(a) || !isFiniteLayoutFootprint(b)) {
        continue;
      }
      const overlapX = Math.min(a.x + a.width, b.x + b.width) - Math.max(a.x, b.x);
      const overlapY = Math.min(a.y + a.height, b.y + b.height) - Math.max(a.y, b.y);
      if (overlapX > 0.5 && overlapY > 0.5) {
        pairs.push([a, b]);
      }
    }
  }
  return pairs;
}

export function layoutIssues(
  footprints: readonly LayoutFootprint[],
  viewport: Size,
  margin: number,
): string[] {
  const hud = footprints.filter(isHudLayoutFootprint);
  const issues: string[] = [];
  for (const footprint of emptyLayoutFootprints(hud)) {
    issues.push(`empty HUD footprint ${formatLayoutFootprint(footprint)}`);
  }
  for (const footprint of outsideSafeArea(hud, viewport, margin)) {
    issues.push(
      `HUD footprint outside ${margin}px title-safe area: ${formatLayoutFootprint(footprint)}`,
    );
  }
  for (const [a, b] of overlappingLayoutFootprints(hud)) {
    issues.push(
      `HUD footprints overlap: ${formatLayoutFootprint(a)} and ${formatLayoutFootprint(b)}`,
    );
  }
  return issues;
}
