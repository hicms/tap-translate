import { Check } from '../../ui/fields';
import { useLocale } from '../../ui/locale';
import type { SitePolicy } from './use-popup';

interface SitePolicyControls {
  policy: SitePolicy;
  /** Host of the parent rule that governs this site, when the site has no rule of its own. */
  inheritedFrom: string | null;
  disabled: boolean;
  onChange: (next: SitePolicy) => void;
}

export function AutoTranslateCheck({ policy, inheritedFrom, disabled, onChange }: SitePolicyControls) {
  const { t } = useLocale();
  return (
    <Check
      id="autoTranslate"
      label={t('popupAutoTranslate')}
      hint={inheritedFrom ? t('sitePolicyInherited', [inheritedFrom]) : t('sitePolicyPopupHint')}
      checked={policy === 'auto'}
      disabled={disabled || inheritedFrom !== null}
      onChange={(on) => onChange(on ? 'auto' : 'global')}
    />
  );
}

export function SitePreferences({ policy, inheritedFrom, disabled, onChange }: SitePolicyControls) {
  const { t } = useLocale();
  return (
    <details id="sitePreferences">
      <summary className="popup-disclosure">
        {t('popupSitePreferences')}
        <span id="sitePolicySummary">{policy === 'never' ? t('sitePolicyNever') : ''}</span>
      </summary>
      <Check
        id="neverTranslate"
        label={t('popupNeverTranslate')}
        checked={policy === 'never'}
        disabled={disabled || inheritedFrom !== null}
        onChange={(on) => onChange(on ? 'never' : 'global')}
      />
    </details>
  );
}
