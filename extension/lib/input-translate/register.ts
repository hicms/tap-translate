export const INPUT_TRANSLATE_SCRIPT_ID = 'tap-translate-input';
export const INPUT_TRANSLATE_FILE = 'input-translate.js';
/** Every https page the user grants, plus the two loopback hosts the manifest already allows. */
export const INPUT_TRANSLATE_MATCHES = ['https://*/*', 'http://localhost/*', 'http://127.0.0.1/*'];
/** The only origin that needs an optional-permission prompt. */
export const INPUT_TRANSLATE_PERMISSION_ORIGIN = 'https://*/*';

let queue: Promise<unknown> = Promise.resolve();

async function apply(enabled: boolean): Promise<void> {
  const registered = await chrome.scripting.getRegisteredContentScripts({ ids: [INPUT_TRANSLATE_SCRIPT_ID] });
  if (!enabled) {
    if (registered.length) await chrome.scripting.unregisterContentScripts({ ids: [INPUT_TRANSLATE_SCRIPT_ID] });
    return;
  }
  const script = {
    id: INPUT_TRANSLATE_SCRIPT_ID,
    js: [INPUT_TRANSLATE_FILE],
    matches: INPUT_TRANSLATE_MATCHES,
    allFrames: true,
    runAt: 'document_idle' as const,
    persistAcrossSessions: true,
  };
  if (registered.length) await chrome.scripting.updateContentScripts([script]);
  else await chrome.scripting.registerContentScripts([script]);
}

/** Make the registered content script match the setting. Calls are serialized: duplicate IDs throw. */
export function syncInputTranslateScript(enabled: boolean): Promise<void> {
  const next = queue.then(() => apply(enabled));
  queue = next.catch(() => undefined);
  return next;
}

/** A registration only affects future navigations; this reaches pages that are already open. */
export async function injectIntoOpenTabs(): Promise<void> {
  const tabs = await chrome.tabs.query({ url: INPUT_TRANSLATE_MATCHES });
  await Promise.allSettled(tabs.flatMap((tab) => tab.id === undefined ? [] : [
    chrome.scripting.executeScript({
      target: { tabId: tab.id, allFrames: true },
      files: [INPUT_TRANSLATE_FILE],
    }),
  ]));
}

/**
 * Access granted after the setting was already on: a registration made without it may have
 * failed, and tabs that are already open only get the script by hand.
 */
export async function activateAfterAccessGranted(): Promise<void> {
  await syncInputTranslateScript(true);
  await injectIntoOpenTabs();
}
