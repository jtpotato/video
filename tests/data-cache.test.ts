import { describe, expect, test } from 'bun:test';

import { loadBrowserCachedJson } from '@video/data';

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
