/**
 * @layout Browser-safe HTTP retries, timeouts, conditional requests, and per-host concurrency
 *
 * Shared network layer for `@video/data` loaders: retries transient statuses and
 * network failures with exponential backoff and jitter, honours `Retry-After`,
 * aborts slow attempts, sends conditional revalidation headers, and caps concurrent
 * requests per host. Uses only global `fetch` and `AbortController`.
 */

/** Default User-Agent sent with requests unless the caller overrides it. */
export const DEFAULT_USER_AGENT = 'video-renderer-data/0.1 (+https://github.com/jtpotato/video)';

/** HTTP statuses treated as transient and retried for idempotent requests. */
export const TRANSIENT_HTTP_STATUSES: readonly number[] = [408, 425, 429, 500, 502, 503, 504];

const TRANSIENT_STATUS_SET = new Set(TRANSIENT_HTTP_STATUSES);
const RETRYABLE_METHODS = new Set(['GET', 'HEAD', 'POST']);
const UNREACHABLE_CODES = new Set(['ECONNREFUSED', 'ENOTFOUND', 'EAI_AGAIN']);
const DEFAULT_TIMEOUT_MS = 30_000;
const DEFAULT_RETRIES = 2;
const DEFAULT_RETRY_DELAY_MS = 1_000;
const DEFAULT_MAX_RETRY_DELAY_MS = 30_000;
const DEFAULT_JITTER_MS = 250;
const DEFAULT_HOST_LIMIT = 4;

/** Conditional request headers for cache revalidation. */
export interface RevalidateOptions {
  /** ETag from a previous response, sent as `If-None-Match`. */
  etag?: string;
  /** Last-Modified value from a previous response, sent as `If-Modified-Since`. */
  lastModified?: string;
}

/** Options for `fetchWithRetry()`. */
export interface FetchWithRetryOptions {
  /** Per-attempt timeout in milliseconds before aborting (default 30000). */
  timeoutMs?: number;
  /** Retries after the first attempt for transient failures (default 2). */
  retries?: number;
  /** Base backoff delay in milliseconds, doubled per retry (default 1000). */
  retryDelayMs?: number;
  /** Upper bound for backoff and `Retry-After` delays in milliseconds (default 30000). */
  maxRetryDelayMs?: number;
  /** Maximum random jitter added to each backoff delay in milliseconds (default 250). */
  jitterMs?: number;
  /** Request method (default `GET`; `GET`, `HEAD`, and read `POST`s are retried). */
  method?: string;
  /** Request headers; `User-Agent` defaults to `DEFAULT_USER_AGENT`. */
  headers?: Record<string, string>;
  /** Request body (for idempotent read `POST`s). */
  body?: BodyInit | null;
  /** Conditional headers for revalidation; a `304` response is returned without retrying. */
  revalidate?: RevalidateOptions;
  /** Override fetch implementation (useful for tests). */
  fetchImpl?: typeof fetch;
  /** Override sleep between retries (useful for tests). */
  sleepImpl?: (ms: number) => Promise<void>;
}

/** Kind of failure reported by `HttpError`. */
export type HttpErrorKind = 'status' | 'network' | 'timeout';

/** Construction options for `HttpError`. */
export interface HttpErrorInit {
  /** Failure category. */
  kind: HttpErrorKind;
  /** Requested URL. */
  url: string;
  /** Number of attempts made before giving up. */
  attempts: number;
  /** Whether retrying the request could succeed. */
  transient: boolean;
  /** HTTP status for `status` errors. */
  status?: number;
  /** HTTP status text for `status` errors. */
  statusText?: string;
  /** Response body text for `status` errors. */
  body?: string;
  /** Per-attempt timeout in milliseconds for `timeout` errors. */
  timeoutMs?: number;
  /** Server-requested delay parsed from `Retry-After`, in milliseconds. */
  retryAfterMs?: number;
  /** Underlying network or abort error. */
  cause?: unknown;
}

/** Error thrown by `fetchWithRetry()` for HTTP status, network, and timeout failures. */
export class HttpError extends Error {
  /** Failure category. */
  readonly kind: HttpErrorKind;
  /** Requested URL. */
  readonly url: string;
  /** Number of attempts made before giving up. */
  readonly attempts: number;
  /** Whether retrying the request could succeed. */
  readonly transient: boolean;
  /** HTTP status for `status` errors. */
  readonly status?: number;
  /** HTTP status text for `status` errors. */
  readonly statusText?: string;
  /** Response body text for `status` errors. */
  readonly body?: string;
  /** Per-attempt timeout in milliseconds for `timeout` errors. */
  readonly timeoutMs?: number;
  /** Server-requested delay parsed from `Retry-After`, in milliseconds. */
  readonly retryAfterMs?: number;

  constructor(message: string, init: HttpErrorInit) {
    super(message, init.cause === undefined ? undefined : { cause: init.cause });
    this.name = 'HttpError';
    this.kind = init.kind;
    this.url = init.url;
    this.attempts = init.attempts;
    this.transient = init.transient;
    this.status = init.status;
    this.statusText = init.statusText;
    this.body = init.body;
    this.timeoutMs = init.timeoutMs;
    this.retryAfterMs = init.retryAfterMs;
  }
}

/** Per-host concurrency limiter: runs `task` when a slot for the URL's host is free. */
export type HostLimit = <T>(url: string | URL, task: () => Promise<T>) => Promise<T>;

/** Options for `createHostLimiter()`. */
export interface HostLimiterOptions {
  /** Concurrency for hosts without a specific rule (default 4). */
  defaultLimit?: number;
  /** Exact hostname concurrency overrides. */
  limits?: Record<string, number>;
  /** Custom hostname classifier; return `undefined` to fall back to the built-in rules. */
  classify?: (hostname: string) => number | undefined;
}

interface RetryConfig {
  retries: number;
  retryDelayMs: number;
  maxRetryDelayMs: number;
  jitterMs: number;
  sleep: (ms: number) => Promise<void>;
}

interface RequestContext {
  url: string;
  method: string;
  headers: Record<string, string>;
  body?: BodyInit | null;
  timeoutMs: number;
  fetchImpl: typeof fetch;
  retryable: boolean;
}

interface HostSlot {
  active: number;
  waiters: Array<() => void>;
}

function nonNegativeNumber(value: number, name: string): number {
  if (!Number.isFinite(value) || value < 0) {
    throw new Error(`${name} must be a non-negative number, got "${value}"`);
  }
  return value;
}

function nonNegativeInteger(value: number, name: string): number {
  if (!Number.isInteger(value) || value < 0) {
    throw new Error(`${name} must be a non-negative integer, got "${value}"`);
  }
  return value;
}

function positiveInteger(value: number, name: string): number {
  if (!Number.isInteger(value) || value < 1) {
    throw new Error(`${name} must be a positive integer, got "${value}"`);
  }
  return value;
}

function defaultSleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function retryConfig(options: FetchWithRetryOptions): RetryConfig {
  return {
    retries: nonNegativeInteger(options.retries ?? DEFAULT_RETRIES, 'retries'),
    retryDelayMs: nonNegativeNumber(options.retryDelayMs ?? DEFAULT_RETRY_DELAY_MS, 'retryDelayMs'),
    maxRetryDelayMs: nonNegativeNumber(
      options.maxRetryDelayMs ?? DEFAULT_MAX_RETRY_DELAY_MS,
      'maxRetryDelayMs',
    ),
    jitterMs: nonNegativeNumber(options.jitterMs ?? DEFAULT_JITTER_MS, 'jitterMs'),
    sleep: options.sleepImpl ?? defaultSleep,
  };
}

function buildHeaders(options: FetchWithRetryOptions): Record<string, string> {
  const headers: Record<string, string> = {
    'User-Agent': DEFAULT_USER_AGENT,
    ...options.headers,
  };
  if (options.revalidate?.etag) {
    headers['If-None-Match'] = options.revalidate.etag;
  }
  if (options.revalidate?.lastModified) {
    headers['If-Modified-Since'] = options.revalidate.lastModified;
  }
  return headers;
}

function requestContext(url: string | URL, options: FetchWithRetryOptions): RequestContext {
  const method = (options.method ?? 'GET').toUpperCase();
  const timeoutMs = nonNegativeNumber(options.timeoutMs ?? DEFAULT_TIMEOUT_MS, 'timeoutMs');
  return {
    url: String(url),
    method,
    headers: buildHeaders(options),
    body: options.body,
    timeoutMs,
    fetchImpl: options.fetchImpl ?? fetch,
    retryable: RETRYABLE_METHODS.has(method),
  };
}

function attemptSuffix(attempts: number): string {
  return attempts > 1 ? ` (after ${attempts} attempts)` : '';
}

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

function isTimeoutError(error: unknown): boolean {
  const name = (error as { name?: unknown } | null | undefined)?.name;
  return name === 'TimeoutError' || name === 'AbortError';
}

function isUnreachable(error: unknown): boolean {
  const direct = (error as { code?: unknown } | null | undefined)?.code;
  const cause = (error as { cause?: { code?: unknown } } | null | undefined)?.cause?.code;
  return [direct, cause].some((code) => typeof code === 'string' && UNREACHABLE_CODES.has(code));
}

function networkError(
  ctx: RequestContext,
  attempts: number,
  error: unknown,
  aborted: boolean,
): HttpError {
  const suffix = attemptSuffix(attempts);
  if (aborted || isTimeoutError(error)) {
    return new HttpError(`request timed out after ${ctx.timeoutMs}ms${suffix}.`, {
      kind: 'timeout',
      url: ctx.url,
      attempts,
      transient: true,
      timeoutMs: ctx.timeoutMs,
      cause: error,
    });
  }
  return new HttpError(`${errorMessage(error)}${suffix}.`, {
    kind: 'network',
    url: ctx.url,
    attempts,
    transient: !isUnreachable(error),
    cause: error,
  });
}

function abortReason(timeoutMs: number): DOMException {
  return new DOMException(`request timed out after ${timeoutMs}ms`, 'TimeoutError');
}

function raceAbort<T>(promise: Promise<T>, signal: AbortSignal): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const onAbort = () => reject(signal.reason);
    if (signal.aborted) {
      onAbort();
      return;
    }
    signal.addEventListener('abort', onAbort, { once: true });
    promise.then(
      (value) => {
        signal.removeEventListener('abort', onAbort);
        resolve(value);
      },
      (error) => {
        signal.removeEventListener('abort', onAbort);
        reject(error);
      },
    );
  });
}

async function attemptFetch(ctx: RequestContext, attempt: number): Promise<Response> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(abortReason(ctx.timeoutMs)), ctx.timeoutMs);
  const init: RequestInit = { method: ctx.method, headers: ctx.headers, signal: controller.signal };
  if (ctx.body !== undefined && ctx.body !== null) {
    init.body = ctx.body;
  }
  try {
    return await raceAbort(ctx.fetchImpl(ctx.url, init), controller.signal);
  } catch (error) {
    throw networkError(ctx, attempt + 1, error, controller.signal.aborted);
  } finally {
    clearTimeout(timer);
  }
}

async function readErrorBody(response: Response): Promise<string> {
  try {
    return await response.text();
  } catch {
    return '';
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

async function responseError(
  response: Response,
  ctx: RequestContext,
  attempts: number,
): Promise<HttpError> {
  const body = await readErrorBody(response);
  const transient = ctx.retryable && TRANSIENT_STATUS_SET.has(response.status);
  const retryAfterMs = transient ? parseRetryAfter(response.headers.get('Retry-After')) : undefined;
  return new HttpError(
    `Request to ${ctx.url} failed with HTTP ${response.status}${attemptSuffix(attempts)}.`,
    {
      kind: 'status',
      url: ctx.url,
      attempts,
      transient,
      status: response.status,
      statusText: response.statusText,
      body,
      retryAfterMs,
    },
  );
}

async function runAttempt(ctx: RequestContext, attempt: number): Promise<Response> {
  const response = await attemptFetch(ctx, attempt);
  if (response.ok || response.status === 304) {
    return response;
  }
  throw await responseError(response, ctx, attempt + 1);
}

function retryDelay(error: HttpError, attempt: number, config: RetryConfig): number {
  if (error.retryAfterMs !== undefined) {
    return Math.min(error.retryAfterMs, config.maxRetryDelayMs);
  }
  const jitter = config.jitterMs > 0 ? Math.floor(Math.random() * (config.jitterMs + 1)) : 0;
  return Math.min(config.retryDelayMs * 2 ** attempt + jitter, config.maxRetryDelayMs);
}

/**
 * Fetch a URL with a per-attempt timeout, retries for transient failures, and optional
 * conditional revalidation headers.
 *
 * `GET`, `HEAD`, and read `POST` requests are retried on HTTP 408/425/429/500/502/503/504,
 * network errors, and timeouts with exponential backoff plus jitter, honouring
 * `Retry-After` (seconds or HTTP-date, capped by `maxRetryDelayMs`). Other methods,
 * 4xx responses such as 400/401/403/404, and unreachable-host errors fail immediately.
 * A `304 Not Modified` response is returned as-is.
 *
 * @param url Request URL.
 * @param options Timeout, retry, request, and test-injection options.
 */
export async function fetchWithRetry(
  url: string | URL,
  options: FetchWithRetryOptions = {},
): Promise<Response> {
  const config = retryConfig(options);
  const ctx = requestContext(url, options);
  const maxAttempts = ctx.retryable ? config.retries + 1 : 1;
  for (let attempt = 0; attempt < maxAttempts; attempt++) {
    try {
      return await runAttempt(ctx, attempt);
    } catch (error) {
      if (!(error instanceof HttpError) || !error.transient) {
        throw error;
      }
      if (attempt + 1 >= maxAttempts) {
        throw error;
      }
      await config.sleep(retryDelay(error, attempt, config));
    }
  }
  throw new Error('fetchWithRetry: retry loop exited without a result');
}

function builtinHostLimit(hostname: string): number | undefined {
  if (hostname.includes('overpass')) {
    return 2;
  }
  if (hostname.includes('tile') || hostname.includes('s3')) {
    return 6;
  }
  return undefined;
}

function resolveHostLimit(hostname: string, options: HostLimiterOptions): number {
  const override = options.limits?.[hostname];
  if (override !== undefined) {
    return positiveInteger(override, `host limit for ${hostname}`);
  }
  const classified = options.classify?.(hostname) ?? builtinHostLimit(hostname);
  if (classified !== undefined) {
    return positiveInteger(classified, `host limit for ${hostname}`);
  }
  return positiveInteger(options.defaultLimit ?? DEFAULT_HOST_LIMIT, 'defaultLimit');
}

function hostnameOf(url: string | URL): string {
  try {
    return new URL(String(url)).hostname.toLowerCase();
  } catch {
    return String(url);
  }
}

function slotFor(slots: Map<string, HostSlot>, host: string): HostSlot {
  let slot = slots.get(host);
  if (!slot) {
    slot = { active: 0, waiters: [] };
    slots.set(host, slot);
  }
  return slot;
}

function acquire(slot: HostSlot, limit: number): Promise<void> {
  if (slot.active < limit) {
    slot.active++;
    return Promise.resolve();
  }
  return new Promise((resolve) => slot.waiters.push(resolve));
}

function release(slot: HostSlot): void {
  const next = slot.waiters.shift();
  if (next) {
    next();
    return;
  }
  slot.active--;
}

/**
 * Create a per-host FIFO concurrency limiter.
 *
 * Built-in limits are 2 for Overpass hosts, 6 for tile/S3 hosts, and 4 for other hosts.
 *
 * @param options Default limit, exact hostname overrides, and custom classification.
 */
export function createHostLimiter(options: HostLimiterOptions = {}): HostLimit {
  const slots = new Map<string, HostSlot>();
  return async function limitHost<T>(url: string | URL, task: () => Promise<T>): Promise<T> {
    const host = hostnameOf(url);
    const slot = slotFor(slots, host);
    await acquire(slot, resolveHostLimit(host, options));
    try {
      return await task();
    } finally {
      release(slot);
    }
  };
}

const sharedLimiter = createHostLimiter();

/**
 * Run `task` under the shared per-host concurrency limiter used by built-in fetchers.
 *
 * @param url Request URL whose host selects the concurrency bucket.
 * @param task Work to run once a slot for the host is free.
 */
export function withHostLimit<T>(url: string | URL, task: () => Promise<T>): Promise<T> {
  return sharedLimiter(url, task);
}
