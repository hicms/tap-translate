import { createElement, useMemo, type ReactNode } from 'react';
import { ProviderIcon } from '../../../ui/provider-icon';
import { engineKey, type EngineChoice } from '../../../lib/workspace/engine';
import { languageName } from '../../../lib/workspace/languages';
import { styleDisplayName } from '../../../lib/workspace/styles';
import { useLocale } from '../../../ui/locale';
import { useWorkspaceText } from '../use-text';
import type { TextResources } from './use-resources';

/** The "no style / no glossary" choice; selectors need a value, the stored id is the empty string. */
export const NONE = '__none';

interface Option {
  value: string;
  label: string;
  description?: string;
  icon?: ReactNode;
}

type GroupedOption = Option | { type: 'section'; title: string; options: Option[] };

/** Selector options for the styles and glossaries a translation can use, shared by every page that offers them. */
export function useResourceOptions(resources: TextResources): { styleOptions: Option[]; glossaryOptions: GroupedOption[] } {
  const t = useWorkspaceText();
  const zh = useLocale().locale === 'zh-CN';
  const styleOptions = useMemo(() => [
    { value: NONE, label: t('glossaryNone') },
    ...resources.styles.map((style) => ({ value: style.id, label: `${style.emoji} ${styleDisplayName(style, zh)}`.trim() })),
  ], [resources.styles, t, zh]);
  const glossaryOptions = useMemo(() => {
    const describe = (item: { entryCount: number; from: string; to: string }) =>
      t('glossaryDescription', [item.entryCount, languageName(item.from, zh), languageName(item.to, zh)]);
    const options: GroupedOption[] = [{ value: NONE, label: t('glossaryNone') }];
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
  return { styleOptions, glossaryOptions };
}

/** Selector options for the engines (provider and model pairs) a translation can run on: the model name beside its provider's icon. */
export function useEngineOptions(engines: readonly EngineChoice[]): Option[] {
  return useMemo(() => {
    const providerCount = new Set(engines.map((item) => item.providerId)).size;
    return engines.map((item) => ({
      value: engineKey(item),
      label: item.modelName,
      // The model name alone can repeat across providers, so the menu names the provider when there is more than one.
      description: providerCount > 1 ? item.providerName : undefined,
      icon: createElement('span', { className: 'engine-icon' }, createElement(ProviderIcon, { icon: item.icon, apiBase: item.apiBase })),
    }));
  }, [engines]);
}
