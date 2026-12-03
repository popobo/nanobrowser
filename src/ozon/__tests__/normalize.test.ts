import { describe, expect, it } from 'vitest';
import {
  dayKey,
  dayRangeBeijing,
  dayRangeMsk,
  indexTone,
  infoArchived,
  infoStatusName,
  infoStockPresent,
  isStockPlaceholder,
  normalizePosting,
  normalizePriceItem,
  shipmentCountdown,
  stockName,
} from '../normalize';

// 2026-12-03 19:30 Beijing = 11:30 UTC = 14:30 MSK — the exact instant the skill logged as the trap.
const NOW = Date.parse('2026-12-03T11:30:00Z');

describe('timezone day ranges', () => {
  it('cuts MSK and Beijing days from the same instant differently', () => {
    const msk = dayRangeMsk(NOW);
    const beijing = dayRangeBeijing(NOW);
    expect(dayKey(msk.startMs, 3 * 3_600_000)).toBe('2026-12-03');
    expect(dayKey(beijing.startMs, 8 * 3_600_000)).toBe('2026-12-03');
    // Beijing (UTC+8) is five hours ahead of Moscow (UTC+3): its day starts five hours sooner.
    expect(beijing.startMs - msk.startMs).toBe(-5 * 3_600_000);
    // An order late the previous evening (Moscow) belongs to different "todays".
    const eveningUtc = Date.parse('2026-12-02T20:00:00Z'); // 23:00 MSK Dec 2, 04:00 Beijing Dec 3
    expect(dayKey(dayRangeMsk(eveningUtc).startMs, 3 * 3_600_000)).toBe('2026-12-02');
    expect(dayKey(dayRangeBeijing(eveningUtc).startMs, 8 * 3_600_000)).toBe('2026-12-03');
  });
});

describe('shipmentCountdown', () => {
  it('marks two days or less as urgent, negative as overdue', () => {
    expect(shipmentCountdown('2026-12-05T00:00:00Z', NOW)).toEqual({ days: 2, level: 'urgent' });
    expect(shipmentCountdown('2026-12-06T00:00:00Z', NOW)).toEqual({ days: 3, level: 'ok' });
    expect(shipmentCountdown('2026-12-02T00:00:00Z', NOW)).toEqual({ days: -1, level: 'overdue' });
    expect(shipmentCountdown(undefined, NOW)).toBeNull();
    expect(shipmentCountdown('not-a-date', NOW)).toBeNull();
  });
});

describe('normalizePosting', () => {
  it('sums amounts in the store currency over the products', () => {
    const row = normalizePosting(
      {
        posting_number: 'A-1',
        status: 'awaiting_packaging',
        in_process_at: '2026-12-01T10:00:00Z',
        shipment_date: '2026-12-05T00:00:00Z',
        products: [
          { offer_id: 'o1', quantity: 2, price: { amount: '10.50' } },
          { offer_id: 'o2', quantity: 1, price: { amount: '5' } },
        ],
      },
      NOW,
    );
    expect(row.amount).toBe(26);
    expect(row.units).toBe(3);
    expect(row.offers).toEqual(['o1', 'o2']);
    expect(row.countdown?.level).toBe('urgent');
  });

  it('reads an order with no priced products as unknown, not zero', () => {
    const row = normalizePosting({ posting_number: 'A-2', status: 'x', products: [{ quantity: 3 }] }, NOW);
    expect(row.amount).toBeNull();
    expect(row.units).toBe(3);
  });
});

describe('normalizePriceItem', () => {
  it('coerces the nested price object and maps the index color', () => {
    const row = normalizePriceItem({
      product_id: 7,
      offer_id: 'o-7',
      price: { price: '199.00', old_price: '259.00', min_price: '120', currency_code: 'CNY' },
      min_price: '150',
      price_indexes: { color_index: 'RED' },
      commissions: { sales_percent_rfbs: 18.5 },
    });
    expect(row.price).toBe(199);
    expect(row.oldPrice).toBe(259);
    expect(row.minPrice).toBe(120);
    expect(row.marketMinRub).toBe(150);
    expect(row.tone).toBe('bad');
    expect(row.commissionPct).toBe(18.5);
    expect(indexTone('GREEN')).toBe('good');
    expect(indexTone(undefined)).toBe('unknown');
  });
});

describe('stock placeholders', () => {
  it('flags the 100-piece placeholder and names the statuses', () => {
    expect(isStockPlaceholder(100)).toBe(true);
    expect(isStockPlaceholder(3)).toBe(false);
    expect(isStockPlaceholder(null)).toBe(false);
    // 真实 API 拼写带 ё；兼容老快照的 е 拼写
    expect(stockName('Продаётся')).toBe('在售');
    expect(stockName('Продается')).toBe('在售');
    expect(stockName('Готов к продаже')).toBe('待售（无库存）');
    expect(stockName('Не продается')).toBe('停售');
    expect(stockName(undefined)).toBe('未知');
  });

  it('sums the per-source stock rows and reads the plural statuses', () => {
    const info = {
      id: 7,
      statuses: { status_name: 'Продаётся' },
      stocks: { has_stock: true, stocks: [{ present: 40, source: 'fbs' }, { present: 60, reserved: 2, source: 'fbo' }] },
    };
    expect(infoStockPresent(info)).toBe(100);
    expect(infoStatusName(info)).toBe('Продаётся');
    expect(infoArchived(info)).toBe(false);
    expect(infoStockPresent(undefined)).toBeNull();
    expect(infoStockPresent({ stocks: { stocks: [] } })).toBeNull();
  });
});
