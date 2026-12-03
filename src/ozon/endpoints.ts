// The Seller API calls the extension makes, ported from the ozon-seller CLI's command functions. The traps
// the CLI hit are carried over as code: statuses[] array filters, 30-day windows, cursor/last_id paging,
// chunked writes.
import { MAX_PAGES, PRICES_CHUNK, STOCKS_CHUNK, STOCKS_CHUNK_PAUSE_MS } from './client';
import type { OzonClient } from './client';
import type {
  OzonAnalyticsRow,
  OzonPosting,
  OzonPriceItem,
  OzonProductInfo,
  OzonProductListItem,
  OzonReview,
} from './types';

const WINDOW_MS = 30 * 86_400_000;

/** An ISO string without milliseconds, the format the posting endpoints want. */
function ozonIso(ms: number): string {
  return new Date(ms).toISOString().replace(/\.\d+Z$/, 'Z');
}

function chunk<T>(items: T[], size: number): T[][] {
  const out: T[][] = [];
  for (let i = 0; i < items.length; i += size) out.push(items.slice(i, i + size));
  return out;
}

export interface ProductListOptions {
  visibility?: string;
  offerIds?: string[];
  productIds?: number[];
}

/** `/v3/product/list`, aggregated over `last_id` pages (the CLI's `fetchAllProducts`). */
export async function fetchAllProducts(
  client: OzonClient,
  { visibility, offerIds = [], productIds = [] }: ProductListOptions = {},
): Promise<{ items: OzonProductListItem[]; total: number }> {
  const items: OzonProductListItem[] = [];
  let lastId = '';
  let total: number | null = null;
  for (let page = 0; page < MAX_PAGES; page++) {
    const body: Record<string, unknown> = { filter: {}, last_id: lastId, limit: 1000 };
    if (visibility) (body.filter as Record<string, unknown>).visibility = visibility;
    if (offerIds.length) (body.filter as Record<string, unknown>).offer_id = offerIds;
    if (productIds.length) (body.filter as Record<string, unknown>).product_id = productIds;
    const res = await client.call<{ result?: { items?: OzonProductListItem[]; total?: number; last_id?: string } }>(
      '/v3/product/list',
      body,
    );
    const r = res.result ?? {};
    const batch = r.items ?? [];
    items.push(...batch);
    total = r.total ?? total;
    if (!r.last_id || batch.length === 0) break;
    lastId = r.last_id;
  }
  return { items, total: total ?? items.length };
}

export type PriceListOptions = ProductListOptions;

/** `/v5/product/info/prices`, aggregated over `cursor` pages (the CLI's `fetchAllPrices`; v4 is gone). */
export async function fetchAllPrices(
  client: OzonClient,
  { visibility, offerIds = [], productIds = [] }: PriceListOptions = {},
): Promise<{ items: OzonPriceItem[]; total: number }> {
  const items: OzonPriceItem[] = [];
  let cursor = '';
  let total: number | null = null;
  for (let page = 0; page < MAX_PAGES; page++) {
    const body: Record<string, unknown> = { filter: {}, cursor, limit: 1000 };
    if (visibility) (body.filter as Record<string, unknown>).visibility = visibility;
    if (offerIds.length) (body.filter as Record<string, unknown>).offer_id = offerIds;
    if (productIds.length) (body.filter as Record<string, unknown>).product_id = productIds;
    const res = await client.call<{ items?: OzonPriceItem[]; total?: number; cursor?: string }>(
      '/v5/product/info/prices',
      body,
    );
    const batch = res.items ?? [];
    items.push(...batch);
    total = res.total ?? total;
    if (!res.cursor || batch.length === 0) break;
    cursor = res.cursor;
  }
  return { items, total: total ?? items.length };
}

/** `/v3/product/info/list`, the ids batched 500 at a time (the CLI's `cmdInfoAll` half). */
export async function fetchProductInfos(client: OzonClient, productIds: number[]): Promise<OzonProductInfo[]> {
  const items: OzonProductInfo[] = [];
  for (const part of chunk(productIds, 500)) {
    const res = await client.call<{ items?: OzonProductInfo[] }>('/v3/product/info/list', { product_id: part });
    items.push(...(res.items ?? []));
  }
  return items;
}

export interface OrdersOptions {
  statuses?: string[];
  sinceMs: number;
  toMs: number;
}

/**
 * `/v4/posting/fbs/list`: v3 is obsolete (code 9), the filter is required, windows above ~180 days answer
 * PERIOD_IS_TOO_LONG, so the range is cut into 30-day windows (the CLI's `cmdOrders`). Status filtering goes
 * through `filter.statuses[]` — the old `filter.status` string is silently ignored — and the result is
 * re-filtered client-side in case the endpoint regresses.
 */
export async function fetchOrders(client: OzonClient, { statuses = [], sinceMs, toMs }: OrdersOptions): Promise<{
  items: OzonPosting[];
  filteredStatuses: string[];
}> {
  const items: OzonPosting[] = [];
  for (let win = sinceMs; win < toMs; win += WINDOW_MS) {
    const winEnd = Math.min(win + WINDOW_MS, toMs);
    let offset = 0;
    for (let page = 0; page < MAX_PAGES; page++) {
      const filter: Record<string, unknown> = { since: ozonIso(win), to: ozonIso(winEnd) };
      if (statuses.length) filter.statuses = statuses;
      const res = await client.call<{ postings?: OzonPosting[]; has_next?: boolean; result?: { postings?: OzonPosting[]; has_next?: boolean } }>(
        '/v4/posting/fbs/list',
        { dir: 'ASC', filter, limit: 50, offset },
      );
      const batch = res.postings ?? res.result?.postings ?? [];
      items.push(...batch);
      const hasNext = res.has_next ?? res.result?.has_next;
      if (!hasNext || batch.length === 0) break;
      offset += 50;
    }
  }
  if (statuses.length) {
    const kept = items.filter(p => p.status !== undefined && statuses.includes(p.status));
    return { items: kept, filteredStatuses: statuses };
  }
  return { items, filteredStatuses: [] };
}

/** One order's detail (`/v3/posting/fbs/get`). */
export function fetchOrder(client: OzonClient, postingNumber: string): Promise<Record<string, unknown>> {
  return client.call('/v3/posting/fbs/get', { posting_number: postingNumber });
}

/** The label PDF for one or more postings (`/v2/posting/fbs/package-label`). */
export async function fetchLabelPdf(client: OzonClient, postingNumbers: string[]): Promise<Uint8Array> {
  const res = await client.raw('/v2/posting/fbs/package-label', { posting_number: postingNumbers });
  if (!res.ok) {
    const text = await res.text().catch(() => '');
    throw Object.assign(new Error(`package-label: HTTP ${res.status}${text ? `: ${text.slice(0, 200)}` : ''}`), { status: res.status });
  }
  return new Uint8Array(await res.arrayBuffer());
}

export interface PriceRow {
  offer_id: string;
  price: number | string;
  old_price?: number | string;
  min_price?: number | string;
  currency_code?: string;
}

/** `/v1/product/import/prices`, batched 1000 (the CLI's `cmdSetPrices`). */
export async function setPrices(client: OzonClient, prices: PriceRow[]): Promise<{ total: number; failed: number }> {
  const results: Array<{ errors?: unknown[] }> = [];
  for (const part of chunk(prices, PRICES_CHUNK)) {
    const res = await client.call<{ result?: Array<{ errors?: unknown[] }> }>('/v1/product/import/prices', {
      prices: part,
    });
    results.push(...(res.result ?? []));
  }
  return { total: results.length, failed: results.filter(r => r.errors && r.errors.length).length };
}

export interface StockRow {
  offer_id: string;
  product_id?: number;
  stock: number;
}

/** `/v1/product/import/stocks`, batched 100 with the 80/minute pause (the CLI's `cmdSetStocks`). */
export async function setStocks(client: OzonClient, stocks: StockRow[]): Promise<{ total: number; failed: number }> {
  const results: Array<{ errors?: unknown[] }> = [];
  for (const part of chunk(stocks, STOCKS_CHUNK)) {
    const res = await client.call<{ result?: Array<{ errors?: unknown[] }> }>('/v1/product/import/stocks', {
      stocks: part.map(s => ({ offer_id: s.offer_id, product_id: s.product_id, stock: s.stock })),
    });
    results.push(...(res.result ?? []));
    await new Promise(resolve => setTimeout(resolve, STOCKS_CHUNK_PAUSE_MS));
  }
  return { total: results.length, failed: results.filter(r => r.errors && r.errors.length).length };
}

/** The tracking number for a handed-over posting (`/v2/fbs/posting/tracking-number/set`). */
export function setTrackingNumber(client: OzonClient, postingNumber: string, trackingNumber: string): Promise<unknown> {
  return client.call('/v2/fbs/posting/tracking-number/set', { posting_number: postingNumber, tracking_number: trackingNumber });
}

/** `/v1/analytics/data`: day rows under `result.data`, MSK days, positional metrics (revenue first, in RUB). */
export function fetchAnalytics(
  client: OzonClient,
  { dateFrom, dateTo, metrics = ['revenue', 'ordered_units'] }: { dateFrom: string; dateTo: string; metrics?: string[] },
): Promise<{ result?: { data?: OzonAnalyticsRow[] } }> {
  return client.call('/v1/analytics/data', {
    date_from: dateFrom,
    date_to: dateTo,
    metrics,
    dimension: ['day'],
    limit: 100,
  });
}

/** `/v1/finance/mutual-settlement` for one month; a month with no trades answers "finance document not found". */
export function fetchSettlement(client: OzonClient, month: string): Promise<Record<string, unknown>> {
  return client.call('/v1/finance/mutual-settlement', { date: month });
}

/**
 * The review list, `/v2/review/list` first and `/v1/review/list` when v2 answers 404 (404 means the version
 * does not exist; a parameter error means it does). The chosen version is remembered for the session.
 * Probed against the real API (2026-12-03): v2 exists and wants `limit` inside [20, 100], and BOTH versions
 * answer 403 "not available with existing subscription" for a store without Ozon's paid API tier — that
 * PermissionDenied propagates as-is, since only a subscription can lift it.
 */
let reviewVersion: '/v2/review/list' | '/v1/review/list' | null = null;

export async function fetchReviews(client: OzonClient, { limit = 50, status = 'ALL' } = {}): Promise<{
  items: OzonReview[];
  version: string;
}> {
  const bounded = Math.min(100, Math.max(20, limit));
  const versions: Array<'/v2/review/list' | '/v1/review/list'> = reviewVersion ? [reviewVersion] : ['/v2/review/list', '/v1/review/list'];
  let lastError: unknown = null;
  for (const version of versions) {
    try {
      const res = await client.call<{ reviews?: OzonReview[]; items?: OzonReview[] }>(version, { status, limit: bounded });
      reviewVersion = version;
      return { items: res.reviews ?? res.items ?? [], version };
    } catch (error) {
      lastError = error;
      if ((error as { status?: number })?.status !== 404) throw error;
    }
  }
  throw lastError ?? new Error('No review endpoint answered');
}

/** A reply to a review (`/v2/review/comment` first, `/v1/review/comment` on 404 — same probe as the list). */
export async function replyReview(client: OzonClient, reviewId: string, text: string): Promise<{ version: string }> {
  const versions: Array<'/v2/review/comment' | '/v1/review/comment'> =
    reviewVersion === '/v2/review/list' ? ['/v2/review/comment'] : ['/v2/review/comment', '/v1/review/comment'];
  let lastError: unknown = null;
  for (const version of versions) {
    try {
      await client.call(version, { review_id: reviewId, text });
      return { version };
    } catch (error) {
      lastError = error;
      if ((error as { status?: number })?.status !== 404) throw error;
    }
  }
  throw lastError ?? new Error('No review comment endpoint answered');
}
