import { useCallback } from 'react';
import { toUserFacingError } from '../../lib/errors';
import { getUiMessage } from '../../lib/i18n';
import { WorkspaceDataError, type WorkspaceDataErrorCode } from '../../lib/workspace/errors';
import type { WorkspaceKey } from '../../lib/workspace/messages';
import { useLocale } from '../../ui/locale';
import { useWorkspaceText } from './use-text';

const DATA_KEYS: Record<WorkspaceDataErrorCode, WorkspaceKey> = {
  invalid: 'dataInvalid',
  duplicate: 'dataDuplicate',
  limit: 'dataLimit',
  notFound: 'dataNotFound',
  builtin: 'dataBuiltin',
};

/** Turns a thrown error into the sentence shown to the user, in the page language. */
export function useErrorText() {
  const text = useWorkspaceText();
  const { locale } = useLocale();
  return useCallback((error: unknown): string => {
    if (error instanceof WorkspaceDataError) return text(DATA_KEYS[error.code] ?? 'dataFailed');
    if (error instanceof DOMException && error.name !== 'AbortError') return text('dataFailed');
    const known = toUserFacingError(error);
    const action = known.actionKey ? ` ${getUiMessage(known.actionKey, null, locale)}` : '';
    return `${getUiMessage(known.messageKey, null, locale)}${action}`;
  }, [text, locale]);
}
