import { GITHUB_CLIENT_ID } from './github-client';
import { requestSyncPermissions } from '../backup/permissions';

const DEVICE_CODE_URL = 'https://github.com/login/device/code';
const TOKEN_URL = 'https://github.com/login/oauth/access_token';
const SCOPE = 'gist';
const SLOW_DOWN_STEP_SECONDS = 5;

export type GitHubAuthErrorCode = 'NOT_CONFIGURED' | 'PERMISSION' | 'EXPIRED' | 'DENIED' | 'NETWORK' | 'ABORTED';
export class GitHubAuthError extends Error {
  constructor(readonly code: GitHubAuthErrorCode) {
    super(code);
    this.name = 'GitHubAuthError';
  }
}

/** What the user must do to finish: open verificationUri and type userCode. */
export interface DeviceLogin {
  deviceCode: string;
  userCode: string;
  verificationUri: string;
  intervalSeconds: number;
  expiresAt: number;
}

async function post(url: string, params: Record<string, string>, fetcher: typeof fetch): Promise<Record<string, unknown>> {
  try {
    const response = await fetcher(url, {
      method: 'POST', redirect: 'error', credentials: 'omit', cache: 'no-store',
      headers: { Accept: 'application/json', 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams(params), signal: AbortSignal.timeout(30_000),
    });
    // The token endpoint reports pending/denied as 200 with an error field; other statuses are failures.
    if (!response.ok) throw new Error(String(response.status));
    return await response.json() as Record<string, unknown>;
  } catch { throw new GitHubAuthError('NETWORK'); }
}

/** Must be called straight from a click: the permission prompt needs the user activation. */
export async function startDeviceLogin(fetcher: typeof fetch = fetch): Promise<DeviceLogin> {
  if (!GITHUB_CLIENT_ID) throw new GitHubAuthError('NOT_CONFIGURED');
  if (!(await requestSyncPermissions())) throw new GitHubAuthError('PERMISSION');
  const data = await post(DEVICE_CODE_URL, { client_id: GITHUB_CLIENT_ID, scope: SCOPE }, fetcher);
  const { device_code, user_code, verification_uri, interval, expires_in } = data;
  if (typeof device_code !== 'string' || typeof user_code !== 'string' || typeof verification_uri !== 'string'
    || typeof interval !== 'number' || typeof expires_in !== 'number'
    || !URL.canParse(verification_uri) || new URL(verification_uri).origin !== 'https://github.com') throw new GitHubAuthError('NETWORK');
  return {
    deviceCode: device_code, userCode: user_code, verificationUri: verification_uri,
    intervalSeconds: interval, expiresAt: Date.now() + expires_in * 1000,
  };
}

function wait(ms: number, signal: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    if (signal.aborted) return reject(new GitHubAuthError('ABORTED'));
    const timer = setTimeout(() => { signal.removeEventListener('abort', abort); resolve(); }, ms);
    const abort = () => { clearTimeout(timer); reject(new GitHubAuthError('ABORTED')); };
    signal.addEventListener('abort', abort, { once: true });
  });
}

/** Polls until the user approves; resolves with the access token. */
export async function waitForDeviceToken(login: DeviceLogin, signal: AbortSignal, fetcher: typeof fetch = fetch): Promise<string> {
  let interval = login.intervalSeconds;
  while (true) {
    await wait(interval * 1000, signal);
    if (Date.now() >= login.expiresAt) throw new GitHubAuthError('EXPIRED');
    const data = await post(TOKEN_URL, {
      client_id: GITHUB_CLIENT_ID, device_code: login.deviceCode,
      grant_type: 'urn:ietf:params:oauth:grant-type:device_code',
    }, fetcher);
    if (typeof data.access_token === 'string' && data.access_token) return data.access_token;
    switch (data.error) {
      case 'authorization_pending': break;
      case 'slow_down': interval = typeof data.interval === 'number' ? data.interval : interval + SLOW_DOWN_STEP_SECONDS; break;
      case 'expired_token': throw new GitHubAuthError('EXPIRED');
      case 'access_denied': throw new GitHubAuthError('DENIED');
      default: throw new GitHubAuthError('NETWORK');
    }
  }
}
