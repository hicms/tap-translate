import { useCallback } from 'react';
import { useLocale } from '../../ui/locale';
import { workspaceMessage, type WorkspaceKey } from '../../lib/workspace/messages';

/** Stable while the locale is unchanged, so it is safe in effect and callback dependency lists. */
export function useWorkspaceText() {
  const { locale } = useLocale();
  return useCallback((key: WorkspaceKey, subs?: (string | number)[]) => workspaceMessage(key, subs, locale), [locale]);
}
