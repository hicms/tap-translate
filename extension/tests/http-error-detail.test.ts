import { afterEach, describe, expect, it, vi } from 'vitest';
import { translateTexts } from '../lib/provider';
import { testConnection } from '../lib/provider/connection';
import { classifyHttpStatus, httpErrorDetail, isRequestTooLarge, upstreamErrorMessage } from '../lib/errors';
import { parseSettings } from '../lib/settings/schema';
import { defaultModelParameters } from '../lib/settings/model-parameters';
import type { ModelParameters } from '../lib/types';

function settings(parameters: Partial<ModelParameters> = {}) {
  const base = parseSettings({ apiBase: 'https://api.openai.com/v1', apiKey: 'sk-test', model: 'gpt' });
  return { ...base, modelParameters: { ...defaultModelParameters(), ...parameters } };
}

const tooLong = JSON.stringify({
  error: { message: "This model's maximum context length is 8192 tokens. However, you requested 9000 tokens.", code: 'context_length_exceeded' },
});

function reply(user: Record<string, string>, finish = 'stop') {
  const out = Object.fromEntries(Object.entries(user).map(([k, v]) => [k, `T:${v}`]));
  return new Response(JSON.stringify({ choices: [{ message: { content: JSON.stringify(out) }, finish_reason: finish }] }));
}

afterEach(() => vi.unstubAllGlobals());

describe('upstream error detail', () => {
  it('extracts the provider message from common error bodies', () => {
    expect(upstreamErrorMessage('{"error":{"message":"Content Exists Risk"}}')).toBe('Content Exists Risk');
    expect(upstreamErrorMessage('{"error":"bad request"}')).toBe('bad request');
    expect(upstreamErrorMessage('{"message":"invalid max_tokens"}')).toBe('invalid max_tokens');
    expect(upstreamErrorMessage('plain failure')).toBe('plain failure');
    expect(upstreamErrorMessage('<html><body>Bad</body></html>')).toBeUndefined();
    expect(upstreamErrorMessage('')).toBeUndefined();
    expect(httpErrorDetail(400)).toBe('HTTP 400');
  });

  it('keeps the reason in a rejected translation and redacts keys', async () => {
    const body = JSON.stringify({ error: { message: 'Invalid value for max_tokens, key sk-abcdefghijklmnop' } });
    vi.stubGlobal('fetch', vi.fn(async () => new Response(body, { status: 400 })));
    const error = await translateTexts(['Hello'], settings()).catch((err: unknown) => err);
    expect(error).toMatchObject({ code: 'UPSTREAM_UNAVAILABLE' });
    expect((error as Error).message).toContain('HTTP 400: Invalid value for max_tokens');
    expect((error as Error).message).not.toContain('abcdefghijklmnop');
  });

  it('shows the reason in a failed connection test', async () => {
    vi.stubGlobal('chrome', { permissions: { contains: vi.fn(async () => true) } });
    vi.stubGlobal('fetch', vi.fn(async () => new Response('{"error":{"message":"Unsupported parameter: top_k"}}', { status: 400 })));
    const result = await testConnection({ ...settings(), connectionMode: 'direct' });
    expect(result).toMatchObject({ code: 'UPSTREAM_UNAVAILABLE', detail: 'HTTP 400: Unsupported parameter: top_k' });
  });
});

describe('oversized requests', () => {
  it('recognizes context and token limit errors without calling them a missing model', () => {
    expect(isRequestTooLarge(400, tooLong)).toBe(true);
    expect(isRequestTooLarge(413)).toBe(true);
    expect(isRequestTooLarge(400, '{"error":{"message":"Content Exists Risk"}}')).toBe(false);
    expect(classifyHttpStatus(400, tooLong)).toBe('UPSTREAM_UNAVAILABLE');
    expect(classifyHttpStatus(400, '{"error":"model foo does not exist"}')).toBe('MODEL_NOT_FOUND');
  });

  it('splits a JSON batch that exceeds the context length', async () => {
    const sizes: number[] = [];
    vi.stubGlobal('fetch', vi.fn(async (_url, init: RequestInit) => {
      const user = JSON.parse(JSON.parse(String(init.body)).messages[1].content) as Record<string, string>;
      sizes.push(Object.keys(user).length);
      return Object.keys(user).length > 1 ? new Response(tooLong, { status: 400 }) : reply(user);
    }));
    expect(await translateTexts(['A', 'B', 'C'], settings())).toEqual(['T:A', 'T:B', 'T:C']);
    expect(sizes).toEqual([3, 2, 1, 1, 1]);
  });

  it('splits a JSON batch whose output was truncated', async () => {
    const sizes: number[] = [];
    vi.stubGlobal('fetch', vi.fn(async (_url, init: RequestInit) => {
      const user = JSON.parse(JSON.parse(String(init.body)).messages[1].content) as Record<string, string>;
      sizes.push(Object.keys(user).length);
      return reply(user, Object.keys(user).length > 1 ? 'length' : 'stop');
    }));
    expect(await translateTexts(['A', 'B'], settings())).toEqual(['T:A', 'T:B']);
    expect(sizes).toEqual([2, 1, 1]);
  });

  it('does not split other 400 errors or single texts', async () => {
    const mock = vi.fn(async () => new Response('{"error":{"message":"Content Exists Risk"}}', { status: 400 }));
    vi.stubGlobal('fetch', mock);
    await expect(translateTexts(['A', 'B'], settings())).rejects.toMatchObject({ code: 'UPSTREAM_UNAVAILABLE' });
    expect(mock).toHaveBeenCalledOnce();
    mock.mockClear();
    mock.mockImplementation(async () => new Response(tooLong, { status: 400 }));
    await expect(translateTexts(['A'], settings())).rejects.toMatchObject({ code: 'UPSTREAM_UNAVAILABLE' });
    expect(mock).toHaveBeenCalledOnce();
  });

  it('reports truncation when the plain-text budget retry is rejected as too large', async () => {
    const budgets: unknown[] = [];
    vi.stubGlobal('fetch', vi.fn(async (_url, init: RequestInit) => {
      budgets.push(JSON.parse(String(init.body)).max_tokens);
      return budgets.length === 1
        ? new Response(JSON.stringify({ choices: [{ message: { content: 'partial' }, finish_reason: 'length' }] }))
        : new Response('{"error":{"message":"max_tokens must be less than or equal to 8192"}}', { status: 400 });
    }));
    await expect(translateTexts(['a'.repeat(20000)], settings({ responseFormat: 'plain_text' })))
      .rejects.toMatchObject({ code: 'RESPONSE_MALFORMED', message: 'incomplete response (finish_reason=length)' });
    expect(budgets).toEqual([8192, 16384]);
  });
});
