import { useCallback, useEffect, useRef, useState } from 'react';
import { Button } from '@astryxdesign/core/Button';
import { Input } from '../../ui/fields';
import { useLocale, type Translate } from '../../ui/locale';
import { getSettings } from '../../lib/settings/storage';
import {
  CloudSyncError, cloudSyncStatus, disableCloudSync, enableCloudSync, reconcileCloudSync,
  type CloudSyncStatus,
} from '../../lib/sync/cloud-sync';
import type { Settings } from '../../lib/types';
import './sync.css';

function errorText(error: unknown, t: Translate): string {
  return t(error instanceof CloudSyncError ? `syncError${error.code}` : 'syncErrorUNKNOWN');
}

export function SyncPanel({ dirty, disabled, onSynced, report }: {
  dirty: boolean; disabled: boolean;
  onSynced: (settings: Settings) => void;
  report: (text: string, error?: boolean) => void;
}) {
  const { t, locale } = useLocale();
  const [status, setStatus] = useState<CloudSyncStatus | null>(null);
  const [passphrase, setPassphrase] = useState('');
  const [resetting, setResetting] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const running = useRef(false);
  const blocked = disabled || dirty || busy;

  const refresh = useCallback(async () => {
    const current = await cloudSyncStatus();
    setStatus(current);
    return current;
  }, []);
  useEffect(() => { void refresh().catch(failure => setError(errorText(failure, t))); }, [refresh]);

  function run(action: () => Promise<void>, done: string) {
    if (running.current || blocked) return;
    running.current = true; setBusy(true); setError('');
    void action().then(async () => {
      setPassphrase(''); setResetting(false);
      onSynced(await getSettings());
      if (!(await refresh()).failure) report(t(done));
    }).catch(failure => setError(errorText(failure, t)))
      .finally(() => { running.current = false; setBusy(false); });
  }

  const lastSync = status?.lastSyncAt ? t('syncLastSync', [new Date(status.lastSyncAt).toLocaleString(locale)]) : t('syncNeverSynced');
  const showForm = status !== null && (!status.enabled || status.locked || resetting);
  const enableLabel = status?.locked ? 'syncUnlock' : status?.cloudHasData ? 'syncJoin' : 'syncTurnOn';

  return <div className="data-block sync-panel" id="syncPanel" aria-busy={busy}>
    <h3>{t('syncTitle')}</h3>
    <p className="hint">{t('syncLead')}</p>
    {dirty ? <p role="status">{t('backupUnsaved')}</p> : null}
    {status ? <div role="status" aria-live="polite" id="syncStatus">
      <strong>{t(!status.enabled ? 'syncStatusOff' : status.locked ? 'syncStatusLocked' : 'syncStatusOn')}</strong>
      {status.enabled && !status.locked ? <p className="hint">{lastSync}</p> : null}
      {status.failure ? <p className="sync-error">{t(`syncFailure${status.failure}`)}</p> : null}
      {status.skipped ? <p className="sync-error">{t('syncSkipped', [status.skipped])}</p> : null}
    </div> : null}
    {error ? <p className="sync-error" role="alert" id="syncError">{error}</p> : null}
    {showForm ? <div className="sync-form">
      <Input id="syncPassphrase" type="password" label={t('syncPassphrase')} autoComplete="off" disabled={blocked}
        hint={t(resetting ? 'syncResetHint' : status.cloudHasData ? 'syncJoinHint' : 'syncPassphraseHint')}
        value={passphrase} onChange={setPassphrase} />
      <div className="actions-inline">
        <Button id="syncSubmitBtn" variant="primary" isDisabled={blocked || !passphrase}
          label={t(resetting ? 'syncReset' : enableLabel)}
          onClick={() => run(() => enableCloudSync(passphrase, { reset: resetting }), 'syncEnabled')} />
        {status.enabled ? <Button id="syncResetToggle" variant="ghost" isDisabled={blocked} label={t(resetting ? 'cancel' : 'syncReset')}
          onClick={() => { setResetting(value => !value); setPassphrase(''); }} /> : null}
      </div>
    </div> : null}
    {status?.enabled ? <>
      <div className="actions-inline">
        <Button id="syncNowBtn" label={t('syncNow')} isDisabled={blocked || status.locked}
          onClick={() => run(reconcileCloudSync, 'syncDone')} />
        <Button id="syncDisableBtn" variant="ghost" label={t('syncTurnOff')} isDisabled={blocked}
          onClick={() => run(disableCloudSync, 'syncDisabled')} />
        {!showForm ? <Button id="syncResetToggle" variant="ghost" label={t('syncReset')} isDisabled={blocked}
          onClick={() => setResetting(true)} /> : null}
      </div>
      <p className="hint">{t('syncTurnOffHint')}</p>
    </> : null}
  </div>;
}
