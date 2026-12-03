import { describe, expect, it, vi } from 'vitest';
import { fetchAllProducts, fetchOrders, fetchReviews, setStocks } from '../endpoints';
import { OzonApiError } from '../client';
import type { OzonClient } from '../client';

function clientWith(handler: (methodPath: string, body: unknown) => unknown): OzonClient {
  return {
    call: vi.fn(async (methodPath: string, body?: unknown) => handler(methodPath, body)),
    raw: vi.fn(async () => new Response(new Uint8Array([1]).buffer, { status: 200 })),
  } as OzonClient;
}

describe('endpoint wrappers', () => {
  it('pages /v3/product/list by last_id until it stops', async () => {
    const pages = [
      { result: { items: [{ product_id: 1 }, { product_id: 2 }], total: 3, last_id: 'a' } },
      { result: { items: [{ product_id: 3 }], total: 3 } },
    ];
    let page = 0;
    const client = clientWith(() => pages[page++]);
    const out = await fetchAllProducts(client);
    expect(out.items.map(i => i.product_id)).toEqual([1, 2, 3]);
    expect(out.total).toBe(3);
  });

  it('filters orders with the statuses[] array and re-filters client-side', async () => {
    const postings = [
      { posting_number: 'A', status: 'awaiting_packaging', shipment_date: '2026-12-10T00:00:00Z', products: [{ quantity: 2 }] },
      { posting_number: 'B', status: 'delivered', products: [] },
    ];
    let body: unknown;
    const client = clientWith((_path, b) => {
      body = b;
      return { postings, has_next: false };
    });
    const now = Date.parse('2026-12-03T10:00:00Z');
    const out = await fetchOrders(client, { statuses: ['awaiting_packaging'], sinceMs: now - 86_400_000, toMs: now });
    expect((body as { filter: { statuses: string[] } }).filter.statuses).toEqual(['awaiting_packaging']);
    expect(out.filteredStatuses).toEqual(['awaiting_packaging']);
    // The client-side filter keeps the semantics even if the endpoint regresses to returning everything.
    expect(out.items.map(p => p.posting_number)).toEqual(['A']);
  });

  it('splits order ranges into 30-day windows', async () => {
    const seen: Array<{ since: string; to: string }> = [];
    const client = clientWith((_path, b) => {
      const filter = (b as { filter: { since: string; to: string } }).filter;
      seen.push({ since: filter.since, to: filter.to });
      return { postings: [], has_next: false };
    });
    const sinceMs = Date.parse('2026-08-01T00:00:00Z');
    const toMs = Date.parse('2026-10-15T00:00:00Z');
    await fetchOrders(client, { sinceMs, toMs });
    expect(seen.length).toBe(3); // Aug, Sep, and the 1–15 Oct remainder
    expect(seen[0].since).toBe('2026-08-01T00:00:00Z');
    expect(seen[seen.length - 1].to).toBe('2026-10-15T00:00:00Z');
  });

  it('chunks stock writes 100 at a time', async () => {
    const bodies: unknown[] = [];
    const client = clientWith((_path, b) => {
      bodies.push(b);
      return { result: [] };
    });
    const stocks = Array.from({ length: 150 }, (_, i) => ({ offer_id: `o${i}`, stock: 5 }));
    const out = await setStocks(client, stocks);
    expect(bodies.length).toBe(2);
    expect((bodies[0] as { stocks: unknown[] }).stocks.length).toBe(100);
    expect((bodies[1] as { stocks: unknown[] }).stocks.length).toBe(50);
    expect(out.total).toBe(0); // empty results, none failed
  });

  it('probes /v2/review/list first, clamps the limit into [20,100] and reports the subscription wall as-is', async () => {
    const paths: string[] = [];
    const bodies: Array<{ limit?: number }> = [];
    const client = clientWith((path, b) => {
      paths.push(path);
      bodies.push(b as { limit?: number });
      // 2026-12-03 实测：v2 存在但本店未订阅 → 403 PermissionDenied
      throw new OzonApiError(403, path, `${path}: HTTP 403: not available with existing subscription (code=7)`, 7);
    });
    const error = await fetchReviews(client, { limit: 5 }).catch((e: unknown) => e);
    expect(paths).toEqual(['/v2/review/list']); // 403 立即上抛，不空试 v1
    expect(bodies[0].limit).toBe(20); // 官方约束 limit ∈ [20,100]，过小值被夹紧
    expect(error).toBeInstanceOf(OzonApiError);
    expect((error as OzonApiError).message).toContain('subscription');
  });
});
