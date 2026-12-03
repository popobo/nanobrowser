// Pure checks for the writes, so a bad payload is rejected before anything is sent — the dashboard shows
// the reason inline, and the agent's write tools answer with it. The old_price rules are the ones the
// ozon-seller skill hit (rejections for too-small discounts; see its references/pricing-stocks.md).
import type { PriceRow, StockRow } from './endpoints';

export type Check = { ok: true } | { ok: false; reason: string };

/** A whole count of pieces, zero or more. */
export function checkStock(count: number): Check {
  if (!Number.isInteger(count) || count < 0) return { ok: false, reason: `库存数必须是 ≥0 的整数，收到 ${count}` };
  return { ok: true };
}

/**
 * Ozon rejects a price whose `old_price` discount does not clear the floor: below 400 the gap must be at
 * least 20, from 400 to 10000 at least 5% of the price, above 10000 at least 500. A price sent without an
 * `old_price` keeps the card's current one, which may already fail — callers that know the current price
 * pass it in `currentOldPrice` so the check can warn about that too.
 */
export function checkPrice(price: number, oldPrice?: number | null, currentOldPrice?: number | null): Check {
  if (!Number.isFinite(price) || price <= 0) return { ok: false, reason: `价格必须是正数，收到 ${price}` };
  if (oldPrice !== undefined && oldPrice !== null) {
    if (!Number.isFinite(oldPrice) || oldPrice <= 0) return { ok: false, reason: `old_price 必须是正数，收到 ${oldPrice}` };
    const gap = oldPrice - price;
    const floor = price < 400 ? 20 : price <= 10000 ? price * 0.05 : 500;
    if (gap < floor - 1e-9) {
      return {
        ok: false,
        reason:
          price < 400
            ? `old_price 与 price 差 ${gap.toFixed(2)}，不足 20（价格 <400 的硬规则）`
            : price <= 10000
              ? `old_price 与 price 差 ${gap.toFixed(2)}，不足 5%（${(price * 0.05).toFixed(2)}）`
              : `old_price 与 price 差 ${gap.toFixed(2)}，不足 500（价格 >10000 的硬规则）`,
      };
    }
  } else if (currentOldPrice !== undefined && currentOldPrice !== null && currentOldPrice > price) {
    // Changing the price without carrying the old `old_price` keeps the stale one; when the new price no
    // longer clears the floor against it, Ozon rejects the whole row.
    const gap = currentOldPrice - price;
    const floor = price < 400 ? 20 : price <= 10000 ? price * 0.05 : 500;
    if (gap < floor - 1e-9)
      return {
        ok: false,
        reason: `商品现有 old_price ${currentOldPrice} 与新价差 ${gap.toFixed(2)}，不足下限——请同时给出新的 old_price`,
      };
  }
  return { ok: true };
}

/** A price write's rows, checked one by one; the reason names the first row that fails. */
export function checkPriceRows(rows: PriceRow[]): Check {
  if (!rows.length) return { ok: false, reason: '没有要改价的商品' };
  for (const row of rows) {
    if (!row.offer_id) return { ok: false, reason: '每条改价都要有 offer_id' };
    const price = typeof row.price === 'number' ? row.price : Number(row.price);
    if (!Number.isFinite(price)) return { ok: false, reason: `${row.offer_id}: 价格不是数字` };
    const checked = checkPrice(price, row.old_price === undefined ? undefined : Number(row.old_price));
    if (!checked.ok) return { ok: false, reason: `${row.offer_id}: ${checked.reason}` };
  }
  return { ok: true };
}

/** A stock write's rows, checked one by one. */
export function checkStockRows(rows: StockRow[]): Check {
  if (!rows.length) return { ok: false, reason: '没有要改库存的商品' };
  for (const row of rows) {
    if (!row.offer_id && !row.product_id) return { ok: false, reason: '每条库存都要有 offer_id 或 product_id' };
    const checked = checkStock(row.stock);
    if (!checked.ok) return { ok: false, reason: `${row.offer_id || row.product_id}: ${checked.reason}` };
  }
  return { ok: true };
}

/** A tracking number the store would hand to the carrier: non-empty, no spaces. */
export function checkTracking(number: string): Check {
  const trimmed = number.trim();
  if (!trimmed) return { ok: false, reason: '跟踪单号不能为空' };
  if (/\s/.test(trimmed)) return { ok: false, reason: '跟踪单号不能含空白字符' };
  return { ok: true };
}
