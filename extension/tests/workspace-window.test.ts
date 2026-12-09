import { beforeEach, describe, expect, it, vi } from 'vitest';
import { openWorkspaceWindow } from '../lib/workspace/window';

const getURL = vi.fn((path: string) => `chrome-extension://ext-id${path}`);
const tabsQuery = vi.fn();
const tabsCreate = vi.fn();
const tabsUpdate = vi.fn();
const windowsCreate = vi.fn();
const windowsUpdate = vi.fn();

function installChrome(windows: boolean): void {
  vi.stubGlobal('chrome', {
    runtime: { getURL },
    tabs: { query: tabsQuery, create: tabsCreate, update: tabsUpdate },
    ...(windows ? { windows: { create: windowsCreate, update: windowsUpdate } } : {}),
  });
}

describe('openWorkspaceWindow', () => {
  beforeEach(() => {
    getURL.mockClear();
    tabsQuery.mockReset();
    tabsCreate.mockReset();
    tabsUpdate.mockReset();
    windowsCreate.mockReset();
    windowsUpdate.mockReset();
    tabsQuery.mockResolvedValue([]);
    windowsCreate.mockResolvedValue({ id: 7 });
    windowsUpdate.mockResolvedValue({});
    tabsUpdate.mockResolvedValue({});
    tabsCreate.mockResolvedValue({ id: 3 });
  });

  it('opens the workspace in its own window', async () => {
    installChrome(true);

    await openWorkspaceWindow();

    expect(windowsCreate).toHaveBeenCalledWith({
      url: 'chrome-extension://ext-id/workspace.html',
      type: 'popup',
      width: 1280,
      height: 860,
      focused: true,
    });
    expect(tabsCreate).not.toHaveBeenCalled();
  });

  it('focuses the window that already shows the workspace', async () => {
    installChrome(true);
    tabsQuery.mockResolvedValue([{ id: 4, windowId: 9, url: 'chrome-extension://ext-id/workspace.html#/text' }]);

    await openWorkspaceWindow();

    expect(tabsUpdate).toHaveBeenCalledWith(4, { active: true });
    expect(windowsUpdate).toHaveBeenCalledWith(9, { focused: true });
    expect(windowsCreate).not.toHaveBeenCalled();
  });

  it('sends an open workspace window to the requested page before focusing it', async () => {
    installChrome(true);
    tabsQuery.mockResolvedValue([{ id: 4, windowId: 9, url: 'chrome-extension://ext-id/workspace.html#/text' }]);

    await openWorkspaceWindow('#/image?pending=abc');

    expect(tabsUpdate).toHaveBeenCalledWith(4, { url: 'chrome-extension://ext-id/workspace.html#/image?pending=abc', active: true });
    expect(windowsUpdate).toHaveBeenCalledWith(9, { focused: true });
    expect(windowsCreate).not.toHaveBeenCalled();
  });

  it('falls back to a tab when the window cannot be created', async () => {
    installChrome(true);
    windowsCreate.mockRejectedValue(new Error('unsupported'));

    await openWorkspaceWindow();

    expect(tabsCreate).toHaveBeenCalledWith({ url: 'chrome-extension://ext-id/workspace.html' });
  });

  it('falls back to a tab when the browser has no windows API', async () => {
    installChrome(false);

    await openWorkspaceWindow('#/image?pending=abc');

    expect(tabsCreate).toHaveBeenCalledWith({ url: 'chrome-extension://ext-id/workspace.html#/image?pending=abc' });
  });
});
