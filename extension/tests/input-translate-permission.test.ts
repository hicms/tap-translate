import { beforeEach, describe, expect, it, vi } from 'vitest';

const permissions = {
  contains: vi.fn(async (_request: chrome.permissions.Permissions) => true),
  request: vi.fn(async (_request: chrome.permissions.Permissions) => true),
};
vi.stubGlobal('chrome', { permissions });

const { INPUT_TRANSLATE_PERMISSION_ORIGIN } = await import('../lib/input-translate/register');
const { hasInputTranslateAccess, requestInputTranslateAccess } = await import('../lib/input-translate/permission');

beforeEach(() => {
  permissions.contains.mockReset().mockResolvedValue(true);
  permissions.request.mockReset().mockResolvedValue(true);
});

describe('hasInputTranslateAccess', () => {
  it('asks about every https site and reports the browser answer', async () => {
    expect(INPUT_TRANSLATE_PERMISSION_ORIGIN).toBe('https://*/*');
    await expect(hasInputTranslateAccess()).resolves.toBe(true);
    expect(permissions.contains).toHaveBeenCalledWith({ origins: [INPUT_TRANSLATE_PERMISSION_ORIGIN] });
    permissions.contains.mockResolvedValue(false);
    await expect(hasInputTranslateAccess()).resolves.toBe(false);
  });

  it('treats a failing check as not granted', async () => {
    permissions.contains.mockRejectedValue(new Error('unavailable'));
    await expect(hasInputTranslateAccess()).resolves.toBe(false);
  });
});

describe('requestInputTranslateAccess', () => {
  it('requests every https site and reports the browser answer', async () => {
    await expect(requestInputTranslateAccess()).resolves.toBe(true);
    expect(permissions.request).toHaveBeenCalledWith({ origins: [INPUT_TRANSLATE_PERMISSION_ORIGIN] });
    permissions.request.mockResolvedValue(false);
    await expect(requestInputTranslateAccess()).resolves.toBe(false);
  });

  it('reaches the browser before yielding, so the click keeps its user gesture', () => {
    void requestInputTranslateAccess();
    expect(permissions.request).toHaveBeenCalledTimes(1);
  });

  it('answers false instead of throwing when the browser refuses to ask', async () => {
    permissions.request.mockRejectedValue(new Error('This function must be called during a user gesture'));
    await expect(requestInputTranslateAccess()).resolves.toBe(false);
  });
});
