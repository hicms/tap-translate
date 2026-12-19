import type { SiteRule } from '../types';

export type SettingsValidationCode =
  | 'API_BASE_REQUIRED'
  | 'API_BASE_INVALID'
  | 'API_BASE_INSECURE'
  | 'SITE_HOST_REQUIRED'
  | 'SITE_HOST_INVALID'
  | 'SITE_HOST_DUPLICATE';

export class SettingsValidationError extends Error {
  constructor(readonly code: SettingsValidationCode) {
    super(code);
    this.name = 'SettingsValidationError';
  }
}

export function validationCodeOf(error: unknown): SettingsValidationCode | null {
  return error instanceof SettingsValidationError ? error.code : null;
}

/**
 * A site rule is named by one exact hostname; covering its subdomains is the separate
 * `subdomains` flag. URLs are accepted for convenience, but paths, ports and wildcards
 * are deliberately rejected rather than silently creating a rule that can never match.
 */
export function normalizeSiteHost(raw: unknown): string {
  const value = String(raw ?? '').trim();
  if (!value) throw new SettingsValidationError('SITE_HOST_REQUIRED');
  if (value.includes('*')) throw new SettingsValidationError('SITE_HOST_INVALID');
  let url: URL;
  try {
    url = new URL(/^[a-z][a-z\d+.-]*:\/\//i.test(value) ? value : `https://${value}`);
  } catch {
    throw new SettingsValidationError('SITE_HOST_INVALID');
  }
  if (
    !url.hostname
    || url.port
    || url.username
    || url.password
    || url.search
    || url.hash
    || (url.pathname && url.pathname !== '/')
  ) {
    throw new SettingsValidationError('SITE_HOST_INVALID');
  }
  return url.hostname.toLowerCase().replace(/\.$/, '');
}

const LOOPBACK_HOSTS = ['localhost', '127.0.0.1', '[::1]', '::1'];

/** Subdomains only exist below a name with at least two labels; IP addresses have none. */
export function canMatchSubdomains(host: string): boolean {
  return host.includes('.') && !host.startsWith('[') && !/^\d+(\.\d+){3}$/.test(host);
}

/** The host permission a rule needs. The wildcard form also covers the bare host. */
export function siteRuleOrigin(rule: Pick<SiteRule, 'host' | 'subdomains'>): string {
  const scheme = LOOPBACK_HOSTS.includes(rule.host) ? 'http' : 'https';
  return `${scheme}://${rule.subdomains ? '*.' : ''}${rule.host}/*`;
}

const translatesOnItsOwn = (rule: SiteRule) => rule.auto === true && !rule.disabled;

/** Origins that an auto rule needs and that no auto rule of the baseline already asked for. */
export function siteOriginsNeedingAccess(rules: SiteRule[], baseline: SiteRule[]): string[] {
  const asked = new Set(baseline.filter(translatesOnItsOwn).map(siteRuleOrigin));
  return [
    ...new Set(rules.filter(translatesOnItsOwn).map(siteRuleOrigin).filter((origin) => !asked.has(origin))),
  ];
}
