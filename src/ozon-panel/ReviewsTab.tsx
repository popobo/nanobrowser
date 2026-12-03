// Reviews: read-only for now. The Seller API's review endpoints exist (/v2 and /v1, probed 2026-12-03) but
// answer 403 "not available with existing subscription" for a store without Ozon's paid API tier, so this tab
// renders the real answer — the list when access appears, an honest explanation while it is walled.
import { useCallback, useEffect, useState } from 'react';
import { ozonErrorMessage } from '@src/ozon/client';
import { fetchReviews } from '@src/ozon/endpoints';
import { formatLocal } from '@src/ozon/normalize';
import type { OzonReview } from '@src/ozon/types';
import { Button } from '@src/ui/components';
import { t } from '@src/ui/i18n';
import type { DashboardStore } from './App';

export function ReviewsTab({ dashboard }: { dashboard: DashboardStore }) {
  const { client } = dashboard;
  const [reviews, setReviews] = useState<OzonReview[] | null>(null);
  const [walled, setWalled] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);

  const load = useCallback(() => {
    setLoading(true);
    setError(null);
    setWalled(false);
    fetchReviews(client)
      .then(({ items }) => {
        setReviews(items);
        setLoading(false);
      })
      .catch((err: unknown) => {
        if ((err as { status?: number })?.status === 403 || /subscription/i.test(ozonErrorMessage(err))) setWalled(true);
        else setError(ozonErrorMessage(err));
        setLoading(false);
      });
  }, [client]);

  useEffect(() => void load(), [load]);

  return (
    <div className="flex flex-col gap-4 px-3">
      <div className="flex flex-wrap items-center gap-2">
        <span className="text-[15px] text-nb-muted">{t('ozon.reviews.title')}</span>
        <span className="flex-1" />
        <Button onClick={load} disabled={loading}>
          {t('ozon.refresh')}
        </Button>
      </div>
      {walled ? <p className="text-sm text-nb-muted">{t('ozon.reviews.blocked')}</p> : null}
      {error ? <p className="text-sm text-red-600 dark:text-red-400">{t('ozon.error', { error })}</p> : null}
      {!walled && !error && reviews && reviews.length === 0 ? (
        <p className="text-[15px] text-nb-muted">{t('ozon.reviews.none')}</p>
      ) : null}
      {reviews && reviews.length > 0 ? (
        <ul className="flex flex-col divide-y divide-nb-border">
          {reviews.map(review => (
            <li key={review.id ?? review.created_at} className="flex flex-col gap-1 py-3">
              <div className="flex items-center gap-2 text-sm">
                <span className="font-medium">{review.rating ?? '—'}★</span>
                <span className="text-nb-muted">{review.product_name ?? review.sku ?? ''}</span>
                <span className="flex-1" />
                <span className="text-xs text-nb-muted">{formatLocal(review.created_at ?? '')}</span>
              </div>
              {review.text ? <p className="text-sm leading-relaxed">{review.text}</p> : null}
            </li>
          ))}
        </ul>
      ) : null}
    </div>
  );
}
