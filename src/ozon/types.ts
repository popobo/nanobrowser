// The shapes the Ozon Seller API answers with, for the fields this extension reads. Every shape below is
// checked against real responses (snapshots in CBEC/data/stores and 2026-12 probes) — the fields stay
// optional, because the endpoints have a version history (v3 orders → v4, v4 prices → v5) and a missing
// field must read as unknown, not as a wrong zero. The normalizer (normalize.ts) turns these into the
// display shapes.

/** `/v3/product/list` → `result.items[]`. */
export interface OzonProductListItem {
  product_id?: number;
  offer_id?: string;
  archived?: boolean;
}

/** `/v5/product/info/prices` → `items[]`: the price fields live inside the `price` object. */
export interface OzonPriceItem {
  product_id?: number;
  offer_id?: string;
  price?: {
    price?: string | number;
    old_price?: string | number;
    min_price?: string | number;
    currency_code?: string;
    marketing_seller_price?: string | number;
  };
  /** v4's flat fields kept flat: the market index color of the card. */
  price_indexes?: {
    color_index?: 'RED' | 'GREEN' | 'YELLOW' | 'WITHOUT_INDEX' | string;
    ozon_index_data?: { price_index_color?: string; min_price?: string | number; min_price_currency?: string };
    external_index_data?: { price_index_color?: string };
  };
  commissions?: { sales_percent_rfbs?: number };
  marketing_actions?: unknown[];
  /** The marketplace's own lowest price for the card, in RUB (a different currency than `price`). */
  min_price?: string | number;
  min_price_currency?: string;
}

/** `/v3/product/info/list` → `items[]`: the card detail (status, stocks, images). */
export interface OzonProductInfo {
  id?: number;
  offer_id?: string;
  is_archived?: boolean;
  /** Plural: the card's state machine fields. `status_name` spells "Продаётся" (with ё). */
  statuses?: { status_name?: string };
  stocks?: {
    has_stock?: boolean;
    /** Per-source counts: `{present, reserved, sku, source: 'fbs'|...}`. */
    stocks?: Array<{ present?: number; reserved?: number; sku?: number; source?: string }>;
  };
  images?: string[];
  created_at?: string;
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

/**
 * `/v1/analytics/data` → `result.data[]`: one row per day, MSK days. `metrics` is positional, in the order
 * the request asked (revenue first, then ordered_units); revenue is RUB.
 */
export interface OzonAnalyticsRow {
  dimensions?: Array<{ id?: string; name?: string }>;
  metrics?: Array<string | number>;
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
