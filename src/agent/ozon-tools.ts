// The Ozon store tools: the agent reads the store's numbers, and writes (tracking numbers for now) after the
// user says so. Definitions and pure checks live here; the worker executes them (src/extension/ozon-agent.ts),
// like `save_file` is defined here and saved in the worker.
import type { AgentTool } from './tools';
import { dayKey } from '@src/ozon/normalize';

export const OZON_OVERVIEW_TOOL: AgentTool = {
  name: 'ozon_overview',
  source: 'agent',
  group: 'working',
  description:
    "Your store's numbers for today: order counts and units by both timezones (Moscow and Beijing, which differ), " +
    'the platform analytics for the Moscow day (revenue in RUB — never to be added to or compared with the order ' +
    'amounts, which are in the store currency CNY), the catalog size, and the orders waiting to be shipped with the ' +
    'fewest days left before the 5-day hand-over deadline. State the timezone and the currency of every number.',
  parameters: { type: 'object', properties: {}, additionalProperties: false },
};

const ORDER_STATUSES = [
  'awaiting_packaging',
  'awaiting_deliver',
  'delivering',
  'driver_pickup',
  'delivered',
  'cancelled',
  'returning',
] as const;

export const OZON_ORDERS_TOOL: AgentTool = {
  name: 'ozon_orders',
  source: 'agent',
  group: 'working',
  description:
    "List the store's FBS orders: number, status, units, amount in the store currency (CNY), when the order came in " +
    'and when it must be handed to the carrier, with the days left (the red line is 5 days; two or less is urgent). ' +
    'Times come as UTC instants — convert them for the user. At most 60 orders.',
  parameters: {
    type: 'object',
    properties: {
      status: {
        type: 'string',
        enum: ['all', ...ORDER_STATUSES],
        description: 'One order status, or "all". Default "awaiting_packaging" — the orders waiting to be shipped.',
      },
      days: { type: 'number', description: 'How many days back to look, 1–90. Default 30.' },
    },
    additionalProperties: false,
  },
};

export const OZON_SET_TRACKING_TOOL: AgentTool = {
  name: 'ozon_set_tracking',
  source: 'agent',
  group: 'acting',
  description:
    'Set the carrier tracking number on a handed-over FBS posting, exactly as the carrier gave it. The user confirms ' +
    'first (always in Ask mode; in Auto mode unless the store is set to skip confirmations). One tracking number per call.',
  parameters: {
    type: 'object',
    properties: {
      posting_number: { type: 'string', description: 'The posting number of the order, e.g. 12345-A1' },
      tracking_number: { type: 'string', description: 'The carrier tracking number, no spaces' },
    },
    required: ['posting_number', 'tracking_number'],
    additionalProperties: false,
  },
};

export type OzonOrdersCheck = { ok: true; status: string; days: number } | { ok: false; reason: string };

/** Checks `ozon_orders` args: a known status and a sane window. */
export function checkOrders(args: Record<string, unknown>): OzonOrdersCheck {
  const raw = args.status;
  if (raw !== undefined && (typeof raw !== 'string' || !['all', ...ORDER_STATUSES].includes(raw)))
    return { ok: false, reason: `status must be one of all, ${ORDER_STATUSES.join(', ')}.` };
  const days = args.days === undefined ? 30 : args.days;
  if (typeof days !== 'number' || !Number.isFinite(days) || days < 1 || days > 90)
    return { ok: false, reason: 'days must be a number from 1 to 90.' };
  return { ok: true, status: typeof raw === 'string' ? raw : 'awaiting_packaging', days };
}

export type OzonTrackingCheck =
  | { ok: true; postingNumber: string; trackingNumber: string }
  | { ok: false; reason: string };

/** Checks `ozon_set_tracking` args: both strings, the tracking number without whitespace. */
export function checkSetTracking(args: Record<string, unknown>): OzonTrackingCheck {
  const posting = typeof args.posting_number === 'string' ? args.posting_number.trim() : '';
  const tracking = typeof args.tracking_number === 'string' ? args.tracking_number.trim() : '';
  if (!posting) return { ok: false, reason: 'posting_number must be the order number, e.g. 12345-A1.' };
  if (!tracking || /\s/.test(tracking))
    return { ok: false, reason: 'tracking_number must be the carrier number without spaces.' };
  return { ok: true, postingNumber: posting, trackingNumber: tracking };
}

export const OZON_PRODUCTS_TOOL: AgentTool = {
  name: 'ozon_products',
  source: 'agent',
  group: 'working',
  description:
    "List the store's products with their prices and health: price and old_price in the store currency (CNY), the " +
    "market price index (RED above the market — Ozon shows yours as expensive; GREEN competitive), the rFBS " +
    "commission percent, the card status (on sale / ready but no stock / not on sale) and the stock count — a " +
    'count of exactly 100 is the store\'s placeholder, not real inventory. Filter by index color or offer_id ' +
    'substring. At most 100 rows.',
  parameters: {
    type: 'object',
    properties: {
      tone: {
        type: 'string',
        enum: ['all', 'red', 'yellow', 'green'],
        description: 'Keep only one price-index color. Default "all".',
      },
      query: { type: 'string', description: 'A substring the offer_id must contain. Optional.' },
      limit: { type: 'number', description: 'How many rows, 1–100. Default 30.' },
    },
    additionalProperties: false,
  },
};

export const OZON_SET_PRICE_TOOL: AgentTool = {
  name: 'ozon_set_price',
  source: 'agent',
  group: 'acting',
  description:
    'Change one product\'s price on Ozon. The user confirms first (always in Ask mode; in Auto mode unless the store ' +
    'is set to skip confirmations). Rules you must respect: old_price must clear the discount floor (price <400: at ' +
    'least 20 below it; 400–10000: at least 5% below; above 10000: at least 500 below) — pass old_price yourself or ' +
    'the card\'s current one is checked against your price and can reject it. A product can change price at most 10 ' +
    'times an hour; earlier changes count. One product per call.',
  parameters: {
    type: 'object',
    properties: {
      offer_id: { type: 'string', description: 'The product\'s offer_id, e.g. 5055445084-2h3r' },
      price: { type: 'number', description: 'The new price, in the store currency (CNY), a positive number' },
      old_price: { type: 'number', description: 'The new old_price (the crossed-out price). Recommended: set it so the discount clears the floor.' },
    },
    required: ['offer_id', 'price'],
    additionalProperties: false,
  },
};

export const OZON_SET_STOCK_TOOL: AgentTool = {
  name: 'ozon_set_stock',
  source: 'agent',
  group: 'acting',
  description:
    "Set one product's FBS stock count on Ozon (a whole number ≥ 0; only works on cards whose status is processed). " +
    'The user confirms first (always in Ask mode; in Auto mode unless the store is set to skip confirmations). One ' +
    'product per call. Stock 0 means the card stops selling but stays listed.',
  parameters: {
    type: 'object',
    properties: {
      offer_id: { type: 'string', description: 'The product\'s offer_id' },
      stock: { type: 'number', description: 'The new stock count, a whole number ≥ 0' },
    },
    required: ['offer_id', 'stock'],
    additionalProperties: false,
  },
};

export type OzonProductsCheck = { ok: true; tone: string; query: string; limit: number } | { ok: false; reason: string };

/** Checks `ozon_products` args: a known tone, a sane limit. */
export function checkProducts(args: Record<string, unknown>): OzonProductsCheck {
  const raw = args.tone;
  if (raw !== undefined && (typeof raw !== 'string' || !['all', 'red', 'yellow', 'green'].includes(raw)))
    return { ok: false, reason: 'tone must be one of all, red, yellow, green.' };
  const query = typeof args.query === 'string' ? args.query.trim() : '';
  const limit = args.limit === undefined ? 30 : args.limit;
  if (typeof limit !== 'number' || !Number.isInteger(limit) || limit < 1 || limit > 100)
    return { ok: false, reason: 'limit must be a whole number from 1 to 100.' };
  return { ok: true, tone: typeof raw === 'string' ? raw : 'all', query, limit };
}

export type OzonPriceCheck =
  | { ok: true; offerId: string; price: number; oldPrice?: number }
  | { ok: false; reason: string };

/** Checks `ozon_set_price` args: a non-empty offer_id and a positive price; old_price positivity here. */
export function checkSetPrice(args: Record<string, unknown>): OzonPriceCheck {
  const offerId = typeof args.offer_id === 'string' ? args.offer_id.trim() : '';
  if (!offerId) return { ok: false, reason: 'offer_id must be the product\'s offer_id, e.g. 5055445084-2h3r.' };
  const price = args.price;
  if (typeof price !== 'number' || !Number.isFinite(price) || price <= 0)
    return { ok: false, reason: `price must be a positive number, got ${JSON.stringify(price ?? null)}.` };
  const oldPrice = args.old_price;
  if (oldPrice !== undefined && (typeof oldPrice !== 'number' || !Number.isFinite(oldPrice) || oldPrice <= 0))
    return { ok: false, reason: `old_price must be a positive number, got ${JSON.stringify(oldPrice ?? null)}.` };
  return { ok: true, offerId, price, ...(oldPrice !== undefined ? { oldPrice } : {}) };
}

export type OzonStockCheck = { ok: true; offerId: string; stock: number } | { ok: false; reason: string };

/** Checks `ozon_set_stock` args: a non-empty offer_id and a whole count ≥ 0. */
export function checkSetStock(args: Record<string, unknown>): OzonStockCheck {
  const offerId = typeof args.offer_id === 'string' ? args.offer_id.trim() : '';
  if (!offerId) return { ok: false, reason: 'offer_id must be the product\'s offer_id.' };
  const stock = args.stock;
  if (typeof stock !== 'number' || !Number.isInteger(stock) || stock < 0)
    return { ok: false, reason: `stock must be a whole number ≥ 0, got ${JSON.stringify(stock ?? null)}.` };
  return { ok: true, offerId, stock };
}

export const OZON_SALES_TOOL: AgentTool = {
  name: 'ozon_sales',
  source: 'agent',
  group: 'working',
  description:
    "The platform's own daily sales figures (the /v1/analytics/data report): revenue and ordered units per day. " +
    'The days are Moscow-time calendar days and the revenue is in RUB — always say both when you report, and never ' +
    'add or compare these RUB amounts with the CNY amounts of individual orders. This is the figure "how much did ' +
    'we sell" is answered with, not the FBS order list.',
  parameters: {
    type: 'object',
    properties: {
      days: { type: 'number', description: 'How many days back, 1–90. Default 14.' },
    },
    additionalProperties: false,
  },
};

export const OZON_FINANCE_TOOL: AgentTool = {
  name: 'ozon_finance',
  source: 'agent',
  group: 'working',
  description:
    'One month\'s settlement documents (the mutual settlement between the store and Ozon). The month is a "YYYY-MM" ' +
    'string, Moscow time. A month with no transactions answers "no documents" — that is a firm zero, not a failure. ' +
    'Report the totals in the currency the documents show.',
  parameters: {
    type: 'object',
    properties: {
      month: { type: 'string', description: 'The month as YYYY-MM, e.g. 2026-11. Default: the current month.' },
    },
    additionalProperties: false,
  },
};

export type OzonSalesCheck = { ok: true; days: number } | { ok: false; reason: string };

/** Checks `ozon_sales` args: a sane window. */
export function checkSales(args: Record<string, unknown>): OzonSalesCheck {
  const days = args.days === undefined ? 14 : args.days;
  if (typeof days !== 'number' || !Number.isFinite(days) || days < 1 || days > 90)
    return { ok: false, reason: 'days must be a number from 1 to 90.' };
  return { ok: true, days };
}

export type OzonFinanceCheck = { ok: true; month: string } | { ok: false; reason: string };

/** Checks `ozon_finance` args: a YYYY-MM month, defaulting to the current one (Moscow time). */
export function checkFinance(args: Record<string, unknown>, nowMs = Date.now()): OzonFinanceCheck {
  const raw = args.month;
  if (raw === undefined) return { ok: true, month: dayKey(nowMs, 3 * 3_600_000).slice(0, 7) };
  if (typeof raw !== 'string' || !/^\d{4}-\d{2}$/.test(raw.trim()))
    return { ok: false, reason: 'month must be YYYY-MM, e.g. 2026-11.' };
  return { ok: true, month: raw.trim() };
}

/** Every Ozon tool the worker can run, offered only when a store is configured. */
export const OZON_TOOLS: AgentTool[] = [
  OZON_OVERVIEW_TOOL,
  OZON_ORDERS_TOOL,
  OZON_SET_TRACKING_TOOL,
  OZON_PRODUCTS_TOOL,
  OZON_SET_PRICE_TOOL,
  OZON_SET_STOCK_TOOL,
  OZON_SALES_TOOL,
  OZON_FINANCE_TOOL,
];
