import { describe, expect, test } from 'bun:test';

import {
  attachAttribution,
  attributionOf,
  type WithAttribution,
  withAttribution,
} from '@video/data';
import { Frame, type FrameOptions, type LonLat, renderFrame, video } from '@video/renderer';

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

describe('data attribution tagging', () => {
  const credit = { text: 'Source', licence: 'CC' };

  test('attachAttribution tags in place non-enumerably and returns the typed value', () => {
    const path: LonLat[] = [
      [0, 0],
      [1, 1],
    ];
    const tagged: WithAttribution<LonLat[]> = attachAttribution(path, [credit]);
    expect(tagged === path).toBe(true);
    expect(tagged.attribution).toEqual([credit]);
    expect(Object.keys(path)).toEqual(['0', '1']);
    expect(Object.getOwnPropertyDescriptor(path, 'attribution')?.enumerable).toBe(false);
    expect(JSON.parse(JSON.stringify(path))).toEqual([
      [0, 0],
      [1, 1],
    ]);
    expect(attributionOf(path)).toEqual([credit]);
  });

  test('withAttribution copies arrays non-enumerably and keeps object attribution enumerable', () => {
    const path: LonLat[] = [[0, 0]];
    const tagged = withAttribution(path, [credit]);
    expect(tagged === (path as unknown)).toBe(false);
    expect([...tagged]).toEqual(path);
    expect(attributionOf(path)).toBeUndefined();
    expect(tagged.attribution).toEqual([credit]);
    expect(Object.getOwnPropertyDescriptor(tagged, 'attribution')?.enumerable).toBe(false);
    const object = withAttribution({ name: 'x' }, [credit]);
    expect(object.attribution).toEqual([credit]);
    expect(Object.getOwnPropertyDescriptor(object, 'attribution')?.enumerable).toBe(true);
    expect(JSON.parse(JSON.stringify(object))).toEqual({ name: 'x', attribution: [credit] });
  });

  test('attributionOf reads enumerable and non-enumerable entries and ignores other values', () => {
    expect(attributionOf({ attribution: [credit] })).toEqual([credit]);
    expect(attributionOf(attachAttribution({}, [credit]))).toEqual([credit]);
    expect(attributionOf({ attribution: 'nope' })).toBeUndefined();
    expect(attributionOf(null)).toBeUndefined();
    expect(attributionOf([1, 2])).toBeUndefined();
  });
});
