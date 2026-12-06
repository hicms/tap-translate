import type { ProviderConfig, Settings, SiteContentRule } from '../types';
import { publicProviders } from '../settings/storage';

export const SYNC_PREFIX = 'tt.';
export const KEY_ITEM = 'tt.k';
export const ACTIVE_ITEM = 'tt.a';
export const PROVIDER_PREFIX = 'tt.p.';
export const SECRET_PREFIX = 'tt.s.';
export const RULE_PREFIX = 'tt.r.';
/** chrome.storage.sync QUOTA_BYTES_PER_ITEM: the key plus the JSON-encoded value. */
export const MAX_ITEM_BYTES = 8192;

export type SyncedSettings = Pick<Settings, 'providers' | 'siteContentRules' | 'activeProviderId'>;
export type SyncItems = Map<string, unknown>;
export interface SecretItem { apiKey?: string; customHeaders?: Record<string, string> }
interface Ordered<T> { o: number; v: T }

/** Each provider, site rule and credential set is its own item so devices merge them independently. */
export function localItems(settings: SyncedSettings): SyncItems {
  const items: SyncItems = new Map();
  const publicList = publicProviders(settings.providers);
  settings.providers.forEach((provider, o) => {
    items.set(PROVIDER_PREFIX + provider.id, { o, v: publicList[o] } satisfies Ordered<unknown>);
    const secret: SecretItem = {
      // A key the user chose not to persist never leaves this browser session.
      ...(provider.persistApiKey && provider.apiKey ? { apiKey: provider.apiKey } : {}),
      ...(Object.keys(provider.customHeaders).length ? { customHeaders: provider.customHeaders } : {}),
    };
    if (Object.keys(secret).length) items.set(SECRET_PREFIX + provider.id, secret);
  });
  settings.siteContentRules.forEach((rule, o) => items.set(RULE_PREFIX + rule.host, { o, v: rule } satisfies Ordered<SiteContentRule>));
  items.set(ACTIVE_ITEM, { id: settings.activeProviderId });
  return items;
}

export function itemFits(name: string, value: unknown): boolean {
  return new TextEncoder().encode(name + JSON.stringify(value)).length <= MAX_ITEM_BYTES;
}

function isOrdered(value: unknown): value is Ordered<unknown> {
  return typeof value === 'object' && value !== null && typeof (value as Ordered<unknown>).o === 'number';
}

function orderedValues(items: SyncItems, prefix: string): unknown[] {
  return [...items]
    .filter((entry): entry is [string, Ordered<unknown>] => entry[0].startsWith(prefix) && isOrdered(entry[1]))
    .sort(([a, left], [b, right]) => left.o - right.o || (a < b ? -1 : 1))
    .map(([, item]) => item.v);
}

/** Inverse of localItems; the settings schema validates the result when it is saved. */
export function settingsFromItems(items: SyncItems, current: SyncedSettings): SyncedSettings {
  const providers = (orderedValues(items, PROVIDER_PREFIX) as Omit<ProviderConfig, 'apiKey' | 'customHeaders'>[]).map((provider) => {
    const secret = items.get(SECRET_PREFIX + provider.id) as SecretItem | undefined;
    const previous = current.providers.find((item) => item.id === provider.id);
    return {
      ...provider,
      apiKey: secret?.apiKey ?? (provider.persistApiKey ? '' : previous?.apiKey ?? ''),
      customHeaders: secret?.customHeaders ?? {},
    } as ProviderConfig;
  });
  const active = (items.get(ACTIVE_ITEM) as { id?: unknown } | undefined)?.id;
  return {
    providers,
    siteContentRules: orderedValues(items, RULE_PREFIX) as SiteContentRule[],
    activeProviderId: typeof active === 'string' ? active : current.activeProviderId,
  };
}
