import { useEffect, useMemo, useRef, useState } from 'react';
import { Button } from '@astryxdesign/core/Button';
import { Card } from '@astryxdesign/core/Card';
import { Heading } from '@astryxdesign/core/Heading';
import { HStack } from '@astryxdesign/core/HStack';
import { Selector } from '@astryxdesign/core/Selector';
import { Text } from '@astryxdesign/core/Text';
import { TextArea } from '@astryxdesign/core/TextArea';
import { VStack } from '@astryxdesign/core/VStack';
import { isAbortError, TapTranslateError } from '../../../lib/errors';
import { translateInWorkspace } from '../../../lib/workspace/client';
import { defaultEngineKey, engineKey, listEngines, resolveEngine } from '../../../lib/workspace/engine';
import { requestApiHostPermissions } from '../../../lib/workspace/permission';
import { styleDisplayName, type StyleItem } from '../../../lib/workspace/styles';
import { workspaceTarget } from '../../../lib/workspace/text-prefs';
import { useLocale } from '../../../ui/locale';
import { NoEngineBanner } from '../components/no-engine-banner';
import { useWorkspaceSettings } from '../settings-context';
import { useLanguageOptions } from '../text/language-select';
import { useErrorText } from '../use-error-text';
import { useNotify } from '../use-notify';
import { useWorkspaceText } from '../use-text';

const MAX_TRY_CHARS = 500;

interface Props {
  styles: StyleItem[];
  styleId: string;
  onStyleChange: (id: string) => void;
}

/** Translates one sample sentence with the chosen style so the style can be judged before it is used. */
export function TryBox({ styles, styleId, onStyleChange }: Props) {
  const t = useWorkspaceText();
  const errorText = useErrorText();
  const notify = useNotify();
  const settings = useWorkspaceSettings();
  const zh = useLocale().locale === 'zh-CN';
  const languages = useLanguageOptions();
  const [text, setText] = useState(() => t('styleTrySample'));
  const [to, setTo] = useState(() => workspaceTarget(settings.targetLang));
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState<string | null>(null);
  const controller = useRef<AbortController | null>(null);
  useEffect(() => () => controller.current?.abort(), []);

  const engines = useMemo(() => listEngines(settings), [settings]);
  const choice = engines.find((item) => engineKey(item) === defaultEngineKey(settings, engines));
  const styleOptions = useMemo(
    () => [{ value: '', label: t('styleNone') }, ...styles.map((style) => ({ value: style.id, label: `${style.emoji} ${styleDisplayName(style, zh)}` }))],
    [styles, t, zh],
  );

  const run = async () => {
    if (!choice || !text.trim()) return;
    setBusy(true);
    controller.current?.abort();
    const mine = controller.current = new AbortController();
    try {
      // Asked before anything else is awaited: the permission prompt needs the click's user gesture.
      const { apiBase } = resolveEngine(settings, choice.providerId, choice.modelId);
      if (!(await requestApiHostPermissions([apiBase]))) throw new TapTranslateError('PERMISSION_REQUIRED');
      const translated = await translateInWorkspace({
        text, from: 'auto', to, mode: 'standard', entries: [], stream: false,
        stylePrompt: styles.find((style) => style.id === styleId)?.prompt ?? '',
        providerId: choice.providerId, modelId: choice.modelId,
      }, { signal: mine.signal });
      setResult(translated);
    } catch (error) {
      if (isAbortError(error)) return;
      notify.error(errorText(error));
      setResult(null);
    } finally {
      if (controller.current === mine) setBusy(false);
    }
  };

  return (
    <Card>
      <VStack gap={4}>
        <Heading level={3} weight="semibold">{t('styleTryTitle')}</Heading>
        {engines.length === 0 && <NoEngineBanner />}
        <TextArea label={t('styleTryText')} isLabelHidden value={text} onChange={setText} rows={3} maxLength={MAX_TRY_CHARS} />
        <HStack gap={3} align="end" wrap="wrap">
          <Selector label={t('styleLabel')} options={styleOptions} value={styleId} onChange={onStyleChange} width={240} />
          <Selector label={t('targetLanguage')} options={languages} value={to} onChange={setTo} hasSearch width={180} />
          <Button label={t('styleTryRun')} variant="primary" isLoading={busy} isDisabled={!choice || !text.trim()} onClick={run} />
        </HStack>
        {result !== null && (
          <Card variant="muted">
            <Text display="block" aria-live="polite">{result}</Text>
          </Card>
        )}
      </VStack>
    </Card>
  );
}
