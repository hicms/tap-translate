import { isAbortError } from '../errors';
import type { InputTranslateSettings, TargetLang } from '../types';
import { resolveEditable, type Editable } from './editable';
import { createSpaceTrigger } from './trigger';

/** The translation came back but the field refused it. */
export class FieldWriteError extends Error {
  constructor() {
    super('The field did not accept the translation');
    this.name = 'FieldWriteError';
  }
}

/** Long enough for the pulsating dots to be seen even when the answer is cached or instant. */
export const MIN_BUSY_MS = 1000;

/** The provider answered without any text. */
export class EmptyTranslationError extends Error {
  constructor() {
    super('The translation came back empty');
    this.name = 'EmptyTranslationError';
  }
}

/** The field was edited while waiting, so the translation was dropped to protect the new text. */
export class FieldChangedError extends Error {
  constructor() {
    super('The field changed while translating');
    this.name = 'FieldChangedError';
  }
}

export interface InputTranslateHooks {
  settings(): InputTranslateSettings;
  translate(text: string, lang: TargetLang, signal: AbortSignal): Promise<string>;
  onBusy(field: HTMLElement): void;
  onIdle(): void;
  onError(error: unknown): void;
  minBusyMs?: number;
}

/** Resolves after `ms`, or at once when the signal aborts. */
function pause(ms: number, signal: AbortSignal): Promise<void> {
  if (ms <= 0 || signal.aborted) return Promise.resolve();
  return new Promise((resolve) => {
    const finish = () => {
      clearTimeout(timer);
      signal.removeEventListener('abort', finish);
      resolve();
    };
    const timer = setTimeout(finish, ms);
    signal.addEventListener('abort', finish);
  });
}

/** Turns a triple Space press in an editable field into a whole-field translation. */
export function createInputTranslator(hooks: InputTranslateHooks) {
  const trigger = createSpaceTrigger();
  let pending: AbortController | null = null;
  let pendingField: HTMLElement | null = null;

  function cancel(): void {
    if (!pending) return;
    pending.abort();
    pending = null;
    pendingField = null;
    hooks.onIdle();
  }

  async function run(editable: Editable, snapshot: string, lang: TargetLang): Promise<void> {
    cancel();
    const controller = new AbortController();
    pending = controller;
    pendingField = editable.el;
    hooks.onBusy(editable.el);
    const started = Date.now();
    try {
      const translated = await hooks.translate(snapshot.trim(), lang, controller.signal);
      await pause((hooks.minBusyMs ?? MIN_BUSY_MS) - (Date.now() - started), controller.signal);
      if (controller.signal.aborted) return;
      if (!translated.trim()) throw new EmptyTranslationError();
      // Text typed while waiting must never be overwritten.
      // Extra Space presses while waiting only add whitespace, which the translation replaces anyway.
      if (!editable.el.isConnected || editable.read().trim() !== snapshot.trim()) throw new FieldChangedError();
      if (!editable.write(translated)) throw new FieldWriteError();
      hooks.onIdle();
    } catch (error) {
      if (controller.signal.aborted || isAbortError(error)) return;
      hooks.onError(error);
    } finally {
      if (pending === controller) {
        pending = null;
        pendingField = null;
      }
    }
  }

  const isModified = (event: KeyboardEvent) => event.ctrlKey || event.altKey || event.metaKey || event.shiftKey;

  function onKeydown(event: KeyboardEvent): void {
    if (event.key === 'Escape') {
      cancel();
      trigger.reset();
      return;
    }
    const settings = hooks.settings();
    if (!settings.enabled) return;
    // Shadow DOM retargets event.target to the host; the real field is first in the path.
    const editable = resolveEditable(event.composedPath()[0] ?? event.target);
    if (!editable) {
      trigger.reset();
      return;
    }
    // Impatient extra Spaces must neither pile up in the field nor restart the translation.
    if (pending && pendingField === editable.el && event.key === ' ' && !isModified(event) && !event.isComposing && event.keyCode !== 229) {
      event.preventDefault();
      return;
    }
    const completed = trigger.press({
      key: event.key,
      time: event.timeStamp,
      target: editable.el,
      repeat: event.repeat,
      composing: event.isComposing || event.keyCode === 229,
      modified: isModified(event),
    }, settings.intervalMs);
    if (!completed) return;
    const text = editable.read();
    if (!text.trim()) return;
    event.preventDefault();
    void run(editable, text, settings.lang);
  }

  return { onKeydown, dispose: cancel };
}
