import type { Settings, SiteContentRule } from '../types';
import { resolveSiteProfile } from './index';
import type { SiteProfile } from './types';

/**
 * Built-in model guidance, keyed by SiteProfile.id. Kept apart from the DOM
 * rules so a profile snapshot in a backup never pins old wording. Describe the
 * source, terminology, tone and what to keep; never the output format.
 */
export const builtinSitePrompts: Readonly<Record<string, string>> = Object.freeze({
  x: 'The text comes from posts, replies and profile bios on X (Twitter). Keep @handles, #hashtags, $cashtags, emoji and URLs unchanged. Keep the casual, punchy tone of social posts. Translate slang, memes and abbreviations by meaning, not word for word.',
  github: 'The text comes from GitHub: READMEs, issues, pull requests, comments and release notes. Keep widely used developer terms in English or use their common technical translation (repo, commit, branch, pull request, fork, merge, issue, token). Keep inline code, file paths, version numbers and references such as #123 unchanged.',
  reddit: 'The text comes from Reddit posts and comments. Keep subreddit names (r/...), usernames (u/...) and URLs unchanged. Keep the informal, conversational tone. Translate slang, jokes and abbreviations (TIL, IMO, OP) by meaning.',
  youtube: 'The text comes from YouTube video titles, descriptions and comments. Keep channel names, hashtags, timestamps such as 12:34 and URLs unchanged. Make titles concise and natural; keep comments casual.',
  facebook: 'The text comes from Facebook posts and comments. Keep names, @mentions, hashtags and URLs unchanged. Use a natural, conversational tone.',
  instagram: 'The text comes from Instagram captions and comments. Keep @mentions, hashtags, emoji and URLs unchanged. Use a casual, friendly tone and translate slang by meaning.',
  threads: 'The text comes from Threads posts and replies. Keep @mentions, hashtags, emoji and URLs unchanged. Keep the casual tone of short social posts and translate slang by meaning.',
});

/** Exact hostname. A user value replaces the built-in text; '' means send none. */
export function resolveSitePrompt(
  hostname: string,
  override?: SiteContentRule,
  profile: SiteProfile | null | undefined = resolveSiteProfile(hostname),
): string {
  const own = override?.host === hostname.toLowerCase() ? override : undefined;
  if (own?.prompt !== undefined) return own.prompt;
  return profile ? builtinSitePrompts[profile.id] ?? '' : '';
}

/** The one place that combines stored settings with a hostname. */
export function sitePromptFor(
  settings: Pick<Settings, 'siteContentRules' | 'builtinSiteProfiles'>,
  hostname: string,
): string {
  const host = hostname.toLowerCase();
  return resolveSitePrompt(
    host,
    settings.siteContentRules.find(rule => rule.host === host),
    resolveSiteProfile(host, settings.builtinSiteProfiles ?? undefined) ?? null,
  );
}
