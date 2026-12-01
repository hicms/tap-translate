import { INPUT_TRANSLATE_PERMISSION_ORIGIN } from './register';

/** Whether the browser currently lets the triple-Space script run on every https page. */
export async function hasInputTranslateAccess(): Promise<boolean> {
  try {
    return await chrome.permissions.contains({ origins: [INPUT_TRANSLATE_PERMISSION_ORIGIN] });
  } catch {
    return false;
  }
}

/**
 * Ask the browser for that access. It answers at once, without a prompt, when the access is
 * already granted. Call it straight from a click: prompts need a user gesture, which an
 * earlier `await` can lose.
 */
export async function requestInputTranslateAccess(): Promise<boolean> {
  try {
    return await chrome.permissions.request({ origins: [INPUT_TRANSLATE_PERMISSION_ORIGIN] });
  } catch {
    return false;
  }
}
