/** @layout Behaviour tests: jetlag component footprints, ledger recording, shake decay and token guards */

import { expect, test } from 'bun:test';

import {
  componentsFor,
  defineDesignSystem,
  Frame,
  layoutIssues,
  printDesign,
  stampShake,
} from '@video/renderer';
import { createMockContext } from '@video/renderer/testing';

const viewport = { width: 1920, height: 1080 };
const margin = 48;

function makeFrame(time = 0.5): Frame {
  return new Frame(createMockContext().ctx, {
    width: viewport.width,
    height: viewport.height,
    time,
  });
}

test('stamp lands inside the frame and is recorded in the ledger', () => {
  const frame = makeFrame();
  componentsFor(printDesign).stamp({
    text: 'CAUGHT!',
    sublabel: '1:30 TO HIDE',
    colour: 'accent',
    at: 'center',
    progress: 0.5,
  })(frame);
  expect(frame.layout).toHaveLength(1);
  expect(frame.layout[0]!.role).toBe('callout');
  expect(layoutIssues(frame.layout, viewport, margin)).toEqual([]);
});

test('scoreboard lands inside the frame with a legend footprint', () => {
  const frame = makeFrame();
  componentsFor(printDesign).scoreboard({
    title: 'RACE TO THE FINISH',
    rows: [
      { name: 'Team Red', colour: 'accent', value: 3, progress: 0.75 },
      { name: 'Team Blue', colour: 'route', value: 2, progress: 0.5 },
    ],
    at: 'top-right',
  })(frame);
  expect(frame.layout).toHaveLength(1);
  expect(frame.layout[0]!.role).toBe('legend');
  expect(layoutIssues(frame.layout, viewport, margin)).toEqual([]);
});

test('cardReveal records a callout footprint inside the frame', () => {
  const frame = makeFrame();
  componentsFor(printDesign).cardReveal({
    title: 'CURSE',
    subtitle: 'TEAM RED',
    body: 'You must take the next train to the end of the line.',
    colour: 'accent',
    at: 'center',
    progress: 0.6,
  })(frame);
  expect(frame.layout).toHaveLength(1);
  expect(frame.layout[0]!.role).toBe('callout');
  expect(layoutIssues(frame.layout, viewport, margin)).toEqual([]);
});

test('stampShake decays to zero over its window', () => {
  const start = stampShake(printDesign, 0);
  const mid = stampShake(printDesign, printDesign.components.stamp.shakeDecay * 0.5);
  const rest = stampShake(printDesign, 0.5);
  expect(Math.hypot(start[0], start[1])).toBeCloseTo(printDesign.components.stamp.shakePixels, 5);
  expect(Math.hypot(mid[0], mid[1])).toBeLessThan(Math.hypot(start[0], start[1]));
  expect(rest).toEqual([0, 0]);
});

test('pulseRing and scribbleLine record roles and stay deterministic', () => {
  const first = makeFrame();
  const second = makeFrame();
  const ui = componentsFor(printDesign);
  for (const frame of [first, second]) {
    ui.pulseRing({
      at: [viewport.width / 2, viewport.height / 2],
      colour: 'accent',
      progress: 0.4,
      anchor: 'screen',
    })(frame);
    ui.scribbleLine({
      at: [200, 600],
      width: 480,
      colour: 'route',
      progress: 0.6,
      seed: 9,
    })(frame);
  }
  expect(first.layout.map((entry) => entry.role)).toEqual(['marker', 'other']);
  expect(first.layout).toEqual(second.layout);
});

test('unknown colour tokens throw through resolveColour', () => {
  const frame = makeFrame();
  const ui = componentsFor(printDesign);
  expect(() =>
    ui.stamp({ text: 'CAUGHT!', colour: 'nope' as never, at: 'center', progress: 0.5 })(frame),
  ).toThrow();
  expect(() =>
    ui.cardReveal({ title: 'CURSE', colour: 'nope' as never, progress: 0.5 })(frame),
  ).toThrow();
  expect(() =>
    ui.pulseRing({
      at: [100, 100],
      colour: 'nope' as never,
      progress: 0.5,
      anchor: 'screen',
    })(frame),
  ).toThrow();
  expect(() =>
    ui.scribbleLine({ at: [100, 100], width: 200, colour: 'nope' as never, progress: 0.5 })(frame),
  ).toThrow();
});

test('defineDesignSystem rejects missing component tokens', () => {
  const { stamp: _stamp, ...rest } = printDesign.components;
  expect(() =>
    defineDesignSystem({ ...printDesign, components: rest as typeof printDesign.components }),
  ).toThrow();
});
