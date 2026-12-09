// The workspace is an extension page. It opens in a normal browser tab; an existing
// workspace tab is focused instead of opening a second copy.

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

/** Opens the workspace in a tab, or focuses the tab already showing it. `hash` includes its leading `#`. */
export async function openWorkspaceWindow(hash = ''): Promise<void> {
  const base = workspaceUrl();
  const url = workspaceUrl(hash);
  try {
    const open = await existingWorkspaceTab(base);
    if (open?.id !== undefined) {
      await chrome.tabs.update(open.id, hash ? { url, active: true } : { active: true });
      if (open.windowId !== undefined && chrome.windows?.update) {
        await chrome.windows.update(open.windowId, { focused: true });
      }
      return;
    }
  } catch (error) {
    console.warn('[TapTranslate] could not reuse the workspace tab, opening a new one', error);
  }
  await chrome.tabs.create({ url });
}
