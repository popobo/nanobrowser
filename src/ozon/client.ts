// The Ozon Seller API's HTTP layer: a port of the ozon-seller CLI's `apiCall` (ecom repo,
// .agents/skills/ozon-seller/scripts/ozon.js) — the same rate limit, backoff and error shapes, so the
// extension behaves like the CLI the store has been run with. Credentials go in headers only; no error
// message ever carries them.
export const OZON_API_BASE = 'https://api-seller.ozon.ru';
// Two calls at least this far apart (officially ~10 rps on most methods; the CLI ships 250ms).
export const MIN_INTERVAL_MS = 250;
export const MAX_PAGES = 200;
// Official caps: 100 products per stock write at 80 requests/minute; 1000 price rows per request.
export const STOCKS_CHUNK = 100;
export const PRICES_CHUNK = 1000;
// A stock write waits this long between chunks, for the 80/minute cap.
export const STOCKS_CHUNK_PAUSE_MS = 800;

export interface OzonCredentials {
  clientId: string;
  apiKey: string;
}

/** A failed call. The message is fit for a panel: it names the endpoint, never the credentials. */
export class OzonApiError extends Error {
  constructor(
    readonly status: number,
    readonly methodPath: string,
    message: string,
    readonly code?: string | number,
  ) {
    super(message);
    this.name = 'OzonApiError';
  }
}

export interface OzonClient {
  /** POSTs to the Seller API and returns the parsed JSON body. */
  call<T = unknown>(methodPath: string, body?: unknown): Promise<T>;
  /**
   * POSTs like `call` but returns the `Response` itself, for endpoints that answer with bytes (the label
   * PDF). Rate limit, retries and headers are shared with `call`; the body is not read here.
   */
  raw(methodPath: string, body?: unknown): Promise<Response>;
}

export interface OzonClientOptions {
  /** Injected in tests; the global fetch otherwise. */
  fetch?: typeof fetch;
  base?: string;
}

interface JsonErrorBody {
  message?: string;
  error?: string;
  code?: string | number;
}

export function createOzonClient(credentials: OzonCredentials, options: OzonClientOptions = {}): OzonClient {
  const base = options.base ?? OZON_API_BASE;
  const send = options.fetch ?? ((input: string | URL, init?: RequestInit) => globalThis.fetch(input, init));
  let lastCallAt = 0;
  const sleep = (ms: number) => new Promise(resolve => setTimeout(resolve, ms));

  /** The rate-limited, retried POST both `call` and `raw` go through. */
  const post = async (methodPath: string, body?: unknown): Promise<Response> => {
    const wait = MIN_INTERVAL_MS - (Date.now() - lastCallAt);
    if (wait > 0) await sleep(wait);
    let lastError: Error | null = null;
    for (let attempt = 1; attempt <= 5; attempt++) {
      let res: Response;
      try {
        res = await send(base + methodPath, {
          method: 'POST',
          headers: {
            'Client-Id': credentials.clientId,
            'Api-Key': credentials.apiKey,
            'Content-Type': 'application/json',
          },
          body: JSON.stringify(body ?? {}),
        });
      } catch (error) {
        lastError = new OzonApiError(0, methodPath, `${methodPath}: the request failed (${(error as Error)?.message ?? error})`);
        await sleep(attempt * 2 * 1000);
        continue;
      }
      lastCallAt = Date.now();
      if (res.status === 429 || res.status >= 500) {
        const retryAfter =
          parseFloat(res.headers.get('retry-after') ?? '') || parseFloat(res.headers.get('x-ratelimit-reset') ?? '') || attempt * 2;
        lastError = new OzonApiError(res.status, methodPath, `${methodPath}: HTTP ${res.status} (attempt ${attempt})`);
        await sleep(retryAfter * 1000);
        continue;
      }
      return res;
    }
    throw lastError ?? new OzonApiError(0, methodPath, `${methodPath}: the request failed`);
  };

  const raw = async (methodPath: string, body?: unknown): Promise<Response> => post(methodPath, body);

  const call = async <T>(methodPath: string, body?: unknown): Promise<T> => {
    const res = await post(methodPath, body);
    const text = await res.text();
    let json: unknown;
    try {
      json = text ? JSON.parse(text) : {};
    } catch {
      json = { raw: text };
    }
    if (!res.ok) {
      const err = (json ?? {}) as JsonErrorBody;
      const detail = err.message || err.error || text.slice(0, 300);
      const hint = res.status === 401 ? ' (Api-Key 无效或已过期，请在设置里检查)' : '';
      throw new OzonApiError(res.status, methodPath, `${methodPath}: HTTP ${res.status}: ${detail}${hint}`, err.code);
    }
    return json as T;
  };

  return { call, raw };
}

export function isOzonApiError(error: unknown): error is OzonApiError {
  return error instanceof OzonApiError;
}

/** The one-line message a panel or a tool result shows for a failed call. */
export function ozonErrorMessage(error: unknown): string {
  if (isOzonApiError(error)) return error.message;
  return (error as Error)?.message ?? String(error);
}
