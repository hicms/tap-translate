import { afterEach, describe, expect, it, vi } from 'vitest';
import { createDefaultSettings } from '../lib/settings/schema';
import { effectiveForHost, findSiteRule, getSettings, saveSettings, upsertSiteRule } from '../lib/settings/storage';
import { prepareSettingsImport } from '../lib/settings/transfer';
import type { SiteRule } from '../lib/types';
import { mockChromeStorage } from './helpers/settings-storage';

const withRules = (siteRules: SiteRule[]) => ({ ...createDefaultSettings(), siteRules });

describe('site rules that include subdomains', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it('matches the exact host first, then the nearest parent that includes subdomains', () => {
    const settings = withRules([
      { host: 'example.com', auto: true, subdomains: true },
      { host: 'blog.example.com', mode: 'replace', subdomains: true },
      { host: 'shop.example.com', disabled: true },
      { host: 'plain.test', auto: true },
    ]);
    const host = (name: string) => findSiteRule(settings, name)?.host;
    expect(host('example.com')).toBe('example.com');
    expect(host('www.example.com')).toBe('example.com');
    expect(host('a.blog.example.com')).toBe('blog.example.com');
    expect(host('shop.example.com')).toBe('shop.example.com');
    expect(host('x.shop.example.com')).toBe('example.com');
  });

  it('never matches across a label boundary or through a rule without subdomains', () => {
    const settings = withRules([
      { host: 'example.com', auto: true, subdomains: true },
      { host: 'plain.test', auto: true },
    ]);
    expect(findSiteRule(settings, 'evilexample.com')).toBeUndefined();
    expect(findSiteRule(settings, 'example.com.evil.test')).toBeUndefined();
    expect(findSiteRule(settings, 'www.plain.test')).toBeUndefined();
  });

  it('applies the whole parent rule to a subdomain', () => {
    const settings = withRules([
      { host: 'example.com', auto: true, mode: 'replace', targetLang: 'fr', subdomains: true },
      { host: 'blocked.test', disabled: true, subdomains: true },
    ]);
    expect(effectiveForHost(settings, 'www.example.com')).toEqual({
      disabled: false,
      auto: true,
      mode: 'replace',
      targetLang: 'fr',
    });
    expect(effectiveForHost(settings, 'a.blocked.test').disabled).toBe(true);
  });

  it('keeps stored subdomains only where it can apply and never stores false', async () => {
    mockChromeStorage();
    await saveSettings({
      siteRules: [
        { host: 'example.com', auto: true, subdomains: true },
        { host: 'localhost', auto: true, subdomains: true },
        { host: 'plain.test', auto: true, subdomains: false },
      ],
    });
    expect((await getSettings()).siteRules).toEqual([
      { host: 'example.com', auto: true, subdomains: true },
      { host: 'localhost', auto: true },
      { host: 'plain.test', auto: true },
    ]);
  });

  it('does not keep a rule that holds nothing but subdomains', async () => {
    mockChromeStorage();
    await upsertSiteRule('example.com', { subdomains: true });
    expect((await getSettings()).siteRules).toEqual([]);
  });

  it('drops the subdomains flag together with the rest of a rule that no longer translates anything', async () => {
    mockChromeStorage();
    await upsertSiteRule('example.com', { auto: true, subdomains: true });
    await upsertSiteRule('example.com', { auto: false });
    expect((await getSettings()).siteRules).toEqual([]);
    await upsertSiteRule('example.com', { auto: true });
    expect((await getSettings()).siteRules).toEqual([{ host: 'example.com', auto: true }]);
  });

  it('imports subdomains under the same host rule as storage', () => {
    expect(
      prepareSettingsImport({
        siteRules: [
          { host: 'example.com', auto: true, subdomains: true },
          { host: 'localhost', auto: true, subdomains: true },
          { host: 'plain.test', subdomains: false },
        ],
      }).siteRules,
    ).toEqual([
      { host: 'example.com', auto: true, subdomains: true },
      { host: 'localhost', auto: true },
      { host: 'plain.test' },
    ]);
  });
});
