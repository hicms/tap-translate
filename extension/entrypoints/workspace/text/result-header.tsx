import { HStack } from '@astryxdesign/core/HStack';
import { MultiSelector } from '@astryxdesign/core/MultiSelector';
import { Selector } from '@astryxdesign/core/Selector';
import type { EngineChoice } from '../../../lib/workspace/engine';
import { MAX_COMPARE_ENGINES } from '../../../lib/workspace/text-prefs';
import { isTranslationMode, TRANSLATION_MODES, type TranslationMode } from '../../../lib/workspace/prompt';
import type { WorkspaceKey } from '../../../lib/workspace/messages';
import { useWorkspaceText } from '../use-text';
import type { TextResources } from './use-resources';
import { NONE, useEngineOptions, useResourceOptions } from './use-resource-options';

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
  const engineOptions = useEngineOptions(engines);
  const modeOptions = TRANSLATION_MODES.map((value) => ({ value, label: t(MODE_KEYS[value]) }));
  const { styleOptions, glossaryOptions } = useResourceOptions(resources);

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
