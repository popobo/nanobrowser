import { describe, expect, it, vi } from 'vitest';
import { runOzonTool } from '../ozon-agent';
import type { OzonConfirm, OzonWriteRequest } from '../ozon-agent';
import type { OzonClient } from '@src/ozon/client';
import { OzonApiError } from '@src/ozon/client';

function fakeClient(handler: (methodPath: string, body: unknown) => unknown): OzonClient {
  return {
    call: vi.fn(async (methodPath: string, body?: unknown) => handler(methodPath, body)),
    raw: vi.fn(async () => new Response(new Uint8Array([1]).buffer, { status: 200 })),
  } as OzonClient;
}

const approve: OzonConfirm = async () => 'approve';
const decline: OzonConfirm = async () => 'decline';
/** 记录确认卡内容的放行确认器。 */
const confirmCapture = (seen: OzonWriteRequest[]): OzonConfirm => async request => {
  seen.push(request);
  return 'approve';
};

const NOW = Date.parse('2026-12-03T11:30:00Z');

describe('runOzonTool', () => {
  it('answers NO_STORE when nothing is configured', async () => {
    const out = await runOzonTool('ozon_overview', {}, approve);
    expect(out.isError).toBe(true);
    expect(out.text).toContain('NO_STORE');
    expect(out.text).toContain('Ozon 店铺');
  });

  it('overview lists both timezones, analytics and the nearest deadlines', async () => {
    const client = fakeClient((path, body) => {
      if (path === '/v3/product/list') return { result: { items: [{ product_id: 1 }], total: 971 } };
      if (path === '/v4/posting/fbs/list') {
        const filter = (body as { filter: { since: string; statuses?: string[] } }).filter;
        if (filter.statuses?.length) {
          return {
            postings: [
              {
                posting_number: 'ZD-1',
                status: 'awaiting_packaging',
                in_process_at: '2026-12-01T10:00:00Z',
                shipment_date: '2026-12-05T00:00:00Z',
                products: [{ quantity: 2, price: { amount: '10.5' } }],
              },
            ],
            has_next: false,
          };
        }
        // The window since the Beijing day start: two orders, one inside each day.
        return {
          postings: [
            {
              posting_number: 'BJ-1',
              status: 'awaiting_packaging',
              in_process_at: '2026-12-03T05:00:00Z', // 13:00 Beijing, 08:00 MSK — today in both
              shipment_date: '2026-12-06T00:00:00Z',
              products: [{ quantity: 1, price: { amount: '100' } }],
            },
            {
              posting_number: 'BJ-2',
              status: 'delivered',
              in_process_at: '2026-12-02T20:00:00Z', // 04:00 Beijing Dec 3, 23:00 MSK Dec 2
              shipment_date: '2026-12-07T00:00:00Z',
              products: [{ quantity: 3, price: { amount: '50' } }],
            },
          ],
          has_next: false,
        };
      }
      if (path === '/v1/analytics/data')
        return { result: { data: [{ dimensions: [{ id: '2026-12-03', name: '' }], metrics: [1234, 3] }] } };
      throw new Error(`unexpected ${path}`);
    });
    const out = await runOzonTool('ozon_overview', {}, approve, { client, storeName: 'hunqi', nowMs: NOW });
    expect(out.isError).toBe(false);
    expect(out.text).toContain('store hunqi');
    expect(out.text).toContain('971 SKUs');
    // The 04:00 Beijing order is in Beijing's today but not Moscow's.
    expect(out.text).toMatch(/today .* Beijing time: 2 orders \/ 4 units/);
    expect(out.text).toMatch(/today .* Moscow time: 1 orders \/ 1 units/);
    expect(out.text).toContain('revenue 1234 RUB, ordered_units 3');
    expect(out.text).toContain('ZD-1 at 2026-12-05T00:00:00Z (2d left, urgent)');
  });

  it('lists orders with a client-side status filter and caps the window', async () => {
    const client = fakeClient(path => {
      expect(path).toBe('/v4/posting/fbs/list');
      return {
        postings: [
          { posting_number: 'A', status: 'awaiting_packaging', in_process_at: '2026-12-01T00:00:00Z' },
          { posting_number: 'B', status: 'delivered', in_process_at: '2026-12-01T00:00:00Z' },
        ],
        has_next: false,
      };
    });
    const out = await runOzonTool('ozon_orders', { status: 'awaiting_packaging' }, approve, { client, nowMs: NOW });
    expect(out.isError).toBe(false);
    expect(out.text).toContain('A ·');
    expect(out.text).not.toContain('B ·');
    expect(out.text).toContain('status awaiting_packaging');
  });

  it('sends the tracking write only after the confirmer approves, with the payload previewed', async () => {
    const client = fakeClient(path => {
      expect(path).toBe('/v2/fbs/posting/tracking-number/set');
      return { result: true };
    });
    const seen: OzonWriteRequest[] = [];
    const confirm: OzonConfirm = async request => {
      seen.push(request);
      return 'approve';
    };
    const out = await runOzonTool(
      'ozon_set_tracking',
      { posting_number: 'ZD-9', tracking_number: 'ZD998877' },
      confirm,
      { client },
    );
    expect(out.isError).toBe(false);
    expect(out.text).toContain('set for ZD-9');
    expect(seen[0].action).toBe('set_tracking');
    expect(String(seen[0].payload)).toContain('ZD998877');

    const refused = await runOzonTool(
      'ozon_set_tracking',
      { posting_number: 'ZD-9', tracking_number: 'ZD998877' },
      decline,
      { client: fakeClient(() => ({ result: true })) },
    );
    expect(refused.isError).toBe(true);
    expect(refused.text).toContain('declined');
  });

  it('lists products with index color, status and the placeholder mark', async () => {
    const client = fakeClient((path, body) => {
      if (path === '/v5/product/info/prices') {
        const filter = (body as { filter: { offer_id?: string[] } }).filter;
        if (filter.offer_id) return { items: [{ product_id: 7, offer_id: 'o-7', price: { price: '25', old_price: '50' } }], cursor: '' };
        return {
          items: [
            { product_id: 7, offer_id: 'o-7', price: { price: '25.00', old_price: '50.00' }, price_indexes: { color_index: 'RED' }, commissions: { sales_percent_rfbs: 18 } },
            { product_id: 8, offer_id: 'o-8', price: { price: '10.00' }, price_indexes: { color_index: 'GREEN' } },
          ],
          cursor: '',
        };
      }
      if (path === '/v3/product/info/list') {
        expect((body as { product_id: number[] }).product_id).toEqual([7, 8]);
        // 真实形状：statuses 复数 + ё 拼写 + stocks.stocks[] 按 source 分条
        return { items: [{ id: 7, statuses: { status_name: 'Продаётся' }, stocks: { has_stock: true, stocks: [{ present: 100, reserved: 0, source: 'fbs' }] } }] };
      }
      throw new Error(`unexpected ${path}`);
    });
    const out = await runOzonTool('ozon_products', {}, approve, { client });
    expect(out.isError).toBe(false);
    expect(out.text).toContain('o-7 · CNY 25 (old 50) · index RED · comm 18%');
    expect(out.text).toContain('在售 · stock 100(占位)');
    expect(out.text).toContain('o-8 · CNY 10'); // 两条都在 limit 内
    expect(out.text).toContain('placeholder');
  });

  it('filters products by tone', async () => {
    const client = fakeClient(path => {
      if (path === '/v5/product/info/prices')
        return {
          items: [
            { product_id: 7, offer_id: 'o-7', price: { price: '25' }, price_indexes: { color_index: 'RED' } },
            { product_id: 8, offer_id: 'o-8', price: { price: '10' }, price_indexes: { color_index: 'GREEN' } },
          ],
          cursor: '',
        };
      if (path === '/v3/product/info/list') return { items: [] };
      throw new Error(`unexpected ${path}`);
    });
    const out = await runOzonTool('ozon_products', { tone: 'red' }, approve, { client });
    expect(out.isError).toBe(false);
    expect(out.text).toContain('o-7');
    expect(out.text).not.toContain('o-8');
  });

  it('checks the discount rule against the card current old_price before confirming', async () => {
    const seen: OzonWriteRequest[] = [];
    const client = fakeClient(path => {
      expect(path).toBe('/v5/product/info/prices');
      return { items: [{ product_id: 7, offer_id: 'o-7', price: { price: '300', old_price: '310' } }], cursor: '' };
    });
    const out = await runOzonTool('ozon_set_price', { offer_id: 'o-7', price: 300 }, confirmCapture(seen), { client });
    expect(out.isError).toBe(true);
    expect(out.text).toContain('INVALID_ARGUMENT');
    expect(out.text).toContain('old_price');
    expect(seen).toHaveLength(0); // 校验失败：确认卡都没弹
  });

  it('prices with a compliant old_price pass the check and send after approval', async () => {
    const bodies: Array<{ prices?: Array<Record<string, unknown>> }> = [];
    const client = fakeClient((path, body) => {
      if (path === '/v5/product/info/prices') return { items: [{ product_id: 7, offer_id: 'o-7', price: { price: '300', old_price: '310' } }], cursor: '' };
      if (path === '/v1/product/import/prices') {
        bodies.push(body as { prices?: Array<Record<string, unknown>> });
        return { result: [{}] };
      }
      throw new Error(`unexpected ${path}`);
    });
    const out = await runOzonTool('ozon_set_price', { offer_id: 'o-7', price: 250, old_price: 300 }, confirmCapture([]), { client });
    expect(out.isError).toBe(false);
    expect(out.text).toContain('repriced to 250');
    expect(bodies[0].prices?.[0]).toMatchObject({ offer_id: 'o-7', price: 250, old_price: 300, currency_code: 'CNY' });
  });

  it('limits a product to 10 price changes per hour', async () => {
    const client = fakeClient(path => {
      if (path === '/v5/product/info/prices') return { items: [{ product_id: 7, offer_id: 'rate-1', price: { price: '100' } }], cursor: '' };
      if (path === '/v1/product/import/prices') return { result: [{}] };
      throw new Error(`unexpected ${path}`);
    });
    // 同一 offer 连改 10 次成功（每次 nowMs 递增 60 秒），第 11 次被客户端限频拦下
    for (let i = 0; i < 10; i++) {
      const out = await runOzonTool('ozon_set_price', { offer_id: 'rate-1', price: 100 + i, old_price: 150 + i }, approve, {
        client,
        nowMs: NOW + i * 60_000,
      });
      if (out.isError) throw new Error(`第 ${i + 1} 次不应失败: ${out.text}`);
    }
    const blocked = await runOzonTool('ozon_set_price', { offer_id: 'rate-1', price: 130, old_price: 200 }, approve, {
      client,
      nowMs: NOW + 10 * 60_000,
    });
    expect(blocked.isError).toBe(true);
    expect(blocked.text).toContain('RATE_LIMITED');
    // 另一个 offer 不受影响
    const other = await runOzonTool('ozon_set_price', { offer_id: 'rate-2', price: 100, old_price: 150 }, approve, {
      client: fakeClient(path => {
        if (path === '/v5/product/info/prices') return { items: [{ product_id: 9, offer_id: 'rate-2', price: { price: '100' } }], cursor: '' };
        if (path === '/v1/product/import/prices') return { result: [{}] };
        throw new Error(`unexpected ${path}`);
      }),
      nowMs: NOW,
    });
    expect(other.isError).toBe(false);
  });

  it('sets stock after approval and reports a rejected write', async () => {
    const bodies: Array<{ stocks?: Array<Record<string, unknown>> }> = [];
    const client = fakeClient((path, body) => {
      if (path === '/v1/product/import/stocks') {
        bodies.push(body as { stocks?: Array<Record<string, unknown>> });
        return { result: [{ errors: ['not processed'] }] };
      }
      throw new Error(`unexpected ${path}`);
    });
    const out = await runOzonTool('ozon_set_stock', { offer_id: 'o-7', stock: 3 }, confirmCapture([]), { client });
    expect(out.isError).toBe(true);
    expect(out.text).toContain('OZON_REJECTED');
    expect(bodies[0].stocks?.[0]).toMatchObject({ offer_id: 'o-7', stock: 3 });
    const refused = await runOzonTool('ozon_set_stock', { offer_id: 'o-7', stock: 3 }, decline, { client });
    expect(refused.isError).toBe(true);
    expect(refused.text).toContain('declined');
  });

  it('sales reads the analytics report with the Moscow-day window and RUB wording', async () => {
    const bodies: Array<Record<string, unknown>> = [];
    const client = fakeClient((_path, body) => {
      bodies.push(body as Record<string, unknown>);
      return { result: { data: [{ dimensions: [{ id: '2026-12-02', name: '' }], metrics: ['1234.5', 7] }] } };
    });
    const out = await runOzonTool('ozon_sales', { days: 3 }, approve, { client, nowMs: NOW });
    expect(out.isError).toBe(false);
    expect(out.text).toContain('Moscow-time days');
    expect(out.text).toContain('revenue 1234.5 RUB');
    expect(out.text).toContain('total: 1234.50 RUB / 7 units');
    expect(String(bodies[0].date_from)).toBe('2026-12-01');
    expect(String(bodies[0].date_to)).toBe('2026-12-03');
  });

  it('finance reports a no-document month as a firm zero, not an error', async () => {
    const empty = await runOzonTool('ozon_finance', { month: '2026-11' }, approve, {
      client: fakeClient(path => {
        expect(path).toBe('/v1/finance/mutual-settlement');
        throw new OzonApiError(404, '/v1/finance/mutual-settlement', '/v1/finance/mutual-settlement: HTTP 404: finance document not found (code=40401)', 40401);
      }),
    });
    expect(empty.isError).toBe(false);
    expect(empty.text).toContain('no settlement documents');
    expect(empty.text).toContain('2026-11');
    // 真错误仍然按错误上报
    const failing = await runOzonTool('ozon_finance', { month: '2026-10' }, approve, {
      client: fakeClient(() => {
        throw new OzonApiError(403, '/v1/finance/mutual-settlement', '/v1/finance/mutual-settlement: HTTP 403: forbidden');
      }),
    });
    expect(failing.isError).toBe(true);
    expect(failing.text).toContain('HTTP 403');
  });

  it('answers argument errors without any API call', async () => {
    const client = fakeClient(() => {
      throw new Error('must not be called');
    });
    for (const [tool, args] of [
      ['ozon_orders', { days: 500 }],
      ['ozon_set_tracking', { posting_number: 'p', tracking_number: 'a b' }],
    ] as const) {
      const out = await runOzonTool(tool, args as Record<string, unknown>, approve, { client });
      expect(out.isError).toBe(true);
      expect(out.text).toContain('INVALID_ARGUMENT');
    }
  });
});
