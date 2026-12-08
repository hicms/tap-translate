import { describe, expect, it, vi } from 'vitest';
import { defaultModelParameters } from '../lib/settings/model-parameters';
import { createDefaultSettings } from '../lib/settings/schema';
import type { ProviderConfig } from '../lib/types';
import { defaultEngineKey, engineKey, engineLabel, listEngines } from '../lib/workspace/engine';
import { hasApiHostPermissions, requestApiHostPermissions } from '../lib/workspace/permission';
import { speechChunks } from '../lib/workspace/speech';
import { defaultTextPrefs, loadTextPrefs, saveTextPrefs, workspaceTarget } from '../lib/workspace/text-prefs';

function provider(id: string, models: string[], apiKey = 'key'): ProviderConfig {
  return {
    id, name: `Provider ${id}`, connectionMode: 'direct', apiBase: `https://${id}.example.com/v1`, apiKey,
    persistApiKey: false, customHeaders: {}, activeModelId: models[0]!,
    models: models.map((model) => ({
      id: model, name: model, parameters: defaultModelParameters(), maxConcurrent: 2, batchSize: 4, maxUnitChars: 4000,
    })),
  };
}

const storageOf = (value: string | null) => ({ getItem: () => value });

describe('workspace text preferences', () => {
  it('maps the settings target language onto workspace language codes', () => {
    expect(workspaceTarget('zh-CN')).toBe('zh');
    expect(workspaceTarget('fr')).toBe('fr');
    expect(workspaceTarget('unknown')).toBe('en');
    expect(defaultTextPrefs('zh-CN')).toMatchObject({ from: 'auto', to: 'zh', mode: 'standard', isCompare: false });
  });

  it('falls back to the defaults for missing or unreadable storage', () => {
    expect(loadTextPrefs('en', storageOf(null))).toEqual(defaultTextPrefs('en'));
    expect(loadTextPrefs('en', storageOf('{not json'))).toEqual(defaultTextPrefs('en'));
    expect(loadTextPrefs('en', storageOf('[1]'))).toEqual(defaultTextPrefs('en'));
  });

  it('keeps valid saved values and drops invalid ones', () => {
    const saved = JSON.stringify({
      from: 'ja', to: 'nope', engine: 'a', isCompare: true, compare: ['a', 7, 'b', 'c', 'd', 'e'], mode: 'fluent', styleId: 's', glossaryId: 5,
    });
    expect(loadTextPrefs('en', storageOf(saved))).toEqual({
      from: 'ja', to: 'en', engine: 'a', isCompare: true, compare: ['a', 'b', 'c', 'd'], mode: 'fluent', styleId: 's', glossaryId: '',
    });
    expect(loadTextPrefs('en', storageOf(JSON.stringify({ mode: 'weird', from: 'xx' })))).toMatchObject({ mode: 'standard', from: 'auto' });
  });

  it('round-trips through storage and tolerates a blocked storage', () => {
    let stored = '';
    const prefs = { ...defaultTextPrefs('en'), to: 'de', mode: 'literal' as const };
    saveTextPrefs(prefs, { setItem: (_key, value) => { stored = value; } });
    expect(loadTextPrefs('en', storageOf(stored))).toEqual(prefs);
    expect(() => saveTextPrefs(prefs, { setItem: () => { throw new Error('quota'); } })).not.toThrow();
  });
});

describe('workspace engines', () => {
  const settings = () => ({
    ...createDefaultSettings(),
    providers: [provider('a', ['a1', 'a2']), provider('b', ['b1'], ''), provider('c', ['c1'])],
    activeProviderId: 'c',
  });

  it('lists the models of every usable provider and skips providers without a key', () => {
    const engines = listEngines(settings());
    expect(engines.map((item) => item.modelId)).toEqual(['a1', 'a2', 'c1']);
    expect(new Set(engines.map(engineKey)).size).toBe(3);
  });

  it('defaults to the active provider model, then to the first engine', () => {
    const current = settings();
    const engines = listEngines(current);
    expect(defaultEngineKey(current, engines)).toBe(engineKey({ providerId: 'c', modelId: 'c1' }));
    expect(defaultEngineKey({ ...current, activeProviderId: 'b' }, engines)).toBe(engineKey({ providerId: 'a', modelId: 'a1' }));
    expect(defaultEngineKey(current, [])).toBe(engineKey({ providerId: '', modelId: '' }));
  });

  it('adds the provider to a label only when there are several providers', () => {
    const [choice] = listEngines(settings());
    expect(engineLabel(choice!, 1)).toBe('a1');
    expect(engineLabel(choice!, 2)).toBe('a1 · Provider a');
  });
});

describe('API host permissions', () => {
  function fakePermissions(granted: boolean) {
    const permissions = { contains: vi.fn(async () => false), request: vi.fn(async () => granted) };
    vi.stubGlobal('chrome', { permissions });
    return permissions;
  }

  it('asks once for every distinct origin and never prompts when only checking', async () => {
    const permissions = fakePermissions(true);
    const bases = ['https://a.example.com/v1', 'https://a.example.com/other', 'https://b.example.com'];
    expect(await hasApiHostPermissions(bases)).toBe(false);
    expect(permissions.request).not.toHaveBeenCalled();
    expect(await requestApiHostPermissions(bases)).toBe(true);
    expect(permissions.request).toHaveBeenCalledTimes(1);
    expect(permissions.request).toHaveBeenCalledWith({ origins: ['https://a.example.com/*', 'https://b.example.com/*'] });
  });

  it('reports a denied prompt and refuses insecure hosts', async () => {
    fakePermissions(false);
    expect(await requestApiHostPermissions(['https://a.example.com'])).toBe(false);
    expect(await requestApiHostPermissions(['http://a.example.com'])).toBe(false);
  });
});

describe('speech chunks', () => {
  it('splits at sentence ends and keeps every piece within the limit', () => {
    expect(speechChunks('One. Two! Three?', 10)).toEqual(['One. Two!', ' Three?']);
    const long = 'x'.repeat(400);
    const pieces = speechChunks(long);
    expect(pieces.every((piece) => piece.length <= 180)).toBe(true);
    expect(pieces.join('')).toBe(long);
  });

  it('drops blank pieces', () => {
    expect(speechChunks('   ')).toEqual([]);
  });
});
