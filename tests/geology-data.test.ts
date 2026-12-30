import { describe, expect, test } from 'bun:test';
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';

import {
  attributionOf,
  clearCacheMemo,
  DEFAULT_GEOLOGY_SIMPLIFY_METRES,
  fetchKigamGeology,
  GEOLOGY_SPEC_VERSION,
  type GeologyData,
  GRANITE_UNIT_CODES,
  isGraniteCode,
  isGraniteFeature,
  isGraniteUnit,
  KIGAM_ATTRIBUTION,
  KIGAM_FAULT_LAYER,
  KIGAM_LITHO_LAYER,
  KIGAM_WFS_ENDPOINT,
  kigamCategories,
  type KigamCategory,
  kigamCategory,
  kigamStoryData,
  loadGeology,
  summarizeUnits,
  type WithAttribution,
  withAttribution,
} from '@video/data';
import type { GeoJSONFeatureCollection, LonLat } from '@video/renderer';

const bbox: [number, number, number, number] = [126.6, 37.35, 127.35, 37.85];

function lithoFeature(
  code: string,
  ring: LonLat[],
  extra: Record<string, unknown> = {},
): Record<string, unknown> {
  return {
    type: 'Feature',
    geometry: { type: 'Polygon', coordinates: [ring] },
    properties: {
      기호: code,
      시대: '중생대',
      지층: '흑운모화강암',
      대표암상: 'biotite granite',
      mapname: '서울',
      mapidx: 'S01',
      symnum: '010101',
      ...extra,
    },
  };
}

function faultFeature(coords: LonLat[]): Record<string, unknown> {
  return {
    type: 'Feature',
    geometry: { type: 'LineString', coordinates: coords },
    properties: { 유형: '추정단층', 경사각: 65, 설명: '<p>inferred</p>', 도폭: '서울' },
  };
}

const square: LonLat[] = [
  [127, 37.5],
  [127.01, 37.5],
  [127.01, 37.51],
  [127, 37.51],
  [127, 37.5],
];

const lithoPayload = {
  type: 'FeatureCollection',
  features: [
    lithoFeature('Jbgr', square),
    lithoFeature('Qa', square, { 지층: '충적층', 대표암상: 'alluvium', mapname: '고양' }),
    lithoFeature('Jbgr', square),
  ],
};

const faultPayload = {
  type: 'FeatureCollection',
  features: [
    faultFeature([
      [127, 37.5],
      [127.0001, 37.5],
      [127.0002, 37.5],
      [127.001, 37.5],
    ]),
  ],
};

interface SeenRequest {
  url: string;
  headers: Record<string, string>;
}

function kigamFetch(seen: SeenRequest[] = []): typeof fetch {
  return (async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input);
    seen.push({ url, headers: (init?.headers ?? {}) as Record<string, string> });
    const payload = url.includes('litho') ? lithoPayload : faultPayload;
    return new Response(JSON.stringify(payload), { status: 200 });
  }) as unknown as typeof fetch;
}

function tempCache(): { dir: string; file: string } {
  const dir = mkdtempSync(join(tmpdir(), 'video-geology-data-'));
  return { dir, file: join(dir, 'geology.json') };
}

function storedJson(data: object): Record<string, unknown> {
  const { attribution: _attribution, ...rest } = data as { attribution?: unknown };
  return rest;
}

function storedEnvelope(file: string): {
  cache: { kind: string; params: Record<string, unknown> };
  data: unknown;
} {
  return JSON.parse(readFileSync(file, 'utf8'));
}

function captureWarnings(): { warnings: string[]; restore: () => void } {
  const warnings: string[] = [];
  const original = console.warn;
  console.warn = (message: unknown) => warnings.push(String(message));
  return {
    warnings,
    restore: () => {
      console.warn = original;
    },
  };
}

function compactFeature(
  code: string,
  sheet: string,
  lithology: string,
  rock: string,
): GeoJSONFeatureCollection['features'][number] {
  return {
    type: 'Feature',
    geometry: { type: 'Polygon', coordinates: [square] },
    properties: { code, era: '중생대', lithology, rock, sheet, sheetId: 'S01', symnum: '010101' },
  };
}

describe('fetchKigamGeology WFS request', () => {
  test('queries both layers with browser headers and maps Korean properties', async () => {
    const seen: SeenRequest[] = [];
    const data = await fetchKigamGeology(bbox, { fetchImpl: kigamFetch(seen) });
    expect(seen).toHaveLength(2);
    const lithoRequest = seen.find((request) => request.url.includes(KIGAM_LITHO_LAYER))!;
    const faultRequest = seen.find((request) => request.url.includes(KIGAM_FAULT_LAYER))!;
    expect(lithoRequest.url).toContain('bbox=126.6,37.35,127.35,37.85,EPSG:4326');
    expect(lithoRequest.headers.Referer).toBe('https://data.kigam.re.kr/');
    expect(lithoRequest.headers['User-Agent']).toContain('Mozilla/5.0');
    expect(faultRequest.headers.Referer).toBe('https://data.kigam.re.kr/');
    expect(data.lithology.features[0]!.properties).toEqual({
      code: 'Jbgr',
      era: '중생대',
      lithology: '흑운모화강암',
      rock: 'biotite granite',
      sheet: '서울',
      sheetId: 'S01',
      symnum: '010101',
    });
    expect(data.faults.features[0]!.properties).toEqual({
      kind: '추정단층',
      dip: 65,
      note: 'inferred',
      sheet: '서울',
    });
  });
});

describe('fetchKigamGeology simplification', () => {
  test('simplifies geometry at the metre tolerance and keeps line endpoints', async () => {
    const data = await fetchKigamGeology(bbox, { fetchImpl: kigamFetch() });
    const line = data.faults.features[0]!.geometry!;
    expect(line.type).toBe('LineString');
    if (line.type === 'LineString') {
      expect(line.coordinates).toEqual([
        [127, 37.5],
        [127.001, 37.5],
      ]);
    }
    const ring = data.lithology.features[0]!.geometry!;
    expect(ring.type).toBe('Polygon');
    if (ring.type === 'Polygon') {
      expect(ring.coordinates[0]!.length).toBeGreaterThanOrEqual(4);
      expect(ring.coordinates[0]![0]).toEqual(ring.coordinates[0]!.at(-1)!);
    }
  });

  test('disabling simplification preserves every vertex', async () => {
    const data = await fetchKigamGeology(bbox, {
      fetchImpl: kigamFetch(),
      simplifyMetres: 0,
    });
    const line = data.faults.features[0]!.geometry!;
    if (line.type === 'LineString') {
      expect(line.coordinates).toHaveLength(4);
    }
  });
});

describe('loadGeology fetch', () => {
  test('returns data with the KIGAM attribution and caches metadata with the data', async () => {
    const { dir, file } = tempCache();
    try {
      const geology = await loadGeology(bbox, { cache: file, fetchImpl: kigamFetch() });
      expect(geology.attribution).toEqual([KIGAM_ATTRIBUTION]);
      expect(geology.attribution[0]!.licence).toBe('CC BY-NC');
      expect(geology.attribution[0]!.text).toContain('KIGAM');
      expect(geology.lithology.features).toHaveLength(3);
      const stored = storedEnvelope(file);
      expect(stored.cache.kind).toBe('KIGAM geology');
      expect(stored.cache.params).toEqual({
        bbox,
        simplifyMetres: DEFAULT_GEOLOGY_SIMPLIFY_METRES,
        endpoint: KIGAM_WFS_ENDPOINT,
        spec: GEOLOGY_SPEC_VERSION,
      });
      expect(stored.data).toEqual(storedJson(geology));
    } finally {
      clearCacheMemo();
      rmSync(dir, { recursive: true, force: true });
    }
  });
});

describe('loadGeology cache', () => {
  test('reads an existing legacy cache without fetching, re-attaches attribution, and warns once', async () => {
    const { dir, file } = tempCache();
    const { warnings, restore } = captureWarnings();
    try {
      const cached = {
        lithology: { type: 'FeatureCollection' as const, features: [] },
        faults: { type: 'FeatureCollection' as const, features: [] },
      };
      writeFileSync(file, JSON.stringify(cached));
      let called = false;
      const fetchImpl = (async () => {
        called = true;
        return new Response('{}');
      }) as unknown as typeof fetch;
      const geology = await loadGeology(bbox, { cache: file, fetchImpl });
      expect(geology).toEqual({ ...cached, attribution: [KIGAM_ATTRIBUTION] });
      expect(called).toBe(false);
      expect(existsSync(file)).toBe(true);
      expect(warnings).toHaveLength(1);
      expect(warnings[0]).toContain('legacy cache format');
    } finally {
      restore();
      clearCacheMemo();
      rmSync(dir, { recursive: true, force: true });
    }
  });
});

test('loadGeology refetches when the bbox changes', async () => {
  const { dir, file } = tempCache();
  try {
    let calls = 0;
    const fetchImpl = (async (input: RequestInfo | URL) => {
      calls++;
      const url = String(input);
      const payload = url.includes('litho') ? lithoPayload : faultPayload;
      return new Response(JSON.stringify(payload), { status: 200 });
    }) as unknown as typeof fetch;
    await loadGeology(bbox, { cache: file, fetchImpl });
    const other: [number, number, number, number] = [126.8, 37.4, 127.1, 37.6];
    await loadGeology(other, { cache: file, fetchImpl });
    expect(calls).toBe(4);
    expect(storedEnvelope(file).cache.params.bbox).toEqual(other);
  } finally {
    clearCacheMemo();
    rmSync(dir, { recursive: true, force: true });
  }
});

test('loadGeology refetches when simplifyMetres or endpoint changes', async () => {
  const { dir, file } = tempCache();
  try {
    let calls = 0;
    const fetchImpl = (async (input: RequestInfo | URL) => {
      calls++;
      const url = String(input);
      const payload = url.includes('litho') ? lithoPayload : faultPayload;
      return new Response(JSON.stringify(payload), { status: 200 });
    }) as unknown as typeof fetch;
    await loadGeology(bbox, { cache: file, fetchImpl });
    await loadGeology(bbox, { cache: file, simplifyMetres: 0, fetchImpl });
    expect(calls).toBe(4);
    expect(storedEnvelope(file).cache.params.simplifyMetres).toBe(0);
    await loadGeology(bbox, {
      cache: file,
      simplifyMetres: 0,
      endpoint: 'https://wfs.test/ows',
      fetchImpl,
    });
    expect(calls).toBe(6);
    expect(storedEnvelope(file).cache.params.endpoint).toBe('https://wfs.test/ows');
  } finally {
    clearCacheMemo();
    rmSync(dir, { recursive: true, force: true });
  }
});

test('loadGeology refetches an invalid legacy cache', async () => {
  const { dir, file } = tempCache();
  try {
    writeFileSync(file, JSON.stringify({ lithology: { type: 'FeatureCollection' } }));
    const geology = await loadGeology(bbox, { cache: file, fetchImpl: kigamFetch() });
    expect(geology.lithology.features).toHaveLength(3);
    expect(storedEnvelope(file).cache.params.bbox).toEqual(bbox);
  } finally {
    clearCacheMemo();
    rmSync(dir, { recursive: true, force: true });
  }
});

describe('granite unit set', () => {
  test('covers the Seoul plutons and excludes background units', () => {
    expect(GRANITE_UNIT_CODES).toContain('Jbgr');
    expect(GRANITE_UNIT_CODES).toContain('Jsgr');
    expect(GRANITE_UNIT_CODES).toContain('Jdgr');
    expect(isGraniteUnit('Jbgr')).toBe(true);
    expect(isGraniteUnit('Qa')).toBe(false);
    expect(isGraniteUnit(undefined)).toBe(false);
  });
});

describe('summarizeUnits', () => {
  test('aggregates area, sheets, and granite flags per code', () => {
    const lithology: GeoJSONFeatureCollection = {
      type: 'FeatureCollection',
      features: [
        compactFeature('Jbgr', '서울', '흑운모화강암', 'biotite granite'),
        compactFeature('Jbgr', '고양', '흑운모화강암', 'biotite granite'),
        compactFeature('Qa', '서울', '충적층', 'alluvium'),
      ],
    };
    const units = summarizeUnits(lithology);
    expect(units.map((unit) => unit.code)).toEqual(['Jbgr', 'Qa']);
    const granite = units[0]!;
    expect(granite.granite).toBe(true);
    expect(granite.sheets).toEqual(['고양', '서울'].sort());
    const expected = 2 * 0.01 * 111.32 * Math.cos((37.505 * Math.PI) / 180) * 0.01 * 110.574;
    expect(granite.areaKm2).toBeCloseTo(expected, 2);
    expect(units[1]!.granite).toBe(false);
  });
});

describe('geology bounds normalization', () => {
  test('fetchKigamGeology accepts object bounds and ignores padding', async () => {
    const seen: SeenRequest[] = [];
    await fetchKigamGeology(
      { west: 126.6, south: 37.35, east: 127.35, north: 37.85, padding: 0.2 },
      { fetchImpl: kigamFetch(seen) },
    );
    const litho = seen.find((request) => request.url.includes(KIGAM_LITHO_LAYER))!;
    expect(litho.url).toContain('bbox=126.6,37.35,127.35,37.85,EPSG:4326');
  });

  test('tuple and object bounds share canonical cache params and reuse the cache', async () => {
    const { dir, file } = tempCache();
    try {
      let calls = 0;
      const fetchImpl = (async (input: RequestInfo | URL) => {
        calls++;
        const url = String(input);
        return new Response(JSON.stringify(url.includes('litho') ? lithoPayload : faultPayload), {
          status: 200,
        });
      }) as unknown as typeof fetch;
      await loadGeology(
        { west: 126.6, south: 37.35, east: 127.35, north: 37.85, padding: 0.15 },
        { cache: file, fetchImpl },
      );
      expect(calls).toBe(2);
      expect(storedEnvelope(file).cache.params.bbox).toEqual(bbox);
      clearCacheMemo();
      await loadGeology(bbox, { cache: file, fetchImpl });
      expect(calls).toBe(2);
    } finally {
      clearCacheMemo();
      rmSync(dir, { recursive: true, force: true });
    }
  });
});

describe('geology cache directory', () => {
  test('loadGeology defaults the cache file under dir to geology.json', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'video-geology-dir-'));
    try {
      const geology = await loadGeology(bbox, {
        dir: pathToFileURL(`${dir}/`),
        fetchImpl: kigamFetch(),
      });
      expect(geology.lithology.features).toHaveLength(3);
      expect(existsSync(join(dir, 'geology.json'))).toBe(true);
      expect(storedEnvelope(join(dir, 'geology.json')).cache.kind).toBe('KIGAM geology');
    } finally {
      clearCacheMemo();
      rmSync(dir, { recursive: true, force: true });
    }
  });
});

describe('loadGeology attribution tagging', () => {
  test('tags lithology and faults non-enumerably and keeps top-level attribution enumerable', async () => {
    const { dir, file } = tempCache();
    try {
      const geology = await loadGeology(bbox, { cache: file, fetchImpl: kigamFetch() });
      expect(geology.attribution).toEqual([KIGAM_ATTRIBUTION]);
      expect(Object.getOwnPropertyDescriptor(geology, 'attribution')?.enumerable).toBe(true);
      for (const piece of [geology.lithology, geology.faults]) {
        expect(attributionOf(piece)).toEqual([KIGAM_ATTRIBUTION]);
        expect(Object.getOwnPropertyDescriptor(piece, 'attribution')?.enumerable).toBe(false);
        expect(Object.keys(piece)).not.toContain('attribution');
      }
      const serialized = JSON.parse(JSON.stringify(geology));
      expect(serialized.attribution).toEqual([KIGAM_ATTRIBUTION]);
      expect(serialized.lithology.attribution).toBeUndefined();
    } finally {
      clearCacheMemo();
      rmSync(dir, { recursive: true, force: true });
    }
  });
});

describe('kigamCategory typing and granite naming', () => {
  function feature(code: string, era: string): Parameters<typeof kigamCategory>[0] {
    return { type: 'Feature', properties: { code, era }, geometry: null };
  }

  test('returns KigamCategory keys for every category', () => {
    const cases: [string, string, KigamCategory][] = [
      ['Jbgr', '중생대', 'Jbgr'],
      ['Jsgr', '중생대', 'Jsgr'],
      ['Jdgr', '중생대', 'Jdgr'],
      ['Jgbgr', '중생대', 'granite'],
      ['수계', '', 'water'],
      ['Qa', '신생대 제4기', 'alluvium'],
      ['PCEbgn', '선캄브리아', 'gneiss'],
      ['Kct', '백악기', 'other'],
    ];
    for (const [code, era, expected] of cases) {
      const category: KigamCategory = kigamCategory(feature(code, era));
      expect(category).toBe(expected);
      expect(kigamCategories[category].color).toBeTruthy();
    }
  });

  test('isGraniteCode and isGraniteFeature stay distinct with a deprecated alias', () => {
    expect(isGraniteCode('Jbgr')).toBe(true);
    expect(isGraniteCode('Qa')).toBe(false);
    expect(isGraniteCode(undefined)).toBe(false);
    expect(isGraniteFeature(feature('Jbgr', ''))).toBe(true);
    expect(isGraniteFeature(feature('Qa', ''))).toBe(false);
    const alias: typeof isGraniteCode = isGraniteUnit;
    expect(alias('Jsgr')).toBe(true);
    expect(alias('Qa')).toBe(false);
  });
});

describe('kigamStoryData preset', () => {
  const lithology = lithoPayload as unknown as GeoJSONFeatureCollection;
  const faults = faultPayload as unknown as GeoJSONFeatureCollection;
  const geology: GeologyData = { lithology, faults };

  test('builds data, categories, classifier, and default KIGAM attribution', () => {
    const preset = kigamStoryData(geology);
    expect(preset.categories).toBe(kigamCategories);
    expect(preset.classify).toBe(kigamCategory);
    expect(preset.attribution).toEqual([KIGAM_ATTRIBUTION]);
    expect(preset.data).not.toBe(lithology);
    expect(preset.data.features).toBe(lithology.features);
    expect(attributionOf(preset.data)).toEqual([KIGAM_ATTRIBUTION]);
    expect(Object.getOwnPropertyDescriptor(preset.data, 'attribution')?.enumerable).toBe(false);
  });

  test('uses source attribution when non-empty and falls back when empty', () => {
    const custom = [{ text: 'Custom geology', licence: 'CC0' }];
    const tagged: WithAttribution<GeologyData> = withAttribution(geology, [KIGAM_ATTRIBUTION]);
    const fromSource = kigamStoryData(tagged);
    expect(fromSource.attribution).toEqual([KIGAM_ATTRIBUTION]);
    const fromCustom = kigamStoryData({ lithology, attribution: custom });
    expect(fromCustom.attribution).toEqual(custom);
    expect(fromCustom.attribution).not.toBe(custom);
    expect(attributionOf(fromCustom.data)).toEqual(custom);
    const fromEmpty = kigamStoryData({ lithology, attribution: [] });
    expect(fromEmpty.attribution).toEqual([KIGAM_ATTRIBUTION]);
  });
});
