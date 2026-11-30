import { describe, expect, it } from 'vitest';
import { PROMPT_VERSION, buildPlainTextPrompt, buildSystemPrompt } from '../lib/provider/prompt';

describe('placeholder tag rule', () => {
  it('is part of both prompts and invalidates the cache of the earlier prompt', () => {
    for (const prompt of [buildSystemPrompt('zh-CN'), buildPlainTextPrompt('zh-CN')]) {
      expect(prompt).toContain('<t1>…</t1>');
      expect(prompt).toContain('never translate, rename, add or drop a tag');
    }
    expect(PROMPT_VERSION).toBe('v4');
  });
});
