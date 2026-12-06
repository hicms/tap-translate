import type { ProviderConfig, Settings, SiteContentRule } from '../types';
import { publicProviders } from '../settings/storage';

export const ACTIVE_ITEM = 'tt.a';
export const PROVIDER_PREFIX = 'tt.p.';
export const RULE_PREFIX = 'tt.r.';

export type SyncedSettings = Pick<Settings, 'providers' | 'siteContentRules' | 'activeProviderId'>;
export type SyncItems = Map<string, unknown>;
interface Ordered<T> { o: number; v: T }
type SyncedProvider = Omit<ProviderConfig, 'apiKey'> & { apiKey?: string };

/** Each provider and site rule is its own item so devices merge them independently. */
export function localItems(settings: SyncedSettings): SyncItems {
  const items: SyncItems = new Map();
  const publicList = publicProviders(settings.providers);
  settings.providers.forEach((provider, o) => {
    const value: SyncedProvider = {
      ...publicList[o]!,
      customHeaders: provider.customHeaders,
      // A key the user chose not to persist never leaves this browser session.
      ...(provider.persistApiKey && provider.apiKey ? { apiKey: provider.apiKey } : {}),
    };
    items.set(PROVIDER_PREFIX + provider.id, { o, v: value } satisfies Ordered<SyncedProvider>);
  });
  settings.siteContentRules.forEach((rule, o) => items.set(RULE_PREFIX + rule.host, { o, v: rule } satisfies Ordered<SiteContentRule>));
  items.set(ACTIVE_ITEM, { id: settings.activeProviderId });
  return items;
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
  const providers = (orderedValues(items, PROVIDER_PREFIX) as SyncedProvider[]).map((provider) => {
    const previous = current.providers.find((item) => item.id === provider.id);
    return {
      ...provider,
      apiKey: provider.apiKey ?? (provider.persistApiKey ? '' : previous?.apiKey ?? ''),
      customHeaders: provider.customHeaders ?? {},
    } as ProviderConfig;
  });
  const active = (items.get(ACTIVE_ITEM) as { id?: unknown } | undefined)?.id;
  return {
    providers,
    siteContentRules: orderedValues(items, RULE_PREFIX) as SiteContentRule[],
    activeProviderId: typeof active === 'string' ? active : current.activeProviderId,
  };
}
