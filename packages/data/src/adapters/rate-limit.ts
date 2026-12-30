/** @layout Rate-limit aware fetch wrapper: visible waits on 429/503/504/Retry-After or fail fast */

export interface RateLimitWaitEvent {
  host: string;
  url: string;
  status: number;
  waitMs: number;
  attempt: number;
}

export interface RateLimitedFetchOptions {
  fetchImpl?: typeof fetch;
  sleepImpl?: (ms: number) => Promise<void>;
  wait?: boolean;
  onWait?: (event: RateLimitWaitEvent) => void;
  maxWaitMs?: number;
  defaultWaitMs?: number;
  maxAttempts?: number;
}

export class RateLimitError extends Error {
  readonly host: string;
  readonly status: number;
  readonly retryAfterMs?: number;

  constructor(message: string, init: { host: string; status: number; retryAfterMs?: number }) {
    super(message);
    this.name = 'RateLimitError';
    this.host = init.host;
    this.status = init.status;
    this.retryAfterMs = init.retryAfterMs;
  }
}

const DEFAULT_MAX_WAIT_MS = 300_000;
const DEFAULT_WAIT_MS = 5_000;
const DEFAULT_MAX_ATTEMPTS = 6;

function defaultSleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function urlOf(input: RequestInfo | URL): string {
  if (typeof input === 'string') {
    return input;
  }
  if (input instanceof URL) {
    return input.href;
  }
  return input.url;
}

function hostOf(url: string): string {
  try {
    return new URL(url).host;
  } catch {
    return url;
  }
}

function parseRetryAfter(value: string | null): number | undefined {
  const trimmed = value?.trim();
  if (!trimmed) {
    return undefined;
  }
  if (/^\d+(\.\d+)?$/.test(trimmed)) {
    return Math.max(0, Math.round(Number(trimmed) * 1000));
  }
  const date = Date.parse(trimmed);
  return Number.isNaN(date) ? undefined : Math.max(0, date - Date.now());
}

function isRateLimitResponse(response: Response): boolean {
  if (response.status === 429 || response.status === 503 || response.status === 504) {
    return true;
  }
  return response.status >= 400 && response.headers.has('retry-after');
}

function waitFor(
  response: Response,
  attempt: number,
  maxWaitMs: number,
  defaultWaitMs: number,
): number {
  const retryAfter = parseRetryAfter(response.headers.get('retry-after'));
  const waitMs = retryAfter ?? defaultWaitMs * 2 ** attempt;
  return Math.max(0, Math.min(waitMs, maxWaitMs));
}

export function rateLimitedFetch(options: RateLimitedFetchOptions = {}): typeof fetch {
  const baseFetch = options.fetchImpl ?? fetch;
  const sleep = options.sleepImpl ?? defaultSleep;
  const wait = options.wait !== false;
  const maxWaitMs = options.maxWaitMs ?? DEFAULT_MAX_WAIT_MS;
  const defaultWaitMs = options.defaultWaitMs ?? DEFAULT_WAIT_MS;
  const maxAttempts = options.maxAttempts ?? DEFAULT_MAX_ATTEMPTS;
  return (async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = urlOf(input);
    const host = hostOf(url);
    for (let attempt = 0; attempt < maxAttempts; attempt++) {
      const response = await baseFetch(input, init);
      if (!isRateLimitResponse(response)) {
        return response;
      }
      const retryAfterMs = parseRetryAfter(response.headers.get('retry-after'));
      if (!wait) {
        throw new RateLimitError(
          `rate limited by ${host} (HTTP ${response.status}); drop --no-wait to wait and retry`,
          { host, status: response.status, retryAfterMs },
        );
      }
      const waitMs = waitFor(response, attempt, maxWaitMs, defaultWaitMs);
      options.onWait?.({ host, url, status: response.status, waitMs, attempt: attempt + 1 });
      await sleep(waitMs);
    }
    throw new RateLimitError(`rate limited by ${host}: gave up after ${maxAttempts} waits`, {
      host,
      status: 429,
    });
  }) as typeof fetch;
}
