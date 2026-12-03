// Sales: the two calendars that must never be mixed — the store's own orders bucketed by Beijing day with
// their CNY amounts, and the platform's analytics bucketed by Moscow day with its RUB revenue — plus the
// monthly settlements. The skill's口径 traps are printed on the page, not left for the reader to remember.
import { useCallback, useEffect, useState } from 'react';
import { ozonErrorMessage } from '@src/ozon/client';
import { fetchAnalytics, fetchOrders, fetchSettlement } from '@src/ozon/endpoints';
import { dayKey, dayRange, normalizePosting, timezoneOffset } from '@src/ozon/normalize';
import { Button } from '@src/ui/components';
import { t } from '@src/ui/i18n';
import type { DashboardStore } from './App';

const RANGES = [7, 14, 30] as const;

interface OrderDay {
  day: string;
  orders: number;
  units: number;
  amount: number | null;
}

interface SalesRow {
  day: string;
  revenue: number | null;
  units: number | null;
}

interface SettlementRow {
  month: string;
  text: string;
}

/** 订单按北京时间分日聚合（in_process_at 是 UTC）。 */
function bucketOrdersByBeijingDay(postings: Array<Record<string, unknown>>, fromMs: number, nowMs: number): OrderDay[] {
  const buckets = new Map<string, OrderDay>();
  const days = Math.ceil((nowMs - fromMs) / 86_400_000) + 1;
  for (let i = 0; i < days; i++) {
    const start = fromMs + i * 86_400_000;
    buckets.set(dayKey(start, timezoneOffset('beijing')), { day: dayKey(start, timezoneOffset('beijing')), orders: 0, units: 0, amount: null });
  }
  let unknown = false;
  for (const posting of postings) {
    const row = normalizePosting(posting as never, nowMs);
    const ms = Date.parse(row.inProcessAt);
    if (!Number.isFinite(ms)) {
      unknown = true;
      continue;
    }
    const day = buckets.get(dayKey(ms, timezoneOffset('beijing')));
    if (!day) continue;
    day.orders += 1;
    day.units += row.units;
    if (row.amount !== null) day.amount = (day.amount ?? 0) + row.amount;
    else unknown = true;
  }
  void unknown;
  return [...buckets.values()].reverse();
}

export function SalesTab({ dashboard }: { dashboard: DashboardStore }) {
  const { client } = dashboard;
  const [days, setDays] = useState<(typeof RANGES)[number]>(14);
  const [orderDays, setOrderDays] = useState<OrderDay[] | null>(null);
  const [analytics, setAnalytics] = useState<SalesRow[] | null>(null);
  const [settlements, setSettlements] = useState<SettlementRow[] | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(() => {
    setLoading(true);
    setError(null);
    const now = Date.now();
    const fromMs = now - (days - 1) * 86_400_000;
    const mskOffset = timezoneOffset('msk');
    const dateFrom = dayKey(fromMs, mskOffset);
    const dateTo = dayKey(now, mskOffset);
    Promise.all([
      fetchOrders(client, { sinceMs: fromMs - 12 * 3600_000, toMs: now }).then(({ items }) =>
        setOrderDays(bucketOrdersByBeijingDay(items as Array<Record<string, unknown>>, fromMs, now)),
      ),
      fetchAnalytics(client, { dateFrom, dateTo }).then(({ result }) =>
        setAnalytics(
          (result ?? []).map(row => ({
            day: row.timestamp?.slice(0, 10) ?? row.dimension?.[0]?.id ?? '?',
            revenue: row.metrics?.revenue !== undefined ? Number(row.metrics.revenue) || null : null,
            units: row.metrics?.ordered_units !== undefined ? Number(row.metrics.ordered_units) || null : null,
          })),
        ),
      ),
      (async () => {
        const rows: SettlementRow[] = [];
        for (let i = 0; i < 3; i++) {
          const month = dayKey(dayRange(now, mskOffset).startMs - i * 31 * 86_400_000, mskOffset).slice(0, 7);
          rows.push({
            month,
            text: await fetchSettlement(client, month)
              .then(res => JSON.stringify(res))
              .catch((err: unknown) => {
                const message = ozonErrorMessage(err);
                return /finance document not found/i.test(message) ? '无交易' : message;
              }),
          });
        }
        setSettlements(rows);
      })(),
    ])
      .then(() => setLoading(false))
      .catch((err: unknown) => {
        setError(ozonErrorMessage(err));
        setLoading(false);
      });
  }, [client, days]);

  useEffect(() => void load(), [load]);

  return (
    <div className="flex flex-col gap-5 px-3">
      <div className="flex flex-wrap items-center gap-2">
        {RANGES.map(x => (
          <button
            key={x}
            type="button"
            aria-pressed={x === days}
            className={`rounded-full px-3 py-1.5 text-sm transition-colors focus-visible:outline focus-visible:outline-2 focus-visible:outline-nb-accent ${
              x === days ? 'bg-nb-accent text-white' : 'bg-nb-surface text-nb-fg/80 hover:text-nb-fg'
            }`}
            onClick={() => setDays(x)}>
            {t('ozon.sales.days', { days: x })}
          </button>
        ))}
        <span className="flex-1" />
        <Button onClick={load} disabled={loading}>
          {t('ozon.refresh')}
        </Button>
      </div>
      {error ? <p className="text-sm text-red-600 dark:text-red-400">{t('ozon.error', { error })}</p> : null}

      <div className="grid grid-cols-1 gap-5 lg:grid-cols-2">
        <section className="rounded-xl border border-nb-border bg-nb-bg p-4">
          <h3 className="mb-1 text-base font-semibold">{t('ozon.sales.ordersTitle')}</h3>
          <p className="mb-3 text-xs leading-relaxed text-nb-muted">{t('ozon.sales.ordersNote')}</p>
          <DayTable
            head={[t('ozon.sales.day'), t('ozon.col.units'), t('ozon.col.amount')]}
            rows={(orderDays ?? []).map(d => [
              d.day,
              `${d.orders} 单 / ${d.units} 件`,
              d.amount === null ? '—' : `¥${d.amount.toFixed(2)}`,
            ])}
            empty={t('ozon.orders.none')}
          />
        </section>

        <section className="rounded-xl border border-nb-border bg-nb-bg p-4">
          <h3 className="mb-1 text-base font-semibold">{t('ozon.sales.analyticsTitle')}</h3>
          <p className="mb-3 text-xs leading-relaxed text-nb-muted">{t('ozon.sales.analyticsNote')}</p>
          <DayTable
            head={[t('ozon.sales.dayMSK'), t('ozon.sales.revenue'), t('ozon.sales.units')]}
            rows={(analytics ?? []).map(r => [r.day, r.revenue === null ? '—' : `₽${r.revenue.toFixed(2)}`, r.units === null ? '—' : String(r.units)])}
            empty={t('ozon.sales.none')}
          />
        </section>
      </div>

      <section className="rounded-xl border border-nb-border bg-nb-bg p-4">
        <h3 className="mb-1 text-base font-semibold">{t('ozon.sales.settlementTitle')}</h3>
        <p className="mb-3 text-xs leading-relaxed text-nb-muted">{t('ozon.sales.settlementNote')}</p>
        <DayTable
          head={[t('ozon.sales.month'), t('ozon.sales.settlement')]}
          rows={(settlements ?? []).map(s => [s.month, s.text.length > 120 ? `${s.text.slice(0, 120)}…` : s.text])}
          empty={t('ozon.loading')}
        />
      </section>
    </div>
  );
}

function DayTable({ head, rows, empty }: { head: string[]; rows: string[][]; empty: string }) {
  if (!rows.length) return <p className="text-sm text-nb-muted">{empty}</p>;
  return (
    <table className="w-full border-collapse text-sm">
      <thead>
        <tr className="border-b border-nb-border text-left text-nb-muted">
          {head.map(label => (
            <th key={label} className="py-2 pr-3 font-medium">
              {label}
            </th>
          ))}
        </tr>
      </thead>
      <tbody>
        {rows.map(row => (
          <tr key={row[0]} className="border-b border-nb-border">
            {row.map((cell, i) => (
              <td key={i} className="py-2 pr-3">
                {cell}
              </td>
            ))}
          </tr>
        ))}
      </tbody>
    </table>
  );
}
