import { useEffect, useMemo, useRef, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { Button } from '@astryxdesign/core/Button';
import { Divider } from '@astryxdesign/core/Divider';
import { useMediaQuery } from '@astryxdesign/core/hooks';
import { IconButton } from '@astryxdesign/core/IconButton';
import { Stack, StackItem } from '@astryxdesign/core/Stack';
import { Switch } from '@astryxdesign/core/Switch';
import { VStack } from '@astryxdesign/core/VStack';
import { TapTranslateError } from '../../../lib/errors';
import { defaultEngineKey, engineKey, engineLabel, listEngines, resolveEngine } from '../../../lib/workspace/engine';
import { detectLang } from '../../../lib/workspace/languages';
import { requestApiHostPermissions } from '../../../lib/workspace/permission';
import { parseTextRoute } from '../../../lib/workspace/reopen';
import { loadTextPrefs, MAX_COMPARE_ENGINES, saveTextPrefs } from '../../../lib/workspace/text-prefs';
import { Glyph } from '../components/glyph';
import { NoEngineBanner } from '../components/no-engine-banner';
import { WorkspaceCard } from '../components/workspace-card';
import { useWorkspaceSettings } from '../settings-context';
import { useErrorText } from '../use-error-text';
import { useNotify } from '../use-notify';
import { useWorkspaceText } from '../use-text';
import { AddTermDialog } from '../text/add-term-dialog';
import { ExplainDialog } from '../text/explain-dialog';
import { SourceLanguageSelect, TargetLanguageSelect } from '../text/language-select';
import { ResultHeader } from '../text/result-header';
import { ResultPane } from '../text/result-pane';
import { SourcePane } from '../text/source-pane';
import { useFavorite } from '../text/use-favorite';
import { useTextResources } from '../text/use-resources';
import { useSpeech, type SpeechTarget } from '../text/use-speech';
import { useTextTranslation, type SelectedEngine } from '../text/use-translation';

/** The text page's own cap; every edit re-translates, so it is far below the worker's 20,000. */
export const MAX_SOURCE_CHARS = 5000;

// The halves split the card equally; a pane's own content (long text, an unbroken word) scrolls inside it and never sizes it.
const PANES_FILL = { flexBasis: 0, minWidth: 0, minHeight: 0 };

function selectedText(field: HTMLTextAreaElement | null): string {
  if (field && field.selectionStart !== field.selectionEnd) return field.value.slice(field.selectionStart, field.selectionEnd).trim();
  return window.getSelection()?.toString().trim() ?? '';
}

export default function TextPage() {
  const t = useWorkspaceText();
  const errorText = useErrorText();
  const notify = useNotify();
  const settings = useWorkspaceSettings();
  const isNarrow = useMediaQuery('(max-width: 800px)');
  const speech = useSpeech();
  const resources = useTextResources();

  const [params, setParams] = useSearchParams();
  const [prefs] = useState(() => loadTextPrefs(settings.targetLang));
  // A record opened from history or favorites arrives as `?text&from&to`; it is read once and dropped from the address.
  const [opened] = useState(() => parseTextRoute(params));
  const [text, setText] = useState(() => opened?.text.slice(0, MAX_SOURCE_CHARS) ?? '');
  const [from, setFrom] = useState(opened?.from ?? prefs.from);
  const [to, setTo] = useState(() => {
    const target = opened?.to || prefs.to;
    return target === opened?.from ? (target === 'zh' ? 'en' : 'zh') : target;
  });
  const [engine, setEngine] = useState(prefs.engine);
  const [isCompare, setIsCompare] = useState(prefs.isCompare);
  const [compare, setCompare] = useState(prefs.compare);
  const [mode, setMode] = useState(prefs.mode);
  const [styleId, setStyleId] = useState(prefs.styleId);
  const [glossaryId, setGlossaryId] = useState(prefs.glossaryId);
  const [detected, setDetected] = useState<string | null>(null);
  const [explainSource, setExplainSource] = useState<string | null>(null);
  const [editing, setEditing] = useState(false);
  const [termSource, setTermSource] = useState<string | null>(null);
  const inputRef = useRef<HTMLTextAreaElement>(null);

  const engines = useMemo(() => listEngines(settings), [settings]);
  const validKeys = useMemo(() => new Set(engines.map(engineKey)), [engines]);
  const singleKey = validKeys.has(engine) ? engine : defaultEngineKey(settings, engines);
  const compareKeys = useMemo(() => compare.filter((key) => validKeys.has(key)), [compare, validKeys]);
  const selected = useMemo<SelectedEngine[]>(() => {
    const providerCount = new Set(engines.map((item) => item.providerId)).size;
    const keys = isCompare ? compareKeys : (engines.length > 0 ? [singleKey] : []);
    return keys.flatMap((key) => {
      const choice = engines.find((item) => engineKey(item) === key);
      return choice ? [{ ...choice, key, label: engineLabel(choice, providerCount) }] : [];
    });
  }, [engines, isCompare, compareKeys, singleKey]);

  const { output, translateNow, reset, applyEdit } = useTextTranslation({
    text, from, to, engines: selected, mode, styleId, glossaryId, settings, onDetected: setDetected, onTargetChange: setTo,
  });
  const favorite = useFavorite(output);

  useEffect(() => {
    if (opened) setParams({}, { replace: true });
  }, [opened, setParams]);

  useEffect(() => {
    saveTextPrefs({ from, to, engine: singleKey, isCompare, compare: compareKeys, mode, styleId, glossaryId });
  }, [from, to, singleKey, isCompare, compareKeys, mode, styleId, glossaryId]);

  // A style or glossary deleted on its own page stops being selected here.
  useEffect(() => {
    if (!resources.loaded) return;
    if (styleId && !resources.styles.some((item) => item.id === styleId)) setStyleId('');
    if (glossaryId && !resources.glossaries.some((item) => item.id === glossaryId) && !resources.common.some((item) => item.id === glossaryId)) {
      setGlossaryId('');
    }
  }, [resources, styleId, glossaryId]);

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Enter' && (event.ctrlKey || event.metaKey) && !event.isComposing) {
        event.preventDefault();
        translateNow();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [translateNow]);

  const onTextChange = (value: string) => {
    const chars = [...value];
    if (chars.length > MAX_SOURCE_CHARS) {
      setText(chars.slice(0, MAX_SOURCE_CHARS).join(''));
      notify.info(t('textTrimmed', [MAX_SOURCE_CHARS]));
    } else {
      setText(value);
    }
  };

  const changeFrom = (code: string) => {
    setFrom(code);
    if (code !== 'auto') setDetected(null);
    if (code === to && code !== 'auto') setTo(from !== 'auto' ? from : (detected ?? (code === 'zh' ? 'en' : 'zh')));
  };
  const changeTo = (code: string) => {
    setTo(code);
    if (code === from) setFrom('auto');
  };

  const shownDetected = from === 'auto' ? detected : null;
  const canSwap = from !== 'auto' || Boolean(detected);
  const first = output.results[0];
  const hasResult = !isCompare && output.phase === 'done' && first?.status === 'done' && first.text.length > 0;

  const swap = () => {
    const newTo = from === 'auto' ? detected : from;
    if (!newTo) return;
    const translated = hasResult ? first!.text : '';
    reset();
    speech.stop();
    setFrom(to);
    setTo(newTo);
    setDetected(null);
    if (translated) setText(translated.slice(0, MAX_SOURCE_CHARS));
  };

  const clearAll = () => {
    reset();
    speech.stop();
    setText('');
    inputRef.current?.focus();
  };

  const pasteFromClipboard = async () => {
    try {
      const pasted = await navigator.clipboard.readText();
      if (pasted) onTextChange(pasted);
    } catch {
      notify.error(t('pasteFailed'));
    }
  };

  const toggleSpeak = (target: SpeechTarget) => {
    if (speech.speaking === target) {
      speech.stop();
      return;
    }
    const content = target === 'src' ? (output.src || text) : (first?.text ?? '');
    if (!content.trim()) return;
    const lang = target === 'src' ? (from !== 'auto' ? from : (shownDetected ?? detectLang(content))) : output.to;
    speech.start(target, content, lang);
  };

  const toggleCompare = (on: boolean) => {
    setIsCompare(on);
    if (on && compareKeys.length === 0) setCompare(engines.slice(0, 2).map(engineKey));
  };

  const openExplain = async () => {
    const source = selectedText(inputRef.current) || (output.src || text).trim();
    const choice = selected[0];
    if (!source || !choice) return;
    // Asked first: the permission prompt needs the click's user gesture.
    try {
      const { apiBase } = resolveEngine(settings, choice.providerId, choice.modelId);
      if (!(await requestApiHostPermissions([apiBase]))) throw new TapTranslateError('PERMISSION_REQUIRED');
    } catch (error) {
      notify.error(errorText(error));
      return;
    }
    setExplainSource(source);
  };

  const trimmed = text.trim();
  const noEngine = engines.length === 0;
  const fillFlex = { size: 'fill' as const, style: PANES_FILL };

  return (
    <>
      {noEngine && <NoEngineBanner />}
      <WorkspaceCard
        title={t('textTitle')}
        isFixedHeight
        tools={
          <>
            <Button label={t('textTranslate')} variant="primary" size="sm" isDisabled={noEngine || !trimmed} onClick={translateNow} />
            <Button label={t('textAdjust')} variant="ghost" size="sm" icon={<Glyph name="edit" />} isDisabled={!hasResult} onClick={() => setEditing(true)} />
            <Button label={t('textAddTerm')} variant="ghost" size="sm" icon={<Glyph name="plus" />} onClick={() => setTermSource(selectedText(inputRef.current))} />
            <Switch label={t('textCompare')} size="sm" value={isCompare} isDisabled={noEngine} onChange={toggleCompare} />
          </>
        }
      >
        <VStack height="100%" gap={0}>
          <StackItem {...fillFlex}>
            <Stack direction={isNarrow ? 'vertical' : 'horizontal'} vAlign="stretch" height="100%">
              <StackItem {...fillFlex}>
                <SourcePane
                  languageBar={
                    <>
                      <SourceLanguageSelect value={from} detected={shownDetected} onChange={changeFrom} />
                      <IconButton
                        label={t('swapLanguages')}
                        tooltip={canSwap ? t('swapHint') : t('swapNeedsLanguage')}
                        variant="ghost"
                        size="sm"
                        isDisabled={!canSwap}
                        icon={<Glyph name="swap" />}
                        onClick={swap}
                      />
                      <TargetLanguageSelect value={to} onChange={changeTo} />
                    </>
                  }
                  text={text}
                  onText={onTextChange}
                  maxLength={MAX_SOURCE_CHARS}
                  inputRef={inputRef}
                  isSpeaking={speech.speaking === 'src'}
                  isSpeechSupported={speech.supported}
                  onSpeak={() => toggleSpeak('src')}
                  onPaste={pasteFromClipboard}
                  onClear={clearAll}
                />
              </StackItem>
              <StackItem crossAlignSelf="stretch">
                <Divider orientation={isNarrow ? 'horizontal' : 'vertical'} />
              </StackItem>
              <StackItem {...fillFlex}>
                <ResultPane
                  header={
                    <ResultHeader
                      engines={engines}
                      isCompare={isCompare}
                      engine={singleKey}
                      onEngine={setEngine}
                      compare={compareKeys}
                      onCompare={(keys) => setCompare(keys.slice(0, MAX_COMPARE_ENGINES))}
                      mode={mode}
                      onMode={setMode}
                      styleId={styleId}
                      onStyle={setStyleId}
                      glossaryId={glossaryId}
                      onGlossary={setGlossaryId}
                      resources={resources}
                    />
                  }
                  output={output}
                  isCompare={isCompare}
                  isSpeaking={speech.speaking === 'dst'}
                  isSpeechSupported={speech.supported}
                  onSpeak={() => toggleSpeak('dst')}
                  onStopSpeak={speech.stop}
                  favorite={favorite}
                  onEdit={applyEdit}
                  editing={editing}
                  onEditingChange={setEditing}
                  canExplain={Boolean(trimmed) && selected.length > 0}
                  onExplain={() => void openExplain()}
                />
              </StackItem>
            </Stack>
          </StackItem>
        </VStack>
      </WorkspaceCard>

      <AddTermDialog
        isOpen={termSource !== null}
        onClose={() => setTermSource(null)}
        glossaries={resources.glossaries}
        defaultGlossaryId={glossaryId}
        initialSource={termSource ?? ''}
        onAdded={() => void resources.reload()}
      />
      <ExplainDialog
        isOpen={explainSource !== null}
        onClose={() => setExplainSource(null)}
        text={explainSource ?? ''}
        to={output.phase === 'idle' ? to : output.to}
        providerId={selected[0]?.providerId}
        modelId={selected[0]?.modelId}
      />
    </>
  );
}
