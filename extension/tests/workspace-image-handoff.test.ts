import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ImageFileError } from '../lib/workspace/image/file';
import {
  ImageFetchError, loadPendingImage, requestImageAccess, stagePendingImage, takePendingImage,
} from '../lib/workspace/image/handoff';

let stored: Record<string, unknown>;
const executeScript = vi.fn();
const request = vi.fn();

const png = (type = 'image/png') => new Response(new Blob([new Uint8Array([1, 2, 3])], { type }), { status: 200 });

beforeEach(() => {
  stored = {};
  executeScript.mockReset();
  request.mockReset();
  vi.stubGlobal('chrome', {
    storage: {
      session: {
        get: async (key: string) => (key in stored ? { [key]: stored[key] } : {}),
        set: async (items: Record<string, unknown>) => { Object.assign(stored, items); },
        remove: async (key: string) => { delete stored[key]; },
      },
    },
    scripting: { executeScript },
    permissions: { request },
  });
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

describe('staged menu image', () => {
  it('is handed over once, and only to the page that was opened for it', async () => {
    const id = await stagePendingImage({ url: 'https://cdn.example/a.png', tabId: 3, frameId: 0 });
    expect(await takePendingImage('another')).toBeNull();
    expect(await takePendingImage(id)).toMatchObject({ url: 'https://cdn.example/a.png', tabId: 3 });
    expect(await takePendingImage(id)).toBeNull();
  });

  it('expires', async () => {
    vi.useFakeTimers();
    const id = await stagePendingImage({ url: 'https://cdn.example/a.png' });
    vi.advanceTimersByTime(3 * 60_000);
    expect(await takePendingImage(id)).toBeNull();
  });
});

describe('loading a staged image', () => {
  const pending = { id: 'x', url: 'https://cdn.example/photos/cat%20one.png', tabId: 3, frameId: 2, createdAt: Date.now() };

  it('fetches the address directly and names the file after it', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => png()));
    const file = await loadPendingImage(pending);
    expect(file.name).toBe('cat one.png');
    expect(file.type).toBe('image/png');
    expect(executeScript).not.toHaveBeenCalled();
  });

  it('reads the image inside the tab it was shown in when the direct fetch fails', async () => {
    const fetchMock = vi.fn(async (url: string) => {
      if (url.startsWith('data:')) return png('image/jpeg');
      throw new TypeError('Failed to fetch');
    });
    vi.stubGlobal('fetch', fetchMock);
    executeScript.mockResolvedValue([{ result: { dataUrl: 'data:image/jpeg;base64,AQID' } }]);
    const file = await loadPendingImage({ ...pending, url: 'blob:https://site.example/1234' });
    expect(file.type).toBe('image/jpeg');
    expect(file.name).toBe('image.jpg');
    expect(executeScript).toHaveBeenCalledWith(expect.objectContaining({ target: { tabId: 3, frameIds: [2] } }));
  });

  it('asks for the site to be allowed when neither way works for an https image', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => { throw new TypeError('Failed to fetch'); }));
    executeScript.mockRejectedValue(new Error('Cannot access contents of the page'));
    await expect(loadPendingImage(pending)).rejects.toMatchObject({ name: 'ImageFetchError', reason: 'access' });
  });

  it('gives up plainly for an address no permission can open', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => { throw new TypeError('Failed to fetch'); }));
    executeScript.mockRejectedValue(new Error('no tab'));
    const error = await loadPendingImage({ ...pending, url: 'http://insecure.example/a.png' }).catch((reason: unknown) => reason);
    expect(error).toBeInstanceOf(ImageFetchError);
    expect(error).toMatchObject({ reason: 'failed' });
  });

  it('reports an oversized image instead of asking for access', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => { throw new TypeError('Failed to fetch'); }));
    executeScript.mockResolvedValue([{ result: { tooLarge: true } }]);
    const error = await loadPendingImage(pending).catch((reason: unknown) => reason);
    expect(error).toBeInstanceOf(ImageFileError);
    expect(error).toMatchObject({ code: 'tooLarge' });
  });
});

describe('image site access', () => {
  it('asks for the image host only, and never for http', async () => {
    request.mockResolvedValue(true);
    expect(await requestImageAccess('https://cdn.example:8443/a.png')).toBe(true);
    expect(request).toHaveBeenCalledWith({ origins: ['https://cdn.example/*'] });
    request.mockClear();
    expect(await requestImageAccess('http://cdn.example/a.png')).toBe(false);
    expect(request).not.toHaveBeenCalled();
  });
});
