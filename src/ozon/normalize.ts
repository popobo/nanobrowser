// The display shapes the dashboard and the agent's Ozon tools use, and the coercions that turn the API's
// loose fields into them. The traps the ozon-seller skill logged are encoded here, so the UI cannot repeat
// them: two timezones for "today", two currencies that must never be summed, stock placeholders, and the
// 5-day shipping deadline.
import type { OzonPosting, OzonPostingProduct, OzonPriceItem, OzonProductInfo } from './types';

// Russia and China have no daylight saving: fixed offsets.
const MSK_OFFSET_MS = 3 * 3_600_000;
const BEIJING_OFFSET_MS = 8 * 3_600_000;
const DAY_MS = 86_400_000;

/** A calendar day in a fixed-offset timezone, as [start, end) instants. */
export function dayRange(atMs: number, offsetMs: number): { startMs: number; endMs: number } {
  const shifted = Math.floor((atMs + offsetMs) / DAY_MS) * DAY_MS;
  return { startMs: shifted - offsetMs, endMs: shifted - offsetMs + DAY_MS };
}

export const dayRangeMsk = (atMs = Date.now()) => dayRange(atMs, MSK_OFFSET_MS);
export const dayRangeBeijing = (atMs = Date.now()) => dayRange(atMs, BEIJING_OFFSET_MS);

/** The day's `YYYY-MM-DD` in that timezone — the format `/v1/analytics/data` wants and answers in (MSK). */
export function dayKey(atMs: number, offsetMs: number): string {
  return new Date(atMs + offsetMs).toISOString().slice(0, 10);
}

export type TimezoneName = 'msk' | 'beijing';

export function timezoneOffset(name: TimezoneName): number {
  return name === 'msk' ? MSK_OFFSET_MS : BEIJING_OFFSET_MS;
}

/** A UTC ISO instant as `YYYY-MM-DD HH:mm` in that timezone, for the tables. */
export function formatLocal(iso: string, name: TimezoneName = 'beijing'): string {
  const ms = Date.parse(iso);
  if (!Number.isFinite(ms)) return '—';
  return new Date(ms + timezoneOffset(name)).toISOString().slice(0, 16).replace('T', ' ');
}

/** A number from the API's string-or-number fields ("123.00" and 123 alike); null when not a number. */
export function num(value: string | number | undefined | null): number | null {
  if (value === undefined || value === null || value === '') return null;
  const n = typeof value === 'number' ? value : Number(String(value).replace(/[^\d.-]/g, ''));
  return Number.isFinite(n) ? n : null;
}

// --- The 5-day shipping red line -----------------------------------------------------------

export interface Countdown {
  /** Whole days left until the planned handover; negative once overdue. */
  days: number;
  level: 'ok' | 'urgent' | 'overdue';
}

/**
 * Days left before the posting's planned handover (`shipment_date`). Two days or less is urgent — the red
 * line is five days from the order, and a missed handover feeds the seller-cancellation rate.
 */
export function shipmentCountdown(shipmentDate: string | undefined, nowMs = Date.now()): Countdown | null {
  const at = shipmentDate ? Date.parse(shipmentDate) : NaN;
  if (!Number.isFinite(at)) return null;
  const days = Math.ceil((at - nowMs) / DAY_MS);
  const level = days < 0 ? 'overdue' : days <= 2 ? 'urgent' : 'ok';
  return { days, level };
}

// --- Orders --------------------------------------------------------------------------------

export interface OrderRow {
  postingNumber: string;
  status: string;
  /** UTC ISO, as the API returns. */
  inProcessAt: string;
  shipmentDate: string;
  countdown: Countdown | null;
  units: number;
  /** The order's amount in the store's currency (CNY), summed over its products. */
  amount: number | null;
  offers: string[];
}

function productAmount(product: OzonPostingProduct): number | null {
  const price = typeof product.price === 'object' && product.price !== null ? product.price.amount : product.price;
  const units = product.quantity ?? 1;
  const each = num(price);
  return each === null ? null : each * units;
}

/** The amounts of the products whose price the API gave; an order without any price reads as unknown. */
function amountsOf(products: OzonPostingProduct[]): number[] {
  return products.map(productAmount).filter((a): a is number => a !== null);
}

export function normalizePosting(posting: OzonPosting, nowMs = Date.now()): OrderRow {
  const products = posting.products ?? [];
  const known = amountsOf(products);
  return {
    postingNumber: posting.posting_number ?? '',
    status: posting.status ?? '',
    inProcessAt: posting.in_process_at ?? '',
    shipmentDate: posting.shipment_date ?? '',
    countdown: shipmentCountdown(posting.shipment_date, nowMs),
    units: products.reduce((sum, p) => sum + (p.quantity ?? 0), 0),
    amount: known.length === 0 ? null : known.reduce((a, b) => a + b, 0),
    offers: [...new Set(products.map(p => p.offer_id ?? '').filter(Boolean))],
  };
}

// --- Prices --------------------------------------------------------------------------------

export type IndexTone = 'good' | 'warn' | 'bad' | 'unknown';

export interface PriceRowView {
  productId: number | null;
  offerId: string;
  price: number | null;
  oldPrice: number | null;
  minPrice: number | null;
  tone: IndexTone;
  /** The API's own color word (RED / GREEN / YELLOW / WITHOUT_INDEX), for filtering and display. */
  color: string;
  /** The marketplace's own lowest price, in RUB (the API's `min_price` — a different currency than `price`). */
  marketMinRub: number | null;
  commissionPct: number | null;
}

/** The price index's color as a tone: RED above the market, GREEN competitive. */
export function indexTone(color: string | undefined): IndexTone {
  if (color === 'GREEN') return 'good';
  if (color === 'YELLOW') return 'warn';
  if (color === 'RED') return 'bad';
  return 'unknown';
}

export function normalizePriceItem(item: OzonPriceItem): PriceRowView {
  return {
    productId: item.product_id ?? null,
    offerId: item.offer_id ?? '',
    price: num(item.price?.price),
    oldPrice: num(item.price?.old_price),
    minPrice: num(item.price?.min_price),
    tone: indexTone(item.price_indexes?.color_index),
    color: item.price_indexes?.color_index ?? 'UNKNOWN',
    marketMinRub: num(item.min_price),
    commissionPct: item.commissions?.sales_percent_rfbs ?? null,
  };
}

// --- Stocks --------------------------------------------------------------------------------

/**
 * `true` when a stock count is the placeholder the store sets on nearly every card (100 pieces), not real
 * inventory — summaries must say so instead of summing it.
 */
export function isStockPlaceholder(present: number | null | undefined): boolean {
  return present === 100;
}

export function stockName(status: string | undefined): string {
  // The Russian status names the store actually sees on the cards ("Продаётся" — the API spells it with ё).
  switch (status) {
    case 'Продается':
    case 'Продаётся':
      return '在售';
    case 'Готов к продаже':
      return '待售（无库存）';
    case 'Не продается':
    case 'Не продаётся':
      return '停售';
    default:
      return status ?? '未知';
  }
}

/** The card's total FBS stock: the per-source counts summed. 100 is usually the store's placeholder. */
export function infoStockPresent(info: OzonProductInfo | undefined): number | null {
  const rows = info?.stocks?.stocks ?? [];
  if (!rows.length) return null;
  const total = rows.reduce((sum, row) => sum + (row.present ?? 0), 0);
  return Number.isFinite(total) ? total : null;
}

export function infoStatusName(info: OzonProductInfo | undefined): string | undefined {
  return info?.statuses?.status_name;
}

export function infoArchived(info: OzonProductInfo | undefined): boolean {
  return info?.is_archived ?? false;
}
