import { formatMessage } from '../../i18n';
import type { UiLocale } from '../../types';
import { en } from './en';
import { zhCN } from './zh-CN';

export type WorkspaceKey = keyof typeof en;

// Workspace copy lives outside _locales because the shipped catalogs must stay identical
// across all six locales (tests/catalog-parity.test.ts); other locales read English.
export function workspaceMessage(key: WorkspaceKey, subs: (string | number)[] | undefined, locale: UiLocale): string {
  const catalog = locale === 'zh-CN' ? zhCN : en;
  return formatMessage(catalog[key], subs);
}
