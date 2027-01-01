/** @layout Behaviour tests: layout ledger, film() validation, smoke layout assertion, and token lint */

import { describe, expect, test } from 'bun:test';
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

import { printDesign } from '@video/renderer';

import { layoutIssues } from '../packages/renderer/src/scene/ledger.ts';
import { film } from '../packages/renderer/src/scene/spec.ts';
import { tokenViolations } from '../scripts/lint-rules.ts';
import { layoutErrors } from '../scripts/smoke.ts';

const viewport = { width: 1920, height: 1080 };
const margin = 48;

describe('layout ledger basics', () => {
  test('clean layout has no issues', () => {
    expect(
      layoutIssues([{ x: 100, y: 100, width: 200, height: 80, role: 'label' }], viewport, margin),
    ).toEqual([]);
  });

  test('reports a footprint outside the title-safe margin', () => {
    const issues = layoutIssues(
      [{ x: 10, y: 100, width: 200, height: 80, role: 'label' }],
      viewport,
      margin,
    );
    expect(issues.length).toBe(1);
    expect(issues[0]).toContain('outside');
  });

  test('reports an overlapping pair', () => {
    const issues = layoutIssues(
      [
        { x: 100, y: 100, width: 200, height: 80, role: 'label' },
        { x: 200, y: 120, width: 200, height: 80, role: 'callout' },
      ],
      viewport,
      margin,
    );
    expect(issues.length).toBe(1);
    expect(issues[0]).toContain('overlap');
  });
});

describe('layout ledger clearance', () => {
  test('reports a map-label whose anchor sits inside the pin rect', () => {
    const issues = layoutIssues(
      [
        {
          x: 100,
          y: 100,
          width: 200,
          height: 80,
          role: 'map-label',
          anchor: [150, 140],
        },
        { x: 140, y: 130, width: 40, height: 40, role: 'pin', anchor: [160, 170] },
      ],
      viewport,
      margin,
    );
    expect(issues.some((issue) => issue.includes('map-label'))).toBe(true);
  });
});

describe('layout ledger credit clearance', () => {
  test('reports a credit overlapping route ink', () => {
    const issues = layoutIssues(
      [
        { x: 48, y: 48, width: 700, height: 70, role: 'credit' },
        { x: 600, y: 20, width: 300, height: 40, role: 'map' },
      ],
      viewport,
      margin,
    );
    expect(issues.some((issue) => issue.includes('credit overlaps'))).toBe(true);
  });
});

describe('film() slot kind validation', () => {
  test('throws on a slot kind the template does not render', () => {
    expect(() =>
      film({
        name: 'probe',
        design: printDesign,
        duration: 2,
        beats: { walkStart: 0.1, walkArrives: 1.5 },
        camera: [{ at: 0, bounds: { west: -1, south: -1, east: 1, north: 1 } }],
        content: {
          basemap: { type: 'FeatureCollection', features: [] },
          line: { colour: '#000000', points: [[0, 0]] },
          journey: {
            mode: 'walk',
            points: [[0, 0]],
            start: 'walkStart',
            end: 'walkArrives',
            marker: { pin: printDesign.components.pin },
            stop: { label: 'Peak' },
          },
        },
        slots: { 'top-left': { kind: 'title', title: 'B' } } as never,
        template: { kind: 'walk' },
      }),
    ).toThrow(/does not render slot kind/);
  });
});

describe('film() route title validation', () => {
  test('route title slot throws instead of being silently ignored', () => {
    expect(() =>
      film({
        name: 'probe',
        design: printDesign,
        duration: 2,
        beats: { start: 0, end: 1 },
        camera: [{ at: 0, bounds: { west: -1, south: -1, east: 1, north: 1 } }],
        content: {
          basemap: { data: { type: 'FeatureCollection', features: [] } },
          lines: [],
          journey: {
            points: [
              [0, 0],
              [0.1, 0.1],
            ],
            start: 'start',
            end: 'end',
            colour: printDesign.colour.role.route,
            name: 'Probe',
            code: 'P1',
          },
        },
        slots: { 'top-left': { kind: 'title', title: 'B' } } as never,
        template: { kind: 'route' },
      }),
    ).toThrow(/does not render slot kind/);
  });
});

describe('film() slot key validation', () => {
  test('unknown slot key throws', () => {
    expect(() =>
      film({
        name: 'probe',
        design: printDesign,
        duration: 2,
        beats: { walkStart: 0.1, walkArrives: 1.5 },
        camera: [{ at: 0, bounds: { west: -1, south: -1, east: 1, north: 1 } }],
        content: {
          basemap: { type: 'FeatureCollection', features: [] },
          line: { colour: '#000000', points: [[0, 0]] },
          journey: {
            mode: 'walk',
            points: [[0, 0]],
            start: 'walkStart',
            end: 'walkArrives',
            marker: { pin: printDesign.components.pin },
            stop: { label: 'Peak' },
          },
        },
        slots: { nowhere: { kind: 'credit' } } as never,
        template: { kind: 'walk' },
      }),
    ).toThrow(/Unknown slot/);
  });
});

describe('token lint fixtures', () => {
  test('token lint flags raw hex and width fixtures', () => {
    const issues = tokenViolations(
      'videos/probe/src/scene.ts',
      "const colour = '#ff0000';\nconst style = { width: 7 };\n",
    );
    expect(issues.length).toBe(2);
    expect(
      tokenViolations('videos/probe/src/scene.ts', "const ink = resolveColour(design, 'ink');\n"),
    ).toEqual([]);
  });
});

describe('video source token lint', () => {
  test('every video source file passes token lint without allowlists', () => {
    const videosDir = join(import.meta.dir, '..', 'videos');
    const files: string[] = [];
    const walk = (dir: string) => {
      for (const entry of readdirSync(dir, { withFileTypes: true })) {
        const full = join(dir, entry.name);
        if (entry.isDirectory()) {
          walk(full);
          continue;
        }
        if (entry.name.endsWith('.ts')) {
          files.push(full);
        }
      }
    };
    for (const name of readdirSync(videosDir)) {
      const src = join(videosDir, name, 'src');
      try {
        walk(src);
      } catch {
        continue;
      }
    }
    expect(files.some((file) => file.endsWith('map-starter/src/video.ts'))).toBe(true);
    const violations = files.flatMap((full) => {
      const rel = full.slice(join(import.meta.dir, '..').length + 1);
      return tokenViolations(rel, readFileSync(full, 'utf8'));
    });
    expect(violations).toEqual([]);
    const lintSource = readFileSync(
      join(import.meta.dir, '..', 'scripts', 'lint-rules.ts'),
      'utf8',
    );
    expect(lintSource).not.toContain('ALLOWLIST');
  });
});

describe('smoke assertions bite', () => {
  test('smoke layout assertion flags an out-of-margin footprint', () => {
    const video = { width: viewport.width, height: viewport.height, design: printDesign };
    const errors = layoutErrors(
      { layout: [{ x: 5, y: 100, width: 100, height: 40, role: 'label' }] } as never,
      0,
      video as never,
    );
    expect(errors.length).toBe(1);
    expect(errors[0]).toContain('layout at t=0.00s');
  });
});
