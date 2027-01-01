/** @layout Behaviour tests: layout ledger, film() validation, smoke layout assertion, and token lint */

import { describe, expect, test } from 'bun:test';

import { printDesign } from '@video/renderer';

import { layoutIssues } from '../packages/renderer/src/scene/ledger.ts';
import { film, type RouteFilmSpec } from '../packages/renderer/src/scene/spec.ts';
import { tokenViolations } from '../scripts/lint-rules.ts';
import { layoutErrors } from '../scripts/smoke.ts';

const viewport = { width: 1920, height: 1080 };
const margin = 48;

function routeSpec(overrides: Partial<RouteFilmSpec> = {}): RouteFilmSpec {
  return {
    name: 'probe',
    design: printDesign,
    duration: 2,
    beats: { approach: 0.2, arrive: 1.6 },
    camera: [{ at: 0, bounds: { west: -1, south: -1, east: 1, north: 1 } }],
    content: {
      basemap: { data: { type: 'FeatureCollection', features: [] } },
      lines: [
        {
          id: 'route',
          colour: '#000000',
          points: [
            [-0.5, -0.2],
            [0.5, 0.2],
          ],
        },
      ],
      journey: {
        points: [
          [-0.5, -0.2],
          [0.5, 0.2],
        ],
        start: 'approach',
        end: 'arrive',
        colour: '#000000',
        name: 'Finish',
        code: 'B2',
      },
    },
    template: { kind: 'route' },
    ...overrides,
  };
}

describe('layout ledger', () => {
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

describe('film() validation', () => {
  test('throws on an unknown line name', () => {
    expect(() =>
      film(
        routeSpec({
          slots: { 'top-left': { kind: 'pills', lines: ['does-not-exist'] } },
        }),
      ),
    ).toThrow(/line/i);
  });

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
          tick: 'TICK',
        },
        slots: { 'top-left': { kind: 'pills', lines: ['accent'] } } as never,
        template: { kind: 'walk' },
      }),
    ).toThrow(/does not render slot kind/);
  });
});

describe('lint and smoke assertions bite', () => {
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
