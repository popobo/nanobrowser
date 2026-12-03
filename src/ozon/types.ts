// The shapes the Ozon Seller API answers with, for the fields this extension reads. Fields stay optional:
// the endpoints have a version history (v3 orders → v4, v4 prices → v5), and a missing field must read as
// unknown, not as a wrong zero. The normalizer (normalize.ts) turns these into the display shapes.

/** `/v3/product/list` → `result.items[]`. */
export interface OzonProductListItem {
  product_id?: number;
  offer_id?: string;
  archived?: boolean;
}

/** `/v3/product/info/list` → `items[]`: the card detail (status, stocks, images). */
export interface OzonProductInfo {
  id?: number;
  offer_id?: string;
  archived?: boolean;
  status?: { status_name?: string };
  stocks?: { present?: number; reserved?: number; has_stock?: boolean };
  images?: string[];
  created_at?: string;
}

/** `/v5/product/info/prices` → `items[]`. */
export interface OzonPriceItem {
  product_id?: number;
  offer_id?: string;
  price?: string | number;
  old_price?: string | number;
  /** The market price index; RED above the market, GREEN competitive. */
  price_indexes?: { color_index?: 'RED' | 'GREEN' | 'YELLOW' | 'UNKNOWN' | string; currency?: string };
  commissions?: { sales_percent_rfbs?: number };
  marketing_actions?: unknown[];
  min_price?: string | number;
}

/** `/v4/posting/fbs/list` → `postings[]`. Times are UTC ISO strings. */
export interface OzonPosting {
  posting_number?: string;
  order_number?: string;
  status?: string;
  in_process_at?: string;
  shipment_date?: string;
  products?: OzonPostingProduct[];
}

export interface OzonPostingProduct {
  offer_id?: string;
  name?: string;
  sku?: number;
  quantity?: number;
  /** The store's currency (CNY here): `{amount}` per the API, read defensively. */
  price?: { amount?: string | number } | string | number;
}

/** `/v1/analytics/data` → `result[]`: one row per day, MSK days, revenue in RUB. */
export interface OzonAnalyticsRow {
  timestamp?: string;
  dimension?: Array<{ id?: string; name?: string }>;
  metrics?: { revenue?: number | string; ordered_units?: number | string };
}

/** `/v1/review/list` or `/v2/review/list` → reviews; the version is probed at call time. */
export interface OzonReview {
  id?: string;
  created_at?: string;
  rating?: number;
  text?: string;
  product_name?: string;
  sku?: number;
  author?: string;
  status?: string;
}

export interface OzonStoreSnapshot {
  stores: Array<{ id: string; name: string }>;
}
