// @vitest-environment jsdom
import 'fake-indexeddb/auto';
import { act } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { translateInWorkspace } from '../lib/workspace/client';
import { downloadText } from '../lib/workspace/download';
import { workspaceStore } from '../lib/workspace/store';
import { flush, isDisabled, provider, settingsWith, stubChrome, until, workspacePage } from './helpers/workspace-page';

vi.mock('../lib/workspace/client', () => ({ translateInWorkspace: vi.fn(), explainInWorkspace: vi.fn() }));
vi.mock('../lib/workspace/download', async (original) => ({ ...(await original<typeof import('../lib/workspace/download')>()), downloadText: vi.fn() }));

const translate = vi.mocked(translateInWorkspace);
const download = vi.mocked(downloadText);
const page = workspacePage();
const settings = settingsWith([provider('a', 'model-a')]);

async function resetData() {
  await workspaceStore.history.clear();
  for (const item of (await workspaceStore.favorites.list({ pageSize: 100 })).items) await workspaceStore.favorites.remove(item.id);
  for (const item of await workspaceStore.styles.list()) if (!item.builtin) await workspaceStore.styles.remove(item.id);
  for (const item of await workspaceStore.glossaries.list()) await workspaceStore.glossaries.remove(item.id);
}

beforeEach(async () => {
  localStorage.clear();
  translate.mockReset();
  download.mockReset();
  stubChrome();
  await resetData();
});

afterEach(() => {
  page.unmount();
  vi.unstubAllGlobals();
});

const seedHistory = (src: string, dst: string) => workspaceStore.history.add({ type: 'text', src, dst, from: 'en', to: 'zh', model: 'model-a' });

describe('history page', () => {
  it('lists records newest first and narrows them with the search box', async () => {
    await seedHistory('Good morning', '早上好');
    await seedHistory('Thank you', '谢谢');
    await page.mount('#/history', settings, () => page.contains('Thank you'), 'the records');
    expect(page.contains('Good morning')).toBe(true);

    await page.type(page.field('Search source or translation')!, '谢谢');
    await until(() => !page.contains('Good morning'), 'the filtered list');
    expect(page.contains('Thank you')).toBe(true);

    await page.type(page.field('Search source or translation')!, 'nothing like it');
    await until(() => page.contains('No matching records'), 'the empty result');
  });

  it('shows the empty state with a way to start translating', async () => {
    await page.mount('#/history', settings, () => page.contains('No translations yet'), 'the empty state');
    expect(isDisabled(page.control('Clear all'))).toBe(true);
    await page.click('Start translating');
    await until(() => Boolean(document.querySelector('textarea')), 'the text page');
  });

  it('opens a record in the translator with its text and languages', async () => {
    await seedHistory('Good morning', '早上好');
    translate.mockResolvedValue('早上好');
    await page.mount('#/history', settings, () => page.contains('Good morning'), 'the records');
    await page.click('Open in translator');
    await until(() => document.querySelector('textarea')?.value === 'Good morning', 'the text page with the record');
    await until(() => translate.mock.calls.length > 0, 'the translation');
    expect(translate.mock.calls[0]![0]).toMatchObject({ text: 'Good morning', from: 'en', to: 'zh' });
    expect(window.location.hash).toBe('#/text');
  });

  it('deletes one record after confirmation and clears all after confirmation', async () => {
    await seedHistory('Good morning', '早上好');
    await seedHistory('Thank you', '谢谢');
    await page.mount('#/history', settings, () => page.contains('Thank you'), 'the records');

    await page.click('More actions');
    await page.click('Delete');
    await until(() => page.contains('Delete this record?'), 'the confirmation');
    await page.clickInDialog('Delete');
    await until(() => !page.contains('Thank you'), 'the deletion');
    expect(page.contains('Good morning')).toBe(true);
    expect((await workspaceStore.history.list()).total).toBe(1);

    await page.click('Clear all');
    await until(() => page.contains('Clear all history?'), 'the confirmation');
    await page.clickInDialog('Clear');
    await until(() => page.contains('No translations yet'), 'the cleared list');
    expect((await workspaceStore.history.list()).total).toBe(0);
    await flush();
  });

  it('adds a record to the favorites', async () => {
    await seedHistory('Good morning', '早上好');
    await page.mount('#/history', settings, () => page.contains('Good morning'), 'the records');
    await page.click('More actions');
    await page.click('Add to favorites');
    await until(() => page.contains('Added to favorites'), 'the notice');
    expect((await workspaceStore.favorites.list()).items).toMatchObject([{ src: 'Good morning', dst: '早上好' }]);
  });
});

describe('favorites page', () => {
  it('removes a favorite after confirmation', async () => {
    await workspaceStore.favorites.add({ src: 'Good morning', dst: '早上好', from: 'en', to: 'zh' });
    await page.mount('#/favorites', settings, () => page.contains('Good morning'), 'the favorites');
    await page.click('More actions');
    await page.click('Remove from favorites');
    await until(() => page.contains('Remove this favorite?'), 'the confirmation');
    await page.clickInDialog('Delete');
    await until(() => page.contains('No favorites yet'), 'the empty list');
    expect((await workspaceStore.favorites.list()).total).toBe(0);
  });
});

describe('styles page', () => {
  it('lists the built-in styles and creates, edits and deletes a custom one', async () => {
    await page.mount('#/styles', settings, () => page.contains('Built-in styles'), 'the styles');
    expect(page.contains('No custom styles yet')).toBe(true);

    await page.click('New style');
    await page.clickInDialog('Save');
    await until(() => page.contains('Enter a style name'), 'the name check');

    await page.type(page.field('Name')!, 'Pirate');
    await page.type(page.field('Style description')!, 'Talk like a pirate');
    await page.clickInDialog('Save');
    await until(() => !page.contains('No custom styles yet'), 'the new style');
    expect((await workspaceStore.styles.list()).filter((style) => !style.builtin)).toMatchObject([{ name: 'Pirate', prompt: 'Talk like a pirate' }]);

    await page.click('More actions');
    await page.click('Delete');
    await until(() => page.contains('Delete the style "Pirate"?'), 'the confirmation');
    await page.clickInDialog('Delete');
    await until(() => page.contains('No custom styles yet'), 'the deletion');
  });

  it('tries a style on the sample text with the chosen style prompt', async () => {
    const created = await workspaceStore.styles.create({ name: 'Pirate', prompt: 'Talk like a pirate' });
    translate.mockResolvedValue('Arr, hello');
    await page.mount('#/styles', settings, () => page.contains('Pirate'), 'the styles');

    const row = [...document.querySelectorAll<HTMLElement>('li, [role="listitem"], [role="button"]')].find((item) => item.textContent?.includes('Pirate'));
    await act(async () => row?.click());
    await page.click('Try');
    await until(() => page.contains('Arr, hello'), 'the trial result');
    expect(translate.mock.calls[0]![0]).toMatchObject({
      from: 'auto', stream: false, providerId: 'a', modelId: 'model-a', stylePrompt: 'Talk like a pirate',
    });
    expect(created.id.startsWith('u:')).toBe(true);
  });
});

describe('glossaries page', () => {
  it('creates a glossary, manages its terms, imports and exports CSV, and deletes it', async () => {
    await page.mount('#/glossaries', settings, () => page.contains('No glossaries yet'), 'the glossaries');

    await page.click('New glossary');
    await page.clickInDialog('Create');
    await until(() => page.contains('Enter a glossary name'), 'the name check');
    await page.type(page.field('Name')!, 'Product');
    await page.clickInDialog('Create');
    await until(() => page.contains('No terms yet'), 'the new glossary');
    const [glossary] = await workspaceStore.glossaries.list();
    expect(glossary).toMatchObject({ name: 'Product', from: 'zh', to: 'en' });

    await page.type(document.querySelector<HTMLInputElement>('input[placeholder="Source"]')!, 'Yunyi');
    await page.type(document.querySelector<HTMLInputElement>('input[placeholder="Required translation"]')!, 'Tap Translate');
    await page.click('Add term');
    await until(() => page.contains('Tap Translate'), 'the new term');
    expect((await workspaceStore.glossaries.listEntries(glossary!.id)).items).toMatchObject([{ src: 'Yunyi', dst: 'Tap Translate' }]);

    await page.click('More actions');
    await page.click('Import CSV');
    await until(() => page.contains('Into "Product"'), 'the import dialog');
    await page.type(page.field('Or paste the content')!, 'Source,Translation\nsunrise,日出\nYunyi,duplicate');
    await page.clickInDialog('Import');
    await until(() => page.contains('Terms imported: 1'), 'the import result');
    await page.clickInDialog('Done');
    await until(() => page.contains('sunrise'), 'the imported term');
    expect((await workspaceStore.glossaries.listEntries(glossary!.id)).total).toBe(2);

    await page.click('More actions');
    await page.click('Export CSV');
    await until(() => download.mock.calls.length > 0, 'the download');
    expect(download.mock.calls[0]![0]).toBe('Product.csv');
    expect(download.mock.calls[0]![1]).toContain('sunrise,日出');

    await page.click('More actions');
    await page.click('Delete glossary');
    await until(() => page.contains('Delete the glossary "Product" and all of its terms (2)?'), 'the confirmation');
    await page.clickInDialog('Delete');
    await until(() => page.contains('No glossaries yet'), 'the deletion');
    expect(await workspaceStore.glossaries.list()).toEqual([]);
  });

  it('adds a bundled glossary to the user\'s own list once', async () => {
    await page.mount('#/glossaries', settings, () => page.contains('Common glossaries'), 'the glossaries');
    const add = [...document.querySelectorAll<HTMLElement>('button')].find((item) => item.getAttribute('aria-label') === 'Add to my glossaries');
    expect(add).toBeDefined();
    await page.click('Add to my glossaries');
    await until(() => page.contains('Added the glossary'), 'the notice');
    expect((await workspaceStore.glossaries.list()).length).toBe(1);
    await until(() => page.contains('hypertension'), 'the terms of the new glossary');
  });
});
