// @vitest-environment jsdom
import { describe, expect, it } from 'vitest';
import { createDefaultSettings } from '../lib/settings/schema';
import type { SiteRule } from '../lib/types';
import {
  newSite,
  optionsDraft,
  readOptions,
  resetAutoTranslate,
  settingsPatch,
} from '../entrypoints/workspace/settings/draft';

const t = (key: string) => key;
function draftOf(siteRules: SiteRule[]) {
  const settings = createDefaultSettings();
  settings.siteRules = siteRules;
  return { settings, draft: optionsDraft(settings) };
}

describe('auto-translate drafts', () => {
  it('reads subdomains from a saved rule and writes the rule back unchanged', () => {
    const rule = { host: 'example.com', auto: true, subdomains: true };
    const { draft } = draftOf([rule]);
    expect(draft.sites.find((site) => site.host === 'example.com')).toMatchObject({
      policy: 'auto',
      subdomains: true,
    });
    expect(readOptions(draft, t).siteRules).toEqual([rule]);
  });

  it('writes subdomains only beside another setting and only for hosts that can have it', () => {
    const { draft } = draftOf([]);
    draft.sites.push(
      { ...newSite('inert.example'), subdomains: true },
      { ...newSite('local.test'), policy: 'auto', subdomains: true },
      { ...newSite('localhost'), policy: 'auto', subdomains: true },
      { ...newSite('mode.example'), mode: 'replace', subdomains: true },
    );
    expect(readOptions(draft, t).siteRules).toEqual([
      { host: 'local.test', auto: true, subdomains: true },
      { host: 'localhost', auto: true },
      { host: 'mode.example', mode: 'replace', subdomains: true },
    ]);
  });

  it('does not patch anything for an untouched rule that includes subdomains', () => {
    const { settings, draft } = draftOf([{ host: 'example.com', auto: true, subdomains: true }]);
    expect(settingsPatch(readOptions(draft, t), settings)).toEqual({});
  });

  it('resets the auto-translate settings of the chosen sites and drops sites that hold nothing else', () => {
    const { draft } = draftOf([]);
    const builtin = draft.sites.find((site) => site.builtin)!;
    const custom = (host: string, extra: Partial<ReturnType<typeof newSite>> = {}) => ({
      ...newSite(host),
      policy: 'auto' as const,
      mode: 'replace' as const,
      targetLang: 'fr' as const,
      subdomains: true,
      ...extra,
    });
    const gone = custom('gone.example');
    const withPrompt = custom('prompt.example', { prompt: 'Keep terms.' });
    const untouched = custom('keep.example');
    const reset = resetAutoTranslate(
      [{ ...builtin, policy: 'auto', mode: 'replace', targetLang: 'fr', subdomains: true }, gone, withPrompt, untouched],
      new Set([builtin.id, gone.id, withPrompt.id]),
    );
    expect(reset.map((site) => site.host)).toEqual([builtin.host, 'prompt.example', 'keep.example']);
    expect(reset[0]).toMatchObject({ policy: 'global', mode: '', targetLang: '', subdomains: false });
    expect(reset[1]).toMatchObject({ policy: 'global', mode: '', targetLang: '', subdomains: false, prompt: 'Keep terms.' });
    expect(reset[2]).toBe(untouched);
  });
});
