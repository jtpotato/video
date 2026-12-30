import { describe, expect, test } from 'bun:test';

import {
  createHostLimiter,
  DEFAULT_USER_AGENT,
  fetchWithRetry,
  HttpError,
  TRANSIENT_HTTP_STATUSES,
  withHostLimit,
} from '../packages/data/src/http.ts';

const RESOURCE_URL = 'https://api.test/resource';

interface Deferred<T> {
  promise: Promise<T>;
  resolve: (value: T) => void;
}

function deferred<T>(): Deferred<T> {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((settle) => {
    resolve = settle;
  });
  return { promise, resolve };
}

function sleepRecorder(): { delays: number[]; sleep: (ms: number) => Promise<void> } {
  const delays: number[] = [];
  return {
    delays,
    sleep: async (ms) => {
      delays.push(ms);
    },
  };
}

function okResponse(): Response {
  return new Response('{"ok":true}', { status: 200 });
}

describe('fetchWithRetry backoff', () => {
  test('retries transient statuses with exponential backoff and returns the success', async () => {
    const statuses = [429, 503, 200];
    let calls = 0;
    const fetchImpl = (async () => {
      const status = statuses[calls++]!;
      return status === 200 ? okResponse() : new Response('busy', { status });
    }) as unknown as typeof fetch;
    const { delays, sleep } = sleepRecorder();
    const response = await fetchWithRetry(RESOURCE_URL, {
      fetchImpl,
      sleepImpl: sleep,
      retryDelayMs: 100,
      jitterMs: 0,
    });
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ ok: true });
    expect(calls).toBe(3);
    expect(delays).toEqual([100, 200]);
  });
});

describe('fetchWithRetry jitter', () => {
  test('adds jitter to the exponential backoff within the configured cap', async () => {
    let calls = 0;
    const fetchImpl = (async () => {
      calls++;
      return calls < 3 ? new Response('busy', { status: 503 }) : okResponse();
    }) as unknown as typeof fetch;
    const { delays, sleep } = sleepRecorder();
    await fetchWithRetry(RESOURCE_URL, {
      fetchImpl,
      sleepImpl: sleep,
      retryDelayMs: 100,
      jitterMs: 50,
    });
    expect(delays).toHaveLength(2);
    expect(delays[0]!).toBeGreaterThanOrEqual(100);
    expect(delays[0]!).toBeLessThanOrEqual(150);
    expect(delays[1]!).toBeGreaterThanOrEqual(200);
    expect(delays[1]!).toBeLessThanOrEqual(250);
  });
});

describe('fetchWithRetry transient statuses', () => {
  test('retries every transient status in the shared set', async () => {
    for (const status of [408, 425, 429, 500, 502, 503, 504]) {
      let calls = 0;
      const fetchImpl = (async () => {
        calls++;
        return calls === 1 ? new Response('busy', { status }) : okResponse();
      }) as unknown as typeof fetch;
      const response = await fetchWithRetry(RESOURCE_URL, {
        fetchImpl,
        retryDelayMs: 0,
        jitterMs: 0,
        sleepImpl: async () => {},
      });
      expect(response.status).toBe(200);
      expect(calls).toBe(2);
    }
    expect([...TRANSIENT_HTTP_STATUSES].sort((a, b) => a - b)).toEqual([
      408, 425, 429, 500, 502, 503, 504,
    ]);
  });
});

describe('fetchWithRetry exhaustion', () => {
  test('reports status, body, and attempts after exhausting retries', async () => {
    let calls = 0;
    const fetchImpl = (async () => {
      calls++;
      return new Response('busy', { status: 503 });
    }) as unknown as typeof fetch;
    const { delays, sleep } = sleepRecorder();
    const error = (await fetchWithRetry(RESOURCE_URL, {
      fetchImpl,
      sleepImpl: sleep,
      retries: 2,
      retryDelayMs: 0,
      jitterMs: 0,
    }).catch((caught) => caught)) as HttpError;
    expect(error).toBeInstanceOf(HttpError);
    expect(error.kind).toBe('status');
    expect(error.status).toBe(503);
    expect(error.body).toBe('busy');
    expect(error.transient).toBe(true);
    expect(error.attempts).toBe(3);
    expect(error.message).toContain('HTTP 503');
    expect(error.message).toContain('after 3 attempts');
    expect(calls).toBe(3);
    expect(delays).toEqual([0, 0]);
  });
});

describe('fetchWithRetry Retry-After', () => {
  test('honours Retry-After seconds and caps it at maxRetryDelayMs', async () => {
    let calls = 0;
    const fetchImpl = (async () => {
      calls++;
      return calls === 1
        ? new Response('slow down', { status: 429, headers: { 'Retry-After': '2' } })
        : okResponse();
    }) as unknown as typeof fetch;
    const { delays, sleep } = sleepRecorder();
    await fetchWithRetry(RESOURCE_URL, {
      fetchImpl,
      sleepImpl: sleep,
      maxRetryDelayMs: 1500,
      jitterMs: 0,
    });
    expect(calls).toBe(2);
    expect(delays).toEqual([1500]);
  });

  test('honours an HTTP-date Retry-After and caps it at maxRetryDelayMs', async () => {
    let calls = 0;
    const fetchImpl = (async () => {
      calls++;
      const retryAt = new Date(Date.now() + 60_000).toUTCString();
      return calls === 1
        ? new Response('later', { status: 503, headers: { 'Retry-After': retryAt } })
        : okResponse();
    }) as unknown as typeof fetch;
    const { delays, sleep } = sleepRecorder();
    await fetchWithRetry(RESOURCE_URL, {
      fetchImpl,
      sleepImpl: sleep,
      maxRetryDelayMs: 2500,
      jitterMs: 0,
    });
    expect(calls).toBe(2);
    expect(delays).toEqual([2500]);
  });
});

describe('fetchWithRetry non-retryable statuses', () => {
  test('never retries 400, 401, 403, or 404 responses', async () => {
    for (const status of [400, 401, 403, 404]) {
      let calls = 0;
      const fetchImpl = (async () => {
        calls++;
        return new Response('nope', { status });
      }) as unknown as typeof fetch;
      const { delays, sleep } = sleepRecorder();
      const error = (await fetchWithRetry(RESOURCE_URL, {
        fetchImpl,
        sleepImpl: sleep,
        retries: 3,
        retryDelayMs: 10,
        jitterMs: 0,
      }).catch((caught) => caught)) as HttpError;
      expect(error).toBeInstanceOf(HttpError);
      expect(error.kind).toBe('status');
      expect(error.status).toBe(status);
      expect(error.transient).toBe(false);
      expect(error.attempts).toBe(1);
      expect(calls).toBe(1);
      expect(delays).toEqual([]);
    }
  });
});

describe('fetchWithRetry timeouts', () => {
  test('aborts a timed-out attempt and retries it', async () => {
    let calls = 0;
    const signals: AbortSignal[] = [];
    const fetchImpl = (async (_input: RequestInfo | URL, init?: RequestInit) => {
      calls++;
      signals.push(init!.signal!);
      if (calls === 1) {
        return await new Promise<Response>(() => {});
      }
      return okResponse();
    }) as unknown as typeof fetch;
    const { sleep } = sleepRecorder();
    const response = await fetchWithRetry(RESOURCE_URL, {
      fetchImpl,
      sleepImpl: sleep,
      timeoutMs: 20,
      retryDelayMs: 0,
      jitterMs: 0,
    });
    expect(response.status).toBe(200);
    expect(calls).toBe(2);
    expect(signals[0]!.aborted).toBe(true);
  });
});

describe('fetchWithRetry timeout exhaustion', () => {
  test('throws a timeout HttpError when every attempt times out', async () => {
    const fetchImpl = (async () => new Promise<Response>(() => {})) as unknown as typeof fetch;
    const { sleep } = sleepRecorder();
    const error = (await fetchWithRetry(RESOURCE_URL, {
      fetchImpl,
      sleepImpl: sleep,
      timeoutMs: 10,
      retries: 1,
      retryDelayMs: 0,
      jitterMs: 0,
    }).catch((caught) => caught)) as HttpError;
    expect(error).toBeInstanceOf(HttpError);
    expect(error.kind).toBe('timeout');
    expect(error.transient).toBe(true);
    expect(error.attempts).toBe(2);
    expect(error.message).toContain('timed out');
  });
});

describe('fetchWithRetry network errors', () => {
  test('retries transient network errors', async () => {
    let calls = 0;
    const flaky = (async () => {
      calls++;
      if (calls === 1) {
        throw new TypeError('fetch failed');
      }
      return okResponse();
    }) as unknown as typeof fetch;
    const { sleep } = sleepRecorder();
    const response = await fetchWithRetry(RESOURCE_URL, {
      fetchImpl: flaky,
      sleepImpl: sleep,
      retryDelayMs: 0,
      jitterMs: 0,
    });
    expect(response.status).toBe(200);
    expect(calls).toBe(2);
  });
});

describe('fetchWithRetry unreachable hosts', () => {
  test('fails fast on unreachable hosts', async () => {
    let refusedCalls = 0;
    const refused = (async () => {
      refusedCalls++;
      throw Object.assign(new TypeError('ECONNREFUSED'), { code: 'ECONNREFUSED' });
    }) as unknown as typeof fetch;
    const { sleep } = sleepRecorder();
    const error = (await fetchWithRetry(RESOURCE_URL, {
      fetchImpl: refused,
      sleepImpl: sleep,
      retries: 3,
      retryDelayMs: 0,
      jitterMs: 0,
    }).catch((caught) => caught)) as HttpError;
    expect(error).toBeInstanceOf(HttpError);
    expect(error.kind).toBe('network');
    expect(error.transient).toBe(false);
    expect(refusedCalls).toBe(1);
  });
});

describe('fetchWithRetry option validation', () => {
  test('validates retry and delay options before fetching', async () => {
    let calls = 0;
    const fetchImpl = (async () => {
      calls++;
      return okResponse();
    }) as unknown as typeof fetch;
    await expect(fetchWithRetry(RESOURCE_URL, { fetchImpl, retries: -1 })).rejects.toThrow(
      /non-negative integer/,
    );
    await expect(fetchWithRetry(RESOURCE_URL, { fetchImpl, retryDelayMs: -1 })).rejects.toThrow(
      /non-negative/,
    );
    expect(calls).toBe(0);
  });
});

describe('fetchWithRetry headers', () => {
  test('sends the default User-Agent and lets callers override headers', async () => {
    const seen: Record<string, string>[] = [];
    const fetchImpl = (async (_input: RequestInfo | URL, init?: RequestInit) => {
      seen.push({ ...(init?.headers as Record<string, string>) });
      return okResponse();
    }) as unknown as typeof fetch;
    await fetchWithRetry(RESOURCE_URL, { fetchImpl });
    await fetchWithRetry(RESOURCE_URL, {
      fetchImpl,
      headers: { 'User-Agent': 'custom/1.0', Accept: 'application/json' },
    });
    expect(DEFAULT_USER_AGENT).toBe('video-renderer-data/0.1 (+https://github.com/jtpotato/video)');
    expect(seen[0]!['User-Agent']).toBe(DEFAULT_USER_AGENT);
    expect(seen[1]!['User-Agent']).toBe('custom/1.0');
    expect(seen[1]!.Accept).toBe('application/json');
  });

  test('sends conditional headers and surfaces a 304 response without retrying', async () => {
    let calls = 0;
    const seen: Record<string, string>[] = [];
    const fetchImpl = (async (_input: RequestInfo | URL, init?: RequestInit) => {
      calls++;
      seen.push({ ...(init?.headers as Record<string, string>) });
      return new Response(null, { status: 304, headers: { ETag: '"abc"' } });
    }) as unknown as typeof fetch;
    const { delays, sleep } = sleepRecorder();
    const response = await fetchWithRetry(RESOURCE_URL, {
      fetchImpl,
      sleepImpl: sleep,
      revalidate: { etag: '"abc"', lastModified: 'Mon, 28 Dec 2026 21:22:40 GMT' },
    });
    expect(response.status).toBe(304);
    expect(calls).toBe(1);
    expect(delays).toEqual([]);
    expect(seen[0]!['If-None-Match']).toBe('"abc"');
    expect(seen[0]!['If-Modified-Since']).toBe('Mon, 28 Dec 2026 21:22:40 GMT');
  });
});

describe('fetchWithRetry methods', () => {
  test('retries idempotent read POSTs but not other methods', async () => {
    let postCalls = 0;
    const postFetch = (async (_input: RequestInfo | URL, init?: RequestInit) => {
      postCalls++;
      expect(init?.method).toBe('POST');
      expect(init?.body).toBe('data=query');
      return postCalls === 1 ? new Response('busy', { status: 503 }) : okResponse();
    }) as unknown as typeof fetch;
    const { sleep } = sleepRecorder();
    const response = await fetchWithRetry(RESOURCE_URL, {
      method: 'POST',
      body: 'data=query',
      fetchImpl: postFetch,
      sleepImpl: sleep,
      retryDelayMs: 0,
      jitterMs: 0,
    });
    expect(response.status).toBe(200);
    expect(postCalls).toBe(2);

    let putCalls = 0;
    const putFetch = (async () => {
      putCalls++;
      return new Response('busy', { status: 503 });
    }) as unknown as typeof fetch;
    await expect(
      fetchWithRetry(RESOURCE_URL, {
        method: 'PUT',
        fetchImpl: putFetch,
        sleepImpl: sleep,
        retries: 3,
        retryDelayMs: 0,
        jitterMs: 0,
      }),
    ).rejects.toBeInstanceOf(HttpError);
    expect(putCalls).toBe(1);
  });
});

describe('per-host concurrency limiter FIFO', () => {
  test('runs at most the configured number of tasks per host in FIFO order', async () => {
    const limit = createHostLimiter({ limits: { 'api.test': 2 } });
    const gates = Array.from({ length: 4 }, () => deferred<void>());
    const started: number[] = [];
    const runs = gates.map((gate, index) =>
      limit(`https://api.test/${index}`, async () => {
        started.push(index);
        await gate.promise;
        return index;
      }),
    );
    await Promise.resolve();
    await Promise.resolve();
    expect(started).toEqual([0, 1]);
    gates[0]!.resolve();
    await runs[0];
    await Promise.resolve();
    await Promise.resolve();
    expect(started).toEqual([0, 1, 2]);
    for (const gate of gates) {
      gate.resolve();
    }
    expect(await Promise.all(runs)).toEqual([0, 1, 2, 3]);
  });
});

describe('per-host concurrency limiter defaults', () => {
  test('uses overpass 2, tiles/S3 6, and other hosts 4', async () => {
    const cases: readonly [string, number][] = [
      ['https://overpass-api.de/api/interpreter', 2],
      ['https://elevation-tiles-prod.s3.amazonaws.com/terrarium/0/0/0.png', 6],
      ['https://tiles.test/0/0/0.png', 6],
      ['https://example.com/data', 4],
    ];
    for (const [url, expected] of cases) {
      const limit = createHostLimiter();
      const gates = Array.from({ length: 8 }, () => deferred<void>());
      const started: number[] = [];
      const runs = gates.map((gate, index) =>
        limit(url, async () => {
          started.push(index);
          await gate.promise;
        }),
      );
      await Promise.resolve();
      await Promise.resolve();
      expect(started).toHaveLength(expected);
      for (const gate of gates) {
        gate.resolve();
      }
      await Promise.all(runs);
    }
  });
});

describe('per-host concurrency limiter isolation', () => {
  test('limits are independent per host', async () => {
    const limit = createHostLimiter();
    const gates = Array.from({ length: 3 }, () => deferred<void>());
    const started: number[] = [];
    const runs = gates.map((gate, index) =>
      limit(`https://overpass-api.de/api/${index}`, async () => {
        started.push(index);
        await gate.promise;
      }),
    );
    await Promise.resolve();
    await Promise.resolve();
    expect(started).toEqual([0, 1]);
    expect(await limit('https://example.com/other', async () => 'ok')).toBe('ok');
    for (const gate of gates) {
      gate.resolve();
    }
    await Promise.all(runs);
  });

  test('shared withHostLimit runs tasks and releases slots after failures', async () => {
    expect(await withHostLimit('https://example.com/a', async () => 7)).toBe(7);
    await expect(
      withHostLimit('https://example.com/b', async () => {
        throw new Error('boom');
      }),
    ).rejects.toThrow('boom');
    expect(await withHostLimit('https://example.com/c', async () => 'still works')).toBe(
      'still works',
    );
  });
});
