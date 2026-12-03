// The shop dashboard: the seller store as tables and cards, beside the agent's conversational view of the
// same data. The page fetches api-seller.ozon.ru directly, like the options page tests models; the store
// and its key come from chrome.storage. Settings → Ozon stores owns the credentials; this page only reads.
import { useEffect, useMemo, useState } from 'react';
import { createOzonClient } from '@src/ozon/client';
import type { OzonClient } from '@src/ozon/client';
import { DEFAULT_OZON, findOzonStore, ozonKeysStorage, ozonStorage } from '@src/store/ozon';
import type { OzonStore } from '@src/store/ozon';
import { DEFAULT_SETTINGS, settingsStorage } from '@src/store/settings';
import { Button, Select } from '@src/ui/components';
import { useStorage } from '@src/ui/hooks';
import { setLanguage, t, useLanguage } from '@src/ui/i18n';
import { applyTheme } from '@src/ui/theme';
import { Logo } from '@src/ui/icons';
import { OverviewTab } from './OverviewTab';
import { OrdersTab } from './OrdersTab';
import { ProductsTab } from './ProductsTab';
import { SalesTab } from './SalesTab';
import { ReviewsTab } from './ReviewsTab';

type TabId = 'overview' | 'orders' | 'products' | 'sales' | 'reviews';

const TABS: Array<{ id: TabId; label: Parameters<typeof t>[0] }> = [
  { id: 'overview', label: 'ozon.tab.overview' },
  { id: 'orders', label: 'ozon.tab.orders' },
  { id: 'products', label: 'ozon.tab.products' },
  { id: 'sales', label: 'ozon.tab.sales' },
  { id: 'reviews', label: 'ozon.tab.reviews' },
];

export interface DashboardStore {
  store: OzonStore;
  client: OzonClient;
}

/** The active store with a client built from its key; null until both halves are configured. */
export function useDashboard(): DashboardStore | null {
  const config = useStorage(ozonStorage, DEFAULT_OZON);
  const keys = useStorage(ozonKeysStorage, {});
  return useMemo(() => {
    const store = findOzonStore(config, null);
    const apiKey = store ? keys[store.id] : undefined;
    if (!store || !apiKey) return null;
    return { store, client: createOzonClient({ clientId: store.clientId, apiKey }) };
  }, [config, keys]);
}

export function App() {
  useLanguage();
  const settings = useStorage(settingsStorage, DEFAULT_SETTINGS);
  useEffect(() => void setLanguage(settings.uiLanguage), [settings.uiLanguage]);
  useEffect(() => applyTheme(settings.theme), [settings.theme]);
  const dashboard = useDashboard();
  const [tab, setTab] = useState<TabId>('overview');
  const openSettings = () => void chrome.tabs.create({ url: chrome.runtime.getURL('options.html') });

  return (
    <div className="nb-field min-h-full">
      <div className="mx-auto flex min-h-full max-w-6xl flex-col px-3 py-5 sm:px-6 sm:py-8">
        <header className="mb-6 flex flex-wrap items-center gap-x-4 gap-y-3 sm:px-3">
          <h1 className="flex items-center gap-3 font-serif text-xl font-normal sm:text-[28px]">
            <Logo height={28} />
            <span>{t('ozon.dashboard')}</span>
          </h1>
          <span className="flex-1" />
          {dashboard ? (
            <StorePicker />
          ) : (
            <Button onClick={openSettings}>{t('ozon.openSettings')}</Button>
          )}
        </header>
        {dashboard ? (
          <>
            <nav aria-label={t('ozon.dashboard')} className="mb-6 flex flex-wrap gap-1 sm:px-3">
              {TABS.map(x => (
                <button
                  key={x.id}
                  type="button"
                  aria-current={x.id === tab ? 'page' : undefined}
                  className={`rounded-lg px-3.5 py-2 text-left text-[15px] transition-colors focus-visible:outline focus-visible:outline-2 focus-visible:outline-nb-accent ${
                    x.id === tab ? 'bg-nb-surface text-nb-fg' : 'text-nb-fg/80 hover:bg-nb-surface/60 hover:text-nb-fg'
                  }`}
                  onClick={() => setTab(x.id)}>
                  {t(x.label)}
                </button>
              ))}
            </nav>
            <main className="min-w-0 max-w-4xl flex-1">
              {tab === 'overview' ? <OverviewTab dashboard={dashboard} /> : null}
              {tab === 'orders' ? <OrdersTab dashboard={dashboard} /> : null}
              {tab === 'products' ? <ProductsTab dashboard={dashboard} /> : null}
              {tab === 'sales' ? <SalesTab dashboard={dashboard} /> : null}
              {tab === 'reviews' ? <ReviewsTab dashboard={dashboard} /> : null}
            </main>
          </>
        ) : (
          <p className="px-3 text-[15px] text-nb-muted">
            {t('ozon.noStoreDash')}{' '}
            <button
              type="button"
              className="text-nb-accent underline underline-offset-2 focus-visible:outline focus-visible:outline-2 focus-visible:outline-nb-accent"
              onClick={openSettings}>
              {t('ozon.openSettings')}
            </button>
          </p>
        )}
      </div>
    </div>
  );
}

function StorePicker() {
  const config = useStorage(ozonStorage, DEFAULT_OZON);
  if (config.stores.length < 2) return null;
  return (
    <Select
      aria-label={t('ozon.activeStore')}
      value={config.activeStoreId ?? config.stores[0]?.id ?? ''}
      onChange={e => void ozonStorage.set(c => ({ ...c, activeStoreId: e.target.value }))}>
      {config.stores.map(s => (
        <option key={s.id} value={s.id}>
          {s.name}
        </option>
      ))}
    </Select>
  );
}
