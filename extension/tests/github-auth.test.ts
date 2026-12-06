import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { GitHubAuthError, startDeviceLogin, waitForDeviceToken, type DeviceLogin } from '../lib/sync/github-auth';

const config = vi.hoisted(() => ({ id: 'test-client' }));
vi.mock('../lib/sync/github-client', () => ({ get GITHUB_CLIENT_ID() { return config.id; } }));

const form = (init?: RequestInit) => Object.fromEntries(new URLSearchParams(String(init?.body)));
const login: DeviceLogin = { deviceCode: 'dev-code', userCode: 'ABCD-1234', verificationUri: 'https://github.com/login/device', intervalSeconds: 5, expiresAt: Date.now() + 900_000 };

beforeEach(() => {
  vi.useFakeTimers();
  config.id = 'test-client';
  vi.stubGlobal('chrome', { runtime: {}, permissions: { request: vi.fn(async () => true) } });
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe('GitHub device login', () => {
  it('asks for the permission before any request and then asks GitHub for a device code', async () => {
    const fetcher = vi.fn(async (_url: string | URL | Request, _init?: RequestInit) => Response.json({
      device_code: 'dev-code', user_code: 'ABCD-1234', verification_uri: 'https://github.com/login/device', interval: 5, expires_in: 900 }));
    const started = startDeviceLogin(fetcher as typeof fetch);
    expect(chrome.permissions.request).toHaveBeenCalledTimes(1);
    expect(fetcher).not.toHaveBeenCalled();
    expect(await started).toMatchObject({ deviceCode: 'dev-code', userCode: 'ABCD-1234', intervalSeconds: 5 });
    expect(fetcher.mock.calls[0]![0]).toBe('https://github.com/login/device/code');
    expect(form(fetcher.mock.calls[0]![1])).toEqual({ client_id: 'test-client', scope: 'gist' });
  });

  it('does not contact GitHub without a client id or without the permission', async () => {
    const fetcher = vi.fn();
    config.id = '';
    await expect(startDeviceLogin(fetcher)).rejects.toMatchObject({ code: 'NOT_CONFIGURED' });
    config.id = 'test-client';
    vi.stubGlobal('chrome', { runtime: {}, permissions: { request: vi.fn(async () => false) } });
    await expect(startDeviceLogin(fetcher)).rejects.toMatchObject({ code: 'PERMISSION' });
    expect(fetcher).not.toHaveBeenCalled();
  });

  it('keeps polling while pending, slows down when asked, and returns the token', async () => {
    const answers = [{ error: 'authorization_pending' }, { error: 'slow_down', interval: 10 }, { access_token: 'gho_token' }];
    const fetcher = vi.fn(async (_url: string | URL | Request, _init?: RequestInit) => Response.json(answers.shift()));
    const waiting = waitForDeviceToken(login, new AbortController().signal, fetcher as typeof fetch);
    await vi.advanceTimersByTimeAsync(5_000);
    expect(fetcher).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(5_000);
    expect(fetcher).toHaveBeenCalledTimes(2);
    await vi.advanceTimersByTimeAsync(9_000);
    expect(fetcher).toHaveBeenCalledTimes(2);
    await vi.advanceTimersByTimeAsync(1_000);
    expect(await waiting).toBe('gho_token');
    expect(form(fetcher.mock.calls[0]![1])).toEqual({
      client_id: 'test-client', device_code: 'dev-code', grant_type: 'urn:ietf:params:oauth:grant-type:device_code' });
  });

  it.each([['expired_token', 'EXPIRED'], ['access_denied', 'DENIED'], ['incorrect_client_credentials', 'NETWORK']])(
    'stops with %s', async (error, code) => {
      const fetcher = vi.fn(async () => Response.json({ error }));
      const waiting = expect(waitForDeviceToken(login, new AbortController().signal, fetcher as typeof fetch)).rejects.toMatchObject({ code });
      await vi.advanceTimersByTimeAsync(5_000);
      await waiting;
    });

  it('stops when the code has expired and when the user cancels', async () => {
    const fetcher = vi.fn();
    const late = expect(waitForDeviceToken({ ...login, expiresAt: Date.now() + 1_000 }, new AbortController().signal, fetcher)).rejects.toMatchObject({ code: 'EXPIRED' });
    await vi.advanceTimersByTimeAsync(5_000);
    await late;
    const controller = new AbortController();
    const cancelled = expect(waitForDeviceToken(login, controller.signal, fetcher)).rejects.toBeInstanceOf(GitHubAuthError);
    controller.abort();
    await cancelled;
    expect(fetcher).not.toHaveBeenCalled();
  });

  it('refuses a verification link that is not on github.com', async () => {
    const fetcher = vi.fn(async () => Response.json({
      device_code: 'd', user_code: 'U', verification_uri: 'https://evil.example/login/device', interval: 5, expires_in: 900 }));
    await expect(startDeviceLogin(fetcher as typeof fetch)).rejects.toMatchObject({ code: 'NETWORK' });
  });

  it('reports a network failure', async () => {
    const fetcher = vi.fn(async () => { throw new TypeError('offline'); });
    await expect(startDeviceLogin(fetcher as typeof fetch)).rejects.toMatchObject({ code: 'NETWORK' });
  });
});
