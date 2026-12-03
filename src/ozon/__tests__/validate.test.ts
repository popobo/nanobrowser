import { describe, expect, it } from 'vitest';
import { checkPrice, checkPriceRows, checkStock, checkStockRows, checkTracking } from '../validate';

describe('price rules', () => {
  it('enforces the old_price gap floors by price band', () => {
    expect(checkPrice(300, 310).ok).toBe(false); // <400 needs ≥20
    expect(checkPrice(300, 321).ok).toBe(true);
    expect(checkPrice(1000, 1030).ok).toBe(false); // 400–10000 needs 5% = 50
    expect(checkPrice(1000, 1051).ok).toBe(true);
    expect(checkPrice(20000, 20400).ok).toBe(false); // >10000 needs ≥500
    expect(checkPrice(20000, 20500).ok).toBe(true);
    expect(checkPrice(0).ok).toBe(false);
    expect(checkPrice(-5).ok).toBe(false);
  });

  it('warns when the card keeps a stale old_price the new price no longer clears', () => {
    expect(checkPrice(300, undefined, 310).ok).toBe(false);
    expect(checkPrice(300, undefined, 330).ok).toBe(true); // carried forward it would pass
    expect(checkPrice(300, undefined, undefined).ok).toBe(true);
  });

  it('checks price rows and names the failing offer', () => {
    const result = checkPriceRows([
      { offer_id: 'a', price: 100, old_price: 130 },
      { offer_id: 'b', price: 500, old_price: 510 },
    ]);
    expect(result.ok).toBe(false);
    expect((result as { ok: false; reason: string }).reason).toContain('b');
    expect(checkPriceRows([]).ok).toBe(false);
    expect(checkPriceRows([{ offer_id: 'a', price: 100, old_price: 130 }]).ok).toBe(true);
  });
});

describe('stock rules', () => {
  it('wants whole non-negative counts', () => {
    expect(checkStock(0).ok).toBe(true);
    expect(checkStock(5).ok).toBe(true);
    expect(checkStock(-1).ok).toBe(false);
    expect(checkStock(1.5).ok).toBe(false);
  });

  it('checks stock rows', () => {
    expect(checkStockRows([{ offer_id: 'a', stock: 3 }]).ok).toBe(true);
    expect(checkStockRows([{ offer_id: '', stock: 3 }]).ok).toBe(false);
    expect(checkStockRows([{ offer_id: 'a', stock: -2 }]).ok).toBe(false);
  });
});

describe('tracking rules', () => {
  it('refuses empty numbers and whitespace', () => {
    expect(checkTracking('ZD123456').ok).toBe(true);
    expect(checkTracking('').ok).toBe(false);
    expect(checkTracking(' ').ok).toBe(false);
    expect(checkTracking('ZD 123').ok).toBe(false);
  });
});
