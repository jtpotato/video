import { describe, expect, test } from 'bun:test';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import {
  CACHE_FORMAT,
  CACHE_VERSION,
  clearCacheMemo,
  createCacheEnvelope,
  dataDir,
  dataFile,
  loadBrowserCachedJson,
  loadCachedJson,
  resolveCacheLocation,
} from '@video/data';

interface FetchCall {
  url: string;
  method: string;
}

function jsonResponse(payload: unknown): Response {
  return new Response(JSON.stringify(payload), {
    status: 200,
    headers: { 'Content-Type': 'application/json' },
  });
}

async function withFetch<T>(
  handler: (url: string, method: string) => Response,
  run: (calls: FetchCall[]) => Promise<T>,
): Promise<T> {
  const original = globalThis.fetch;
  const calls: FetchCall[] = [];
  globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input);
    const method = init?.method ?? 'GET';
    calls.push({ url, method });
    return handler(url, method);
  }) as typeof fetch;
  try {
    return await run(calls);
  } finally {
    globalThis.fetch = original;
  }
}

const currentSpec = (value: unknown): boolean =>
  (value as { osmSpec?: string }).osmSpec === 'current';

describe('browser data cache validation', () => {
  test('returns a valid cached file without requesting a refresh', async () => {
    await withFetch(
      () => jsonResponse({ osmSpec: 'current', features: [] }),
      async (calls) => {
        const data = await loadBrowserCachedJson('OSM basemap', {
          cache: 'http://localhost/src/data/basemap.json',
          validate: currentSpec,
        });
        expect(data).toEqual({ osmSpec: 'current', features: [] });
        expect(calls).toEqual([{ url: 'http://localhost/src/data/basemap.json', method: 'GET' }]);
      },
    );
  });

  test('asks the dev server to refresh a stale cache and returns the fresh file', async () => {
    const fresh = { osmSpec: 'current', features: [{ properties: { layer: 'ocean' } }] };
    const stale = { type: 'FeatureCollection', features: [{ properties: { layer: 'water' } }] };
    const url = 'http://localhost/src/data/ktx-busan-basemap.json';
    await withFetch(
      (_url, method) => (method === 'POST' ? jsonResponse(fresh) : jsonResponse(stale)),
      async (calls) => {
        const data = await loadBrowserCachedJson('OSM basemap', {
          cache: url,
          validate: currentSpec,
        });
        expect(data).toEqual(fresh);
        expect(calls).toEqual([
          { url, method: 'GET' },
          { url, method: 'POST' },
        ]);
      },
    );
  });
});

describe('browser data cache refresh failure', () => {
  test('keeps the stale cache when the refresh is unavailable', async () => {
    const originalWarn = console.warn;
    console.warn = () => {};
    const stale = { type: 'FeatureCollection', features: [] };
    try {
      await withFetch(
        (_url, method) =>
          method === 'POST'
            ? new Response('Failed to refresh cached data', { status: 502 })
            : jsonResponse(stale),
        async () => {
          const data = await loadBrowserCachedJson('OSM basemap', {
            cache: 'http://localhost/src/data/basemap.json',
            validate: currentSpec,
          });
          expect(data).toEqual(stale);
        },
      );
    } finally {
      console.warn = originalWarn;
    }
  });
});

function tempCache(): { dir: string; file: string } {
  const dir = mkdtempSync(join(tmpdir(), 'video-cache-'));
  return { dir, file: join(dir, 'cache.json') };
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

test('cache writes metadata and memoizes resolved values', async () => {
  const { dir, file } = tempCache();
  try {
    let calls = 0;
    const params = { bbox: [0, 0, 1, 1] };
    const fetchFresh = async () => {
      calls++;
      return { version: 1 };
    };
    const first = await loadCachedJson('test data', { cache: file, params }, fetchFresh);
    expect(first).toEqual({ version: 1 });
    expect(calls).toBe(1);
    const stored = JSON.parse(readFileSync(file, 'utf8'));
    expect(stored.cache).toEqual({
      format: CACHE_FORMAT,
      version: CACHE_VERSION,
      kind: 'test data',
      params,
    });
    expect(stored.data).toEqual({ version: 1 });
    writeFileSync(file, 'not json');
    const second = await loadCachedJson('test data', { cache: file, params }, fetchFresh);
    expect(second).toBe(first);
    expect(calls).toBe(1);
    clearCacheMemo();
    await expect(loadCachedJson('test data', { cache: file, params }, fetchFresh)).rejects.toThrow(
      /not valid JSON/,
    );
  } finally {
    clearCacheMemo();
    rmSync(dir, { recursive: true, force: true });
  }
});

test('cache refresh bypasses the memo and rewrites the cache', async () => {
  const { dir, file } = tempCache();
  try {
    let calls = 0;
    const params = { relationId: 1 };
    const fetchFresh = async () => ({ version: ++calls });
    expect(await loadCachedJson('test data', { cache: file, params }, fetchFresh)).toEqual({
      version: 1,
    });
    expect(await loadCachedJson('test data', { cache: file, params }, fetchFresh)).toEqual({
      version: 1,
    });
    expect(calls).toBe(1);
    expect(
      await loadCachedJson('test data', { cache: file, params, refresh: true }, fetchFresh),
    ).toEqual({ version: 2 });
    expect(calls).toBe(2);
    expect(await loadCachedJson('test data', { cache: file, params }, fetchFresh)).toEqual({
      version: 2,
    });
    expect(JSON.parse(readFileSync(file, 'utf8')).data).toEqual({ version: 2 });
  } finally {
    clearCacheMemo();
    rmSync(dir, { recursive: true, force: true });
  }
});

test('cache refetches when request params differ', async () => {
  const { dir, file } = tempCache();
  try {
    let calls = 0;
    const fetchFresh = async () => ({ fresh: ++calls });
    await loadCachedJson('test data', { cache: file, params: { bbox: [0, 0, 1, 1] } }, fetchFresh);
    expect(
      await loadCachedJson(
        'test data',
        { cache: file, params: { bbox: [2, 2, 3, 3] } },
        fetchFresh,
      ),
    ).toEqual({ fresh: 2 });
    expect(JSON.parse(readFileSync(file, 'utf8')).cache.params.bbox).toEqual([2, 2, 3, 3]);
  } finally {
    clearCacheMemo();
    rmSync(dir, { recursive: true, force: true });
  }
});

test('cache refetches when metadata kind or version differ', async () => {
  const { dir, file } = tempCache();
  try {
    let calls = 0;
    const fetchFresh = async () => ({ fresh: ++calls });
    const params = { bbox: [2, 2, 3, 3] };
    writeFileSync(file, JSON.stringify(createCacheEnvelope('other kind', {}, { old: true })));
    expect(await loadCachedJson('test data', { cache: file, params }, fetchFresh)).toEqual({
      fresh: 1,
    });
    writeFileSync(
      file,
      JSON.stringify({
        cache: {
          format: CACHE_FORMAT,
          version: CACHE_VERSION + 1,
          kind: 'test data',
          params,
        },
        data: { old: true },
      }),
    );
    clearCacheMemo();
    expect(await loadCachedJson('test data', { cache: file, params }, fetchFresh)).toEqual({
      fresh: 2,
    });
  } finally {
    clearCacheMemo();
    rmSync(dir, { recursive: true, force: true });
  }
});

test('cache accepts a legacy file once with a warning without fetching', async () => {
  const { dir, file } = tempCache();
  const { warnings, restore } = captureWarnings();
  try {
    writeFileSync(file, JSON.stringify({ version: 1 }));
    const validate = (value: unknown) => (value as { version?: number }).version === 1;
    const fetchFresh = async () => {
      throw new Error('should not fetch a valid legacy cache');
    };
    const first = await loadCachedJson<{ version: number }>(
      'test data',
      { cache: file, params: { bbox: [0, 0, 1, 1] }, validate },
      fetchFresh,
    );
    expect(first).toEqual({ version: 1 });
    const second = await loadCachedJson<{ version: number }>(
      'test data',
      { cache: file, params: { bbox: [2, 2, 3, 3] }, validate },
      fetchFresh,
    );
    expect(second).toEqual({ version: 1 });
    expect(warnings).toHaveLength(1);
    expect(warnings[0]).toContain('legacy cache format');
  } finally {
    restore();
    clearCacheMemo();
    rmSync(dir, { recursive: true, force: true });
  }
});

test('cache refetches an invalid legacy file and rewrites metadata', async () => {
  const { dir, file } = tempCache();
  try {
    writeFileSync(file, JSON.stringify({ version: 0 }));
    const data = await loadCachedJson(
      'test data',
      {
        cache: file,
        params: { bbox: [0, 0, 1, 1] },
        validate: (value) => (value as { version?: number }).version === 2,
      },
      async () => ({ version: 2 }),
    );
    expect(data).toEqual({ version: 2 });
    const stored = JSON.parse(readFileSync(file, 'utf8'));
    expect(stored.cache.params).toEqual({ bbox: [0, 0, 1, 1] });
    expect(stored.data).toEqual({ version: 2 });
  } finally {
    clearCacheMemo();
    rmSync(dir, { recursive: true, force: true });
  }
});

test('cache keeps raw files when params are omitted', async () => {
  const { dir, file } = tempCache();
  try {
    const data = await loadCachedJson(
      'generic',
      { cache: file, validate: (value) => (value as { version?: number }).version === 2 },
      async () => ({ version: 2 }),
    );
    expect(data).toEqual({ version: 2 });
    expect(JSON.parse(readFileSync(file, 'utf8'))).toEqual({ version: 2 });
  } finally {
    clearCacheMemo();
    rmSync(dir, { recursive: true, force: true });
  }
});

test('browser cache returns a matching metadata envelope without refreshing', async () => {
  const params = { bbox: [0, 0, 1, 1] };
  const envelope = createCacheEnvelope('OSM basemap', params, { features: [] });
  const url = 'http://localhost/src/data/basemap.json';
  await withFetch(
    () => jsonResponse(envelope),
    async (calls) => {
      const data = await loadBrowserCachedJson('OSM basemap', { cache: url, params });
      expect(data).toEqual({ features: [] });
      expect(calls).toEqual([{ url, method: 'GET' }]);
    },
  );
});

test('browser cache asks the dev server to refresh when params differ', async () => {
  const stale = createCacheEnvelope('OSM basemap', { bbox: [0, 0, 1, 1] }, { features: [] });
  const fresh = createCacheEnvelope(
    'OSM basemap',
    { bbox: [2, 2, 3, 3] },
    { features: [{ properties: { layer: 'water' } }] },
  );
  const url = 'http://localhost/src/data/basemap.json';
  await withFetch(
    (_url, method) => (method === 'POST' ? jsonResponse(fresh) : jsonResponse(stale)),
    async (calls) => {
      const data = await loadBrowserCachedJson('OSM basemap', {
        cache: url,
        params: { bbox: [2, 2, 3, 3] },
      });
      expect(data).toEqual(fresh.data);
      expect(calls).toEqual([
        { url, method: 'GET' },
        { url, method: 'POST' },
      ]);
    },
  );
});

test('browser cache unwraps a stale envelope when the refresh fails', async () => {
  const { restore } = captureWarnings();
  const stale = createCacheEnvelope('OSM basemap', { bbox: [0, 0, 1, 1] }, { features: [] });
  try {
    await withFetch(
      (_url, method) =>
        method === 'POST'
          ? new Response('Failed to refresh cached data', { status: 502 })
          : jsonResponse(stale),
      async () => {
        const data = await loadBrowserCachedJson('OSM basemap', {
          cache: 'http://localhost/src/data/basemap.json',
          params: { bbox: [2, 2, 3, 3] },
        });
        expect(data).toEqual({ features: [] });
      },
    );
  } finally {
    restore();
  }
});

test('cache mismatch fallback returns unwrapped data and names the changed param', async () => {
  const { dir, file } = tempCache();
  const { warnings, restore } = captureWarnings();
  try {
    writeFileSync(
      file,
      JSON.stringify(createCacheEnvelope('test data', { bbox: [0, 0, 1, 1] }, { version: 1 })),
    );
    const data = await loadCachedJson<{ version: number }>(
      'test data',
      { cache: file, params: { bbox: [2, 2, 3, 3] } },
      async () => {
        throw new TypeError('fetch failed');
      },
    );
    expect(data).toEqual({ version: 1 });
    expect(warnings).toHaveLength(1);
    expect(warnings[0]).toContain('Falling back to cached test data');
    expect(warnings[0]).toContain('request parameter "bbox[0]" changed');
  } finally {
    restore();
    clearCacheMemo();
    rmSync(dir, { recursive: true, force: true });
  }
});

test('cache re-validates memoized values before reusing them', async () => {
  const { dir, file } = tempCache();
  try {
    let calls = 0;
    let accept = true;
    const options = { cache: file, params: { bbox: [0, 0, 1, 1] }, validate: () => accept };
    const fetchFresh = async () => ({ fresh: ++calls });
    expect(await loadCachedJson('test data', options, fetchFresh)).toEqual({ fresh: 1 });
    accept = false;
    expect(await loadCachedJson('test data', options, fetchFresh)).toEqual({ fresh: 2 });
    expect(calls).toBe(2);
  } finally {
    clearCacheMemo();
    rmSync(dir, { recursive: true, force: true });
  }
});

describe('dataDir and dataFile helpers', () => {
  test('resolve src/data/ from modules anywhere under src/', () => {
    expect(dataDir('file:///project/videos/demo/src/scene.ts').href).toBe(
      'file:///project/videos/demo/src/data/',
    );
    expect(dataDir('file:///project/videos/demo/src/data/line4.ts').href).toBe(
      'file:///project/videos/demo/src/data/',
    );
    expect(dataFile('geology.json', 'file:///project/videos/demo/src/scene.ts').href).toBe(
      'file:///project/videos/demo/src/data/geology.json',
    );
    expect(dataFile('ktx/region.json', 'file:///project/videos/demo/src/data/line4.ts').href).toBe(
      'file:///project/videos/demo/src/data/ktx/region.json',
    );
  });

  test('rejects modules outside src/ and escaping file names', () => {
    expect(() => dataDir('file:///project/videos/demo/scripts/fetch.ts')).toThrow(/\/src\//);
    const meta = 'file:///project/videos/demo/src/scene.ts';
    expect(() => dataFile('/etc/passwd', meta)).toThrow(/relative to src\/data/);
    expect(() => dataFile('file:///tmp/x.json', meta)).toThrow(/relative to src\/data/);
    expect(() => dataFile('https://example.com/x.json', meta)).toThrow(/relative to src\/data/);
    expect(() => dataFile('../escape.json', meta)).toThrow(/inside src\/data/);
    expect(() => dataFile('a/../../escape.json', meta)).toThrow(/inside src\/data/);
    expect(() => dataFile('', meta)).toThrow(/non-empty/);
  });
});

describe('resolveCacheLocation', () => {
  test('prefers cache over dir and appends a slash to dir when missing', () => {
    const explicit = resolveCacheLocation(
      { cache: 'file:///tmp/custom.json', dir: 'file:///tmp/dir' },
      'geology.json',
      'loadGeology',
    );
    expect(String(explicit.cache)).toBe('file:///tmp/custom.json');
    const fromDir = resolveCacheLocation({ dir: 'file:///tmp/dir' }, 'geology.json', 'loadGeology');
    expect((fromDir.cache as URL).href).toBe('file:///tmp/dir/geology.json');
    const urlDir = resolveCacheLocation(
      { dir: new URL('file:///tmp/url-dir/') },
      'route-1.json',
      'loadOsmRoute',
    );
    expect((urlDir.cache as URL).href).toBe('file:///tmp/url-dir/route-1.json');
  });

  test('throws a message naming dataFile and dataDir when neither is given', () => {
    expect(() => resolveCacheLocation({}, 'geology.json', 'loadGeology')).toThrow(
      'loadGeology() needs a cache file: pass cache: dataFile("geology.json", import.meta.url) or dir: dataDir(import.meta.url)',
    );
  });
});

describe('browser cache errors', () => {
  test('mentions dataFile when the cache has no browser URL', async () => {
    await expect(loadBrowserCachedJson('OSM basemap', { cache: 'relative.json' })).rejects.toThrow(
      /dataFile\("/,
    );
    await expect(loadBrowserCachedJson('OSM basemap', {})).rejects.toThrow(/dataFile\("/);
  });
});
