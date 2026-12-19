import { Select } from '../../../ui/fields';
import { languageKey, useLocale } from '../../../ui/locale';
import { SUPPORTED_TARGET_LANGS } from '../../../lib/settings/schema';
import type { SiteDraft } from './draft';

interface SiteFieldProps<Value extends string> {
  value: Value;
  onChange: (value: Value) => void;
  disabled?: boolean;
  'data-field'?: string;
}

export function SiteModeSelect({ onChange, ...props }: SiteFieldProps<SiteDraft['mode']>) {
  const { t } = useLocale();
  return (
    <Select
      {...props}
      label={t('translationMode')}
      onChange={(value) => onChange(value as SiteDraft['mode'])}
      options={[
        { value: '', label: t('siteUseGlobal') },
        { value: 'bilingual', label: t('modeBilingual') },
        { value: 'replace', label: t('modeReplace') },
      ]}
    />
  );
}

export function SiteLangSelect({ onChange, ...props }: SiteFieldProps<SiteDraft['targetLang']>) {
  const { t } = useLocale();
  return (
    <Select
      {...props}
      label={t('targetLanguage')}
      onChange={(value) => onChange(value as SiteDraft['targetLang'])}
      options={[
        { value: '', label: t('siteUseGlobal') },
        ...SUPPORTED_TARGET_LANGS.map((code) => ({ value: code, label: t(languageKey(code)) })),
      ]}
    />
  );
}
