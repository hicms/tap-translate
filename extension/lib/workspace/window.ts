// The workspace is an extension page. Opening it in a popup window keeps it out of the
// tab strip; an existing window is focused instead of opening a second copy.

const WINDOW_WIDTH = 1280;
const WINDOW_HEIGHT = 860;

function workspaceUrl(hash = ''): string {
  return chrome.runtime.getURL(`/workspace.html${hash}`);
}

function isWorkspaceTab(url: string | undefined, base: string): boolean {
  return Boolean(url?.split(/[?#]/)[0] === base);
}

async function existingWorkspaceTab(base: string): Promise<chrome.tabs.Tab | undefined> {
  const tabs = await chrome.tabs.query({});
  return tabs.find((tab) => isWorkspaceTab(tab.url, base));
}

async function openTab(url: string): Promise<void> {
  await chrome.tabs.create({ url });
}

/** Opens the workspace, or focuses the window already showing it. `hash` includes its leading `#`. */
export async function openWorkspaceWindow(hash = ''): Promise<void> {
  const base = workspaceUrl();
  const url = workspaceUrl(hash);
  const windows = chrome.windows;
  if (!windows?.create || !windows.update) {
    await openTab(url);
    return;
  }
  try {
    const open = await existingWorkspaceTab(base);
    if (open?.id !== undefined && open.windowId !== undefined) {
      await chrome.tabs.update(open.id, hash ? { url, active: true } : { active: true });
      await windows.update(open.windowId, { focused: true });
      return;
    }
    await windows.create({ url, type: 'popup', width: WINDOW_WIDTH, height: WINDOW_HEIGHT, focused: true });
  } catch (error) {
    console.warn('[TapTranslate] workspace window unavailable, opening a tab', error);
    await openTab(url);
  }
}
