// An image picked from the browser's right-click menu: the background stages where it came from,
// the image page fetches it. The bytes never pass through the background worker.

import { MAX_IMAGE_BYTES } from '../graphics';
import { ImageFileError } from './file';

const PENDING_IMAGE_KEY = 'tapTranslatePendingImage';
// Long enough for a slow tab to open, short enough that an unused staging never surprises a later visit.
const MAX_AGE_MS = 2 * 60_000;

export interface PendingImage {
  id: string;
  url: string;
  /** The tab and frame the image was right-clicked in; the page can still read it there. */
  tabId?: number;
  frameId?: number;
  createdAt: number;
}

function stagingArea(): chrome.storage.StorageArea {
  return chrome.storage.session ?? chrome.storage.local;
}

export async function stagePendingImage(source: Pick<PendingImage, 'url' | 'tabId' | 'frameId'>): Promise<string> {
  const id = globalThis.crypto.randomUUID();
  const pending: PendingImage = { ...source, id, createdAt: Date.now() };
  await stagingArea().set({ [PENDING_IMAGE_KEY]: pending });
  return id;
}

/** The staged image for `id`, removed on the way out so a reload never loads it twice. */
export async function takePendingImage(id: string): Promise<PendingImage | null> {
  const area = stagingArea();
  const stored = (await area.get(PENDING_IMAGE_KEY))[PENDING_IMAGE_KEY] as Partial<PendingImage> | undefined;
  if (stored?.id !== id) return null;
  await area.remove(PENDING_IMAGE_KEY);
  if (typeof stored.url !== 'string' || typeof stored.createdAt !== 'number' || Date.now() - stored.createdAt > MAX_AGE_MS) return null;
  return stored as PendingImage;
}

/** The image could not be read: `access` when allowing its site would help, `failed` otherwise. */
export class ImageFetchError extends Error {
  constructor(readonly reason: 'access' | 'failed', readonly url: string) {
    super(`image fetch: ${reason}`);
    this.name = 'ImageFetchError';
  }
}

function fileNameOf(url: string, type: string): string {
  const extension = type.split('/')[1]?.split(/[+;]/)[0] || 'png';
  try {
    const last = decodeURIComponent(new URL(url).pathname.split('/').filter(Boolean).pop() ?? '');
    if (/\.[A-Za-z0-9]{2,5}$/.test(last)) return last.slice(-100);
  } catch {
    // data: and blob: URLs name nothing.
  }
  return `image.${extension === 'jpeg' ? 'jpg' : extension}`;
}

async function directFetch(url: string, nameFrom = url): Promise<File> {
  const response = await fetch(url);
  if (!response.ok) throw new Error(`HTTP ${response.status}`);
  const blob = await response.blob();
  if (blob.size > MAX_IMAGE_BYTES) throw new ImageFileError('tooLarge');
  return new File([blob], fileNameOf(nameFrom, blob.type), { type: blob.type });
}

interface TabReply {
  dataUrl?: string;
  tooLarge?: boolean;
}

/** Reads the image from inside the page it was shown in, which sees what the extension may not (blob: URLs, same-site images). */
async function fetchInTab(pending: PendingImage): Promise<File> {
  if (pending.tabId === undefined) throw new Error('no source tab');
  const [injection] = await chrome.scripting.executeScript({
    target: { tabId: pending.tabId, frameIds: [pending.frameId ?? 0] },
    func: async (url: string, max: number): Promise<TabReply> => {
      const response = await fetch(url, { credentials: 'include' });
      if (!response.ok) throw new Error(`HTTP ${response.status}`);
      const blob = await response.blob();
      if (blob.size > max) return { tooLarge: true };
      const dataUrl = await new Promise<string>((resolve, reject) => {
        const reader = new FileReader();
        reader.onload = () => resolve(String(reader.result));
        reader.onerror = () => reject(reader.error);
        reader.readAsDataURL(blob);
      });
      return { dataUrl };
    },
    args: [pending.url, MAX_IMAGE_BYTES],
  });
  const reply = injection?.result as TabReply | undefined;
  if (reply?.tooLarge) throw new ImageFileError('tooLarge');
  if (!reply?.dataUrl) throw new Error('empty reply');
  return directFetch(reply.dataUrl, pending.url);
}

function siteOrigins(url: string): string[] {
  try {
    const parsed = new URL(url);
    return parsed.protocol === 'https:' ? [`https://${parsed.hostname}/*`] : [];
  } catch {
    return [];
  }
}

/** Loads a staged image: straight from its address, then from inside the tab it was shown in. */
export async function loadPendingImage(pending: PendingImage): Promise<File> {
  for (const attempt of [() => directFetch(pending.url), () => fetchInTab(pending)]) {
    try {
      return await attempt();
    } catch (error) {
      if (error instanceof ImageFileError) throw error;
    }
  }
  throw new ImageFetchError(siteOrigins(pending.url).length > 0 ? 'access' : 'failed', pending.url);
}

/** Asks for access to the image's site; call it from a click. */
export async function requestImageAccess(url: string): Promise<boolean> {
  const origins = siteOrigins(url);
  if (origins.length === 0) return false;
  try {
    return await chrome.permissions.request({ origins });
  } catch {
    return false;
  }
}

export function imageSiteOf(url: string): string {
  try {
    return new URL(url).hostname;
  } catch {
    return '';
  }
}
