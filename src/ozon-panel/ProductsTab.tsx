// Products: the catalog with its prices, market index and stock, and the two writes — repricing and restocking.
// Each write is a row editor with the payload previewed and sent only on the second click; the discount rules
// are checked client-side, so a rejected payload never reaches Ozon.
import { useCallback, useEffect, useMemo, useState } from 'react';
import { ozonErrorMessage } from '@src/ozon/client';
import { fetchAllPrices, fetchProductInfos, setPrices, setStocks } from '@src/ozon/endpoints';
import type { PriceRowView } from '@src/ozon/normalize';
import { infoArchived, infoStatusName, infoStockPresent, isStockPlaceholder, normalizePriceItem, stockName } from '@src/ozon/normalize';
import type { OzonProductInfo } from '@src/ozon/types';
import { checkPrice, checkStock } from '@src/ozon/validate';
import { Button, Input } from '@src/ui/components';
import { t } from '@src/ui/i18n';
import type { DashboardStore } from './App';

const TONES: Array<{ id: string; label: Parameters<typeof t>[0] }> = [
  { id: 'all', label: 'ozon.all' },
  { id: 'red', label: 'ozon.tone.red' },
  { id: 'yellow', label: 'ozon.tone.yellow' },
  { id: 'green', label: 'ozon.tone.green' },
];

const MAX_ROWS = 200;

interface ProductRow extends PriceRowView {
  status?: string;
  present: number | null;
  archived: boolean;
}

function toneChipClass(tone: PriceRowView['tone']): string {
  switch (tone) {
    case 'bad':
      return 'bg-red-50 text-red-700 dark:bg-red-950 dark:text-red-300';
    case 'warn':
      return 'bg-amber-50 text-amber-700 dark:bg-amber-950 dark:text-amber-300';
    case 'good':
      return 'bg-emerald-50 text-emerald-700 dark:bg-emerald-950 dark:text-emerald-300';
    default:
      return 'bg-nb-surface text-nb-muted';
  }
}

export function ProductsTab({ dashboard }: { dashboard: DashboardStore }) {
  const { client } = dashboard;
  const [rows, setRows] = useState<ProductRow[] | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [tone, setTone] = useState('all');
  const [query, setQuery] = useState('');
  // 编辑中的行：改价或改库存，二选一
  const [editing, setEditing] = useState<{ offerId: string; kind: 'price' | 'stock' } | null>(null);

  const load = useCallback(() => {
    setLoading(true);
    setError(null);
    (async () => {
      const { items } = await fetchAllPrices(client, { visibility: 'ALL' });
      const picked = items.slice(0, MAX_ROWS);
      const infos = await fetchProductInfos(client, picked.map(p => p.product_id).filter((x): x is number => x !== undefined));
      const byId = new Map<number, OzonProductInfo>();
      for (const info of infos) if (info.id !== undefined) byId.set(info.id, info);
      setRows(
        picked.map(item => {
          const view = normalizePriceItem(item);
          const info = byId.get(view.productId ?? -1);
          return { ...view, status: infoStatusName(info), present: infoStockPresent(info), archived: infoArchived(info) };
        }),
      );
      setLoading(false);
    })().catch((err: unknown) => {
      setError(ozonErrorMessage(err));
      setLoading(false);
    });
  }, [client]);

  useEffect(() => void load(), [load]);

  const shown = useMemo(() => {
    const list = rows ?? [];
    return list.filter(row => {
      if (tone !== 'all' && row.tone !== tone) return false;
      if (query && !row.offerId.toLowerCase().includes(query.toLowerCase())) return false;
      return true;
    });
  }, [rows, tone, query]);

  return (
    <div className="flex flex-col gap-4 px-3">
      <div className="flex flex-wrap items-center gap-2">
        {TONES.map(x => (
          <button
            key={x.id}
            type="button"
            aria-pressed={x.id === tone}
            className={`rounded-full px-3 py-1.5 text-sm transition-colors focus-visible:outline focus-visible:outline-2 focus-visible:outline-nb-accent ${
              x.id === tone ? 'bg-nb-accent text-white' : 'bg-nb-surface text-nb-fg/80 hover:text-nb-fg'
            }`}
            onClick={() => setTone(x.id)}>
            {t(x.label)}
          </button>
        ))}
        <Input
          aria-label={t('ozon.products.search')}
          placeholder={t('ozon.products.search')}
          className="w-44 font-mono text-xs"
          value={query}
          onChange={e => setQuery(e.target.value)}
        />
        <span className="flex-1" />
        <Button onClick={load} disabled={loading}>
          {t('ozon.refresh')}
        </Button>
      </div>

      {error ? <p className="text-sm text-red-600 dark:text-red-400">{t('ozon.error', { error })}</p> : null}
      <p className="text-sm text-nb-muted">
        显示前 {MAX_ROWS} 个（共 {rows?.length ?? '…'}）；批量改价建议在面板里对智能体说，逐条确认执行。
        红色 = 高于 Ozon 同款市场价，绿色 = 有竞争力。
      </p>

      {shown.length === 0 && !loading && !error ? (
        <p className="text-[15px] text-nb-muted">{t('ozon.products.none')}</p>
      ) : null}

      {shown.length > 0 ? (
        <div className="overflow-x-auto">
          <table className="w-full min-w-[52rem] border-collapse text-sm">
            <thead>
              <tr className="border-b border-nb-border text-left text-nb-muted">
                <th className="py-2 pr-3 font-medium">{t('ozon.col.offer')}</th>
                <th className="py-2 pr-3 font-medium">{t('ozon.col.price')}</th>
                <th className="py-2 pr-3 font-medium">{t('ozon.col.index')}</th>
                <th className="py-2 pr-3 font-medium">{t('ozon.col.commission')}</th>
                <th className="py-2 pr-3 font-medium">{t('ozon.col.status')}</th>
                <th className="py-2 pr-3 font-medium">{t('ozon.col.stock')}</th>
                <th className="py-2 font-medium" />
              </tr>
            </thead>
            <tbody>
              {shown.map(row => (
                <ProductRowView
                  key={row.offerId}
                  row={row}
                  client={client}
                  editing={editing}
                  setEditing={setEditing}
                  onDone={load}
                  onError={message => setError(message)}
                />
              ))}
            </tbody>
          </table>
        </div>
      ) : null}
    </div>
  );
}

function ProductRowView({
  row,
  client,
  editing,
  setEditing,
  onDone,
  onError,
}: {
  row: ProductRow;
  client: DashboardStore['client'];
  editing: { offerId: string; kind: 'price' | 'stock' } | null;
  setEditing: (value: { offerId: string; kind: 'price' | 'stock' } | null) => void;
  onDone: () => void;
  onError: (message: string) => void;
}) {
  const mine = editing?.offerId === row.offerId ? editing : null;
  return (
    <tr className="border-b border-nb-border align-top">
      <td className="py-2.5 pr-3">
        <div className="flex flex-col">
          <span className="font-mono text-xs">{row.offerId || '—'}</span>
          {row.archived ? <span className="text-xs text-nb-muted">已归档</span> : null}
        </div>
      </td>
      <td className="py-2.5 pr-3">
        <div className="flex flex-col">
          <span>¥{row.price ?? '—'}</span>
          {row.oldPrice !== null ? <span className="text-xs text-nb-muted line-through">¥{row.oldPrice}</span> : null}
        </div>
      </td>
      <td className="py-2.5 pr-3">
        <span className={`rounded-md px-2 py-0.5 text-xs ${toneChipClass(row.tone)}`}>
          {row.tone === 'bad' ? t('ozon.tone.red') : row.tone === 'warn' ? t('ozon.tone.yellow') : row.tone === 'good' ? t('ozon.tone.green') : '—'}
        </span>
      </td>
      <td className="py-2.5 pr-3">{row.commissionPct !== null ? `${row.commissionPct}%` : '—'}</td>
      <td className="py-2.5 pr-3">{row.status ? stockName(row.status) : '—'}</td>
      <td className="py-2.5 pr-3">
        {row.present === null || row.present === undefined
          ? '—'
          : isStockPlaceholder(row.present)
            ? `${row.present}（占位）`
            : row.present}
      </td>
      <td className="py-2.5">
        <div className="flex flex-col items-start gap-2">
          <div className="flex gap-2">
            <Button onClick={() => setEditing(mine?.kind === 'price' ? null : { offerId: row.offerId, kind: 'price' })}>
              {t('ozon.products.reprice')}
            </Button>
            <Button onClick={() => setEditing(mine?.kind === 'stock' ? null : { offerId: row.offerId, kind: 'stock' })}>
              {t('ozon.products.restock')}
            </Button>
          </div>
          {mine?.kind === 'price' ? (
            <PriceEditor
              row={row}
              client={client}
              onDone={() => {
                setEditing(null);
                onDone();
              }}
              onCancel={() => setEditing(null)}
              onError={onError}
            />
          ) : null}
          {mine?.kind === 'stock' ? (
            <StockEditor
              row={row}
              client={client}
              onDone={() => {
                setEditing(null);
                onDone();
              }}
              onCancel={() => setEditing(null)}
              onError={onError}
            />
          ) : null}
        </div>
      </td>
    </tr>
  );
}

/** 改价编辑器：现价/现划线价 → 新价校验（差价规则）→ 预览 payload → 第二次点击才发。 */
function PriceEditor({
  row,
  client,
  onDone,
  onCancel,
  onError,
}: {
  row: ProductRow;
  client: DashboardStore['client'];
  onDone: () => void;
  onCancel: () => void;
  onError: (message: string) => void;
}) {
  const [price, setPrice] = useState('');
  const [oldPrice, setOldPrice] = useState('');
  const [sent, setSent] = useState(false);
  const parsed = Number(price);
  const parsedOld = oldPrice.trim() ? Number(oldPrice) : undefined;
  const checked =
    price.trim() !== '' && Number.isFinite(parsed)
      ? checkPrice(parsed, parsedOld !== undefined && Number.isFinite(parsedOld) ? parsedOld : undefined, row.oldPrice ?? undefined)
      : null;
  const payload = {
    prices: [
      {
        offer_id: row.offerId,
        price: parsed,
        ...(parsedOld !== undefined && Number.isFinite(parsedOld) ? { old_price: parsedOld } : {}),
        currency_code: 'CNY',
      },
    ],
  };
  const send = async () => {
    if (!checked?.ok || sent) return;
    setSent(true);
    try {
      const result = await setPrices(client, [payload.prices[0]]);
      if (result.failed > 0) onError(`Ozon 拒绝了这条改价（${result.failed}/${result.total} 失败）——检查价格规则与卡片状态`);
      else onDone();
    } catch (err) {
      onError(ozonErrorMessage(err));
    }
    setSent(false);
  };
  return (
    <div className="flex flex-col gap-1.5 rounded-lg border border-nb-border p-2">
      <p className="text-xs text-nb-muted">
        现价 ¥{row.price ?? '?'} · 现划线价 ¥{row.oldPrice ?? '—'}（新价不填划线价则保留现有）
      </p>
      <div className="flex gap-2">
        <Input
          aria-label={t('ozon.products.newPrice')}
          placeholder={t('ozon.products.newPrice')}
          className="w-28"
          value={price}
          onChange={e => setPrice(e.target.value)}
        />
        <Input
          aria-label={t('ozon.products.newOldPrice')}
          placeholder={t('ozon.products.newOldPrice')}
          className="w-28"
          value={oldPrice}
          onChange={e => setOldPrice(e.target.value)}
        />
      </div>
      {checked && !checked.ok ? <p className="text-xs text-red-600 dark:text-red-400">{checked.reason}</p> : null}
      {checked?.ok ? (
        <p className="text-xs text-nb-muted">
          将发送：<code className="font-mono">{JSON.stringify(payload)}</code>
        </p>
      ) : null}
      <div className="flex gap-2">
        <Button variant="primary" disabled={!checked?.ok || sent} onClick={send}>
          {t('ozon.orders.saveTracking')}
        </Button>
        <Button onClick={onCancel}>{t('common.cancel')}</Button>
      </div>
    </div>
  );
}

/** 改库存编辑器：整数 ≥0 → 预览 → 确认发送。 */
function StockEditor({
  row,
  client,
  onDone,
  onCancel,
  onError,
}: {
  row: ProductRow;
  client: DashboardStore['client'];
  onDone: () => void;
  onCancel: () => void;
  onError: (message: string) => void;
}) {
  const [stock, setStock] = useState('');
  const [sent, setSent] = useState(false);
  const parsed = Number(stock);
  const checked = stock.trim() !== '' && Number.isFinite(parsed) ? checkStock(parsed) : null;
  const payload = { stocks: [{ offer_id: row.offerId, stock: parsed }] };
  const send = async () => {
    if (!checked?.ok || sent) return;
    setSent(true);
    try {
      const result = await setStocks(client, [{ offer_id: row.offerId, stock: parsed }]);
      if (result.failed > 0) onError(`Ozon 拒绝了这条库存写入（${result.failed}/${result.total} 失败）——库存写入只对审核通过的商品生效`);
      else onDone();
    } catch (err) {
      onError(ozonErrorMessage(err));
    }
    setSent(false);
  };
  return (
    <div className="flex flex-col gap-1.5 rounded-lg border border-nb-border p-2">
      <div className="flex gap-2">
        <Input
          aria-label={t('ozon.products.newStock')}
          placeholder={t('ozon.products.newStock')}
          className="w-28"
          value={stock}
          onChange={e => setStock(e.target.value)}
        />
      </div>
      {checked && !checked.ok ? <p className="text-xs text-red-600 dark:text-red-400">{checked.reason}</p> : null}
      {checked?.ok ? (
        <p className="text-xs text-nb-muted">
          将发送：<code className="font-mono">{JSON.stringify(payload)}</code>
        </p>
      ) : null}
      <div className="flex gap-2">
        <Button variant="primary" disabled={!checked?.ok || sent} onClick={send}>
          {t('ozon.orders.saveTracking')}
        </Button>
        <Button onClick={onCancel}>{t('common.cancel')}</Button>
      </div>
    </div>
  );
}
