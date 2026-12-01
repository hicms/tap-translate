import { toUserFacingError } from '../lib/errors';
import { ensureCatalogs, getUiMessage } from '../lib/i18n';
import { createInputTranslator, EmptyTranslationError, FieldChangedError, FieldWriteError } from '../lib/input-translate/controller';
import { createIndicator } from '../lib/input-translate/indicator';
import { createNotice } from '../lib/input-translate/notice';
import { translateBatchViaPort } from '../lib/messaging';
import { DEFAULT_INPUT_TRANSLATE, normalizeInputTranslate, normalizeUiLocale } from '../lib/settings/schema';
import type { UiLocale } from '../lib/types';

// Registered as a content script for every frame, so a second injection
// (for example into an already-open tab) must not stack listeners.
const GUARD = '__TAP_INPUT_TRANSLATE__';

export default defineUnlistedScript(() => {
  const scope = globalThis as unknown as Record<string, boolean | undefined>;
  if (scope[GUARD]) return;
  scope[GUARD] = true;

  let settings = { ...DEFAULT_INPUT_TRANSLATE };
  let uiLocale: UiLocale = 'en';
  const notice = createNotice();
  const indicator = createIndicator();
  // Messages load asynchronously; only the newest status may reach the screen.
  let epoch = 0;

  async function message(key: string): Promise<string> {
    try {
      await ensureCatalogs();
    } catch {
      /* getUiMessage falls back to the manifest catalog */
    }
    return getUiMessage(key, null, uiLocale);
  }

  async function describe(error: unknown): Promise<string> {
    if (error instanceof FieldWriteError) return message('inputTranslateWriteFailed');
    if (error instanceof EmptyTranslationError) return message('inputTranslateEmpty');
    if (error instanceof FieldChangedError) return message('inputTranslateChanged');
    const failure = toUserFacingError(error);
    const [text, action] = await Promise.all([
      message(failure.messageKey),
      failure.actionKey ? message(failure.actionKey) : '',
    ]);
    return action ? `${text} — ${action}` : text;
  }

  const translator = createInputTranslator({
    settings: () => settings,
    async translate(text, lang, signal) {
      const [translated] = await translateBatchViaPort([text], { targetLang: lang, signal });
      return translated ?? '';
    },
    onBusy(field) {
      const mine = ++epoch;
      notice.clear();
      indicator.show(field);
      void message('inputTranslateWorking').then((text) => { if (epoch === mine) indicator.setLabel(text); });
    },
    onIdle() {
      epoch += 1;
      indicator.hide();
      notice.clear();
    },
    onError(error) {
      const mine = ++epoch;
      indicator.hide();
      void describe(error).then((text) => { if (epoch === mine) notice.error(text); });
    },
  });

  function read(values: { inputTranslate?: unknown; uiLocale?: unknown }): void {
    if ('inputTranslate' in values) settings = normalizeInputTranslate(values.inputTranslate);
    if (values.uiLocale) uiLocale = normalizeUiLocale(values.uiLocale);
  }

  chrome.storage.sync.get(['inputTranslate', 'uiLocale']).then(read, () => undefined);
  chrome.storage.onChanged.addListener((changes, area) => {
    if (area !== 'sync') return;
    read({
      ...(changes.inputTranslate ? { inputTranslate: changes.inputTranslate.newValue } : {}),
      uiLocale: changes.uiLocale?.newValue,
    });
  });
  window.addEventListener('keydown', translator.onKeydown, true);
});
