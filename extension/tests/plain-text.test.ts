// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { translateTexts } from '../lib/provider';
import { testConnection } from '../lib/provider/connection';
import { defaultModelParameters } from '../lib/settings/model-parameters';
import { parseSettings, providerFingerprint } from '../lib/settings/schema';
import { buildPublicSessionConfig } from '../lib/settings/session-config';
import { optionsDraft, readOptions } from '../entrypoints/workspace/settings/draft';
import { parseFullBackup } from '../lib/settings/backup';
import type { ModelParameters } from '../lib/types';

function settings(parameters: Partial<ModelParameters> = {}) {
  const base = parseSettings({ apiBase: 'https://example.com/v1', apiKey: 'test-only', model: 'custom' });
  return { ...base, modelParameters: {
    ...defaultModelParameters(), responseFormat: 'plain_text' as const,
    thinking: 'disabled' as const,
    thinkingOverride: { enabled: {}, disabled: { chat_template_kwargs: { enable_thinking: false } } },
    ...parameters,
  } };
}

function completion(content: unknown, finish_reason: unknown = 'stop', reasoning_content?: string) {
  return new Response(JSON.stringify({ choices: [{ message: { content, reasoning_content }, finish_reason }] }));
}

afterEach(() => vi.unstubAllGlobals());

describe('single-text translation protocol', () => {
  it('sends raw source and preserves numbers, quotes, slashes, entities, placeholders and line breaks', async () => {
    const source = '40 minutes ago\nClick "Save" at C:\\temp &amp; {name}';
    const translated = '40 分钟前\n点击 "保存"：C:\\temp &amp; {name}';
    const mock = vi.fn(async () => completion(translated));
    vi.stubGlobal('fetch', mock);
    await expect(translateTexts([source], settings({ systemPrompt: 'Use formal language.' }))).resolves.toEqual([translated]);
    const body = JSON.parse(String((mock.mock.calls[0] as unknown as [unknown, RequestInit])[1].body));
    expect(body.messages[1].content).toBe(source);
    expect(body.messages[0].content).toContain('Use formal language.');
    expect(body.messages[0].content).toContain('Return only the translated text');
    expect(body.messages[0].content).not.toContain("user's JSON object");
    expect(body).not.toHaveProperty('response_format');
    expect(body.chat_template_kwargs).toEqual({ enable_thinking: false });
  });

  it('processes multiple slots serially and keeps their order', async () => {
    const sources: string[] = [];
    let active = 0, peak = 0;
    vi.stubGlobal('fetch', vi.fn(async (_url, init: RequestInit) => {
      const text = JSON.parse(String(init.body)).messages[1].content;
      sources.push(text);
      peak = Math.max(peak, ++active);
      await new Promise(resolve => setTimeout(resolve, 5));
      active--;
      return completion(`译:${text}`);
    }));
    expect(await translateTexts(['A', 'B', 'C'], settings())).toEqual(['译:A', '译:B', '译:C']);
    expect(sources).toEqual(['A', 'B', 'C']);
    expect(peak).toBe(1);
  });

  it('keeps concurrent requests associated with their source despite reverse completion', async () => {
    const pending = new Map<string, (response: Response) => void>();
    vi.stubGlobal('fetch', vi.fn((_url, init: RequestInit) => new Promise<Response>(resolve => {
      pending.set(JSON.parse(String(init.body)).messages[1].content, resolve);
    })));
    const a = translateTexts(['A'], settings());
    const b = translateTexts(['B'], settings());
    await vi.waitFor(() => expect(pending.size).toBe(2));
    pending.get('B')!(completion('乙'));
    pending.get('A')!(completion('甲'));
    expect(await Promise.all([a, b])).toEqual([['甲'], ['乙']]);
  });

  it.each([
    ['', 'stop'], [null, 'stop'], ['partial', 'content_filter'], ['partial', null],
    ['partial', 'tool_calls'],
  ])('rejects unusable output (%s, %s), even if reasoning contains JSON', async (content, finish) => {
    vi.stubGlobal('fetch', vi.fn(async () => completion(content, finish, '{"0":"fake"}')));
    await expect(translateTexts(['Hello'], settings())).rejects.toMatchObject({ code: 'RESPONSE_MALFORMED' });
  });

  it('rejects a missing finish_reason only in the new strict plain-text mode', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => new Response(JSON.stringify({ choices: [{ message: { content: '{"0":"你好"}' } }] }))));
    await expect(translateTexts(['Hello'], settings())).rejects.toMatchObject({ code: 'RESPONSE_MALFORMED' });
    await expect(translateTexts(['Hello'], settings({ responseFormat: 'auto' }))).resolves.toEqual(['你好']);
  });

  it.each(['max_tokens', 'max_completion_tokens'] as const)('grows the actual thinking floor using %s', async tokenLimitField => {
    const budgets: unknown[] = [];
    vi.stubGlobal('fetch', vi.fn(async (_url, init: RequestInit) => {
      const body = JSON.parse(String(init.body));
      budgets.push(body[tokenLimitField]);
      expect(body).not.toHaveProperty(tokenLimitField === 'max_tokens' ? 'max_completion_tokens' : 'max_tokens');
      return completion('译文', budgets.length === 1 ? 'length' : 'stop');
    }));
    await translateTexts(['Hello'], settings({ thinking: 'enabled', tokenLimitField }));
    expect(budgets).toEqual([4096, 8192]);
  });

  it('caps automatic recovery at 16384 tokens', async () => {
    const budgets: unknown[] = [];
    vi.stubGlobal('fetch', vi.fn(async (_url, init: RequestInit) => {
      budgets.push(JSON.parse(String(init.body)).max_tokens);
      return completion('partial', 'length');
    }));
    await expect(translateTexts(['a'.repeat(20000)], settings())).rejects.toMatchObject({ code: 'RESPONSE_MALFORMED' });
    expect(budgets).toEqual([8192, 16384]);
  });

  it('does not start a budget retry after cancellation', async () => {
    const controller = new AbortController();
    const mock = vi.fn(async () => { controller.abort(); return completion('partial', 'length'); });
    vi.stubGlobal('fetch', mock);
    await expect(translateTexts(['Hello'], settings(), controller.signal)).rejects.toMatchObject({ name: 'AbortError' });
    expect(mock).toHaveBeenCalledOnce();
  });

  it('preserves retryable timeout/network failures without starting more slots', async () => {
    const mock = vi.fn(async () => { throw new DOMException('upstream aborted', 'AbortError'); });
    vi.stubGlobal('fetch', mock);
    await expect(translateTexts(['A', 'B'], settings())).rejects.toMatchObject({ code: 'NETWORK_ERROR', retryable: true });
    expect(mock).toHaveBeenCalledOnce();
  });

  it('grows an automatic token budget once after length and discards the partial output', async () => {
    const bodies: Record<string, unknown>[] = [];
    vi.stubGlobal('fetch', vi.fn(async (_url, init: RequestInit) => {
      bodies.push(JSON.parse(String(init.body)));
      return completion(bodies.length === 1 ? 'partial' : '完整译文', bodies.length === 1 ? 'length' : 'stop');
    }));
    expect(await translateTexts(['Hello'], settings())).toEqual(['完整译文']);
    expect(bodies.map(body => body.max_tokens)).toEqual([1024, 2048]);
  });

  it('makes only one upstream request when the page requests a single attempt', async () => {
    const mock = vi.fn(async () => completion('partial', 'length'));
    vi.stubGlobal('fetch', mock);
    await expect(translateTexts(['Please log in.'], settings(), undefined, 0, true))
      .rejects.toMatchObject({ code: 'RESPONSE_MALFORMED' });
    expect(mock).toHaveBeenCalledOnce();
  });

  it('bounds length recovery and never exceeds an explicit user limit', async () => {
    const mock = vi.fn(async () => completion('partial', 'length'));
    vi.stubGlobal('fetch', mock);
    await expect(translateTexts(['Hello'], settings())).rejects.toMatchObject({ code: 'RESPONSE_MALFORMED' });
    expect(mock).toHaveBeenCalledTimes(2);
    mock.mockClear();
    await expect(translateTexts(['Hello'], settings({ maxTokens: 64 }))).rejects.toMatchObject({ code: 'RESPONSE_MALFORMED' });
    expect(mock).toHaveBeenCalledOnce();
  });

  it('does not launch the next slot after cancellation', async () => {
    const controller = new AbortController();
    const mock = vi.fn(async () => { controller.abort(); return completion('译文'); });
    vi.stubGlobal('fetch', mock);
    await expect(translateTexts(['A', 'B'], settings(), controller.signal)).rejects.toMatchObject({ name: 'AbortError' });
    expect(mock).toHaveBeenCalledOnce();
  });

  it('tests the connection in plain text and rejects a truncated probe', async () => {
    vi.stubGlobal('chrome', { permissions: { contains: vi.fn(async () => true) } });
    const bodies: Record<string, unknown>[] = [];
    vi.stubGlobal('fetch', vi.fn(async (_url, init: RequestInit) => {
      bodies.push(JSON.parse(String(init.body)));
      return completion('pong', bodies.length === 1 ? 'stop' : 'length');
    }));
    expect((await testConnection(settings())).ok).toBe(true);
    expect((await testConnection(settings())).code).toBe('RESPONSE_MALFORMED');
    expect(bodies[0]).not.toHaveProperty('response_format');
    expect((bodies[0]!.messages as { content: string }[])[1]!.content).toBe('ping');
  });
});

describe('plain-text settings compatibility', () => {
  it('round-trips drafts/backups, isolates caches, and projects one-item batches without changing saved scheduling', async () => {
    const base = parseSettings({ apiBase: 'https://example.com/v1', batchSize: 8, maxConcurrent: 4 });
    const draft = optionsDraft(base);
    draft.providers[0]!.models[0]!.parameters.responseFormat = 'plain_text';
    const saved = parseSettings({ ...base, ...readOptions(draft, key => key) });
    expect(saved.modelParameters.responseFormat).toBe('plain_text');
    expect(saved.batchSize).toBe(8);
    const restored = parseFullBackup(JSON.parse(JSON.stringify({
      format: 'tap-translate-backup', version: 1, createdAt: '2026-10-31T00:00:00.000Z',
      extensionVersion: '0.1.2', settings: { ...saved, builtinSiteProfiles: [] }, cache: {},
      onboarding: { completed: false }, permissions: { origins: [], permissions: [] },
    }))).settings;
    expect(restored.modelParameters.responseFormat).toBe('plain_text');
    expect(await providerFingerprint(restored)).not.toBe(await providerFingerprint(base));
    expect(await buildPublicSessionConfig(restored, 'example.com')).toMatchObject({ batchSize: 1, maxConcurrent: 4 });
  });
});

describe('malformed JSON never becomes a successful translation', () => {
  it.each([
    '{"0":"隐私政策', '{"0":null}', '{"0":""}',
    'Result: ["Privacy Policy', 'Result: [null]', 'Result: {"wrong":"Privacy Policy"}',
  ])('rejects %s', async content => {
    vi.stubGlobal('fetch', vi.fn(async () => completion(content)));
    await expect(translateTexts(['Privacy Policy'], settings({ responseFormat: 'json_object' })))
      .rejects.toMatchObject({ code: 'RESPONSE_MALFORMED' });
  });

  it('does not duplicate unparsed content at the split limit', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => completion('not JSON')));
    await expect(translateTexts(['A', 'B'], settings({ responseFormat: 'json_object' }), undefined, 4))
      .rejects.toMatchObject({ code: 'RESPONSE_MALFORMED' });
  });
});
