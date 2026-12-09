import { HStack } from '@astryxdesign/core/HStack';
import { Selector } from '@astryxdesign/core/Selector';
import { Glyph } from '../components/glyph';
import { useWorkspaceText } from '../use-text';
import { SourceLanguageSelect, TargetLanguageSelect } from '../text/language-select';
import { NONE, useEngineOptions, useResourceOptions } from '../text/use-resource-options';
import type { DocOptionsState } from './use-doc-options';

interface Props {
  state: DocOptionsState;
  /** Leaves out the source language, which cannot change once a document exists. */
  hideFrom?: boolean;
  /** Where the selectors sit in their row; centred unless they share a toolbar. */
  justify?: 'start' | 'center';
}

/** Languages, engine, glossary and style as compact selectors. */
export function DocOptions({ state, hideFrom, justify = 'center' }: Props) {
  const t = useWorkspaceText();
  const { value, patch, engines, resources } = state;
  const engineOptions = useEngineOptions(engines);
  const { styleOptions, glossaryOptions } = useResourceOptions(resources);
  return (
    <HStack gap={1} wrap="wrap" align="center" justify={justify}>
      {!hideFrom && (
        <>
          <SourceLanguageSelect value={value.from} detected={null} onChange={(from) => patch({ from })} />
          <Glyph name="arrow-right" />
        </>
      )}
      <TargetLanguageSelect value={value.to} onChange={(to) => patch({ to })} />
      <Selector label={t('engineLabel')} isLabelHidden variant="ghost" size="sm" options={engineOptions} value={value.engine} onChange={(engine) => patch({ engine })} />
      <Selector
        label={t('glossaryLabel')}
        isLabelHidden
        variant="ghost"
        size="sm"
        startIcon={<Glyph name="glossary" />}
        options={glossaryOptions}
        value={value.glossaryId || NONE}
        renderValue={(option) => (option.value === NONE ? t('glossaryLabel') : option.label)}
        onChange={(id) => patch({ glossaryId: id === NONE ? '' : id })}
      />
      <Selector
        label={t('styleLabel')}
        isLabelHidden
        variant="ghost"
        size="sm"
        startIcon={<Glyph name="sparkle" />}
        options={styleOptions}
        value={value.styleId || NONE}
        renderValue={(option) => (option.value === NONE ? t('styleShort') : option.label)}
        onChange={(id) => patch({ styleId: id === NONE ? '' : id })}
      />
    </HStack>
  );
}
