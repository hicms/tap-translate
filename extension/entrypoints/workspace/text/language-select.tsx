import { useMemo } from 'react';
import { Selector } from '@astryxdesign/core/Selector';
import { languageName, WORKSPACE_LANGUAGES } from '../../../lib/workspace/languages';
import { useLocale } from '../../../ui/locale';
import { useWorkspaceText } from '../use-text';

interface Props {
  value: string;
  onChange: (code: string) => void;
}

export function useLanguageOptions() {
  const { locale } = useLocale();
  return useMemo(
    () => WORKSPACE_LANGUAGES.map((language) => ({ value: language.code, label: languageName(language.code, locale === 'zh-CN') })),
    [locale],
  );
}

export function SourceLanguageSelect({ value, detected, onChange }: Props & { detected: string | null }) {
  const text = useWorkspaceText();
  const { locale } = useLocale();
  const languages = useLanguageOptions();
  const options = useMemo(() => [
    {
      value: 'auto',
      label: detected ? text('autoDetectWith', [languageName(detected, locale === 'zh-CN')]) : text('autoDetect'),
    },
    { type: 'divider' as const },
    ...languages,
  ], [detected, languages, locale, text]);
  return (
    <Selector
      label={text('sourceLanguage')}
      isLabelHidden
      variant="ghost"
      size="sm"
      hasSearch
      searchPlaceholder={text('searchLanguage')}
      emptySearchText={text('noLanguageMatch')}
      options={options}
      value={value}
      onChange={onChange}
    />
  );
}

export function TargetLanguageSelect({ value, onChange }: Props) {
  const text = useWorkspaceText();
  const languages = useLanguageOptions();
  return (
    <Selector
      label={text('targetLanguage')}
      isLabelHidden
      variant="ghost"
      size="sm"
      hasSearch
      searchPlaceholder={text('searchLanguage')}
      emptySearchText={text('noLanguageMatch')}
      options={languages}
      value={value}
      onChange={onChange}
    />
  );
}
