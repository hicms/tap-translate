// @vitest-environment jsdom
import { existsSync, readdirSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { findLobeIcon, lobeIconPath, searchLobeIcons } from '../lib/provider/icons';
import { LOBE_ICONS } from '../lib/provider/lobe-icons.generated';
import { createDefaultSettings, providerConfigSchema } from '../lib/settings/schema';
import { prepareSettingsImport } from '../lib/settings/transfer';
import { localItems, settingsFromItems } from '../lib/sync/items';
import { optionsDraft, readOptions } from '../entrypoints/workspace/settings/draft';

const t = (key: string) => key;
const provider = () => createDefaultSettings().providers[0]!;
const iconDirectory = resolve(__dirname, '../public/icons/lobe');

describe('bundled icon catalog', () => {
  it('lists every bundled svg exactly once with a schema-valid id', () => {
    const ids = LOBE_ICONS.map((icon) => icon.id);
    expect(new Set(ids).size).toBe(ids.length);
    for (const id of ids) expect(providerConfigSchema.parse({ ...provider(), icon: id }).icon).toBe(id);
    const files = readdirSync(iconDirectory).filter((name) => name.endsWith('.svg')).map((name) => name.slice(0, -4));
    expect(files.sort()).toEqual([...ids].sort());
    expect(existsSync(resolve(iconDirectory, '..', '..', lobeIconPath(findLobeIcon('deepseek')!)))).toBe(true);
  });

  it('finds icons by id, name and every word, ignoring case', () => {
    expect(searchLobeIcons('').length).toBe(LOBE_ICONS.length);
    expect(searchLobeIcons('  DEEPSEEK ').map((icon) => icon.id)).toContain('deepseek');
    expect(searchLobeIcons('weights biases').map((icon) => icon.id)).toEqual(['wandb']);
    expect(searchLobeIcons('no-such-brand-xyz')).toEqual([]);
    expect(findLobeIcon('nope')).toBeUndefined();
    expect(findLobeIcon(undefined)).toBeUndefined();
  });
});

describe('provider icon persistence', () => {
  it('keeps a valid icon and ignores anything else instead of failing the provider', () => {
    expect(providerConfigSchema.parse({ ...provider(), icon: 'openai' }).icon).toBe('openai');
    for (const icon of ['../x', 'Open AI', '', 'a'.repeat(65), 7, null]) {
      const parsed = providerConfigSchema.parse({ ...provider(), icon });
      expect('icon' in parsed && parsed.icon !== undefined).toBe(false);
    }
    expect(providerConfigSchema.parse(provider()).icon).toBeUndefined();
  });

  it('round-trips through the options draft, imports and sync items', () => {
    const settings = createDefaultSettings();
    settings.providers[0] = { ...settings.providers[0]!, icon: 'deepseek' };
    const draft = optionsDraft(settings);
    expect(readOptions(draft, t).providers![0]!.icon).toBe('deepseek');
    draft.providers[0]!.icon = undefined;
    expect('icon' in readOptions(draft, t).providers![0]!).toBe(false);

    const imported = prepareSettingsImport({ providers: [{ ...settings.providers[0]!, icon: 'ollama' }] });
    expect(imported.providers![0]!.icon).toBe('ollama');

    const synced = settingsFromItems(localItems(settings), settings);
    expect(synced.providers[0]!.icon).toBe('deepseek');
  });
});
