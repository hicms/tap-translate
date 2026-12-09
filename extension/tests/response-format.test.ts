// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { optionsDraft, readOptions, settingsPatch } from '../entrypoints/workspace/settings/draft';
import { parseFullBackup } from '../lib/settings/backup';
import { defaultModelParameters, modelParametersSchema } from '../lib/settings/model-parameters';
import { createDefaultSettings, parseSettings, providerFingerprint } from '../lib/settings/schema';
import { parseThinkingPatch } from '../lib/settings/thinking-override';
import { testConnection } from '../lib/provider/connection';
import { translateTexts } from '../lib/provider';
import type { ModelParameters, Settings } from '../lib/types';

function snapshot(settings: Settings) {
  return {
    format: 'tap-translate-backup', version: 1, createdAt: '2026-10-31T00:00:00.000Z',
    extensionVersion: '0.1.2', settings: { ...settings, builtinSiteProfiles: [] },
    cache: {}, onboarding: { completed: false }, permissions: { origins: [], permissions: [] },
  };
}

describe('per-model output format settings', () => {
  it('keeps old full snapshots and untouched drafts unchanged when the option is absent', () => {
    const legacy = createDefaultSettings();
    expect(defaultModelParameters()).not.toHaveProperty('responseFormat');
    expect(settingsPatch(readOptions(optionsDraft(legacy), key => key), legacy)).toEqual({});
    const restored = parseFullBackup(JSON.parse(JSON.stringify(snapshot(legacy))));
    expect(restored.settings.modelParameters).not.toHaveProperty('responseFormat');
    expect(restored.settings.providers[0]!.models[0]!.parameters).not.toHaveProperty('responseFormat');
  });

  it('saves a model-specific JSON option alongside its custom thinking rule and round-trips full backups', async () => {
    const before = createDefaultSettings();
    const draft = optionsDraft(before);
    const provider = draft.providers[0]!;
    const model = provider.models[0]!;
    const otherModel = { ...model, id: 'other-model', name: 'other-model', parameters: { ...model.parameters } };
    provider.models.push(otherModel);
    model.parameters.responseFormat = 'json_object';
    model.parameters.thinking = 'disabled';
    model.customThinking = true;
    model.enabledBody = '{}';
    model.disabledBody = '{"chat_template_kwargs":{"enable_thinking":false}}';
    const saved = parseSettings({ ...before, ...readOptions(draft, key => key) });
    expect(saved.modelParameters.responseFormat).toBe('json_object');
    expect(saved.modelParameters.thinkingOverride?.disabled).toEqual({ chat_template_kwargs: { enable_thinking: false } });
    expect(saved.providers[0]!.models[1]!.parameters).not.toHaveProperty('responseFormat');
    const restored = parseFullBackup(JSON.parse(JSON.stringify(snapshot(saved)))).settings;
    expect(restored.modelParameters.responseFormat).toBe('json_object');
    expect(restored.providers[0]!.models[0]!.parameters.responseFormat).toBe('json_object');
    expect(restored.providers[0]!.models[1]!.parameters).not.toHaveProperty('responseFormat');
    const automatic = { ...restored, modelParameters: { ...restored.modelParameters, responseFormat: 'auto' as const } };
    expect(await providerFingerprint(restored)).not.toBe(await providerFingerprint(automatic));
  });

  it('accepts only supported output modes and still protects response_format in thinking overrides', () => {
    expect(modelParametersSchema.safeParse({ responseFormat: 'xml' }).success).toBe(false);
    expect(modelParametersSchema.parse({ responseFormat: 'auto' }).responseFormat).toBe('auto');
    expect(() => parseThinkingPatch('{"response_format":{"type":"json_object"}}')).toThrow();
    expect(parseThinkingPatch('{"chat_template_kwargs":{"enable_thinking":false}}'))
      .toEqual({ chat_template_kwargs: { enable_thinking: false } });
  });
});

describe('output format at connection and translation request boundaries', () => {
  afterEach(() => vi.unstubAllGlobals());

  it.each([undefined, 'auto', 'json_object'] as const)('uses %s consistently with thinking disabled', async responseFormat => {
    const requests: Record<string, unknown>[] = [];
    vi.stubGlobal('chrome', { permissions: { contains: vi.fn(async () => true) } });
    vi.stubGlobal('fetch', vi.fn(async (_url, init: RequestInit) => {
      requests.push(JSON.parse(String(init.body)));
      return new Response(JSON.stringify({ choices: [{ message: { content: '{"0":"隐私政策"}' } }] }));
    }));
    const modelParameters: ModelParameters = {
      ...defaultModelParameters(),
      ...(responseFormat ? { responseFormat } : {}),
      thinking: 'disabled',
      thinkingOverride: { enabled: {}, disabled: { chat_template_kwargs: { enable_thinking: false } } },
    };
    const settings = parseSettings({
      apiBase: 'https://example.com/v1', apiKey: 'test-only', model: 'custom-model', modelParameters,
    });
    expect((await testConnection(settings)).ok).toBe(true);
    expect(await translateTexts(['Privacy Policy'], settings)).toEqual(['隐私政策']);
    expect(requests).toHaveLength(2);
    for (const body of requests) {
      expect(body.chat_template_kwargs).toEqual({ enable_thinking: false });
      if (responseFormat === 'json_object') expect(body.response_format).toEqual({ type: 'json_object' });
      else expect(body).not.toHaveProperty('response_format');
    }
    expect(requests[0]!.max_tokens).toBe(64);
    expect(requests[1]!.max_tokens).toBe(1024);
  });
});
