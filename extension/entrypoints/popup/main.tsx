import { useState } from 'react';
import { Button } from '@astryxdesign/core/Button';
import { mountPage } from '../../ui/mount';
import { Brand, Select } from '../../ui/fields';
import { LocaleProvider, languageKey, useLocale } from '../../ui/locale';
import { SUPPORTED_TARGET_LANGS } from '../../lib/settings/schema';
import { formatUiNumber, getUiPluralMessage } from '../../lib/i18n';
import type { Settings, TargetLang, TranslationMode } from '../../lib/types';
import { settingsHash } from '../../lib/workspace/settings-route';
import { openWorkspaceWindow } from '../../lib/workspace/window';
import { usePopup } from './use-popup';
import { QuickTextPanel } from './quick-text';
import { SettingsIcon, WorkspaceIcon } from './icons';
import './style.css';

function fitToolbarPopup(element: HTMLDivElement | null) {
  if (!element) return;
  let frame = 0;
  const measure = () => {
    cancelAnimationFrame(frame);
    // Let the browser resize its toolbar window to the intrinsic content first.
    frame = requestAnimationFrame(() => {
      frame = requestAnimationFrame(() => {
        const limit = parseFloat(element.style.getPropertyValue('--toolbar-height'));
        if (window.innerHeight > limit + 1) {
          element.style.removeProperty('--toolbar-height');
        } else if (element.getBoundingClientRect().height > window.innerHeight + 1) {
          element.style.setProperty('--toolbar-height', `${window.innerHeight}px`);
        }
      });
    });
  };
  const observer = new ResizeObserver(measure);
  observer.observe(element);
  window.addEventListener('resize', measure);
  return () => {
    cancelAnimationFrame(frame);
    observer.disconnect();
    window.removeEventListener('resize', measure);
  };
}

function Popup({ settings }: { settings: Settings }) {
  const { t, locale } = useLocale();
  const popup = usePopup(settings);
  const [textOpen, setTextOpen] = useState(false);
  const { view } = popup;
  let detail = view.detailText ?? '';
  if (!detail && view.detailKey) {
    const count = Number(view.detailSubs?.[0] ?? 0);
    detail =
      view.detailKey === 'statusTranslated'
        ? getUiPluralMessage('statusTranslatedItems', count, [formatUiNumber(count, locale)], locale)
        : t(view.detailKey, view.detailSubs);
    if (view.actionKey) detail += ` — ${t(view.actionKey)}`;
  }
  const progress = view.progress
    ? Math.min(100, Math.round((view.progress.count / view.progress.total) * 100))
    : 0;
  const targetPicker = (
    <Select
      id="targetLang"
      label={t('translateTo')}
      hideLabel={textOpen}
      value={popup.preferences.targetLang}
      disabled={textOpen ? !popup.snapshot.configured : !view.controlsEnabled}
      onChange={(value) => {
        void popup.changePreferences({
          ...popup.preferences,
          targetLang: value as TargetLang,
        });
      }}
      options={[
        ...SUPPORTED_TARGET_LANGS.map((code) => ({
          value: code,
          label: t(languageKey(code)),
        })),
      ]}
    />
  );
  return (
    <div className="popup" ref={fitToolbarPopup}>
      <header className="popup-header">
        <Brand />
        <div className="popup-header-actions">
          <Button
            id="optionsLink"
            variant="ghost"
            size="sm"
            icon={<SettingsIcon />}
            label={t('openSettings')}
            onClick={() => {
              void openWorkspaceWindow(settingsHash());
            }}
          />
          <Button
            id="workspaceBtn"
            variant="primary"
            size="sm"
            icon={<WorkspaceIcon />}
            label={t('openWorkspace')}
            onClick={() => {
              void openWorkspaceWindow();
            }}
          />
        </div>
      </header>
      <main className="popup-body" aria-label="云译">
        <button
          id="quickTextToggle"
          className="popup-disclosure"
          type="button"
          aria-expanded={textOpen}
          aria-controls="quickTextPanel"
          onClick={() => setTextOpen(!textOpen)}
        >
          {t('popupTextTranslation')}
        </button>
        <div className="status-row" role="status" hidden={textOpen}>
          <span id="statusText">
            {t(popup.restored ? 'statusRestored' : view.statusKey, view.statusSubs)}
          </span>
          <span id="countText">{popup.restored ? '' : detail}</span>
        </div>
        <div
          id="progressWrap"
          className="progress"
          hidden={textOpen || !view.progress}
          role="progressbar"
          aria-valuemin={0}
          aria-valuemax={100}
          aria-valuenow={progress}
          aria-label={t('progressLabel')}
        >
          <div id="progressBar" style={{ width: `${progress}%` }} />
        </div>
        {!textOpen && targetPicker}
        <QuickTextPanel
          open={textOpen}
          configured={popup.snapshot.configured}
          targetLang={popup.preferences.targetLang}
          targetPicker={textOpen && targetPicker}
        />
        <div className="page-actions" hidden={textOpen}>
          <Select
            id="mode"
            label={t('displayStyle')}
            value={popup.preferences.mode}
            disabled={!view.controlsEnabled}
            onChange={(value) => {
              void popup.changePreferences({
                ...popup.preferences,
                mode: value as TranslationMode,
              });
            }}
            options={[
              { value: 'bilingual', label: t('modeBilingual') },
              { value: 'replace', label: t('modeReplace') },
            ]}
          />
          <Button
            id="primaryBtn"
            width="100%"
            size="lg"
            variant="primary"
            label={t(view.primaryKey)}
            hidden={view.primary === 'none'}
            isDisabled={view.primaryDisabled}
            onClick={() => {
              void popup.act(view.primary);
            }}
          />
          <div id="secondaryRow" hidden={!view.showSecondaryRestore}>
            <Button
              id="secondaryBtn"
              width="100%"
              variant="ghost"
              label={t('restoreOriginal')}
              onClick={() => {
                void popup.act('restore');
              }}
            />
          </div>
          <details id="sitePreferences">
            <summary className="popup-disclosure">
              {t('popupSitePreferences')}
              <span id="sitePolicySummary">
                {popup.policy === 'global'
                  ? ''
                  : t(popup.policy === 'never' ? 'sitePolicyNever' : 'sitePolicyAuto')}
              </span>
            </summary>
            <Select
              id="sitePolicy"
              label={t('sitePolicy')}
              hint={t('sitePolicyPopupHint')}
              value={popup.policy}
              disabled={!view.controlsEnabled || !popup.snapshot.configured || popup.policySaving}
              onChange={(value) => {
                void popup.changePolicy(value as 'global' | 'auto' | 'never');
              }}
              options={[
                { value: 'global', label: t('sitePolicyGlobal') },
                { value: 'auto', label: t('sitePolicyAuto') },
                { value: 'never', label: t('sitePolicyNever') },
              ]}
            />
          </details>
        </div>
      </main>
    </div>
  );
}
void mountPage((settings) => (
  <LocaleProvider locale={settings.uiLocale} title="extName">
    <Popup settings={settings} />
  </LocaleProvider>
));
