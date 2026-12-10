import { beforeEach, describe, expect, it, vi } from 'vitest';

const permissions = {
  contains: vi.fn(async (_request: chrome.permissions.Permissions) => true),
  request: vi.fn(async (_request: chrome.permissions.Permissions) => true),
};
vi.stubGlobal('chrome', { permissions });

const { ALL_HTTPS_ORIGIN, hasAllHttpsAccess, requestAllHttpsAccess } = await import('../lib/https-access');

beforeEach(() => {
  permissions.contains.mockReset().mockResolvedValue(true);
  permissions.request.mockReset().mockResolvedValue(true);
});

describe('hasAllHttpsAccess', () => {
  it('asks about every https site and reports the browser answer', async () => {
    expect(ALL_HTTPS_ORIGIN).toBe('https://*/*');
    await expect(hasAllHttpsAccess()).resolves.toBe(true);
    expect(permissions.contains).toHaveBeenCalledWith({ origins: [ALL_HTTPS_ORIGIN] });
    permissions.contains.mockResolvedValue(false);
    await expect(hasAllHttpsAccess()).resolves.toBe(false);
  });

  it('treats a failing check as not granted', async () => {
    permissions.contains.mockRejectedValue(new Error('unavailable'));
    await expect(hasAllHttpsAccess()).resolves.toBe(false);
  });
});

describe('requestAllHttpsAccess', () => {
  it('requests every https site and reports the browser answer', async () => {
    await expect(requestAllHttpsAccess()).resolves.toBe(true);
    expect(permissions.request).toHaveBeenCalledWith({ origins: [ALL_HTTPS_ORIGIN] });
    permissions.request.mockResolvedValue(false);
    await expect(requestAllHttpsAccess()).resolves.toBe(false);
  });

  it('reaches the browser before yielding, so the click keeps its user gesture', () => {
    void requestAllHttpsAccess();
    expect(permissions.request).toHaveBeenCalledTimes(1);
  });

  it('answers false instead of throwing when the browser refuses to ask', async () => {
    permissions.request.mockRejectedValue(new Error('This function must be called during a user gesture'));
    await expect(requestAllHttpsAccess()).resolves.toBe(false);
  });
});
