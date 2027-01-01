/** @layout Layout ledger: component footprints recorded per frame and checked for safe area and overlap */

import type { Size } from '../core/camera.ts';

export type LayoutFootprintRole =
  | 'title'
  | 'label'
  | 'callout'
  | 'legend'
  | 'pill'
  | 'credit'
  | 'map'
  | 'map-label'
  | 'pin'
  | 'marker'
  | 'chip'
  | 'other';

export interface LayoutFootprint {
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
  readonly role: LayoutFootprintRole;
  readonly anchor?: readonly [number, number];
}

export function isHudLayoutFootprint(footprint: LayoutFootprint): boolean {
  return !['map', 'pin', 'marker', 'chip'].includes(footprint.role);
}

export function isCleanLayerRole(role: LayoutFootprintRole): boolean {
  return (
    role === 'title' ||
    role === 'legend' ||
    role === 'callout' ||
    role === 'pill' ||
    role === 'credit'
  );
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

const PIN_CLEARANCE = 8;

function rectsOverlap(a: LayoutFootprint, b: LayoutFootprint, clearance: number): boolean {
  const overlapX = Math.min(a.x + a.width, b.x + b.width) - Math.max(a.x, b.x) + clearance;
  const overlapY = Math.min(a.y + a.height, b.y + b.height) - Math.max(a.y, b.y) + clearance;
  return overlapX > 0.5 && overlapY > 0.5;
}

function pinClearanceIssues(footprints: readonly LayoutFootprint[]): string[] {
  const labels = footprints.filter((footprint) => footprint.role === 'map-label');
  const pins = footprints.filter((footprint) => footprint.role === 'pin');
  const issues: string[] = [];
  for (const label of labels) {
    for (const pin of pins) {
      if (rectsOverlap(label, pin, 0)) {
        issues.push(
          `map-label overlaps pin: ${formatLayoutFootprint(label)} and ${formatLayoutFootprint(pin)}`,
        );
      }
    }
  }
  return issues;
}

function creditClearanceIssues(footprints: readonly LayoutFootprint[]): string[] {
  const credits = footprints.filter((footprint) => footprint.role === 'credit');
  const labels = footprints.filter(
    (footprint) => footprint.role === 'map-label' || footprint.role === 'map',
  );
  const issues: string[] = [];
  for (const credit of credits) {
    for (const label of labels) {
      if (rectsOverlap(credit, label, 0)) {
        issues.push(
          `credit overlaps map-label: ${formatLayoutFootprint(credit)} and ${formatLayoutFootprint(label)}`,
        );
      }
    }
  }
  return issues;
}

function anchorCovered(footprint: LayoutFootprint): boolean {
  if (footprint.anchor === undefined) {
    return false;
  }
  const [ax, ay] = footprint.anchor;
  return (
    ax >= footprint.x - PIN_CLEARANCE &&
    ax <= footprint.x + footprint.width + PIN_CLEARANCE &&
    ay >= footprint.y - PIN_CLEARANCE &&
    ay <= footprint.y + footprint.height + PIN_CLEARANCE
  );
}

export function mapLabelFootprint(
  viewport: Size,
  rect: { readonly x: number; readonly y: number; readonly width: number; readonly height: number },
  anchor: readonly [number, number],
): LayoutFootprint | undefined {
  const visible =
    rect.x + rect.width > 0 &&
    rect.x < viewport.width &&
    rect.y + rect.height > 0 &&
    rect.y < viewport.height;
  return visible ? { ...rect, role: 'map-label', anchor } : undefined;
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
  for (const footprint of hud.filter(anchorCovered)) {
    issues.push(
      `map-label covers its own pin/stop: ${formatLayoutFootprint(footprint)} anchor ${footprint.anchor}`,
    );
  }
  issues.push(...pinClearanceIssues(footprints));
  issues.push(...creditClearanceIssues(footprints));
  return issues;
}
