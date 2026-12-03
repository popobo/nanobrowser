import { describe, expect, it } from 'vitest';
import { checkOrders, checkSetTracking, OZON_ORDERS_TOOL, OZON_OVERVIEW_TOOL, OZON_SET_TRACKING_TOOL, OZON_TOOLS } from '../ozon-tools';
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

  it('every tool is in the list, offered to a run, and typed', () => {
    expect(OZON_TOOLS).toEqual([OZON_OVERVIEW_TOOL, OZON_ORDERS_TOOL, OZON_SET_TRACKING_TOOL]);
    const tools = toolsForRun({ vision: false, agentTools: OZON_TOOLS });
    for (const tool of OZON_TOOLS) expect(tools.map(t => t.name)).toContain(tool.name);
    expect(kindOf('ozon_overview', {})).toBe('read');
    expect(kindOf('ozon_orders', {})).toBe('read');
    expect(kindOf('ozon_set_tracking', {})).toBe('mutate');
    // A tool the run was not given stays out, and the default kind of an unknown ozon_ name is a mutation.
    const bare = toolsForRun({ vision: false });
    expect(bare.map(t => t.name)).not.toContain('ozon_overview');
    expect(kindOf('ozon_future_thing', {})).toBe('mutate');
  });
});
