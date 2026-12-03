import { describe, expect, it } from 'vitest';
import {
  checkFinance,
  checkOrders,
  checkProducts,
  checkSales,
  checkSetPrice,
  checkSetStock,
  checkSetTracking,
  OZON_ORDERS_TOOL,
  OZON_OVERVIEW_TOOL,
  OZON_PRODUCTS_TOOL,
  OZON_SET_PRICE_TOOL,
  OZON_SET_STOCK_TOOL,
  OZON_SET_TRACKING_TOOL,
  OZON_SALES_TOOL,
  OZON_FINANCE_TOOL,
  OZON_TOOLS,
} from '../ozon-tools';
import { kindOf, toolsForRun } from '../tools';

describe('ozon tool checks', () => {
  it('defaults ozon_orders to awaiting_packaging over 30 days and clamps the window', () => {
    expect(checkOrders({})).toEqual({ ok: true, status: 'awaiting_packaging', days: 30 });
    expect(checkOrders({ status: 'delivered', days: 7 })).toEqual({ ok: true, status: 'delivered', days: 7 });
    expect(checkOrders({ days: 200 }).ok).toBe(false);
    expect(checkOrders({ days: 0 }).ok).toBe(false);
    expect(checkOrders({ status: 'everything' }).ok).toBe(false);
    expect(checkOrders({ status: 'all', days: 90 })).toEqual({ ok: true, status: 'all', days: 90 });
  });

  it('wants exact strings for the tracking write', () => {
    expect(checkSetTracking({ posting_number: ' 12345-A1 ', tracking_number: 'ZD998877' })).toEqual({
      ok: true,
      postingNumber: '12345-A1',
      trackingNumber: 'ZD998877',
    });
    expect(checkSetTracking({ posting_number: '', tracking_number: 'x' }).ok).toBe(false);
    expect(checkSetTracking({ posting_number: 'p', tracking_number: 'ZD 123' }).ok).toBe(false);
    expect(checkSetTracking({ tracking_number: 'ZD1' }).ok).toBe(false);
  });

  it('checks ozon_products args: known tone, whole limit', () => {
    expect(checkProducts({})).toEqual({ ok: true, tone: 'all', query: '', limit: 30 });
    expect(checkProducts({ tone: 'red', query: ' 5055 ', limit: 5 })).toEqual({ ok: true, tone: 'red', query: '5055', limit: 5 });
    expect(checkProducts({ tone: 'blue' }).ok).toBe(false);
    expect(checkProducts({ limit: 101 }).ok).toBe(false);
    expect(checkProducts({ limit: 2.5 }).ok).toBe(false);
  });

  it('checks ozon_set_price and ozon_set_stock args', () => {
    expect(checkSetPrice({ offer_id: ' 5055445084-2h3r ', price: 25 })).toEqual({ ok: true, offerId: '5055445084-2h3r', price: 25 });
    expect(checkSetPrice({ offer_id: 'x', price: 25, old_price: 49 })).toEqual({ ok: true, offerId: 'x', price: 25, oldPrice: 49 });
    expect(checkSetPrice({ offer_id: '', price: 1 }).ok).toBe(false);
    expect(checkSetPrice({ offer_id: 'x', price: 0 }).ok).toBe(false);
    expect(checkSetPrice({ offer_id: 'x', price: -3 }).ok).toBe(false);
    expect(checkSetPrice({ offer_id: 'x', price: '25' }).ok).toBe(false);
    expect(checkSetPrice({ offer_id: 'x', price: 25, old_price: 0 }).ok).toBe(false);
    expect(checkSetStock({ offer_id: 'x', stock: 0 })).toEqual({ ok: true, offerId: 'x', stock: 0 });
    expect(checkSetStock({ offer_id: 'x', stock: 12 })).toEqual({ ok: true, offerId: 'x', stock: 12 });
    expect(checkSetStock({ offer_id: 'x', stock: 1.5 }).ok).toBe(false);
    expect(checkSetStock({ offer_id: 'x', stock: -1 }).ok).toBe(false);
    expect(checkSetStock({ stock: 3 }).ok).toBe(false);
  });

  it('checks ozon_sales and ozon_finance args', () => {
    expect(checkSales({})).toEqual({ ok: true, days: 14 });
    expect(checkSales({ days: 90 })).toEqual({ ok: true, days: 90 });
    expect(checkSales({ days: 91 }).ok).toBe(false);
    expect(checkSales({ days: 0 }).ok).toBe(false);
    // 缺省月份 = 当下的莫斯科时间月份（UTC+3）
    const now = Date.parse('2026-12-03T23:30:00Z'); // 莫斯科已是 12-04 凌晨
    expect(checkFinance({}, now)).toEqual({ ok: true, month: '2026-12' });
    expect(checkFinance({ month: ' 2026-11 ' })).toEqual({ ok: true, month: '2026-11' });
    expect(checkFinance({ month: '2026-1' }).ok).toBe(false);
    expect(checkFinance({ month: 'November' }).ok).toBe(false);
  });

  it('every tool is in the list, offered to a run, and typed', () => {
    expect(OZON_TOOLS).toEqual([
      OZON_OVERVIEW_TOOL,
      OZON_ORDERS_TOOL,
      OZON_SET_TRACKING_TOOL,
      OZON_PRODUCTS_TOOL,
      OZON_SET_PRICE_TOOL,
      OZON_SET_STOCK_TOOL,
      OZON_SALES_TOOL,
      OZON_FINANCE_TOOL,
    ]);
    const tools = toolsForRun({ vision: false, agentTools: OZON_TOOLS });
    for (const tool of OZON_TOOLS) expect(tools.map(t => t.name)).toContain(tool.name);
    expect(kindOf('ozon_overview', {})).toBe('read');
    expect(kindOf('ozon_orders', {})).toBe('read');
    expect(kindOf('ozon_products', {})).toBe('read');
    expect(kindOf('ozon_sales', {})).toBe('read');
    expect(kindOf('ozon_finance', {})).toBe('read');
    expect(kindOf('ozon_set_tracking', {})).toBe('mutate');
    expect(kindOf('ozon_set_price', {})).toBe('mutate');
    expect(kindOf('ozon_set_stock', {})).toBe('mutate');
    // A tool the run was not given stays out, and the default kind of an unknown ozon_ name is a mutation.
    const bare = toolsForRun({ vision: false });
    expect(bare.map(t => t.name)).not.toContain('ozon_overview');
    expect(kindOf('ozon_future_thing', {})).toBe('mutate');
  });
});
