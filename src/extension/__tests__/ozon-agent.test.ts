import { describe, expect, it, vi } from 'vitest';
import { runOzonTool } from '../ozon-agent';
import type { OzonConfirm } from '../ozon-agent';
import type { OzonClient } from '@src/ozon/client';

function fakeClient(handler: (methodPath: string, body: unknown) => unknown): OzonClient {
  return {
    call: vi.fn(async (methodPath: string, body?: unknown) => handler(methodPath, body)),
    raw: vi.fn(async () => new Response(new Uint8Array([1]).buffer, { status: 200 })),
  } as OzonClient;
}

const approve: OzonConfirm = async () => 'approve';
const decline: OzonConfirm = async () => 'decline';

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
      if (path === '/v1/analytics/data') return { result: [{ metrics: { revenue: 1234, ordered_units: 3 } }] };
      throw new Error(`unexpected ${path}`);
    });
    const out = await runOzonTool('ozon_overview', {}, approve, { client, storeName: 'hunqi', nowMs: NOW });
    expect(out.isError).toBe(false);
    expect(out.text).toContain('store hunqi');
    expect(out.text).toContain('971 SKUs');
    // The 04:00 Beijing order is in Beijing's today but not Moscow's.
    expect(out.text).toMatch(/today .* Beijing time: 2 orders \/ 4 units/);
    expect(out.text).toMatch(/today .* Moscow time: 1 orders \/ 1 units/);
    expect(out.text).toContain('1234 RUB');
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
    const seen: Array<{ action?: unknown; summary?: unknown; payload?: unknown }> = [];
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
