// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { optionsDraft, readOptions, settingsPatch } from '../entrypoints/workspace/settings/draft';
import {
  createDefaultSettings, DEFAULT_INPUT_TRANSLATE, INPUT_TRANSLATE_INTERVAL,
  normalizeInputTranslate, parseSettings, validateSettings,
} from '../lib/settings/schema';
import { getSettings, saveSettings } from '../lib/settings/storage';
import { prepareSettingsImport } from '../lib/settings/transfer';
import { mockChromeStorage } from './helpers/settings-storage';

const t = (key: string) => key;

afterEach(() => vi.unstubAllGlobals());

describe('normalizeInputTranslate', () => {
  it('defaults to disabled, English and 500 ms', () => {
    expect(DEFAULT_INPUT_TRANSLATE).toEqual({ enabled: false, lang: 'en', intervalMs: 500 });
    for (const raw of [undefined, null, 'x', [], {}]) expect(normalizeInputTranslate(raw)).toEqual(DEFAULT_INPUT_TRANSLATE);
  });

  it('keeps valid values', () => {
    expect(normalizeInputTranslate({ enabled: true, lang: 'zh-CN', intervalMs: 250 }))
      .toEqual({ enabled: true, lang: 'zh-CN', intervalMs: 250 });
  });

  it.each([
    [INPUT_TRANSLATE_INTERVAL.min - 1], [INPUT_TRANSLATE_INTERVAL.max + 1], [250.5], ['300'], [Number.NaN], [null],
  ])('falls back to the default interval for %j', (intervalMs) => {
    expect(normalizeInputTranslate({ intervalMs }).intervalMs).toBe(INPUT_TRANSLATE_INTERVAL.default);
  });

  it('accepts the interval bounds', () => {
    expect(normalizeInputTranslate({ intervalMs: INPUT_TRANSLATE_INTERVAL.min }).intervalMs).toBe(100);
    expect(normalizeInputTranslate({ intervalMs: INPUT_TRANSLATE_INTERVAL.max }).intervalMs).toBe(2000);
  });

  it('only enables on a literal true and repairs unsupported languages', () => {
    expect(normalizeInputTranslate({ enabled: 'true' }).enabled).toBe(false);
    expect(normalizeInputTranslate({ lang: 'klingon' }).lang).toBe('en');
  });
});

describe('settings integration', () => {
  it('older settings without the field read as defaults', () => {
    const { inputTranslate: _omitted, ...older } = createDefaultSettings();
    expect(parseSettings(older).inputTranslate).toEqual(DEFAULT_INPUT_TRANSLATE);
    expect(validateSettings(older).inputTranslate).toEqual(DEFAULT_INPUT_TRANSLATE);
  });

  it('syncs the setting without bumping the translation revision', async () => {
    const storage = mockChromeStorage();
    const before = await getSettings();
    const saved = await saveSettings({ inputTranslate: { enabled: true, lang: 'fr', intervalMs: 300 } });
    expect(saved.revision).toBe(before.revision);
    expect(storage.sync.get('inputTranslate')).toEqual({ enabled: true, lang: 'fr', intervalMs: 300 });
    expect(storage.local.has('inputTranslate')).toBe(false);
    expect((await getSettings()).inputTranslate).toEqual({ enabled: true, lang: 'fr', intervalMs: 300 });
  });

  it('imports it from a settings file only when present', () => {
    expect(prepareSettingsImport({ mode: 'replace' }).inputTranslate).toBeUndefined();
    expect(prepareSettingsImport({ inputTranslate: { enabled: true, lang: 'es', intervalMs: 999 } }).inputTranslate)
      .toEqual({ enabled: true, lang: 'es', intervalMs: 999 });
  });
});

describe('options draft', () => {
  it('round-trips unchanged and produces no patch', () => {
    const settings = createDefaultSettings();
    const draft = optionsDraft(settings);
    expect(draft.inputTranslate).toEqual({ enabled: false, lang: 'en', intervalMs: '500' });
    expect(settingsPatch(readOptions(draft, t), settings)).toEqual({});
  });

  it('patches only the input translation fields the user changed', () => {
    const settings = createDefaultSettings();
    const draft = optionsDraft(settings);
    draft.inputTranslate = { enabled: true, lang: 'ru', intervalMs: ' 400 ' };
    expect(settingsPatch(readOptions(draft, t), settings)).toEqual({
      inputTranslate: { enabled: true, lang: 'ru', intervalMs: 400 },
    });
  });

  it.each(['', 'abc', '99', '2001', '250.5', '-300', '1e3'])('rejects interval %j at its own field', (value) => {
    const draft = optionsDraft(createDefaultSettings());
    draft.inputTranslate.intervalMs = value;
    try {
      readOptions(draft, (key, subs) => `${key}:${subs}`);
      throw new Error('Expected invalid interval');
    } catch (error) {
      expect(error).toMatchObject({
        message: 'errInputTranslateInterval:100,2000',
        location: { field: 'inputTranslateInterval' },
      });
    }
  });

  it('reads an invalid interval without throwing when validation is off', () => {
    const draft = optionsDraft(createDefaultSettings());
    draft.inputTranslate.intervalMs = 'abc';
    expect(readOptions(draft, t, false).inputTranslate!.intervalMs).toBeNaN();
  });
});
