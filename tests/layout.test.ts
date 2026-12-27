import { describe, expect, test } from 'bun:test';

import { generateLayout, noteFromHeader } from '../scripts/generate-layout.ts';

describe('layout generator', () => {
  test('reads @layout from header comment styles', () => {
    expect(noteFromHeader('/** @layout Core frame surface */')).toBe('Core frame surface');
    expect(noteFromHeader('#!/usr/bin/env node\n// @layout CLI entry point')).toBe(
      'CLI entry point',
    );
    expect(noteFromHeader('# @layout Bun config')).toBe('Bun config');
    expect(noteFromHeader('<!-- @layout Overview -->')).toBe('Overview');
  });

  test('ignores @layout outside comments and past the header', () => {
    expect(noteFromHeader('import x;\nconst doc = "@layout nope";')).toBe('');
    expect(noteFromHeader('\n\n\n\n\n/** @layout Too late */')).toBe('');
  });

  test('generates a layout doc with collapsed directories', () => {
    const doc = generateLayout();
    expect(doc).toContain('# Repository layout');
    expect(doc).toContain('Frame: compact Canvas2D drawing surface bound to time');
    expect(doc).toContain('tests/');
    expect(doc).toContain('LEGACY, FROZEN Motion Canvas project');
  });
});
