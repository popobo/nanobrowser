// Ozon seller stores: a profile per store with its Client-Id, and the Api-Keys under a key of their own
// (like the LLM keys: never exported and never logged).
import { createStorage } from './storage';

export interface OzonStore {
  id: string;
  name: string;
  /** The Client-Id from seller.ozon.ru → API keys; identifies the store, not a secret. */
  clientId: string;
  createdAt: string;
}

export interface OzonConfig {
  stores: OzonStore[];
  /** The store the dashboard and the agent's Ozon tools act on. */
  activeStoreId: string | null;
  /**
   * Ask before every Ozon write (price, stock, tracking number, review reply) even in Auto mode. On by
   * default: a store is real money.
   */
  confirmWrites: boolean;
}

export const DEFAULT_OZON: OzonConfig = { stores: [], activeStoreId: null, confirmWrites: true };

function mergeOzon(stored: unknown): OzonConfig {
  return { ...DEFAULT_OZON, ...(stored && typeof stored === 'object' ? (stored as Partial<OzonConfig>) : {}) };
}

export const ozonStorage = createStorage<OzonConfig>('nb.ozon', DEFAULT_OZON, { liveUpdate: true, merge: mergeOzon });

/** Api-Keys by store id. Never exported, never logged, sent nowhere but to api-seller.ozon.ru. */
export const ozonKeysStorage = createStorage<Record<string, string>>('nb.ozon.keys', {}, { liveUpdate: true });

/** The store a write or read acts on: the wanted id, else the active one, else the only one. */
export function findOzonStore(config: OzonConfig, id?: string | null): OzonStore | null {
  return config.stores.find(s => s.id === (id ?? config.activeStoreId)) ?? config.stores[0] ?? null;
}

/** Credentials for a store from the config and the key map; null when either half is missing. */
export function ozonCredentials(
  config: OzonConfig,
  keys: Record<string, string>,
  id?: string | null,
): { store: OzonStore; clientId: string; apiKey: string } | null {
  const store = findOzonStore(config, id);
  const apiKey = store ? keys[store.id] : undefined;
  return store && apiKey ? { store, clientId: store.clientId, apiKey } : null;
}

export function newOzonStoreId(): string {
  return globalThis.crypto?.randomUUID?.() ?? `ozon-${Date.now()}-${Math.random().toString(36).slice(2)}`;
}
