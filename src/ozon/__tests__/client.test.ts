import { afterEach, describe, expect, it, vi } from 'vitest';
import { OzonApiError, createOzonClient } from '../client';

const CREDS = { clientId: '111', apiKey: 'testkey' };

function okFetch(body: unknown = { ok: 1 }) {
  return vi.fn(async (_input: RequestInfo | URL, _init?: RequestInit) => new Response(JSON.stringify(body), { status: 200 }));
}

afterEach(() => vi.useRealTimers());

describe('ozon client', () => {
  it('sends Client-Id and Api-Key headers and the JSON body', async () => {
    const fetch = okFetch({ result: 1 });
    const client = createOzonClient(CREDS, { fetch: fetch as unknown as typeof fetch });
    const out = await client.call<{ result: number }>('/v3/product/list', { filter: {} });
    expect(out.result).toBe(1);
    const [url, init] = fetch.mock.calls[0];
    expect(url).toBe('https://api-seller.ozon.ru/v3/product/list');
    const headers = new Headers((init as RequestInit).headers);
    expect(headers.get('Client-Id')).toBe('111');
    expect(headers.get('Api-Key')).toBe('testkey');
    expect((init as RequestInit).body).toBe(JSON.stringify({ filter: {} }));
  });

  it('retries a 429 and honours retry-after, then answers', async () => {
    vi.useFakeTimers();
    const fetch = vi
      .fn()
      .mockResolvedValueOnce(new Response('{}', { status: 429, headers: { 'retry-after': '1' } }))
      .mockResolvedValueOnce(new Response(JSON.stringify({ fine: true }), { status: 200 }));
    const client = createOzonClient(CREDS, { fetch: fetch as unknown as typeof fetch });
    const pending = client.call('/x');
    await vi.advanceTimersByTimeAsync(1500);
    await expect(pending).resolves.toEqual({ fine: true });
    expect(fetch).toHaveBeenCalledTimes(2);
  });

  it('throws an OzonApiError with the server message, the code and a 401 hint — never the headers', async () => {
    const fetch = vi.fn().mockResolvedValue(new Response(JSON.stringify({ message: 'bad key', code: 40101 }), { status: 401 }));
    const client = createOzonClient(CREDS, { fetch: fetch as unknown as typeof fetch });
    const error = await client.call('/v3/product/list').catch((e: unknown) => e);
    expect(error).toBeInstanceOf(OzonApiError);
    const api = error as OzonApiError;
    expect(api.status).toBe(401);
    expect(api.code).toBe(40101);
    expect(api.message).toContain('bad key');
    expect(api.message).toContain('Api-Key 无效');
    expect(api.message).not.toContain('testkey');
  });

  it('gives up after five attempts on a persistent 500', async () => {
    vi.useFakeTimers();
    const fetch = vi.fn().mockResolvedValue(new Response('boom', { status: 503 }));
    const client = createOzonClient(CREDS, { fetch: fetch as unknown as typeof fetch });
    const pending = client.call('/x').catch((e: unknown) => e);
    await vi.advanceTimersByTimeAsync(60_000);
    const error = (await pending) as OzonApiError;
    expect(fetch).toHaveBeenCalledTimes(5);
    expect(error.status).toBe(503);
  });

  it('raw() returns the Response itself for byte endpoints', async () => {
    const fetch = vi.fn(async () => new Response(new Uint8Array([1, 2, 3]).buffer, { status: 200 }));
    const client = createOzonClient(CREDS, { fetch: fetch as unknown as typeof fetch });
    const res = await client.raw('/v2/posting/fbs/package-label', { posting_number: ['a'] });
    expect(res.ok).toBe(true);
    expect(new Uint8Array(await res.arrayBuffer())).toEqual(new Uint8Array([1, 2, 3]));
  });
});
