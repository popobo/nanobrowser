// Settings → Ozon: the seller stores. A store is a name and a Client-Id in `nb.ozon`; its Api-Key is saved
// into `nb.ozon.keys` by the user, shown as dots afterwards and never exported. The connection test calls
// the Seller API straight from this page, like the model tests do from theirs.
import { useState } from 'react';
import { createOzonClient, ozonErrorMessage } from '@src/ozon/client';
import { DEFAULT_OZON, newOzonStoreId, ozonKeysStorage, ozonStorage } from '@src/store/ozon';
import type { OzonStore } from '@src/store/ozon';
import { Button, Input, Select, Switch } from '@src/ui/components';
import { useStorage } from '@src/ui/hooks';
import { CloseIcon, TrashIcon } from '@src/ui/icons';
import { t } from '@src/ui/i18n';
import { SettingsCard, SettingsRow } from './SettingsCard';

type TestState = { state: 'idle' } | { state: 'testing' } | { state: 'ok'; count: number } | { state: 'fail'; message: string };

/** One cheap read: the catalog's first page. 401 means the key is wrong or expired. */
async function testStore(store: OzonStore, apiKey: string): Promise<TestState> {
  try {
    const client = createOzonClient({ clientId: store.clientId, apiKey });
    const res = await client.call<{ result?: { total?: number } }>('/v3/product/list', { filter: {}, last_id: '', limit: 1 });
    return { state: 'ok', count: res.result?.total ?? 0 };
  } catch (error) {
    return { state: 'fail', message: ozonErrorMessage(error) };
  }
}

export function OzonSection() {
  const config = useStorage(ozonStorage, DEFAULT_OZON);
  const keys = useStorage(ozonKeysStorage, {});
  const [draft, setDraft] = useState({ name: '', clientId: '', apiKey: '' });
  const [tests, setTests] = useState<Record<string, TestState>>({});

  const clientIdOk = /^\d+$/.test(draft.clientId.trim());
  const keyOk = draft.apiKey.trim().length > 0;
  const canAdd = draft.name.trim() && clientIdOk && keyOk;

  const add = () => {
    if (!canAdd) return;
    const store: OzonStore = {
      id: newOzonStoreId(),
      name: draft.name.trim(),
      clientId: draft.clientId.trim(),
      createdAt: new Date().toISOString(),
    };
    void ozonStorage.set(c => ({
      ...c,
      stores: [...c.stores, store],
      activeStoreId: c.activeStoreId ?? store.id,
    }));
    void ozonKeysStorage.set(k => ({ ...k, [store.id]: draft.apiKey.trim() }));
    setDraft({ name: '', clientId: '', apiKey: '' });
  };

  const remove = (id: string) => {
    void ozonStorage.set(c => {
      const stores = c.stores.filter(s => s.id !== id);
      return {
        ...c,
        stores,
        activeStoreId: c.activeStoreId === id ? (stores[0]?.id ?? null) : c.activeStoreId,
      };
    });
    void ozonKeysStorage.set(k => {
      const rest = { ...k };
      delete rest[id];
      return rest;
    });
  };

  return (
    <div className="flex flex-col gap-6">
      <SettingsCard title={t('settings.nav.ozon')} description={t('ozon.description')}>
        <p className="mb-6 text-[15px] leading-relaxed text-nb-muted">{t('ozon.howTo')}</p>
        {config.stores.length === 0 ? (
          <p className="text-[15px] text-nb-muted">{t('ozon.noStores')}</p>
        ) : (
          <ul className="flex flex-col divide-y divide-nb-border">
            {config.stores.map(store => {
              const test = tests[store.id] ?? { state: 'idle' as const };
              return (
                <li key={store.id} className="flex flex-col gap-3 py-5">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="font-medium">{store.name}</span>
                    {config.activeStoreId === store.id ? (
                      <span className="rounded-md bg-nb-surface px-2 py-0.5 text-xs text-nb-muted">
                        {t('ozon.activeStore')}
                      </span>
                    ) : null}
                    <span className="flex-1" />
                    <Button
                      onClick={() => {
                        const apiKey = keys[store.id];
                        if (!apiKey) return;
                        setTests(prev => ({ ...prev, [store.id]: { state: 'testing' } }));
                        void testStore(store, apiKey).then(state => setTests(prev => ({ ...prev, [store.id]: state })));
                      }}
                      disabled={test.state === 'testing' || !keys[store.id]}>
                      {test.state === 'testing' ? t('ozon.testing') : t('ozon.testConnection')}
                    </Button>
                    <button
                      type="button"
                      aria-label={t('ozon.removeStore')}
                      title={t('ozon.removeStore')}
                      className="rounded-md p-1.5 text-red-600 hover:bg-red-50 focus-visible:outline focus-visible:outline-2 focus-visible:outline-nb-accent dark:text-red-400 dark:hover:bg-red-950"
                      onClick={() => remove(store.id)}>
                      <TrashIcon size={16} />
                    </button>
                  </div>
                  <div className="grid grid-cols-1 gap-x-4 gap-y-1.5 text-sm sm:grid-cols-[9rem_minmax(0,1fr)] sm:gap-y-2">
                    <span className="text-nb-muted">{t('ozon.clientId')}</span>
                    <span className="font-mono">{store.clientId}</span>
                    <span className="text-nb-muted">{t('ozon.apiKey')}</span>
                    <div className="group flex items-center gap-2">
                      <Input
                        aria-label={t('ozon.apiKey')}
                        className="w-full max-w-xs text-nb-muted"
                        readOnly
                        value={keys[store.id] ? '•'.repeat(16) : ''}
                      />
                      {keys[store.id] ? (
                        <button
                          type="button"
                          aria-label={t('ozon.removeStore')}
                          title={t('ozon.removeStore')}
                          className="rounded-md p-1.5 text-red-600 opacity-0 hover:bg-red-50 focus-visible:opacity-100 focus-visible:outline focus-visible:outline-2 focus-visible:outline-nb-accent group-hover:opacity-100 dark:text-red-400 dark:hover:bg-red-950"
                      onClick={() => void ozonKeysStorage.set(k => {
                        const rest = { ...k };
                        delete rest[store.id];
                        return rest;
                      })}>
                          <CloseIcon size={16} />
                        </button>
                      ) : null}
                    </div>
                  </div>
                  {test.state === 'ok' ? (
                    <p className="text-sm text-emerald-700 dark:text-emerald-400">{t('ozon.testOk', { count: test.count })}</p>
                  ) : null}
                  {test.state === 'fail' ? (
                    <p className="text-sm text-red-600 dark:text-red-400">{t('ozon.testFail', { error: test.message })}</p>
                  ) : null}
                </li>
              );
            })}
          </ul>
        )}
      </SettingsCard>

      <SettingsCard title={t('ozon.add')}>
        <div className="flex flex-col gap-4">
          <div className="flex flex-wrap items-center gap-x-6 gap-y-3">
            <label className="flex min-w-0 items-center gap-3">
              <span className="text-nb-muted">{t('ozon.storeName')}</span>
              <Input
                aria-label={t('ozon.storeName')}
                className="w-48"
                value={draft.name}
                onChange={e => setDraft(d => ({ ...d, name: e.target.value }))}
              />
            </label>
            <label className="flex min-w-0 items-center gap-3">
              <span className="text-nb-muted">{t('ozon.clientId')}</span>
              <Input
                aria-label={t('ozon.clientId')}
                className="w-32 font-mono"
                value={draft.clientId}
                onChange={e => setDraft(d => ({ ...d, clientId: e.target.value }))}
              />
            </label>
            <label className="flex min-w-0 items-center gap-3">
              <span className="text-nb-muted">{t('ozon.apiKey')}</span>
              <Input
                aria-label={t('ozon.apiKey')}
                type="password"
                autoComplete="off"
                className="w-64 font-mono"
                value={draft.apiKey}
                onChange={e => setDraft(d => ({ ...d, apiKey: e.target.value }))}
              />
            </label>
            <Button variant="primary" disabled={!canAdd} onClick={add}>
              {t('ozon.add')}
            </Button>
          </div>
          {draft.clientId && !clientIdOk ? <p className="text-sm text-nb-muted">{t('ozon.badClientId')}</p> : null}
          {draft.apiKey && !keyOk ? <p className="text-sm text-nb-muted">{t('ozon.badKey')}</p> : null}
        </div>
      </SettingsCard>

      {config.stores.length > 1 ? (
        <SettingsCard title={t('ozon.activeStore')} description={t('ozon.activeStoreDesc')}>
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
        </SettingsCard>
      ) : null}

      <SettingsCard>
        <SettingsRow label={t('ozon.confirmWrites')} description={t('ozon.confirmWritesDesc')}>
          <Switch
            aria-label={t('ozon.confirmWrites')}
            checked={config.confirmWrites}
            onChange={on => void ozonStorage.set(c => ({ ...c, confirmWrites: on }))}
          />
        </SettingsRow>
        <div className="mt-6">
          <Button onClick={() => void chrome.tabs.create({ url: chrome.runtime.getURL('ozon.html') })}>
            {t('ozon.openDashboard')}
          </Button>
        </div>
      </SettingsCard>
    </div>
  );
}
