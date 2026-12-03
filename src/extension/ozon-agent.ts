// The worker's execution of the agent's Ozon tools. Reads go straight to the Seller API with the active
// store's credentials; the one write goes through a confirmer the caller supplies (the broker's card, or a
// pass-through in Auto mode when confirmations are off).
import type { OzonClient } from '@src/ozon/client';
import { createOzonClient, ozonErrorMessage } from '@src/ozon/client';
import { fetchAllProducts, fetchAnalytics, fetchOrders, setTrackingNumber } from '@src/ozon/endpoints';
import { dayKey, dayRangeBeijing, dayRangeMsk, normalizePosting, timezoneOffset } from '@src/ozon/normalize';
import { checkOrders, checkSetTracking, OZON_TOOLS } from '@src/agent/ozon-tools';
import type { AgentTool } from '@src/agent/tools';
import { DEFAULT_OZON, ozonCredentials, ozonKeysStorage, ozonStorage } from '@src/store/ozon';

export interface OzonWriteRequest {
  /** The action's short name, e.g. `set_tracking`. */
  action: string;
  /** One line the card shows: what will happen, with the values. */
  summary: string;
  /** The payload as the API will receive it. */
  payload: string;
}

export type OzonConfirm = (request: OzonWriteRequest) => Promise<'approve' | 'decline'>;

/** The Ozon tools a run gets: all of them when a store with a key is configured, none otherwise. */
export async function ozonToolsFor(): Promise<AgentTool[]> {
  const config = await ozonStorage.get().catch(() => DEFAULT_OZON);
  const keys = await ozonKeysStorage.get().catch(() => ({}));
  return ozonCredentials(config, keys) ? OZON_TOOLS : [];
}

const MSK_DAY = (atMs: number) => dayKey(atMs, timezoneOffset('msk'));

async function overview(
  client: OzonClient,
  storeName: string,
  nowMs?: number,
): Promise<{ text: string; isError: boolean }> {
  const now = nowMs ?? Date.now();
  const msk = dayRangeMsk(now);
  const beijing = dayRangeBeijing(now);
  // The calls share the client's rate limit, so the run of three takes about a second; no point in parallelism.
  const catalog = await fetchAllProducts(client);
  const { items: recentOrders } = await fetchOrders(client, { sinceMs: beijing.startMs, toMs: now });
  const inRange = (iso: string, from: number, to: number) => {
    const ms = Date.parse(iso);
    return Number.isFinite(ms) && ms >= from && ms < to;
  };
  const sum = (rows: typeof recentOrders) => {
    const normalized = rows.map(o => normalizePosting(o, now));
    const known = normalized.filter(r => r.amount !== null);
    return {
      orders: normalized.length,
      units: normalized.reduce((sum, r) => sum + r.units, 0),
      amount: known.length === normalized.length && normalized.length > 0 ? known.reduce((s, r) => s + (r.amount ?? 0), 0) : null,
    };
  };
  const beijingToday = sum(recentOrders.filter(o => inRange(o.in_process_at ?? '', beijing.startMs, beijing.endMs)));
  const mskToday = sum(recentOrders.filter(o => inRange(o.in_process_at ?? '', msk.startMs, msk.endMs)));
  const { items: awaiting } = await fetchOrders(client, {
    statuses: ['awaiting_packaging'],
    sinceMs: now - 30 * 86_400_000,
    toMs: now,
  });
  const nearest = awaiting
    .map(o => normalizePosting(o, now))
    .filter(r => r.countdown !== null)
    .sort((a, b) => Date.parse(a.shipmentDate) - Date.parse(b.shipmentDate))
    .slice(0, 5);

  const lines = [
    `ozon_overview · store ${storeName}`,
    `catalog: ${catalog.total} SKUs (visibility ALL)`,
    `today ${dayKey(beijing.startMs, timezoneOffset('beijing'))} Beijing time: ${beijingToday.orders} orders / ${beijingToday.units} units` +
      (beijingToday.amount !== null ? ` / CNY ${beijingToday.amount.toFixed(2)}` : ' / amount partly unknown'),
    `today ${MSK_DAY(msk.startMs)} Moscow time: ${mskToday.orders} orders / ${mskToday.units} units` +
      (mskToday.amount !== null ? ` / CNY ${mskToday.amount.toFixed(2)}` : ' / amount partly unknown'),
  ];
  try {
    const analytics = await fetchAnalytics(client, { dateFrom: MSK_DAY(msk.startMs), dateTo: MSK_DAY(msk.startMs) });
    const row = analytics.result?.[0]?.metrics;
    if (row)
      lines.push(
        `platform analytics for the Moscow day ${MSK_DAY(msk.startMs)}: revenue ${row.revenue ?? '?'} RUB, ordered_units ${row.ordered_units ?? '?'}`,
      );
  } catch (error) {
    lines.push(`platform analytics unavailable: ${ozonErrorMessage(error)}`);
  }
  lines.push(
    `awaiting packaging: ${awaiting.length} orders` +
      (nearest.length
        ? `; nearest hand-over deadlines (UTC): ${nearest.map(r => `${r.postingNumber} at ${r.shipmentDate} (${r.countdown?.days}d left, ${r.countdown?.level})`).join('; ')}`
        : ''),
  );
  lines.push('order amounts are CNY; analytics revenue is RUB — the two are different currencies, never sum or compare them.');
  return { text: lines.join('\n'), isError: false };
}

async function listOrders(
  client: OzonClient,
  args: Record<string, unknown>,
  nowMs?: number,
): Promise<{ text: string; isError: boolean }> {
  const check = checkOrders(args);
  if (!check.ok) return { text: `error INVALID_ARGUMENT\n${check.reason}`, isError: true };
  const now = nowMs ?? Date.now();
  const statuses = check.status === 'all' ? [] : [check.status];
  const { items } = await fetchOrders(client, { statuses, sinceMs: now - check.days * 86_400_000, toMs: now });
  const rows = items.map(o => normalizePosting(o, now)).slice(0, 60);
  if (!rows.length) return { text: `ozon_orders · no ${check.status} orders in the last ${check.days} days.`, isError: false };
  const lines = rows.map(r => {
    const amount = r.amount === null ? 'amount unknown' : `CNY ${r.amount.toFixed(2)}`;
    const deadline = r.countdown ? `${r.countdown.days}d to hand-over (${r.countdown.level})` : 'no deadline';
    return `${r.postingNumber} · ${r.status} · ${r.units}u · ${amount} · in at ${r.inProcessAt} · ship by ${r.shipmentDate} · ${deadline} · ${r.offers.join(',') || 'no offers'}`;
  });
  return { text: `ozon_orders · ${rows.length} shown (of ${items.length}), last ${check.days} days, status ${check.status}\n${lines.join('\n')}`, isError: false };
}

async function setTracking(
  client: OzonClient,
  args: Record<string, unknown>,
  confirm: OzonConfirm,
): Promise<{ text: string; isError: boolean }> {
  const check = checkSetTracking(args);
  if (!check.ok) return { text: `error INVALID_ARGUMENT (nothing sent)\n${check.reason}`, isError: true };
  const answer = await confirm({
    action: 'set_tracking',
    summary: `将订单 ${check.postingNumber} 的承运单号设为 ${check.trackingNumber}`,
    payload: JSON.stringify({ posting_number: check.postingNumber, tracking_number: check.trackingNumber }, null, 2),
  });
  if (answer !== 'approve')
    return { text: `ozon_set_tracking · the user declined; nothing was sent for ${check.postingNumber}.`, isError: true };
  try {
    await setTrackingNumber(client, check.postingNumber, check.trackingNumber);
    return {
      text: `ozon_set_tracking · tracking number ${check.trackingNumber} set for ${check.postingNumber}.`,
      isError: false,
    };
  } catch (error) {
    return { text: `error OZON_API (nothing set)\n${ozonErrorMessage(error)}`, isError: true };
  }
}

/** Runs one Ozon tool call. `deps` is for the tests; production builds read chrome.storage. */
export async function runOzonTool(
  toolName: string,
  args: Record<string, unknown>,
  confirm: OzonConfirm,
  deps: { client?: OzonClient; storeName?: string; nowMs?: number } = {},
): Promise<{ text: string; isError: boolean }> {
  let client = deps.client;
  let storeName = deps.storeName;
  if (!client) {
    const config = await ozonStorage.get().catch(() => DEFAULT_OZON);
    const keys = await ozonKeysStorage.get().catch(() => ({}));
    const creds = ozonCredentials(config, keys);
    if (!creds)
      return {
        text:
          'error NO_STORE\nNo Ozon store is configured. Tell the user to add one in 设置 → Ozon 店铺 (name, Client-Id, Api-Key), then try again.',
        isError: true,
      };
    client = createOzonClient({ clientId: creds.clientId, apiKey: creds.apiKey });
    storeName = creds.store.name;
  }
  switch (toolName) {
    case 'ozon_overview':
      return overview(client, storeName ?? '', deps.nowMs);
    case 'ozon_orders':
      return listOrders(client, args, deps.nowMs);
    case 'ozon_set_tracking':
      return setTracking(client, args, confirm);
    default:
      return { text: `error: ${toolName} is not available.`, isError: true };
  }
}
