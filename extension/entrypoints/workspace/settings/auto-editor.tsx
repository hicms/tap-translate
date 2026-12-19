import { useEffect, useState } from 'react';
import { Button } from '@astryxdesign/core/Button';
import { Check, Input } from '../../../ui/fields';
import { useLocale } from '../../../ui/locale';
import { normalizeSiteHost, siteRuleOrigin } from '../../../lib/settings/site-host';
import { newSite, resetAutoTranslate, siteDraftHost, subdomainsActive, subdomainsAvailable, type SiteDraft } from './draft';
import { SiteLangSelect, SiteModeSelect } from './site-fields';
import './auto-editor.css';

/** The access a row needs, or null while its host is still being typed. */
function rowOrigin(site: SiteDraft): string | null {
  const host = siteDraftHost(site);
  return host === null ? null : siteRuleOrigin({ host, subdomains: subdomainsActive(site) });
}

async function hasAccess(origin: string): Promise<boolean> {
  try {
    return await chrome.permissions.contains({ origins: [origin] });
  } catch {
    return false;
  }
}

/** Whether the browser has granted each origin; a missing entry means it has not answered yet. */
function useGrantedOrigins(origins: string[]) {
  const [granted, setGranted] = useState<Record<string, boolean>>({});
  const [version, setVersion] = useState(0);
  const key = origins.join('\n');
  useEffect(() => {
    let current = true;
    void Promise.all((key ? key.split('\n') : []).map(async (origin) => [origin, await hasAccess(origin)] as const)).then(
      (entries) => {
        if (current) setGranted(Object.fromEntries(entries));
      },
    );
    return () => {
      current = false;
    };
  }, [key, version]);
  useEffect(() => {
    const refresh = () => setVersion((value) => value + 1);
    // The bundled typings leave removeListener off these two events, but the browser has it.
    const changes = [chrome.permissions.onAdded, chrome.permissions.onRemoved] as unknown as chrome.events.Event<
      () => void
    >[];
    for (const event of changes) event.addListener(refresh);
    return () => {
      for (const event of changes) event.removeListener(refresh);
    };
  }, []);
  return { granted, refresh: () => setVersion((value) => value + 1) };
}

export function AutoWorkspace({ sites, onChange }: { sites: SiteDraft[]; onChange: (sites: SiteDraft[]) => void }) {
  const { t } = useLocale();
  const [host, setHost] = useState('');
  const [addError, setAddError] = useState('');
  const [search, setSearch] = useState('');
  const [selected, setSelected] = useState<ReadonlySet<string>>(new Set());
  const query = search.trim().toLowerCase();
  const auto = sites.filter((site) => site.policy === 'auto');
  const rows = auto.filter((site) => site.host.toLowerCase().includes(query));
  const chosen = rows.filter((site) => selected.has(site.id));
  const origins = auto.map(rowOrigin);
  const { granted, refresh } = useGrantedOrigins([...new Set(origins.filter((origin) => origin !== null))]);

  function add() {
    let value: string;
    try {
      value = normalizeSiteHost(host);
    } catch {
      setAddError(t('errSiteHostInvalid'));
      return;
    }
    const existing = sites.find((site) => siteDraftHost(site) === value);
    if (existing?.policy === 'auto') {
      setAddError(t('autoSiteExists'));
      return;
    }
    onChange(
      existing
        ? sites.map((site) => (site === existing ? { ...site, policy: 'auto' } : site))
        : [...sites, { ...newSite(value), policy: 'auto' }],
    );
    setHost('');
    setAddError('');
  }
  function update(site: SiteDraft, patch: Partial<SiteDraft>) {
    onChange(sites.map((item) => (item.id === site.id ? { ...item, ...patch } : item)));
  }
  function remove(removed: SiteDraft[]) {
    const ids = new Set(removed.map((site) => site.id));
    onChange(resetAutoTranslate(sites, ids));
    setSelected((current) => new Set([...current].filter((id) => !ids.has(id))));
  }
  function toggle(id: string, on: boolean) {
    setSelected((current) => {
      const next = new Set(current);
      if (on) next.add(id);
      else next.delete(id);
      return next;
    });
  }
  async function grant(origin: string) {
    await chrome.permissions.request({ origins: [origin] }).catch(() => false);
    refresh();
  }

  return (
    <>
      <div className="section-head">
        <p className="hint">{t('autoTranslateHint')}</p>
      </div>
      <div className="auto-add">
        <Input
          id="autoSiteHost"
          label={t('siteHost')}
          hideLabel
          value={host}
          placeholder="example.com"
          autoComplete="off"
          error={addError}
          onChange={(value) => {
            setHost(value);
            setAddError('');
          }}
          onKeyDown={(event) => {
            // Enter would otherwise submit the whole settings form.
            if (event.key !== 'Enter') return;
            event.preventDefault();
            add();
          }}
        />
        <Button id="autoSiteAdd" type="button" label={t('addSiteRule')} onClick={add} />
      </div>
      {auto.length ? (
        <div className="auto-toolbar">
          <Input
            id="autoSiteSearch"
            type="search"
            label={t('workspaceSearchSites')}
            hideLabel
            placeholder={t('workspaceSearchSites')}
            value={search}
            onChange={setSearch}
          />
          <Check
            id="autoSelectAll"
            label={t('autoSelectAll')}
            checked={rows.length > 0 && chosen.length === rows.length}
            disabled={rows.length === 0}
            onChange={(on) => setSelected(on ? new Set(rows.map((site) => site.id)) : new Set())}
          />
          <Button
            id="autoRemoveSelected"
            type="button"
            variant="ghost"
            label={t('autoRemoveSelected', [chosen.length])}
            isDisabled={chosen.length === 0}
            onClick={() => remove(chosen)}
          />
        </div>
      ) : null}
      <ul id="autoSiteList" className="auto-list">
        {rows.map((site) => {
          const origin = rowOrigin(site);
          const label = site.host || t('workspaceNewSite');
          return (
            <li key={site.id} className="auto-row">
              <div className="auto-row-head">
                <Check
                  id={`auto-${site.id}-select`}
                  label={label}
                  checked={selected.has(site.id)}
                  onChange={(on) => toggle(site.id, on)}
                />
                {origin !== null && granted[origin] !== undefined ? (
                  <span className="auto-access">
                    <span className={`hint${granted[origin] ? '' : ' is-error'}`} role="status">
                      {t(granted[origin] ? 'siteAccessGranted' : 'siteAccessNeeded')}
                    </span>
                    {granted[origin] ? null : (
                      <Button
                        type="button"
                        size="sm"
                        label={t('siteAccessGrant')}
                        data-action="grant-access"
                        onClick={() => void grant(origin)}
                      />
                    )}
                  </span>
                ) : null}
                <Button
                  type="button"
                  size="sm"
                  variant="ghost"
                  label={t('removeSite')}
                  aria-label={t('autoRemoveSite', [label])}
                  onClick={() => remove([site])}
                />
              </div>
              <div className="auto-row-fields">
                <Check
                  id={`auto-${site.id}-subdomains`}
                  label={t('siteSubdomains')}
                  checked={subdomainsActive(site)}
                  disabled={!subdomainsAvailable(site)}
                  onChange={(subdomains) => update(site, { subdomains })}
                />
                <SiteModeSelect value={site.mode} onChange={(mode) => update(site, { mode })} />
                <SiteLangSelect value={site.targetLang} onChange={(targetLang) => update(site, { targetLang })} />
              </div>
            </li>
          );
        })}
      </ul>
      {auto.length === 0 ? (
        <p id="autoSiteEmpty" className="empty-state">
          {t('autoTranslateEmpty')}
        </p>
      ) : rows.length === 0 ? (
        <p className="empty-state">{t('workspaceNoMatches')}</p>
      ) : null}
    </>
  );
}
