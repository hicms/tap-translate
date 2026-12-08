// API hosts are optional permissions, so the workspace asks for them before the first request.

import { assertSecureApiBase } from '../settings/schema';

function origins(apiBases: readonly string[]): string[] {
  return [...new Set(apiBases.map((base) => {
    const url = new URL(assertSecureApiBase(base));
    return `${url.protocol}//${url.host}/*`;
  }))];
}

/** Whether every API host is already allowed; never prompts. */
export async function hasApiHostPermissions(apiBases: readonly string[]): Promise<boolean> {
  try {
    const list = origins(apiBases);
    return list.length === 0 || await chrome.permissions.contains({ origins: list });
  } catch {
    return false;
  }
}

/** Asks for every missing API host in one prompt. Call it first in a user-gesture handler. */
export async function requestApiHostPermissions(apiBases: readonly string[]): Promise<boolean> {
  try {
    const list = origins(apiBases);
    if (list.length === 0 || await chrome.permissions.contains({ origins: list })) return true;
    return await chrome.permissions.request({ origins: list });
  } catch {
    return false;
  }
}
