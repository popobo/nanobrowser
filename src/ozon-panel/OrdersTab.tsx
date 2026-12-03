// Orders: the FBS postings with their hand-over deadlines — the store's biggest penalty risk — the label
// PDF, and the tracking number. Reads go straight to the Seller API; the tracking write validates, shows
// its payload, and asks again before sending.
import { useCallback, useEffect, useMemo, useState } from 'react';
import { ozonErrorMessage } from '@src/ozon/client';
import { fetchLabelPdf, fetchOrders, setTrackingNumber } from '@src/ozon/endpoints';
import { formatLocal, normalizePosting } from '@src/ozon/normalize';
import type { OrderRow } from '@src/ozon/normalize';
import { checkTracking } from '@src/ozon/validate';
import { Button, Input } from '@src/ui/components';
import { t } from '@src/ui/i18n';
import type { DashboardStore } from './App';

const WINDOW_MS = 30 * 86_400_000;

const FILTERS: Array<{ id: string; statuses: string[]; label: Parameters<typeof t>[0] }> = [
  { id: 'awaiting_packaging', statuses: ['awaiting_packaging'], label: 'ozon.status.awaiting_packaging' },
  { id: 'awaiting_deliver', statuses: ['awaiting_deliver'], label: 'ozon.status.awaiting_deliver' },
  { id: 'delivering', statuses: ['delivering', 'driver_pickup'], label: 'ozon.status.delivering' },
  { id: 'delivered', statuses: ['delivered'], label: 'ozon.status.delivered' },
  { id: 'cancelled', statuses: ['cancelled'], label: 'ozon.status.cancelled' },
  { id: 'all', statuses: [], label: 'ozon.all' },
];

function statusLabel(status: string): string {
  const known: Record<string, Parameters<typeof t>[0]> = {
    awaiting_packaging: 'ozon.status.awaiting_packaging',
    awaiting_deliver: 'ozon.status.awaiting_deliver',
    delivering: 'ozon.status.delivering',
    driver_pickup: 'ozon.status.driver_pickup',
    delivered: 'ozon.status.delivered',
    cancelled: 'ozon.status.cancelled',
    returning: 'ozon.status.returning',
  };
  return known[status] ? t(known[status]) : `${t('ozon.status.other')} · ${status}`;
}

function downloadPdf(bytes: Uint8Array, name: string) {
  const url = URL.createObjectURL(new Blob([bytes.buffer as ArrayBuffer], { type: 'application/pdf' }));
  const a = document.createElement('a');
  a.href = url;
  a.download = name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 10_000);
}

export function OrdersTab({ dashboard }: { dashboard: DashboardStore }) {
  const { client } = dashboard;
  const [filter, setFilter] = useState('awaiting_packaging');
  const [rows, setRows] = useState<OrderRow[] | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  // The tracking write, in two steps: the row shows an input and a payload line, and the send only happens
  // on the second click.
  const [tracking, setTracking] = useState<{ posting: string; draft: string } | null>(null);
  const [savedNote, setSavedNote] = useState<string | null>(null);

  const load = useCallback(() => {
    const filter_ = FILTERS.find(f => f.id === filter) ?? FILTERS[0];
    setLoading(true);
    setError(null);
    const toMs = Date.now();
    fetchOrders(client, { statuses: filter_.statuses, sinceMs: toMs - WINDOW_MS, toMs })
      .then(out => {
        setRows(out.items.map(p => normalizePosting(p)).sort(byDeadline));
        setLoading(false);
      })
      .catch((err: unknown) => {
        setError(ozonErrorMessage(err));
        setLoading(false);
      });
  }, [client, filter]);

  useEffect(() => void load(), [load]);

  const summary = useMemo(() => {
    if (!rows) return null;
    const units = rows.reduce((sum, r) => sum + r.units, 0);
    const known = rows.filter(r => r.amount !== null);
    return {
      count: rows.length,
      units,
      amount: known.length === rows.length ? known.reduce((s, r) => s + (r.amount ?? 0), 0) : null,
    };
  }, [rows]);

  const sendTracking = async () => {
    if (!tracking) return;
    const checked = checkTracking(tracking.draft);
    if (!checked.ok) return;
    try {
      await setTrackingNumber(client, tracking.posting, tracking.draft.trim());
      setSavedNote(t('ozon.orders.saved'));
      setTracking(null);
      load();
    } catch (err) {
      setError(ozonErrorMessage(err));
    }
  };

  return (
    <div className="flex flex-col gap-4 px-3">
      <div className="flex flex-wrap items-center gap-2">
        {FILTERS.map(f => (
          <button
            key={f.id}
            type="button"
            aria-pressed={f.id === filter}
            className={`rounded-full px-3 py-1.5 text-sm transition-colors focus-visible:outline focus-visible:outline-2 focus-visible:outline-nb-accent ${
              f.id === filter ? 'bg-nb-accent text-white' : 'bg-nb-surface text-nb-fg/80 hover:text-nb-fg'
            }`}
            onClick={() => setFilter(f.id)}>
            {t(f.label)}
          </button>
        ))}
        <span className="flex-1" />
        <Button onClick={load} disabled={loading}>
          {t('ozon.refresh')}
        </Button>
      </div>

      {error ? <p className="text-sm text-red-600 dark:text-red-400">{t('ozon.error', { error })}</p> : null}
      {savedNote ? <p className="text-sm text-emerald-700 dark:text-emerald-400">{savedNote}</p> : null}

      {summary && summary.count > 0 ? (
        <p className="text-sm text-nb-muted">
          {summary.amount !== null
            ? t('ozon.orders.count', { count: summary.count, units: summary.units, amount: summary.amount.toFixed(2) })
            : t('ozon.orders.countPartial', { count: summary.count, units: summary.units })}
          。金额为店铺币种（人民币），来自订单本身，不是 analytics 的卢布口径。
        </p>
      ) : null}

      {rows && rows.length === 0 && !loading && !error ? <p className="text-[15px] text-nb-muted">{t('ozon.orders.none')}</p> : null}

      {rows && rows.length > 0 ? (
        <div className="overflow-x-auto">
          <table className="w-full min-w-[46rem] border-collapse text-sm">
            <thead>
              <tr className="border-b border-nb-border text-left text-nb-muted">
                <th className="py-2 pr-3 font-medium">{t('ozon.col.order')}</th>
                <th className="py-2 pr-3 font-medium">{t('ozon.col.offers')}</th>
                <th className="py-2 pr-3 font-medium">{t('ozon.col.units')}</th>
                <th className="py-2 pr-3 font-medium">{t('ozon.col.amount')}</th>
                <th className="py-2 pr-3 font-medium">{t('ozon.col.status')}</th>
                <th className="py-2 pr-3 font-medium">{t('ozon.col.shipBy')}</th>
                <th className="py-2 font-medium" />
              </tr>
            </thead>
            <tbody>
              {rows.map(row => (
                <OrderRowView
                  key={row.postingNumber}
                  row={row}
                  client={client}
                  tracking={tracking}
                  setTracking={setTracking}
                  onSend={sendTracking}
                />
              ))}
            </tbody>
          </table>
        </div>
      ) : null}
    </div>
  );
}

function byDeadline(a: OrderRow, b: OrderRow): number {
  const at = (iso: string) => Date.parse(iso) || Number.POSITIVE_INFINITY;
  return at(a.shipmentDate) - at(b.shipmentDate);
}

const URGENT = 'text-red-600 dark:text-red-400 font-medium';

function CountdownView({ row }: { row: OrderRow }) {
  if (!row.countdown) return <span className="text-nb-muted">—</span>;
  if (row.countdown.level === 'overdue')
    return <span className={URGENT}>{t('ozon.overdue', { days: -row.countdown.days })}</span>;
  return (
    <span className={row.countdown.level === 'urgent' ? URGENT : undefined}>
      {t('ozon.daysLeft', { days: row.countdown.days })}
    </span>
  );
}

function OrderRowView({
  row,
  client,
  tracking,
  setTracking,
  onSend,
}: {
  row: OrderRow;
  client: DashboardStore['client'];
  tracking: { posting: string; draft: string } | null;
  setTracking: (value: { posting: string; draft: string } | null) => void;
  onSend: () => void;
}) {
  const [labelBusy, setLabelBusy] = useState(false);
  const [labelError, setLabelError] = useState<string | null>(null);
  const editing = tracking?.posting === row.postingNumber ? tracking : null;
  const checked = editing ? checkTracking(editing.draft) : null;

  return (
    <tr className="border-b border-nb-border align-top">
      <td className="py-2.5 pr-3 font-mono text-xs">{row.postingNumber || '—'}</td>
      <td className="py-2.5 pr-3">
        {row.offers.length ? (
          <ul className="flex flex-col">
            {row.offers.map(offer => (
              <li key={offer} className="font-mono text-xs">
                {offer}
              </li>
            ))}
          </ul>
        ) : (
          '—'
        )}
      </td>
      <td className="py-2.5 pr-3">{row.units || '—'}</td>
      <td className="py-2.5 pr-3">{row.amount === null ? '—' : `¥${row.amount.toFixed(2)}`}</td>
      <td className="py-2.5 pr-3">{statusLabel(row.status)}</td>
      <td className="py-2.5 pr-3">
        <div className="flex flex-col">
          <span className="text-xs text-nb-muted">{formatLocal(row.shipmentDate)}</span>
          <CountdownView row={row} />
        </div>
      </td>
      <td className="py-2.5">
        <div className="flex flex-col items-start gap-2">
          <div className="flex gap-2">
            <Button
              onClick={() => {
                setLabelBusy(true);
                setLabelError(null);
                fetchLabelPdf(client, [row.postingNumber])
                  .then(bytes => {
                    downloadPdf(bytes, `label-${row.postingNumber}.pdf`);
                    setLabelBusy(false);
                  })
                  .catch((err: unknown) => {
                    setLabelError(t('ozon.orders.labelFail', { error: ozonErrorMessage(err) }));
                    setLabelBusy(false);
                  });
              }}
              disabled={labelBusy || !row.postingNumber}>
              {t('ozon.orders.label')}
            </Button>
            <Button
              onClick={() =>
                setTracking(editing ? null : { posting: row.postingNumber, draft: '' })
              }>
              {t('ozon.orders.tracking')}
            </Button>
          </div>
          {labelError ? <p className="text-xs text-red-600 dark:text-red-400">{labelError}</p> : null}
          {editing ? (
            <div className="flex flex-col gap-1.5 rounded-lg border border-nb-border p-2">
              <Input
                aria-label={t('ozon.orders.trackingPrompt')}
                placeholder={t('ozon.orders.trackingPrompt')}
                className="w-56 font-mono text-xs"
                value={editing.draft}
                onChange={e => setTracking({ posting: editing.posting, draft: e.target.value })}
              />
              {editing.draft.trim() ? (
                <p className="text-xs text-nb-muted">
                  {t('ozon.orders.trackingFor', { posting: editing.posting, tracking: editing.draft.trim() })}
                </p>
              ) : null}
              {editing.draft.trim() && checked && !checked.ok ? (
                <p className="text-xs text-red-600 dark:text-red-400">{checked.reason}</p>
              ) : null}
              <div className="flex gap-2">
                <Button variant="primary" disabled={!checked?.ok} onClick={onSend}>
                  {t('ozon.orders.saveTracking')}
                </Button>
                <Button onClick={() => setTracking(null)}>{t('common.cancel')}</Button>
              </div>
            </div>
          ) : null}
        </div>
      </td>
    </tr>
  );
}
