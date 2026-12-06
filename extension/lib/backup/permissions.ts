import { BackupError } from './errors';

export const GIST_ORIGINS = ['https://api.github.com/*', 'https://gist.githubusercontent.com/*'];
export const GIST_DATA_PERMISSIONS = ['authenticationInfo', 'browsingActivity', 'technicalAndInteraction'];

/** Automatic sync also talks to github.com for the device login. */
export const SYNC_ORIGINS = ['https://github.com/*', 'https://api.github.com/*'];

function firefoxConsent(): boolean { return 'getBrowserInfo' in chrome.runtime; }

function request(origins: string[]): Promise<boolean> {
  return chrome.permissions.request({ origins,
    ...(firefoxConsent() ? { data_collection: GIST_DATA_PERMISSIONS } : {}) });
}

async function assertGranted(origins: string[]): Promise<void> {
  if (!(await chrome.permissions.contains({ origins }))) throw new BackupError('PERMISSION');
  if (firefoxConsent()) {
    const granted = await chrome.permissions.getAll() as chrome.permissions.Permissions & { data_collection?: string[] };
    if (!GIST_DATA_PERMISSIONS.every(value => granted.data_collection?.includes(value))) throw new BackupError('PERMISSION');
  }
}

/** Synchronous call site: retain the permission prompt's user activation. */
export function requestGistPermissions(): Promise<boolean> { return request(GIST_ORIGINS); }
export function assertGistPermissions(): Promise<void> { return assertGranted(GIST_ORIGINS); }
export function requestSyncPermissions(): Promise<boolean> { return request(SYNC_ORIGINS); }
export function assertSyncPermissions(): Promise<void> { return assertGranted(SYNC_ORIGINS); }
