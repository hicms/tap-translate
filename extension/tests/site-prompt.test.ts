import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { translateTexts } from '../lib/provider';
import { buildPlainTextPrompt, buildSystemPrompt } from '../lib/provider/prompt';
import { builtinSitePrompts, resolveSitePrompt, sitePromptFor } from '../lib/sites/prompts';
import { siteProfiles } from '../lib/sites';
import { normalizeSiteContentRules, SITE_CONTENT_LIMITS, SiteContentValidationError } from '../lib/sites/validation';
import { createDefaultSettings, providerFingerprint } from '../lib/settings/schema';
import { buildPublicSessionConfig } from '../lib/settings/session-config';
import { optionsDraft, readOptions, readSitePrompt } from '../entrypoints/workspace/settings/draft';
import type { Settings } from '../lib/types';

const t = (key: string) => key;
const withRules = (siteContentRules: Settings['siteContentRules']): Settings => ({ ...createDefaultSettings(), siteContentRules });

describe('built-in site prompts', () => {
  it('cover every built-in profile', () => {
    for (const profile of siteProfiles) expect(builtinSitePrompts[profile.id], profile.id).toBeTruthy();
  });

  it('resolve per exact host: user text replaces, empty clears, missing inherits', () => {
    expect(sitePromptFor(withRules([]), 'github.com')).toBe(builtinSitePrompts.github);
    expect(sitePromptFor(withRules([]), 'GitHub.com')).toBe(builtinSitePrompts.github);
    expect(sitePromptFor(withRules([]), 'example.com')).toBe('');
    expect(sitePromptFor(withRules([{ host: 'github.com', prompt: 'mine' }]), 'github.com')).toBe('mine');
    expect(sitePromptFor(withRules([{ host: 'github.com', prompt: '' }]), 'github.com')).toBe('');
    expect(sitePromptFor(withRules([{ host: 'github.com', content: ['main'] }]), 'github.com')).toBe(builtinSitePrompts.github);
    expect(sitePromptFor(withRules([{ host: 'example.com', prompt: 'custom site' }]), 'example.com')).toBe('custom site');
    expect(sitePromptFor(withRules([{ host: 'github.com', prompt: 'mine' }]), 'gist.github.com')).toBe('');
  });

  it('use the saved profile snapshot only to decide which site this is', () => {
    const settings = { ...withRules([]), builtinSiteProfiles: [] };
    expect(sitePromptFor(settings, 'github.com')).toBe('');
    expect(resolveSitePrompt('x.com')).toBe(builtinSitePrompts.x);
  });
});

describe('prompt builders', () => {
  it('leave the prompt untouched without site guidance', () => {
    expect(buildSystemPrompt('zh-CN', '')).toBe(buildSystemPrompt('zh-CN'));
    expect(buildPlainTextPrompt('zh-CN', 'extra', '  ')).toBe(buildPlainTextPrompt('zh-CN', 'extra'));
  });

  it('add guidance before examples and user instructions, and keep the output protocol last', () => {
    const json = buildSystemPrompt('zh-CN', 'Keep #123.');
    expect(json).toContain('Keep #123.');
    expect(json.indexOf('Keep #123.')).toBeLessThan(json.indexOf('Example input'));
    const plain = buildPlainTextPrompt('zh-CN', 'USER RULE', 'Keep #123.');
    expect(plain.indexOf('Keep #123.')).toBeLessThan(plain.indexOf('USER RULE'));
    expect(plain.trimEnd().split('\n').at(-1)).toMatch(/^Output protocol:/);
  });
});

describe('request context', () => {
  beforeEach(() => { vi.stubGlobal('fetch', vi.fn()); });
  afterEach(() => { vi.unstubAllGlobals(); });

  it('puts the site guidance in the system message, including after a bisected retry', async () => {
    const fetchMock = vi.mocked(fetch);
    const reply = (content: string) => new Response(JSON.stringify({ choices: [{ message: { content }, finish_reason: 'stop' }] }), { status: 200 });
    fetchMock.mockResolvedValueOnce(reply('not json')).mockResolvedValueOnce(reply('{"0":"一"}')).mockResolvedValueOnce(reply('{"0":"二"}'));
    const settings = { ...createDefaultSettings(), apiBase: 'https://api.openai.com/v1', apiKey: 'sk-test', model: 'm' };
    await expect(translateTexts(['one', 'two'], settings, undefined, 0, false, { sitePrompt: 'SITE HINT' })).resolves.toEqual(['一', '二']);
    expect(fetchMock).toHaveBeenCalledTimes(3);
    for (const [, init] of fetchMock.mock.calls) {
      const system = JSON.parse(String(init?.body)).messages[0].content as string;
      expect(system).toContain('SITE HINT');
    }
  });
});

describe('storage shape', () => {
  it('keeps a prompt-only rule, trims it, and rejects other types and oversize text', () => {
    expect(normalizeSiteContentRules([{ host: 'example.com', prompt: '  hi\r\nthere  ' }], null))
      .toEqual([{ host: 'example.com', prompt: 'hi\nthere' }]);
    expect(normalizeSiteContentRules([{ host: 'example.com', prompt: '' }], null)).toEqual([{ host: 'example.com', prompt: '' }]);
    expect(() => normalizeSiteContentRules([{ host: 'example.com', prompt: 3 }], null)).toThrow(SiteContentValidationError);
    expect(() => normalizeSiteContentRules([{ host: 'example.com', prompt: 'x'.repeat(SITE_CONTENT_LIMITS.prompt + 1) }], null))
      .toThrow(SiteContentValidationError);
  });
});

describe('cache identity', () => {
  it('differs per guidance and is unchanged when there is none', async () => {
    const settings = createDefaultSettings();
    const plain = await providerFingerprint(settings);
    expect(await providerFingerprint(settings, '')).toBe(plain);
    const a = await providerFingerprint(settings, 'A');
    expect(a).not.toBe(plain);
    expect(await providerFingerprint(settings, 'B')).not.toBe(a);
  });

  it('is derived per host in the session config', async () => {
    const settings = withRules([{ host: 'example.com', prompt: 'custom' }]);
    const fingerprint = async (host: string) => (await buildPublicSessionConfig(settings, host)).providerFingerprint;
    const [x, github, unknown, custom] = await Promise.all(['x.com', 'github.com', 'other.org', 'example.com'].map(fingerprint));
    expect(x).not.toBe(github);
    expect(custom).not.toBe(unknown);
    expect(unknown).toBe(await providerFingerprint(settings));
  });
});

describe('options draft', () => {
  it('round-trips inherit, custom and empty-custom prompts', () => {
    const settings = withRules([{ host: 'github.com', prompt: 'mine' }, { host: 'x.com', prompt: '' }]);
    const draft = optionsDraft(settings);
    const site = (host: string) => draft.sites.find(item => item.host === host)!;
    expect(site('github.com').prompt).toBe('mine');
    expect(site('x.com').prompt).toBe('');
    expect(site('reddit.com').prompt).toBeUndefined();
    const saved = readOptions(draft, t as never, false).siteContentRules!;
    expect(saved).toEqual([{ host: 'github.com', prompt: 'mine' }, { host: 'x.com', prompt: '' }]);
  });

  it('drops the rule when a prompt is reset to inherit', () => {
    const draft = optionsDraft(withRules([{ host: 'github.com', prompt: 'mine' }]));
    draft.sites.find(item => item.host === 'github.com')!.prompt = undefined;
    expect(readOptions(draft, t as never, false).siteContentRules).toEqual([]);
  });

  it('reports an oversize prompt against the prompt field', () => {
    const site = { ...optionsDraft(withRules([])).sites[0]!, prompt: 'x'.repeat(SITE_CONTENT_LIMITS.prompt + 1) };
    expect(() => readSitePrompt(site, t as never)).toThrowError(expect.objectContaining({ location: { siteId: site.id, field: 'prompt' } }));
  });
});
