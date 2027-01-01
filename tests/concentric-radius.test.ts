/** @layout Concentric border-radius rule test across shipped designs */

import { describe, expect, test } from 'bun:test';

import {
  concentricRadius,
  PILL_STRIP_PLATE,
  pillStripGeometry,
  printDesign,
} from '@video/renderer';

import { design as singaporeDesign } from '../videos/singapore/src/design.ts';
import { design as southKoreaDesign } from '../videos/south-korea/src/design.ts';

const DESIGNS = [
  ['print', printDesign],
  ['singapore', singaporeDesign],
  ['south-korea', southKoreaDesign],
] as const;

describe('concentricRadius', () => {
  test('adds padding to the inner radius', () => {
    expect(concentricRadius(29, 16)).toBe(45);
  });

  test('pill strip card radius is pill radius plus card padding in every design', () => {
    for (const [, design] of DESIGNS) {
      for (const scale of [0.75, 1, 1.3, 1.9]) {
        const geometry = pillStripGeometry(design, scale);
        expect(geometry.cardRadius).toBe(geometry.pillRadius + geometry.cardPadding);
      }
    }
    expect(PILL_STRIP_PLATE.radius).toBe(pillStripGeometry(printDesign).cardRadius);
  });
});
