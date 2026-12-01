import { beforeEach, describe, expect, it, vi } from 'vitest';

const registered = new Map<string, unknown>();
const scripting = {
  getRegisteredContentScripts: vi.fn(async ({ ids }: { ids: string[] }) =>
    ids.filter((id) => registered.has(id)).map((id) => registered.get(id))),
  registerContentScripts: vi.fn(async (scripts: { id: string }[]) => {
    for (const script of scripts) {
      if (registered.has(script.id)) throw new Error('Duplicate script ID');
      registered.set(script.id, script);
    }
  }),
  updateContentScripts: vi.fn(async (scripts: { id: string }[]) => {
    for (const script of scripts) registered.set(script.id, script);
  }),
  unregisterContentScripts: vi.fn(async ({ ids }: { ids: string[] }) => {
    for (const id of ids) registered.delete(id);
  }),
  executeScript: vi.fn(async () => []),
};
const tabs = { query: vi.fn(async (): Promise<{ id?: number }[]> => []) };
vi.stubGlobal('chrome', { scripting, tabs });

const {
  INPUT_TRANSLATE_FILE, INPUT_TRANSLATE_MATCHES, INPUT_TRANSLATE_SCRIPT_ID,
  activateAfterAccessGranted, injectIntoOpenTabs, syncInputTranslateScript,
} = await import('../lib/input-translate/register');

beforeEach(() => {
  registered.clear();
  for (const fn of [...Object.values(scripting), tabs.query]) fn.mockClear();
});

describe('syncInputTranslateScript', () => {
  it('registers one persistent all-frames script for https, localhost and 127.0.0.1', async () => {
    await syncInputTranslateScript(true);
    expect(scripting.registerContentScripts).toHaveBeenCalledWith([expect.objectContaining({
      id: INPUT_TRANSLATE_SCRIPT_ID,
      js: [INPUT_TRANSLATE_FILE],
      matches: ['https://*/*', 'http://localhost/*', 'http://127.0.0.1/*'],
      allFrames: true,
      persistAcrossSessions: true,
    })]);
    expect(INPUT_TRANSLATE_MATCHES).toHaveLength(3);
  });

  it('updates instead of registering twice', async () => {
    await syncInputTranslateScript(true);
    await syncInputTranslateScript(true);
    expect(scripting.registerContentScripts).toHaveBeenCalledTimes(1);
    expect(scripting.updateContentScripts).toHaveBeenCalledTimes(1);
  });

  it('serializes overlapping calls so the ID is never duplicated', async () => {
    await Promise.all([syncInputTranslateScript(true), syncInputTranslateScript(true), syncInputTranslateScript(true)]);
    expect(scripting.registerContentScripts).toHaveBeenCalledTimes(1);
    expect(registered.size).toBe(1);
  });

  it('unregisters when disabled and skips the call when nothing is registered', async () => {
    await syncInputTranslateScript(false);
    expect(scripting.unregisterContentScripts).not.toHaveBeenCalled();
    await syncInputTranslateScript(true);
    await syncInputTranslateScript(false);
    expect(scripting.unregisterContentScripts).toHaveBeenCalledWith({ ids: [INPUT_TRANSLATE_SCRIPT_ID] });
    expect(registered.size).toBe(0);
  });

  it('keeps later calls working after one fails', async () => {
    scripting.registerContentScripts.mockRejectedValueOnce(new Error('denied'));
    await expect(syncInputTranslateScript(true)).rejects.toThrow('denied');
    await syncInputTranslateScript(true);
    expect(registered.size).toBe(1);
  });
});

describe('injectIntoOpenTabs', () => {
  it('injects into every frame of matching tabs and tolerates tabs that reject', async () => {
    tabs.query.mockResolvedValueOnce([{ id: 1 }, { id: undefined }, { id: 3 }]);
    scripting.executeScript.mockRejectedValueOnce(new Error('no access'));
    await injectIntoOpenTabs();
    expect(tabs.query).toHaveBeenCalledWith({ url: INPUT_TRANSLATE_MATCHES });
    expect(scripting.executeScript).toHaveBeenCalledTimes(2);
    expect(scripting.executeScript).toHaveBeenCalledWith({
      target: { tabId: 3, allFrames: true },
      files: [INPUT_TRANSLATE_FILE],
    });
  });
});

describe('activateAfterAccessGranted', () => {
  it('registers the script, then reaches tabs that are already open', async () => {
    tabs.query.mockResolvedValueOnce([{ id: 7 }]);
    await activateAfterAccessGranted();
    expect(registered.size).toBe(1);
    expect(scripting.executeScript).toHaveBeenCalledWith({
      target: { tabId: 7, allFrames: true },
      files: [INPUT_TRANSLATE_FILE],
    });
    expect(scripting.registerContentScripts.mock.invocationCallOrder[0])
      .toBeLessThan(scripting.executeScript.mock.invocationCallOrder[0]!);
  });

  it('repairs a registration that failed earlier for lack of access', async () => {
    scripting.registerContentScripts.mockRejectedValueOnce(new Error('no access'));
    await expect(syncInputTranslateScript(true)).rejects.toThrow('no access');
    expect(registered.size).toBe(0);
    await activateAfterAccessGranted();
    expect(registered.size).toBe(1);
  });
});
