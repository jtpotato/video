import { describe, expect, test } from 'bun:test';

import {
  attachAttribution,
  attributionOf,
  type WithAttribution,
  withAttribution,
} from '@video/data';
import {
  attachSources,
  basemapLayer,
  collectAttribution,
  createBakedBasemap,
  Frame,
  type FrameOptions,
  type GeoJSON,
  type GeoJSONFeatureCollection,
  isAttributed,
  journeyLayer,
  type LonLat,
  renderFrame,
  transitLine,
  video,
  worldLayer,
} from '@video/renderer';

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

describe('attribution helpers', () => {
  test('isAttributed detects enumerable and non-enumerable attribution arrays', () => {
    expect(isAttributed({ attribution: [{ text: 'A' }] })).toBe(true);
    const array = attachAttribution([[0, 0] as LonLat], [{ text: 'A' }]);
    expect(isAttributed(array)).toBe(true);
    expect(isAttributed({ attribution: 'nope' })).toBe(false);
    expect(isAttributed(null)).toBe(false);
    expect(isAttributed([1, 2])).toBe(false);
  });

  test('collectAttribution deduplicates entries from lists, sources, and nested arrays', () => {
    const credit = { text: 'Shared', url: 'https://example.com', licence: 'CC' };
    const other = { text: 'Other' };
    const source = { attribution: [credit, other] };
    const result = collectAttribution([
      credit,
      [other, { ...credit }],
      source,
      { position: 'top-left' },
    ]);
    expect(result).toEqual([credit, other]);
  });

  test('attachSources tags a layer non-enumerably and ignores non-attributed values', () => {
    const source = { attribution: [{ text: 'Layer source' }] };
    const nested = attachAttribution([[0, 0] as LonLat], [{ text: 'Nested source' }]);
    const layer = attachSources((() => {}) as (frame: Frame) => void, [
      source,
      nested,
      { plain: true },
      undefined,
    ]);
    expect(layer.sources).toEqual([source, nested]);
    expect(Object.keys(layer)).not.toContain('sources');
    expect(Object.getOwnPropertyDescriptor(layer, 'sources')?.enumerable).toBe(false);
  });
});

const textCredit = (text: string) => ({ text });

describe('automatic credits from GeoJSON and OSM', () => {
  test('f.geo and f.osm credit attributed data', () => {
    const { frame } = makeFrame();
    const geoData = attachAttribution(
      { type: 'FeatureCollection', features: [] } as GeoJSONFeatureCollection,
      [textCredit('Geo data')],
    );
    frame.geo(geoData);
    const osmData = attachAttribution(
      { type: 'FeatureCollection', features: [] } as GeoJSONFeatureCollection,
      [textCredit('OSM data')],
    );
    frame.osm(osmData);
    expect(frame.credits.map((entry) => entry.text)).toEqual(['Geo data', 'OSM data']);
  });
});

describe('automatic credits from paths and points', () => {
  test('f.route, f.track, and f.points credit attributed inputs', () => {
    const { frame } = makeFrame();
    const route = attachAttribution([[0, 0]] as LonLat[], [textCredit('Route data')]);
    frame.route(route);
    const track = attachAttribution([[0, 0]] as LonLat[], [textCredit('Track data')]);
    frame.track(track);
    const points = attachAttribution([[0, 0]] as LonLat[], [textCredit('Points data')]);
    frame.points(points);
    expect(frame.credits.map((entry) => entry.text)).toEqual([
      'Route data',
      'Track data',
      'Points data',
    ]);
  });
});

describe('credit sink deduplication', () => {
  test('deduplicates credits and excludes entries drawn immediately by attribution()', () => {
    const { frame, texts } = makeFrame();
    const a = textCredit('Immediate');
    const b = textCredit('Deferred');
    frame.credit(a);
    frame.credit({ ...a });
    expect(frame.credits).toEqual([a]);
    frame.attribution(a);
    expect(texts()).toEqual(['Immediate']);
    expect(frame.credits).toEqual([]);
    frame.credit(b);
    expect(frame.credits).toEqual([b]);
  });

  test('immediate attribution prevents duplicate automatic drawing in renderFrame', () => {
    const { ctx, calls } = createMockCtx();
    const data = attachAttribution(
      { type: 'FeatureCollection', features: [] } as GeoJSONFeatureCollection,
      [{ text: 'Once only' }],
    );
    const spec = video({
      duration: 1,
      render: (f) => {
        f.geo(data);
        f.attribution(data);
      },
    });
    renderFrame(spec, ctx, 0.5);
    const creditLines = calls
      .filter((call) => call.name === 'fillText')
      .map((call) => String(call.args[0]));
    expect(creditLines.filter((line) => line === 'Once only')).toHaveLength(1);
  });
});

describe('credit sink sharing and collection flag', () => {
  test('child frames share the parent credit sink', () => {
    const { frame } = makeFrame();
    const { ctx: childCtx } = createMockCtx();
    const child = frame.child(childCtx);
    frame.credit(textCredit('Parent'));
    child.credit(textCredit('Child'));
    expect(frame.credits).toEqual([textCredit('Parent'), textCredit('Child')]);
    expect(child.credits).toEqual([textCredit('Parent'), textCredit('Child')]);
  });

  test('collectCredits false makes credit a no-op while attribution still draws', () => {
    const { frame, texts } = makeFrame({ time: 0, collectCredits: false });
    frame.credit(textCredit('Ignored'));
    expect(frame.credits).toEqual([]);
    frame.attribution(textCredit('Immediate'));
    expect(texts()).toEqual(['Immediate']);
  });
});

describe('video attribution post-pass', () => {
  test('draws auto credits before manual entries and applies trailing options', () => {
    const { ctx, calls } = createMockCtx();
    const spec = video({
      duration: 1,
      attribution: [{ text: 'Manual B' }, { position: 'top-left' }],
      render: (f) => {
        f.credit({ text: 'Auto A' });
        f.text('Layer', 10, 10, 20);
      },
    });
    renderFrame(spec, ctx, 0.5);
    const texts = calls
      .filter((call) => call.name === 'fillText')
      .map((call) => String(call.args[0]));
    expect(texts).toContain('Layer');
    expect(texts).toContain('Auto A · Manual B');
  });
});

describe('video attribution safe strip', () => {
  test('reserves the 60px safe strip whenever credits are enabled', () => {
    const { ctx } = createMockCtx();
    let bottom = 0;
    const spec = video({
      duration: 1,
      render: (f) => {
        bottom = f.safe.bottom;
      },
    });
    renderFrame(spec, ctx, 0);
    expect(bottom).toBe(60);
  });
});

describe('video attribution false', () => {
  test('disables auto and manual credits and leaves the 40px safe bottom', () => {
    const { ctx, calls } = createMockCtx();
    let bottom = 0;
    let credits: readonly unknown[] = [];
    const spec = video({
      duration: 1,
      attribution: false,
      render: (f) => {
        bottom = f.safe.bottom;
        f.credit({ text: 'Auto' });
        f.attribution({ text: 'Immediate' });
        credits = f.credits;
      },
    });
    renderFrame(spec, ctx, 0);
    expect(bottom).toBe(40);
    expect(credits).toEqual([]);
    const texts = calls
      .filter((call) => call.name === 'fillText')
      .map((call) => String(call.args[0]));
    expect(texts).toEqual(['Immediate']);
  });
});

describe('layer sources metadata', () => {
  const credit = { text: 'Source credit' };

  test('all five layer factories expose attributed sources', () => {
    const basemapData = attachAttribution(
      { type: 'FeatureCollection', features: [] } as GeoJSONFeatureCollection,
      [credit],
    );
    const countries: GeoJSON = { type: 'FeatureCollection', features: [] };
    const borders: GeoJSON = { type: 'MultiLineString', coordinates: [] };
    const worldData = attachAttribution({ countries, borders }, [credit]);
    const path = attachAttribution(
      [
        [0, 0],
        [1, 0],
      ] as LonLat[],
      [credit],
    );
    expect(basemapLayer(basemapData).sources).toEqual([basemapData]);
    expect(worldLayer(worldData).sources).toEqual([worldData]);
    expect(createBakedBasemap([0, 0, 1, 1], basemapData, { width: 10 }).sources).toEqual([
      basemapData,
    ]);
    expect(transitLine({ points: path, stations: [] }).sources).toEqual([path]);
    const journey = journeyLayer({ mode: 'rail', points: path, start: 0, end: 1 });
    expect(journey.sources).toEqual([path]);
    expect(Object.keys(journey)).not.toContain('sources');
  });
});
