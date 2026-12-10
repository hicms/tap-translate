export const ALL_HTTPS_ORIGIN = 'https://*/*';

export async function hasAllHttpsAccess(): Promise<boolean> {
  try {
    return await chrome.permissions.contains({ origins: [ALL_HTTPS_ORIGIN] });
  } catch {
    return false;
  }
}

/**
 * Ask the browser for that access. It answers at once, without a prompt, when the access is
 * already granted. Call it straight from a click: prompts need a user gesture, which an
 * earlier `await` can lose.
 */
export async function requestAllHttpsAccess(): Promise<boolean> {
  try {
    return await chrome.permissions.request({ origins: [ALL_HTTPS_ORIGIN] });
  } catch {
    return false;
  }
}
