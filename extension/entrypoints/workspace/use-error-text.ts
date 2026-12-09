import { useCallback } from 'react';
import { toUserFacingError } from '../../lib/errors';
import { getUiMessage } from '../../lib/i18n';
import { WorkspaceDataError, type WorkspaceDataErrorCode } from '../../lib/workspace/errors';
import { MAX_IMAGE_BYTES } from '../../lib/workspace/graphics';
import { ImageFileError, type ImageFileErrorCode } from '../../lib/workspace/image/file';
import { NoTextError, UnsupportedLanguageError } from '../../lib/workspace/image/errors';
import { languageName } from '../../lib/workspace/languages';
import type { WorkspaceKey } from '../../lib/workspace/messages';
import { OcrClientError, type OcrClientErrorCode } from '../../lib/workspace/ocr/client-error';
import { ModelError, type ModelErrorCode } from '../../lib/workspace/ocr/models';
import { useLocale } from '../../ui/locale';
import { useWorkspaceText } from './use-text';

const DATA_KEYS: Record<WorkspaceDataErrorCode, WorkspaceKey> = {
  invalid: 'dataInvalid',
  duplicate: 'dataDuplicate',
  limit: 'dataLimit',
  notFound: 'dataNotFound',
  builtin: 'dataBuiltin',
};

const IMAGE_KEYS: Record<ImageFileErrorCode, WorkspaceKey> = {
  type: 'imageErrType',
  tooLarge: 'imageErrTooLarge',
  decode: 'imageErrDecode',
  encode: 'imageErrEncode',
};

const MODEL_KEYS: Record<ModelErrorCode, WorkspaceKey> = {
  network: 'ocrErrNetwork',
  badSize: 'ocrErrBadFile',
  badHash: 'ocrErrBadFile',
  storage: 'ocrErrStorage',
  missing: 'ocrErrMissing',
  aborted: 'ocrErrNetwork',
};

const OCR_KEYS: Record<OcrClientErrorCode, WorkspaceKey> = {
  failed: 'ocrErrFailed',
  badOutput: 'ocrErrFailed',
  tooManyPixels: 'ocrErrTooBig',
  missing: 'ocrErrMissing',
  aborted: 'ocrErrFailed',
  init: 'ocrErrInit',
};

/** Turns a thrown error into the sentence shown to the user, in the page language. */
export function useErrorText() {
  const text = useWorkspaceText();
  const { locale } = useLocale();
  return useCallback((error: unknown): string => {
    if (error instanceof WorkspaceDataError) return text(DATA_KEYS[error.code] ?? 'dataFailed');
    if (error instanceof ImageFileError) return text(IMAGE_KEYS[error.code], [MAX_IMAGE_BYTES / (1024 * 1024)]);
    if (error instanceof ModelError) return text(MODEL_KEYS[error.code]);
    if (error instanceof OcrClientError) return text(OCR_KEYS[error.code]);
    if (error instanceof UnsupportedLanguageError) return text('ocrErrLanguage', [languageName(error.language, locale === 'zh-CN')]);
    if (error instanceof NoTextError) return text('imageNoText');
    if (error instanceof DOMException && error.name !== 'AbortError') return text('dataFailed');
    const known = toUserFacingError(error);
    const action = known.actionKey ? ` ${getUiMessage(known.actionKey, null, locale)}` : '';
    return `${getUiMessage(known.messageKey, null, locale)}${action}`;
  }, [text, locale]);
}
