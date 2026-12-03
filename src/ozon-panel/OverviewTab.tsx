// Overview: the one cheap snapshot a first glance needs — the catalog's size. It grows into the day's sales
// and the shipping-deadline cards once the orders tab is in.
import { useCallback, useEffect, useState } from 'react';
import { ozonErrorMessage } from '@src/ozon/client';
import { Button } from '@src/ui/components';
import { t } from '@src/ui/i18n';
import type { DashboardStore } from './App';

export function OverviewTab({ dashboard }: { dashboard: DashboardStore }) {
  const { client, store } = dashboard;
  const [total, setTotal] = useState<number | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);

  const load = useCallback(() => {
    setLoading(true);
    setError(null);
    client
      .call<{ result?: { total?: number } }>('/v3/product/list', { filter: { visibility: 'ALL' }, last_id: '', limit: 1 })
      .then(res => {
        setTotal(res.result?.total ?? null);
        setLoading(false);
      })
      .catch((err: unknown) => {
        setError(ozonErrorMessage(err));
        setLoading(false);
      });
  }, [client]);

  useEffect(() => void load(), [load]);

  return (
    <div className="flex flex-col gap-6 px-3">
      <div className="flex flex-wrap items-center gap-3">
        <span className="text-lg font-medium">{store.name}</span>
        <span className="flex-1" />
        <Button onClick={load} disabled={loading}>
          {t('ozon.refresh')}
        </Button>
      </div>
      {error ? <p className="text-sm text-red-600 dark:text-red-400">{t('ozon.error', { error })}</p> : null}
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
        <div className="rounded-xl border border-nb-border bg-nb-bg p-5">
          <p className="text-sm text-nb-muted">SKU（ALL 口径）</p>
          <p className="mt-1 text-2xl font-semibold">{loading ? '…' : (total ?? '—')}</p>
          <p className="mt-2 text-xs leading-relaxed text-nb-muted">
            库存件数不在此处求和：多数卡片按 100 件占位设置，合计没有意义；逐卡数字在商品页。
          </p>
        </div>
      </div>
    </div>
  );
}
