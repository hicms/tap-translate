import { describe, expect, it } from 'vitest';
import { canMatchSubdomains, siteOriginsNeedingAccess, siteRuleOrigin } from '../lib/settings/site-host';

describe('canMatchSubdomains', () => {
  it.each(['example.com', 'www.example.com', 'a.b.co.uk'])('accepts %s', (host) => {
    expect(canMatchSubdomains(host)).toBe(true);
  });

  it.each(['com', 'localhost', '127.0.0.1', '[::1]', '[::ffff:1.2.3.4]'])('rejects %s', (host) => {
    expect(canMatchSubdomains(host)).toBe(false);
  });
});

describe('siteRuleOrigin', () => {
  it('names the exact host, or the wildcard that also covers the host itself', () => {
    expect(siteRuleOrigin({ host: 'example.com' })).toBe('https://example.com/*');
    expect(siteRuleOrigin({ host: 'example.com', subdomains: true })).toBe('https://*.example.com/*');
  });

  it.each(['localhost', '127.0.0.1', '[::1]'])('uses http for the loopback host %s', (host) => {
    expect(siteRuleOrigin({ host })).toBe(`http://${host}/*`);
  });
});

describe('siteOriginsNeedingAccess', () => {
  it('asks for a new auto rule and ignores rules that never translate on their own', () => {
    expect(
      siteOriginsNeedingAccess(
        [
          { host: 'new.example', auto: true },
          { host: 'blocked.example', auto: true, disabled: true },
          { host: 'manual.example', mode: 'replace' },
        ],
        [],
      ),
    ).toEqual(['https://new.example/*']);
  });

  it('does not ask again for an auto rule whose access is unchanged', () => {
    const rules = [{ host: 'same.example', auto: true, subdomains: true }];
    expect(siteOriginsNeedingAccess(rules, rules)).toEqual([]);
  });

  it('asks for the wildcard when only subdomains is switched on', () => {
    expect(
      siteOriginsNeedingAccess(
        [{ host: 'example.com', auto: true, subdomains: true }],
        [{ host: 'example.com', auto: true }],
      ),
    ).toEqual(['https://*.example.com/*']);
  });

  it('asks once for rules that share an origin', () => {
    expect(
      siteOriginsNeedingAccess(
        [{ host: 'example.com', auto: true }, { host: 'example.com', auto: true, mode: 'replace' }],
        [],
      ),
    ).toEqual(['https://example.com/*']);
  });
});
