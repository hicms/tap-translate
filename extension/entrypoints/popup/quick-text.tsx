import { useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import { Button } from '@astryxdesign/core/Button';
import { TextArea } from '@astryxdesign/core/TextArea';
import { TapTranslateError, toUserFacingError } from '../../lib/errors';
import { translateBatchViaPort } from '../../lib/messaging';
import { openOnboardingPage } from '../../lib/settings/onboarding';
import { hasTranslationText } from '../../lib/translation-result';
import type { TargetLang } from '../../lib/types';
import { useLocale } from '../../ui/locale';

type Feedback =
  | { kind: 'pending' }
  | { kind: 'result'; text: string }
  | { kind: 'error'; messageKey: string };

export function QuickTextPanel({ open, configured, targetLang, targetPicker }: {
  open: boolean;
  configured: boolean;
  targetLang: TargetLang;
  targetPicker: ReactNode;
}) {
  const { t } = useLocale();
  const [source, setSource] = useState('');
  const [feedback, setFeedback] = useState<Feedback | null>(null);
  const input = useRef<HTMLTextAreaElement>(null);
  const request = useRef<AbortController | null>(null);

  useLayoutEffect(() => {
    setFeedback(null);
    return () => request.current?.abort();
  }, [targetLang]);

  useLayoutEffect(() => {
    if (open) {
      input.current?.focus({ preventScroll: true });
    } else {
      request.current?.abort();
      setFeedback(previous => previous?.kind === 'pending' ? null : previous);
    }
  }, [open]);

  useLayoutEffect(() => {
    const field = input.current;
    if (!field || !open) return;
    field.style.height = 'auto';
    field.style.height = `${field.scrollHeight}px`;
  }, [open, source]);

  async function translate(text: string) {
    if (!configured || !hasTranslationText(text)) return;
    request.current?.abort();
    const controller = new AbortController();
    request.current = controller;
    setFeedback({ kind: 'pending' });
    try {
      const [result] = await translateBatchViaPort([text], { targetLang, signal: controller.signal });
      if (!hasTranslationText(result)) throw new TapTranslateError('RESPONSE_MALFORMED');
      if (!controller.signal.aborted) setFeedback({ kind: 'result', text: result });
    } catch (error) {
      if (!controller.signal.aborted) {
        setFeedback({ kind: 'error', messageKey: toUserFacingError(error).messageKey });
      }
    }
  }

  const pending = feedback?.kind === 'pending';
  return (
    <div id="quickTextPanel" hidden={!open}>
      <TextArea
        ref={input}
        label={t('popupTextSource')}
        isLabelHidden
        placeholder={t('popupTextPlaceholder')}
        rows={3}
        width="100%"
        value={source}
        onChange={(value, event) => {
          setSource(value);
          request.current?.abort();
          setFeedback(null);
          if ((event.nativeEvent as InputEvent).inputType === 'insertFromPaste') void translate(value);
        }}
        onKeyDown={(event) => {
          if (event.key === 'Enter' && (event.ctrlKey || event.metaKey) && !event.nativeEvent.isComposing) {
            event.preventDefault();
            if (!pending) void translate(source);
          }
        }}
      />
      {!configured && <p className="hint">{t('errConfigRequired')}</p>}
      <div className="quick-actions">
        {targetPicker}
        <Button
          id="quickTextSubmit"
          size="lg"
          width="100%"
          variant="primary"
          label={t(!configured ? 'openSetup' : pending ? 'statusTranslating' : 'popupTextSubmit')}
          isDisabled={configured && (pending || !hasTranslationText(source))}
          onClick={() => configured ? void translate(source) : openOnboardingPage()}
        />
      </div>
      <div className="quick-feedback" aria-live="polite" aria-busy={pending}>
        {feedback?.kind === 'error' && <p className="is-error">{t(feedback.messageKey)}</p>}
        {feedback?.kind === 'result' && (
          <section className="quick-result" aria-labelledby="quickResultLabel">
            <h2 id="quickResultLabel">{t('popupTextResult')}</h2>
            <div id="quickTextResult" tabIndex={0} lang={targetLang} dir="auto">{feedback.text}</div>
          </section>
        )}
      </div>
    </div>
  );
}
