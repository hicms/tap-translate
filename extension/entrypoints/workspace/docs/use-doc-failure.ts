import { useCallback } from 'react';
import { userFacing, type TapTranslateErrorCode } from '../../../lib/errors';
import { getUiMessage } from '../../../lib/i18n';
import type { DocRecord } from '../../../lib/workspace/docs';
import { useLocale } from '../../../ui/locale';
import { useWorkspaceText } from '../use-text';

/** The sentence that says why a document stopped, in the page language. */
export function useDocFailureText() {
  const t = useWorkspaceText();
  const { locale } = useLocale();
  return useCallback((doc: Pick<DocRecord, 'errorCode' | 'error'>): string => {
    if (!doc.errorCode) return t('docFailedFallback');
    const known = userFacing(doc.errorCode as TapTranslateErrorCode, doc.error);
    const action = known.actionKey ? ` ${getUiMessage(known.actionKey, null, locale)}` : '';
    const detail = known.detail ? ` (${known.detail})` : '';
    return `${getUiMessage(known.messageKey, null, locale)}${detail}${action}`;
  }, [t, locale]);
}
