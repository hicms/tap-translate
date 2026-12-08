import { useMemo } from 'react';
import { HStack } from '@astryxdesign/core/HStack';
import { MultiSelector } from '@astryxdesign/core/MultiSelector';
import { Selector } from '@astryxdesign/core/Selector';
import { engineKey, engineLabel, type EngineChoice } from '../../../lib/workspace/engine';
import { languageName } from '../../../lib/workspace/languages';
import { styleDisplayName } from '../../../lib/workspace/styles';
import { MAX_COMPARE_ENGINES } from '../../../lib/workspace/text-prefs';
import { isTranslationMode, TRANSLATION_MODES, type TranslationMode } from '../../../lib/workspace/prompt';
import type { WorkspaceKey } from '../../../lib/workspace/messages';
import { useLocale } from '../../../ui/locale';
import { useWorkspaceText } from '../use-text';
import type { TextResources } from './use-resources';

const NONE = '__none';
const MODE_KEYS: Record<TranslationMode, WorkspaceKey> = {
  standard: 'modeStandard',
  literal: 'modeLiteral',
  fluent: 'modeFluent',
};

interface Props {
  engines: EngineChoice[];
  isCompare: boolean;
  engine: string;
  onEngine: (key: string) => void;
  compare: string[];
  onCompare: (keys: string[]) => void;
  mode: TranslationMode;
  onMode: (mode: TranslationMode) => void;
  styleId: string;
  onStyle: (id: string) => void;
  glossaryId: string;
  onGlossary: (id: string) => void;
  resources: TextResources;
}

/** Engine, mode, glossary and style as compact selectors. */
export function ResultHeader({
  engines, isCompare, engine, onEngine, compare, onCompare, mode, onMode, styleId, onStyle, glossaryId, onGlossary, resources,
}: Props) {
  const t = useWorkspaceText();
  const { locale } = useLocale();
  const zh = locale === 'zh-CN';
  const providerCount = new Set(engines.map((item) => item.providerId)).size;

  const engineOptions = useMemo(
    () => engines.map((item) => ({ value: engineKey(item), label: engineLabel(item, providerCount) })),
    [engines, providerCount],
  );
  const modeOptions = TRANSLATION_MODES.map((value) => ({ value, label: t(MODE_KEYS[value]) }));
  const styleOptions = [
    { value: NONE, label: t('glossaryNone') },
    ...resources.styles.map((style) => ({ value: style.id, label: `${style.emoji} ${styleDisplayName(style, zh)}`.trim() })),
  ];
  const glossaryOptions = useMemo(() => {
    const describe = (item: { entryCount: number; from: string; to: string }) =>
      t('glossaryDescription', [item.entryCount, languageName(item.from, zh), languageName(item.to, zh)]);
    const options: Array<
      | { value: string; label: string; description?: string }
      | { type: 'section'; title: string; options: Array<{ value: string; label: string; description?: string }> }
    > = [{ value: NONE, label: t('glossaryNone') }];
    if (resources.glossaries.length > 0) {
      options.push({
        type: 'section',
        title: t('glossaryMine'),
        options: resources.glossaries.map((item) => ({ value: item.id, label: item.name, description: describe(item) })),
      });
    }
    options.push({
      type: 'section',
      title: t('glossaryCommon'),
      options: resources.common.map((item) => ({ value: item.id, label: zh ? item.nameZh : item.name, description: describe(item) })),
    });
    return options;
  }, [resources.glossaries, resources.common, t, zh]);

  return (
    <HStack gap={1} align="center" wrap="wrap">
      {isCompare ? (
        <MultiSelector
          label={t('compareEngines')}
          isLabelHidden
          variant="ghost"
          size="sm"
          options={engineOptions.map((option) => ({
            ...option,
            isDisabled: compare.length >= MAX_COMPARE_ENGINES && !compare.includes(option.value),
          }))}
          value={compare}
          onChange={onCompare}
          formatValue={(items) => (items.length === 1 ? items[0]!.label : t('compareEnginesCount', [items.length]))}
        />
      ) : (
        <Selector label={t('engineLabel')} isLabelHidden variant="ghost" size="sm" options={engineOptions} value={engine} onChange={onEngine} />
      )}
      <Selector label={t('modeLabel')} isLabelHidden variant="ghost" size="sm" options={modeOptions} value={mode} onChange={(value) => isTranslationMode(value) && onMode(value)} />
      <Selector
        label={t('glossaryLabel')}
        isLabelHidden
        variant="ghost"
        size="sm"
        options={glossaryOptions}
        value={glossaryId || NONE}
        renderValue={(option) => (option.value === NONE ? t('glossaryLabel') : option.label)}
        onChange={(value) => onGlossary(value === NONE ? '' : value)}
      />
      <Selector
        label={t('styleLabel')}
        isLabelHidden
        variant="ghost"
        size="sm"
        options={styleOptions}
        value={styleId || NONE}
        renderValue={(option) => (option.value === NONE ? t('styleShort') : option.label)}
        onChange={(value) => onStyle(value === NONE ? '' : value)}
      />
    </HStack>
  );
}
