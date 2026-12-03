// The Ozon store tools: the agent reads the store's numbers, and writes (tracking numbers for now) after the
// user says so. Definitions and pure checks live here; the worker executes them (src/extension/ozon-agent.ts),
// like `save_file` is defined here and saved in the worker.
import type { AgentTool } from './tools';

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

/** Every Ozon tool the worker can run, offered only when a store is configured. */
export const OZON_TOOLS: AgentTool[] = [OZON_OVERVIEW_TOOL, OZON_ORDERS_TOOL, OZON_SET_TRACKING_TOOL];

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
