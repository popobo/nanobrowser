// The worker's execution of the agent's Ozon tools. Reads go straight to the Seller API with the active
// store's credentials; the one write goes through a confirmer the caller supplies (the broker's card, or a
// pass-through in Auto mode when confirmations are off).
import type { OzonClient } from '@src/ozon/client';
import { createOzonClient, ozonErrorMessage } from '@src/ozon/client';
import { fetchAllPrices, fetchAllProducts, fetchAnalytics, fetchOrders, fetchProductInfos, fetchSettlement, setPrices, setStocks, setTrackingNumber } from '@src/ozon/endpoints';
import type { PriceRow } from '@src/ozon/endpoints';
import {
  dayKey,
  dayRangeBeijing,
  dayRangeMsk,
  infoArchived,
  infoStatusName,
  infoStockPresent,
  isStockPlaceholder,
  normalizePosting,
  normalizePriceItem,
  stockName,
  timezoneOffset,
} from '@src/ozon/normalize';
import { checkFinance, checkOrders, checkProducts, checkSales, checkSetPrice, checkSetStock, checkSetTracking, OZON_TOOLS } from '@src/agent/ozon-tools';
import { checkPrice } from '@src/ozon/validate';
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
    const row = analytics.result?.data?.[0];
    const metrics = row?.metrics ?? [];
    if (row)
      lines.push(
        `platform analytics for the Moscow day ${row.dimensions?.[0]?.id ?? MSK_DAY(msk.startMs)}: revenue ${metrics[0] ?? '?'} RUB, ordered_units ${metrics[1] ?? '?'}`,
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

// Ozon allows at most 10 price changes per product per hour; the client counts its own.
const PRICE_CHANGES_MAX = 10;
const priceChangeTimes = new Map<string, number[]>();

function priceRateLimited(offerId: string, nowMs: number): boolean {
  const hourAgo = nowMs - 3_600_000;
  const times = (priceChangeTimes.get(offerId) ?? []).filter(t => t > hourAgo);
  priceChangeTimes.set(offerId, times);
  return times.length >= PRICE_CHANGES_MAX;
}

function notePriceChange(offerId: string, nowMs: number): void {
  const times = priceChangeTimes.get(offerId) ?? [];
  times.push(nowMs);
  priceChangeTimes.set(offerId, times);
}

/** The store's currency (the account setting); the API rejects a mismatched one. */
const STORE_CURRENCY = 'CNY';

async function listProducts(
  client: OzonClient,
  args: Record<string, unknown>,
): Promise<{ text: string; isError: boolean }> {
  const check = checkProducts(args);
  if (!check.ok) return { text: `error INVALID_ARGUMENT\n${check.reason}`, isError: true };
  const { items: prices } = await fetchAllPrices(client, { visibility: 'ALL' });
  const views = prices.map(normalizePriceItem);
  const filtered = views.filter(row => {
    // 过滤与展示都用 API 的原始色词（RED/GREEN/YELLOW/WITHOUT_INDEX）
    if (check.tone !== 'all' && row.color.toLowerCase() !== check.tone) return false;
    if (check.query && !row.offerId.toLowerCase().includes(check.query.toLowerCase())) return false;
    return true;
  });
  const picked = filtered.slice(0, check.limit);
  if (!picked.length)
    return { text: `ozon_products · no products match (tone ${check.tone}${check.query ? `, offer_id ~ "${check.query}"` : ''}).`, isError: false };
  const infos = await fetchProductInfos(client, picked.map(p => p.productId).filter((x): x is number => x !== null));
  const byProductId = new Map(infos.map(info => [info.id, info]));
  const lines = picked.map(row => {
    const info = byProductId.get(row.productId ?? -1);
    const price = row.price === null ? '?' : `CNY ${row.price}`;
    const old = row.oldPrice === null ? '' : ` (old ${row.oldPrice})`;
    const commission = row.commissionPct;
    const status = stockName(infoStatusName(info));
    const present = infoStockPresent(info);
    const stock = present === null ? '?' : isStockPlaceholder(present) ? `${present}(占位)` : String(present);
    const archived = infoArchived(info) ? ' · 已归档' : '';
    return `${row.offerId} · ${price}${old} · index ${row.color}${commission !== null ? ` · comm ${commission}%` : ''} · ${status} · stock ${stock}${archived}`;
  });
  return {
    text: `ozon_products · ${lines.length} shown (of ${filtered.length} matching), tone ${check.tone}\n${lines.join('\n')}\nstock 100(占位) = the store's placeholder count, not real inventory.`,
    isError: false,
  };
}

async function changePrice(
  client: OzonClient,
  args: Record<string, unknown>,
  confirm: OzonConfirm,
  nowMs?: number,
): Promise<{ text: string; isError: boolean }> {
  const check = checkSetPrice(args);
  if (!check.ok) return { text: `error INVALID_ARGUMENT (nothing sent)\n${check.reason}`, isError: true };
  const now = nowMs ?? Date.now();
  if (priceRateLimited(check.offerId, now))
    return {
      text: `error RATE_LIMITED (nothing sent)\n${check.offerId} has been repriced ${PRICE_CHANGES_MAX} times in the last hour; Ozon allows 10 per product per hour. Try later.`,
      isError: true,
    };
  // The card's current price row: the discount rule is checked against the old_price the card will keep.
  const { items } = await fetchAllPrices(client, { offerIds: [check.offerId] });
  const current = items[0];
  if (!current)
    return { text: `error NOT_FOUND (nothing sent)\nNo product with offer_id ${check.offerId}.`, isError: true };
  const currentPrice = current.price?.price;
  const currentOldPrice = current.price?.old_price === undefined ? undefined : Number(current.price.old_price) || null;
  if (check.oldPrice !== undefined) {
    const checked = checkPrice(check.price, check.oldPrice);
    if (!checked.ok) return { text: `error INVALID_ARGUMENT (nothing sent)\n${check.offerId}: ${checked.reason}`, isError: true };
  } else {
    const checked = checkPrice(check.price, undefined, currentOldPrice);
    if (!checked.ok) return { text: `error INVALID_ARGUMENT (nothing sent)\n${check.offerId}: ${checked.reason}`, isError: true };
  }
  const row: PriceRow = { offer_id: check.offerId, price: check.price, currency_code: STORE_CURRENCY };
  if (check.oldPrice !== undefined) row.old_price = check.oldPrice;
  const answer = await confirm({
    action: 'set_price',
    summary: `把 ${check.offerId} 的价格从 ${currentPrice ?? '?'} 改为 ${check.price}${check.oldPrice !== undefined ? `（old_price ${check.oldPrice}）` : '（保留现有划线价）'}`,
    payload: JSON.stringify({ prices: [row] }, null, 2),
  });
  if (answer !== 'approve')
    return { text: `ozon_set_price · the user declined; ${check.offerId} keeps its price.`, isError: true };
  try {
    const result = await setPrices(client, [row]);
    if (result.failed > 0)
      return { text: `error OZON_REJECTED\n${check.offerId}: the API rejected the row (${result.failed} of ${result.total} failed). Check the price rules and the card's state.`, isError: true };
    notePriceChange(check.offerId, now);
    return { text: `ozon_set_price · ${check.offerId} repriced to ${check.price} CNY${check.oldPrice !== undefined ? ` (old_price ${check.oldPrice})` : ''}.`, isError: false };
  } catch (error) {
    return { text: `error OZON_API (nothing changed)\n${ozonErrorMessage(error)}`, isError: true };
  }
}

async function changeStock(
  client: OzonClient,
  args: Record<string, unknown>,
  confirm: OzonConfirm,
): Promise<{ text: string; isError: boolean }> {
  const check = checkSetStock(args);
  if (!check.ok) return { text: `error INVALID_ARGUMENT (nothing sent)\n${check.reason}`, isError: true };
  const answer = await confirm({
    action: 'set_stock',
    summary: `把 ${check.offerId} 的 FBS 库存设为 ${check.stock}${check.stock === 0 ? '（归零 = 停售但保留卡片）' : ''}`,
    payload: JSON.stringify({ stocks: [{ offer_id: check.offerId, stock: check.stock }] }, null, 2),
  });
  if (answer !== 'approve')
    return { text: `ozon_set_stock · the user declined; ${check.offerId} keeps its stock.`, isError: true };
  try {
    const result = await setStocks(client, [{ offer_id: check.offerId, stock: check.stock }]);
    if (result.failed > 0)
      return { text: `error OZON_REJECTED\n${check.offerId}: the API rejected the row (${result.failed} of ${result.total} failed). Stock writes only work on cards whose status is processed.`, isError: true };
    return { text: `ozon_set_stock · ${check.offerId} stock set to ${check.stock}.`, isError: false };
  } catch (error) {
    return { text: `error OZON_API (nothing changed)\n${ozonErrorMessage(error)}`, isError: true };
  }
}

async function sales(client: OzonClient, args: Record<string, unknown>, nowMs?: number): Promise<{ text: string; isError: boolean }> {
  const check = checkSales(args);
  if (!check.ok) return { text: `error INVALID_ARGUMENT\n${check.reason}`, isError: true };
  const now = nowMs ?? Date.now();
  const toDay = dayKey(now, timezoneOffset('msk'));
  const fromDay = dayKey(now - (check.days - 1) * 86_400_000, timezoneOffset('msk'));
  const { result } = await fetchAnalytics(client, { dateFrom: fromDay, dateTo: toDay });
  const rows = result?.data ?? [];
  if (!rows.length)
    return { text: `ozon_sales · no analytics rows for ${fromDay}..${toDay} (Moscow days) — a store with no orders in the window reads as empty.`, isError: false };
  const lines = rows.map(row => {
    const metrics = row.metrics ?? [];
    return `${row.dimensions?.[0]?.id ?? '?'} · revenue ${metrics[0] ?? '?'} RUB · ordered_units ${metrics[1] ?? '?'}`;
  });
  const totalRub = rows.reduce((sum, row) => sum + (Number(row.metrics?.[0]) || 0), 0);
  const totalUnits = rows.reduce((sum, row) => sum + (Number(row.metrics?.[1]) || 0), 0);
  return {
    text: `ozon_sales · ${rows.length} days ${fromDay}..${toDay}, Moscow-time days, revenue in RUB (never CNY — do not add to order amounts)\n${lines.join('\n')}\ntotal: ${totalRub.toFixed(2)} RUB / ${totalUnits} units`,
    isError: false,
  };
}

/** A month whose settlement has no documents (the firm zero the skill documented) reads as such, not as an error. */
async function finance(client: OzonClient, args: Record<string, unknown>, nowMs?: number): Promise<{ text: string; isError: boolean }> {
  const check = checkFinance(args, nowMs);
  if (!check.ok) return { text: `error INVALID_ARGUMENT\n${check.reason}`, isError: true };
  try {
    const res = await fetchSettlement(client, check.month);
    return {
      text: `ozon_finance · settlement for ${check.month}, amounts in the currency the documents show:\n${JSON.stringify(res, null, 2).slice(0, 2500)}`,
      isError: false,
    };
  } catch (error) {
    const message = ozonErrorMessage(error);
    if (/finance document not found/i.test(message))
      return { text: `ozon_finance · ${check.month}: no settlement documents — no transactions that month.`, isError: false };
    return { text: `error OZON_API\n${message}`, isError: true };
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
    case 'ozon_products':
      return listProducts(client, args);
    case 'ozon_set_tracking':
      return setTracking(client, args, confirm);
    case 'ozon_set_price':
      return changePrice(client, args, confirm, deps.nowMs);
    case 'ozon_set_stock':
      return changeStock(client, args, confirm);
    case 'ozon_sales':
      return sales(client, args, deps.nowMs);
    case 'ozon_finance':
      return finance(client, args, deps.nowMs);
    default:
      return { text: `error: ${toolName} is not available.`, isError: true };
  }
}
