import { useEffect, useRef, useState } from 'react';
import { flushSync } from 'react-dom';
import { Button } from '@astryxdesign/core/Button';
import { useLocation, useNavigate } from 'react-router-dom';
import { Check, Input, Select, FormDisabled, focusField } from '../../../ui/fields';
import { LocaleProvider, languageKey, useLocale } from '../../../ui/locale';
import { SETTINGS_LABEL_KEYS, settingsPath, type SettingsSection } from '../../../lib/workspace/settings-route';
import {
  SUPPORTED_TARGET_LANGS,
  SUPPORTED_UI_LOCALES,
  INPUT_TRANSLATE_INTERVAL,
  activeProviderFields,
  assertSecureApiBase,
  validationCodeOf,
} from '../../../lib/settings/schema';
import { ALL_HTTPS_ORIGIN, hasAllHttpsAccess, requestAllHttpsAccess } from '../../../lib/https-access';
import { siteOriginsNeedingAccess } from '../../../lib/settings/site-host';
import { getSettings, saveSettings } from '../../../lib/settings/storage';
import { ensureApiHostPermission, testConnection } from '../../../lib/provider/connection';
import { formatUiNumber } from '../../../lib/i18n';
import type { Settings } from '../../../lib/types';
import {
  DraftError,
  optionsDraft,
  readOptions,
  readProvider,
  settingsPatch,
  type OptionsDraft,
} from './draft';
import { AutoWorkspace } from './auto-editor';
import { ServiceWorkspace, type ServiceSelection } from './service-workspace';
import { SiteWorkspace } from './site-editor';
import { restoreFullBackup } from '../../../lib/settings/backup';
import { withDataTransferLock } from '../../../lib/backup/lock';
import { DataPanel } from './data-panel';
import './settings.css';

function activeSelection(settings: Pick<Settings, 'providers' | 'activeProviderId'>): ServiceSelection {
  const provider = settings.providers.find((item) => item.id === settings.activeProviderId)!;
  return { providerId: provider.id, modelId: provider.activeModelId };
}

interface SettingsFormProps {
  /** The settings to start from; later changes to this prop are ignored, as the form owns its draft. */
  settings: Settings;
  section: SettingsSection;
  /** Called with the settings as they are stored after a save, discard, import or sync. */
  onSaved: (settings: Settings) => void;
}

export function SettingsForm({ settings, section, onSaved }: SettingsFormProps) {
  const [draft, setDraft] = useState(() => optionsDraft(settings));
  const workspaceLocale = useLocale().locale;
  // The page follows the language picked in the form before it is saved; leaving restores the workspace's own.
  useEffect(() => () => {
    document.documentElement.lang = workspaceLocale;
  }, [workspaceLocale]);
  return (
    <LocaleProvider locale={draft.uiLocale} title="workspaceTitle">
      <SettingsContent settings={settings} routeSection={section} onSaved={onSaved} draft={draft} setDraft={setDraft} />
    </LocaleProvider>
  );
}

function SettingsContent({
  settings,
  routeSection,
  onSaved,
  draft,
  setDraft,
}: {
  settings: Settings;
  routeSection: SettingsSection;
  onSaved: (settings: Settings) => void;
  draft: OptionsDraft;
  setDraft: React.Dispatch<React.SetStateAction<OptionsDraft>>;
}) {
  const { t, locale } = useLocale();
  const baseline = useRef(settings);
  // Compare the same form representation on both sides: the site workspace
  // orders built-ins before custom hosts, unlike storage/import ordering.
  const [savedValues, setSavedValues] = useState(() => readOptions(draft, t, false));
  const clean = useRef(JSON.stringify(draft));
  const dirty = JSON.stringify(draft) !== clean.current;
  const routerNavigate = useNavigate();
  // The route names the section; it is also held here so that revealing a field in a hidden section shows it at once.
  // The route can settle on the section it already had after a reveal moved the view, so each arrival re-applies it.
  const [section, setSection] = useState(routeSection);
  const arrival = useLocation().key;
  useEffect(() => setSection(routeSection), [routeSection, arrival]);
  const [selection, setSelection] = useState(() => activeSelection(settings));
  const [serviceTab, setServiceTab] = useState('basic');
  const [serviceEditing, setServiceEditing] = useState(true);
  const [siteId, setSiteId] = useState(draft.sites[0]?.id ?? '');
  const [siteTabs, setSiteTabs] = useState<Record<string, string>>({});
  const [siteEditing, setSiteEditing] = useState(true);
  const [error, setError] = useState<DraftError | null>(null);
  const [busy, setBusy] = useState(false);
  const [settingsVersion, setSettingsVersion] = useState(0);
  const busyRef = useRef(false);
  const [testing, setTesting] = useState(false);
  const [status, setStatus] = useState({ text: '', error: false });
  const [testStatus, setTestStatus] = useState({ text: '', error: false });
  const statusTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  function report(text: string, isError = false) {
    clearTimeout(statusTimer.current);
    setStatus({ text, error: isError });
    if (!isError) statusTimer.current = setTimeout(() => setStatus({ text: '', error: false }), 2500);
  }
  useEffect(() => () => clearTimeout(statusTimer.current), []);
  // null until the browser has answered; the notice only shows for a definite "not granted".
  const [allHttpsAccess, setAllHttpsAccess] = useState<boolean | null>(null);
  const [httpsPrompt, setHttpsPrompt] = useState<'idle' | 'pending' | 'denied'>('idle');
  useEffect(() => {
    let current = true;
    const check = () => {
      void hasAllHttpsAccess().then((granted) => {
        if (current) setAllHttpsAccess(granted);
      });
    };
    check();
    // The bundled typings leave removeListener off these two events, but the browser has it.
    const changes = [chrome.permissions.onAdded, chrome.permissions.onRemoved] as unknown as chrome.events.Event<
      () => void
    >[];
    for (const event of changes) event.addListener(check);
    return () => {
      current = false;
      for (const event of changes) event.removeListener(check);
    };
  }, []);
  useEffect(() => {
    if (!dirty) return;
    const warn = (event: BeforeUnloadEvent) => {
      event.preventDefault();
      event.returnValue = '';
    };
    window.addEventListener('beforeunload', warn);
    return () => window.removeEventListener('beforeunload', warn);
  }, [dirty]);
  function navigate(next: SettingsSection) {
    setSection(next);
    routerNavigate(settingsPath(next));
  }
  function edit(patch: Partial<OptionsDraft>) {
    setError(null);
    setDraft((value) => ({ ...value, ...patch }));
  }
  function selectService(next: ServiceSelection) {
    setSelection(next);
    setTestStatus({ text: '', error: false });
  }
  function replace(saved: Settings) {
    setSettingsVersion(version => version + 1);
    const next = optionsDraft(saved);
    // Keep editor identity/navigation while replacing its saved data.
    next.sites = next.sites.map((site) => ({
      ...site,
      id: draft.sites.find((previous) => previous.host === site.host)?.id ?? site.id,
    }));
    const host = draft.sites.find((site) => site.id === siteId)?.host;
    const preferred = next.sites.find((site) => site.host === host) ?? next.sites[0];
    baseline.current = saved;
    onSaved(saved);
    setSavedValues(readOptions(next, t, false));
    clean.current = JSON.stringify(next);
    setDraft(next);
    setSelection(activeSelection(saved));
    setSiteId(preferred?.id ?? '');
    setError(null);
  }
  function reveal(element: HTMLElement) {
    const targetSection = element.closest<HTMLElement>('[id^="section-"]')?.id.replace('section-', '') as
      | SettingsSection
      | undefined;
    const panel = element.closest<HTMLElement>('[data-editor-panel]')?.dataset.editorPanel;
    const card = element.closest<HTMLElement>('[data-site-id]');
    flushSync(() => {
      if (targetSection) navigate(targetSection);
      if (targetSection === 'connection') {
        setServiceEditing(true);
        if (panel) setServiceTab(panel);
      }
      if (card) {
        setSiteEditing(true);
        setSiteId(card.dataset.siteId!);
        if (panel) setSiteTabs((value) => ({ ...value, [card.dataset.siteId!]: panel }));
      }
    });
    for (let parent = element.parentElement; parent; parent = parent.parentElement)
      if (parent instanceof HTMLDetailsElement) parent.open = true;
    if (element.id) focusField(element.id);
    else element.focus();
    element.scrollIntoView({ block: 'center' });
  }
  function handleError(failure: unknown) {
    if (failure instanceof DraftError) {
      const location = failure.location;
      flushSync(() => {
        setError(failure);
        if (location.siteId) {
          navigate('sites');
          setSiteEditing(true);
          setSiteId(location.siteId);
          setSiteTabs((value) => ({
            ...value,
            [location.siteId!]: location.field === 'host' ? 'preferences' : location.field === 'prompt' ? 'prompt' : 'content',
          }));
        }
        if (location.providerId) {
          navigate('connection');
          setServiceEditing(true);
          setSelection({
            providerId: location.providerId,
            modelId:
              location.modelId ??
              draft.providers.find((provider) => provider.id === location.providerId)!.activeModelId,
          });
          setServiceTab(['model', 'apiKey', 'providerName', 'connectionMode', 'apiBase'].includes(location.field) ? 'basic' : 'advanced');
        }
      });
      const element = document.getElementById(
        location.siteId ? `site-${location.siteId}-${location.field}` : location.field,
      );
      if (element) reveal(element);
    }
    const code = validationCodeOf(failure);
    const messages: Record<string, string> = {
      API_BASE_REQUIRED: 'errApiBaseRequired',
      API_BASE_INVALID: 'errApiBaseInvalid',
      API_BASE_INSECURE: 'connEndpointInsecure',
    };
    return code
      ? t(messages[code] ?? 'errUnknown')
      : failure instanceof Error
        ? failure.message
        : String(failure);
  }
  async function ensureHostPermissions(patch: Partial<Settings>) {
    // Asking again costs nothing when the access is already granted (no prompt appears), and it
    // repairs a setting that was switched on elsewhere, for example by sync, without the access.
    const inputTranslateOn = patch.inputTranslate?.enabled === true;
    const origins = [
      ...(inputTranslateOn ? [ALL_HTTPS_ORIGIN] : []),
      ...siteOriginsNeedingAccess(patch.siteRules ?? [], baseline.current.siteRules),
    ];
    if (origins.length && !(await chrome.permissions.request({ origins }).catch(() => false)))
      throw new Error(t(inputTranslateOn ? 'inputTranslatePermissionDenied' : 'sitePermissionDenied'));
    if (inputTranslateOn) setAllHttpsAccess(true);
  }
  async function grantAllHttpsAccess() {
    setHttpsPrompt('pending');
    const granted = await requestAllHttpsAccess();
    setAllHttpsAccess(granted);
    setHttpsPrompt(granted ? 'idle' : 'denied');
  }
  // Saved as on and still checked in the form, yet the browser never granted the https access.
  const inputTranslateNeedsAccess =
    allHttpsAccess === false && baseline.current.inputTranslate.enabled && draft.inputTranslate.enabled;
  async function persist(patch: Partial<Settings>, permissionRequested = false) {
    if ((patch.siteRules || patch.inputTranslate) && !permissionRequested) await ensureHostPermissions(patch);
    const saved = await saveSettings(patch);
    if (patch.apiBase && saved.apiBase !== baseline.current.apiBase)
      await ensureApiHostPermission(saved.apiBase);
    replace(saved);
  }
  async function save() {
    if (busyRef.current) return;
    try {
      const value = readOptions(draft, t);
      value.apiBase = assertSecureApiBase(String(value.apiBase));
      if (!(document.getElementById('optionsForm') as HTMLFormElement).reportValidity()) return;
      const patch = settingsPatch(value, savedValues);
      busyRef.current = true;
      setBusy(true);
      await persist(patch);
      report(t('saved'));
    } catch (failure) {
      report(handleError(failure), true);
    } finally {
      busyRef.current = false;
      setBusy(false);
    }
  }
  async function test() {
    if (busyRef.current) return;
    try {
      const provider = readProvider(draft.providers.find((item) => item.id === selection.providerId)!, t);
      const connection = activeProviderFields(
        [{ ...provider, activeModelId: selection.modelId }],
        provider.id,
      );
      connection.apiBase = assertSecureApiBase(connection.apiBase);
      busyRef.current = true;
      setBusy(true);
      setTesting(true);
      setTestStatus({ text: t('connTesting'), error: false });
      if (!(await ensureApiHostPermission(connection.apiBase))) {
        setTestStatus({ text: t('connPermissionRequired'), error: true });
        return;
      }
      const result = await testConnection({
        ...connection,
        targetLang: draft.targetLang,
      });
      setTestStatus({
        text: result.ok
          ? result.latencyMs != null
            ? t('connOkMs', [formatUiNumber(result.latencyMs, locale)])
            : t('connOk')
          : t(result.messageKey),
        error: !result.ok,
      });
    } catch (failure) {
      setTestStatus({ text: handleError(failure), error: true });
    } finally {
      busyRef.current = false;
      setBusy(false);
      setTesting(false);
    }
  }
  return (
    <FormDisabled value={busy}>
      <div className="settings-page">
        <form
          id="optionsForm"
          className="page-body"
          noValidate
          inert={busy}
          aria-busy={busy || undefined}
          onSubmit={(event) => {
            event.preventDefault();
            if (busyRef.current) return;
            // Validate all saved drafts first; native validity covers the visible
            // editor without losing errors from a different provider/site.
            void save();
          }}
          onInvalidCapture={(event) => reveal(event.target as HTMLElement)}
        >
          <section
            id="section-connection"
            className="settings-section"
            hidden={section !== 'connection'}
            aria-label={t(SETTINGS_LABEL_KEYS.connection)}
          >
            <div className="section-head">
              <p className="hint" id="serviceAccessHint" role="status">
                {t(allHttpsAccess ? 'serviceAccessGranted' : 'serviceAccessHint')}
              </p>
              {allHttpsAccess === false && (
                <div className="access-notice">
                  <Button
                    id="grantServiceAccess"
                    type="button"
                    size="sm"
                    label={t('grantAllHttpsAccess')}
                    aria-describedby="serviceAccessHint"
                    isDisabled={busy || httpsPrompt === 'pending'}
                    onClick={grantAllHttpsAccess}
                  />
                  {httpsPrompt === 'denied' && <span className="hint" role="status">{t('serviceAccessDenied')}</span>}
                </div>
              )}
            </div>
            <ServiceWorkspace
              draft={draft}
              selection={selection}
              onChange={(providers, activeProviderId) => edit({ providers, activeProviderId })}
              onSelect={selectService}
              tab={serviceTab}
              setTab={setServiceTab}
              editing={serviceEditing}
              setEditing={setServiceEditing}
              onTest={() => {
                void test();
              }}
              testStatus={testStatus}
              testing={testing}
            />
          </section>
          <section
            id="section-reading"
            className="settings-section"
            hidden={section !== 'reading'}
            aria-label={t(SETTINGS_LABEL_KEYS.reading)}
          >
            <div className="section-head">
              <p className="hint">{t('minimalReadingHint')}</p>
            </div>
            <Select
              id="uiLocale"
              label={t('uiLocale')}
              value={draft.uiLocale}
              onChange={(value) => edit({ uiLocale: value as Settings['uiLocale'] })}
              options={[
                ...SUPPORTED_UI_LOCALES.map((code) => ({
                  value: code,
                  label: t(languageKey(code, 'ui')),
                })),
              ]}
            />
            <Select
              id="targetLang"
              label={t('targetLanguage')}
              value={draft.targetLang}
              onChange={(value) => edit({ targetLang: value as Settings['targetLang'] })}
              options={[
                ...SUPPORTED_TARGET_LANGS.map((code) => ({
                  value: code,
                  label: t(languageKey(code)),
                })),
              ]}
            />
            <Select
              id="mode"
              label={t('translationMode')}
              hint={t('translationModeHint')}
              value={draft.mode}
              onChange={(value) => edit({ mode: value as Settings['mode'] })}
              options={[
                { value: 'bilingual', label: t('modeBilingual') },
                { value: 'replace', label: t('modeReplace') },
              ]}
            />
            <Check
              id="inputTranslateEnabled"
              label={t('inputTranslateEnabled')}
              hint={t('inputTranslateEnabledHint')}
              checked={draft.inputTranslate.enabled}
              onChange={(enabled) => edit({ inputTranslate: { ...draft.inputTranslate, enabled } })}
            >
              {inputTranslateNeedsAccess ? (
                <div className="access-notice">
                  <p id="inputTranslateAccessNotice" className="hint is-error">
                    {t('inputTranslateNeedsAccess')}
                  </p>
                  <Button
                    id="inputTranslateGrant"
                    size="sm"
                    label={t('inputTranslateGrantAccess')}
                    isDisabled={busy || httpsPrompt === 'pending'}
                    onClick={grantAllHttpsAccess}
                  />
                </div>
              ) : null}
            </Check>
            <Select
              id="inputTranslateLang"
              label={t('inputTranslateLang')}
              value={draft.inputTranslate.lang}
              onChange={(lang) =>
                edit({ inputTranslate: { ...draft.inputTranslate, lang: lang as Settings['targetLang'] } })
              }
              options={SUPPORTED_TARGET_LANGS.map((code) => ({ value: code, label: t(languageKey(code)) }))}
            />
            <Input
              id="inputTranslateInterval"
              label={t('inputTranslateInterval')}
              hint={t('inputTranslateIntervalHint', [INPUT_TRANSLATE_INTERVAL.min, INPUT_TRANSLATE_INTERVAL.max])}
              type="number"
              value={draft.inputTranslate.intervalMs}
              onChange={(intervalMs) => edit({ inputTranslate: { ...draft.inputTranslate, intervalMs } })}
            />
          </section>
          <section
            id="section-auto"
            className="settings-section"
            hidden={section !== 'auto'}
            aria-label={t(SETTINGS_LABEL_KEYS.auto)}
          >
            <AutoWorkspace
              sites={draft.sites}
              onChange={(sites) => {
                edit({ sites });
                // A site that left the list can no longer stay selected in the sites section.
                if (!sites.some((site) => site.id === siteId)) setSiteId(sites[0]?.id ?? '');
              }}
            />
          </section>
          <section
            id="section-sites"
            className="settings-section"
            hidden={section !== 'sites'}
            aria-label={t(SETTINGS_LABEL_KEYS.sites)}
          >
            <SiteWorkspace
              profiles={draft.builtinSiteProfiles ?? undefined}
              sites={draft.sites}
              onChange={(sites) => edit({ sites })}
              selectedId={siteId}
              onSelect={setSiteId}
              tabs={siteTabs}
              onTab={(id, tab) => setSiteTabs((value) => ({ ...value, [id]: tab }))}
              editing={siteEditing}
              setEditing={setSiteEditing}
              error={error}
            />
          </section>
          <section
            id="section-data"
            className="settings-section"
            hidden={section !== 'data'}
            aria-label={t(SETTINGS_LABEL_KEYS.data)}
          >
            <DataPanel
              settingsVersion={settingsVersion}
              dirty={dirty}
              report={report}
              onSynced={replace}
              onImport={async (value, options) => {
                if (busyRef.current) return;
                busyRef.current = true;
                setBusy(true);
                try {
                  if (value.kind === 'backup') {
                    replace(await restoreFullBackup(value.backup, options));
                    report(t('backupRestored'));
                  } else {
                    await ensureHostPermissions(value.settings);
                    await withDataTransferLock(() => persist(value.settings, true));
                    report(t('imported'));
                  }
                } finally {
                  busyRef.current = false;
                  setBusy(false);
                }
              }}
            />
          </section>
          <footer id="stickyActions" className="sticky-actions">
            <div className="save-messages">
              <span
                id="saveStatus"
                className={`save-status ${status.error ? 'is-error' : ''}`}
                role="status"
              >
                {status.text}
              </span>
              <p id="saveTiming" className="hint" hidden={section !== 'sites' && section !== 'auto'}>
                {t('workspaceSaveHint')}
              </p>
            </div>
            <Button
              id="discardBtn"
              variant="ghost"
              label={t('discardChanges')}
              isDisabled={!dirty || busy}
              onClick={() => {
                void getSettings()
                  .then((saved) => {
                    replace(saved);
                    report(t('discarded'));
                  })
                  .catch((failure) => report(handleError(failure), true));
              }}
            />
            <Button
              id="saveBtn"
              type="submit"
              variant="primary"
              label={t('save')}
              isDisabled={!dirty || busy}
            />
          </footer>
        </form>
      </div>
    </FormDisabled>
  );
}
