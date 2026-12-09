import { useCallback, useEffect, useRef, useState } from 'react';
import { Button } from '@astryxdesign/core/Button';
import { Dialog } from '../../../ui/dialog';
import { useLocale, type Translate } from '../../../ui/locale';
import { BackupError } from '../../../lib/backup/errors';
import { getSettings } from '../../../lib/settings/storage';
import {
  cloudSyncStatus, reconcileCloudSync, signInCloudSync, signOutCloudSync,
  type CloudSyncStatus, type SyncChange, type SyncOp,
} from '../../../lib/sync/cloud-sync';
import { GitHubAuthError, startDeviceLogin, waitForDeviceToken, type DeviceLogin } from '../../../lib/sync/github-auth';
import { GITHUB_CLIENT_ID } from '../../../lib/sync/github-client';
import type { Settings } from '../../../lib/types';
import './sync.css';

const GITHUB_AUTHORIZATIONS_URL = 'https://github.com/settings/applications';
const OP_ORDER: SyncOp[] = ['upload', 'download', 'removeCloud', 'removeLocal'];
const OP_LABELS: Record<SyncOp, string> = {
  upload: 'syncOpUpload', download: 'syncOpDownload', removeCloud: 'syncOpRemoveCloud', removeLocal: 'syncOpRemoveLocal',
};

function errorText(error: unknown, t: Translate): string {
  if (error instanceof GitHubAuthError) return t(`syncError${error.code}`);
  if (error instanceof BackupError) return t(error.code === 'TOKEN' || error.code === 'FORBIDDEN' ? 'syncErrorAUTH' : 'syncErrorNETWORK');
  return t('syncErrorUNKNOWN');
}

export function SyncPanel({ dirty, disabled, onSynced, report }: {
  dirty: boolean; disabled: boolean;
  onSynced: (settings: Settings) => void;
  report: (text: string, error?: boolean) => void;
}) {
  const { t, locale } = useLocale();
  const [status, setStatus] = useState<CloudSyncStatus | null>(null);
  const [login, setLogin] = useState<DeviceLogin | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [signOutOpen, setSignOutOpen] = useState(false);
  const running = useRef(false);
  const abort = useRef<AbortController | null>(null);
  const blocked = disabled || dirty || busy;

  const refresh = useCallback(async () => {
    const current = await cloudSyncStatus();
    setStatus(current);
    return current;
  }, []);
  useEffect(() => { void refresh().catch(failure => setError(errorText(failure, t))); }, [refresh]);
  useEffect(() => () => abort.current?.abort(), []);

  function run(action: () => Promise<void>, done: string) {
    if (running.current || blocked) return;
    running.current = true; setBusy(true); setError('');
    void action().then(async () => {
      onSynced(await getSettings());
      if (!(await refresh()).failure) report(t(done));
    }).catch(failure => { if (!(failure instanceof GitHubAuthError && failure.code === 'ABORTED')) setError(errorText(failure, t)); })
      .finally(() => { running.current = false; setBusy(false); setLogin(null); });
  }

  // The permission prompt needs the click's user activation, so startDeviceLogin must be the first await.
  function signIn() {
    abort.current = new AbortController();
    const { signal } = abort.current;
    run(async () => {
      const started = await startDeviceLogin();
      setLogin(started);
      await signInCloudSync(await waitForDeviceToken(started, signal));
    }, 'syncEnabled');
  }

  const signedIn = Boolean(status?.enabled);
  const needsSignIn = status !== null && (!signedIn || status.failure === 'AUTH' || status.failure === 'PERMISSION');
  const history = status?.history ?? [];
  const changeLabel = (change: SyncChange) => {
    switch (change.kind) {
      case 'active': return t('syncKindActive');
      case 'rule': return t('syncKindRule', [change.label ?? '']);
      case 'style': return t('syncKindStyle', [change.label ?? '']);
      case 'glossary': return t('syncKindGlossary', [change.label ?? '']);
      case 'favorites': return t('syncKindFavorites');
      default: return change.label ?? '';
    }
  };
  const lastSync = status?.lastSyncAt ? t('syncLastSync', [new Date(status.lastSyncAt).toLocaleString(locale)]) : t('syncNeverSynced');

  return <div className="data-block sync-panel" id="syncPanel" aria-busy={busy}>
    <h3>{t('syncTitle')}</h3>
    <p className="hint">{t('syncLead')}</p>
    {dirty ? <p role="status">{t('backupUnsaved')}</p> : null}
    {status ? <div role="status" aria-live="polite" id="syncStatus">
      <strong>{signedIn ? t('syncSignedInAs', [status.login ?? '']) : t('syncStatusOff')}</strong>
      {signedIn ? <p className="hint">{lastSync}</p> : null}
      {signedIn ? <p className="hint" id="syncAutoHint">{t('syncAutoHint')}</p> : null}
      {status.failure ? <p className="sync-error">{t(`syncFailure${status.failure}`)}</p> : null}
      {signedIn ? status.skipped?.map(skip => <p className="hint" key={skip.kind + (skip.label ?? '')}>
        {skip.kind === 'glossary' ? t('syncSkippedGlossary', [skip.label ?? '']) : t('syncSkippedFavorites')}</p>) : null}
    </div> : null}
    {signedIn ? <section className="sync-history" id="syncHistory" aria-label={t('syncHistoryTitle')}>
      <h4>{t('syncHistoryTitle')}</h4>
      {history.length ? <ol>
        {history.map((record, index) => <li key={`${record.at}-${index}`}>
          <time dateTime={new Date(record.at).toISOString()}>{new Date(record.at).toLocaleString(locale)}</time>
          {OP_ORDER.map(op => {
            const changes = record.changes.filter(change => change.op === op);
            return changes.length ? <p key={op}><strong>{t(OP_LABELS[op])}</strong>: {changes.map(changeLabel).join(', ')}</p> : null;
          })}
          {record.more ? <p className="hint">{t('syncHistoryMore', [String(record.more)])}</p> : null}
        </li>)}
      </ol> : <p className="hint">{t('syncHistoryEmpty')}</p>}
    </section> : null}
    {error ? <p className="sync-error" role="alert" id="syncError">{error}</p> : null}
    {!GITHUB_CLIENT_ID ? <p className="sync-error" id="syncNotConfigured">{t('syncNotConfigured')}</p> : null}
    {login ? <div className="sync-form" id="syncDeviceCode">
      <p>{t('syncWaiting')}</p>
      <p><a href={login.verificationUri} target="_blank" rel="noreferrer">{login.verificationUri}</a></p>
      <p>{t('syncCode')}: <strong className="sync-code">{login.userCode}</strong></p>
      <div className="actions-inline">
        <Button id="syncCancelBtn" variant="ghost" label={t('cancel')} onClick={() => abort.current?.abort()} />
      </div>
    </div> : null}
    <div className="actions-inline">
      {needsSignIn && !login ? <Button id="syncSignInBtn" variant="primary" isDisabled={blocked || !GITHUB_CLIENT_ID}
        label={t(signedIn ? 'syncSignInAgain' : 'syncSignIn')} onClick={signIn} /> : null}
      {signedIn && !login ? <>
        <Button id="syncNowBtn" label={t('syncNow')} isDisabled={blocked || status?.failure === 'AUTH'}
          onClick={() => run(reconcileCloudSync, 'syncDone')} />
        <Button id="syncSignOutBtn" variant="ghost" label={t('syncSignOut')} isDisabled={blocked}
          onClick={() => setSignOutOpen(true)} />
      </> : null}
    </div>
    <Dialog id="syncSignOutDialog" title={t('syncSignOutTitle')} open={signOutOpen} onClose={() => { if (!busy) setSignOutOpen(false); }}>
      <p>{t('syncSignOutIntro')}</p>
      <div className="sync-choice">
        <Button id="syncSignOutKeepBtn" variant="primary" label={t('syncSignOutKeep')} isDisabled={blocked}
          onClick={() => { setSignOutOpen(false); run(() => signOutCloudSync(), 'syncDisabled'); }} />
        <p className="hint">{t('syncSignOutKeepHint')}</p>
      </div>
      <div className="sync-choice">
        <Button id="syncSignOutDeleteBtn" label={t('syncSignOutDelete')} isDisabled={blocked}
          onClick={() => { setSignOutOpen(false); run(() => signOutCloudSync({ deleteCloud: true }), 'syncDisabledDeleted'); }} />
        <p className="hint">{t('syncSignOutDeleteHint')}</p>
      </div>
      <div className="sync-choice">
        <a id="syncRevokeLink" href={GITHUB_AUTHORIZATIONS_URL} target="_blank" rel="noreferrer noopener">{t('syncRevokeLink')}</a>
        <p className="hint">{t('syncRevokeHint')}</p>
      </div>
      <div className="actions">
        <Button id="syncSignOutCancelBtn" label={t('cancel')} onClick={() => setSignOutOpen(false)} />
      </div>
    </Dialog>
  </div>;
}
