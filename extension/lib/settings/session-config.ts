import type { PublicSessionConfig, Settings, SiteRule, TranslationMode, TargetLang } from '../types';
import { providerFingerprint } from './schema';
import { normalizeTargetLang } from './schema';
import { resolveSiteProfile } from '../sites';
import { effectiveForHost } from './storage';
import { sitePromptFor } from '../sites/prompts';

function newSessionId(): string {
  if (typeof crypto !== 'undefined' && 'randomUUID' in crypto) {
    return crypto.randomUUID();
  }
  return `s-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
}

/** Build the public config that content scripts are allowed to receive. */
export async function buildPublicSessionConfig(
  settings: Settings,
  host: string,
  overrides?: Partial<Pick<PublicSessionConfig, 'mode' | 'targetLang' | 'sessionId'>>,
): Promise<PublicSessionConfig> {
  const eff = effectiveForHost(settings, host);
  return {
    sessionId: overrides?.sessionId || newSessionId(),
    revision: settings.revision,
    targetLang: normalizeTargetLang(overrides?.targetLang ?? eff.targetLang),
    uiLocale: settings.uiLocale,
    mode: (overrides?.mode ?? eff.mode) as TranslationMode,
    maxConcurrent: settings.maxConcurrent,
    batchSize: settings.modelParameters.responseFormat === 'plain_text' ? 1 : settings.batchSize,
    maxUnitChars: settings.maxUnitChars,
    providerFingerprint: await providerFingerprint(settings, sitePromptFor(settings, host)),
    disabled: eff.disabled,
    siteProfile: settings.builtinSiteProfiles == null ? undefined : resolveSiteProfile(host, settings.builtinSiteProfiles) ?? null,
    siteContentRule: { host, ...settings.siteContentRules.find(rule => rule.host === host) },
  };
}

export type { SiteRule, TargetLang };
