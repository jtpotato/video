import { describe, expect, test } from 'bun:test';

import { Frame, type FrameOptions, renderFrame, video } from '@video/renderer';

import { createMockCtx } from './helpers/mock-ctx.ts';

const viewport = { width: 1920, height: 1080 };

function makeFrame(options: Omit<FrameOptions, 'width' | 'height'> = { time: 0 }): {
  frame: Frame;
  texts: () => string[];
  props: Record<string, unknown>;
} {
  const { ctx, calls, props } = createMockCtx();
  const frame = new Frame(ctx, { ...viewport, ...options });
  return {
    frame,
    texts: () =>
      calls.filter((call) => call.name === 'fillText').map((call) => String(call.args[0])),
    props,
  };
}

describe('Frame.attribution rendering', () => {
  test('draws deduplicated entries with licences joined by a separator', () => {
    const { frame, texts } = makeFrame();
    const osm = {
      text: '© OpenStreetMap contributors',
      url: 'https://www.openstreetmap.org/copyright',
      licence: 'ODbL 1.0',
    };
    const geology = { text: 'Geology: KIGAM', licence: 'CC BY-NC' };
    frame.attribution(osm, geology, { ...osm });
    const drawn = texts();
    expect(drawn).toEqual(['© OpenStreetMap contributors (ODbL 1.0) · Geology: KIGAM (CC BY-NC)']);
  });

  test('accepts a list of entries and trailing options', () => {
    const { frame, texts, props } = makeFrame();
    const entries = [{ text: 'Natural Earth', licence: 'Public domain' }, { text: 'KIGAM' }];
    frame.attribution(entries, {
      position: 'top-left',
      showLicence: false,
      fontSize: 20,
    });
    const drawn = texts();
    expect(drawn).toEqual(['Natural Earth · KIGAM']);
    expect(props.textAlign).toBe('left');
  });
});

describe('Frame.attribution layout', () => {
  test('wraps long credit lines to the available width', () => {
    const { frame, texts } = makeFrame({ time: 0 });
    frame.attribution(
      {
        text: 'OpenStreetMap contributors and a very long Natural Earth credit line',
        licence: 'ODbL 1.0',
      },
      { maxWidth: 300 },
    );
    const drawn = texts();
    expect(drawn.length).toBeGreaterThan(1);
    expect(drawn.join(' ')).toContain('Natural Earth');
  });

  test('draws nothing when given no entries', () => {
    const { frame, texts } = makeFrame();
    frame.attribution([]);
    frame.attribution({ position: 'bottom-left' });
    expect(texts()).toEqual([]);
  });
});

test('accepts loaded data objects carrying an attribution list', () => {
  const { frame, texts } = makeFrame();
  const basemap = { attribution: [{ text: '© OpenStreetMap contributors', licence: 'ODbL 1.0' }] };
  const route = { attribution: [{ text: 'Route: OpenStreetMap', licence: 'ODbL 1.0' }] };
  frame.attribution(basemap, route, { position: 'top-right' });
  expect(texts()).toEqual([
    '© OpenStreetMap contributors (ODbL 1.0) · Route: OpenStreetMap (ODbL 1.0)',
  ]);
});

test('video-level attribution draws credits on top of render layers', () => {
  const { ctx, calls } = createMockCtx();
  const spec = video({
    duration: 1,
    attribution: [{ text: 'Source A' }, { text: 'Source B' }, { position: 'top-left' }],
    render: (f) => f.text('Draw me', 10, 10, 20),
  });
  renderFrame(spec, ctx, 0.5);
  const texts = calls
    .filter((call) => call.name === 'fillText')
    .map((call) => String(call.args[0]));
  expect(texts).toContain('Draw me');
  expect(texts.join(' ')).toContain('Source A · Source B');
});
