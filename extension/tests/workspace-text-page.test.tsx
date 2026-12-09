// @vitest-environment jsdom
import 'fake-indexeddb/auto';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { WorkspaceApp } from '../entrypoints/workspace/app';
import { TapTranslateError } from '../lib/errors';
import { defaultModelParameters } from '../lib/settings/model-parameters';
import { createDefaultSettings } from '../lib/settings/schema';
import type { ProviderConfig, Settings } from '../lib/types';
import { explainInWorkspace, translateInWorkspace } from '../lib/workspace/client';
import { workspaceStore } from '../lib/workspace/store';

vi.mock('../lib/workspace/client', () => ({ translateInWorkspace: vi.fn(), explainInWorkspace: vi.fn() }));
// A workspace without any provider cannot occur once the settings page is open, so the page is stood in for here.
vi.mock('../entrypoints/workspace/pages/settings', () => ({ default: () => null }));

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
// jsdom has no CSS.escape, which Astryx dialogs call while mounting.
Object.assign(globalThis, { CSS: { escape: (value: string) => value } });
// ...nor a modal <dialog>.
HTMLDialogElement.prototype.showModal = function showModal() {
  this.setAttribute('open', '');
};
HTMLDialogElement.prototype.close = function close() {
  this.removeAttribute('open');
};


const translate = vi.mocked(translateInWorkspace);
const explain = vi.mocked(explainInWorkspace);
let root: Root;
let container: HTMLElement;

function provider(id: string, modelId: string): ProviderConfig {
  return {
    id, name: `Provider ${id}`, connectionMode: 'direct', apiBase: `https://${id}.example.com/v1`, apiKey: 'key',
    persistApiKey: false, customHeaders: {}, activeModelId: modelId,
    models: [{ id: modelId, name: modelId, parameters: defaultModelParameters(), maxConcurrent: 2, batchSize: 4, maxUnitChars: 4000 }],
  };
}

function settingsWith(providers: ProviderConfig[]): Settings {
  return { ...createDefaultSettings(), uiLocale: 'en', targetLang: 'en', providers, activeProviderId: providers[0]?.id ?? '' };
}

async function flush(ms = 20) {
  await act(async () => {
    await new Promise((resolve) => setTimeout(resolve, ms));
  });
}

async function until(check: () => boolean, label: string) {
  for (let attempt = 0; attempt < 100; attempt++) {
    if (check()) return;
    await flush();
  }
  throw new Error(`timed out waiting for ${label}`);
}

async function mount(settings: Settings) {
  window.location.hash = '#/text';
  container = document.createElement('div');
  document.body.append(container);
  root = createRoot(container);
  await act(async () => {
    root.render(<WorkspaceApp settings={settings} />);
  });
  await until(() => Boolean(container.querySelector('textarea')), 'the text page');
}

async function type(value: string) {
  const field = container.querySelector('textarea')!;
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')!.set!.call(field, value);
    field.dispatchEvent(new Event('input', { bubbles: true }));
  });
}

const buttons = () => [...container.querySelectorAll<HTMLButtonElement>('button')];
const button = (label: string) => buttons().find((item) => item.textContent?.trim() === label || item.getAttribute('aria-label') === label);

const isDisabled = (item: HTMLButtonElement | undefined) =>
  !item || item.disabled || item.getAttribute('aria-disabled') === 'true';

async function click(label: string) {
  const target = button(label);
  if (!target) throw new Error(`no button "${label}"`);
  await act(async () => {
    target.click();
  });
}

const contains = (value: string) => (container.textContent ?? '').includes(value);

beforeEach(async () => {
  localStorage.clear();
  await workspaceStore.history.clear();
  translate.mockReset();
  explain.mockReset();
  const permissions = { contains: vi.fn(async () => true), request: vi.fn(async () => true) };
  vi.stubGlobal('chrome', {
    permissions,
    i18n: { getMessage: (key: string) => key },
  });
});

afterEach(() => {
  act(() => root.unmount());
  document.body.replaceChildren();
  window.location.hash = '';
  vi.unstubAllGlobals();
});

describe('text translation page', () => {
  it('points to the settings when no provider can translate', async () => {
    await mount(settingsWith([]));
    expect(contains('Connect a model first')).toBe(true);
    expect(isDisabled(button('Translate'))).toBe(true);
    await click('Open settings');
    expect(window.location.hash).toBe('#/settings/connection');
  });

  it('translates typed text through the chosen engine, streams it, and records the history', async () => {
    translate.mockImplementation(async (_input, options) => {
      options?.onDelta?.('Hel');
      return 'Hello';
    });
    await mount(settingsWith([provider('a', 'model-a')]));
    await type('你好');
    await until(() => contains('Hello'), 'the translation');

    expect(translate).toHaveBeenCalledTimes(1);
    expect(translate.mock.calls[0]![0]).toMatchObject({
      text: '你好', from: 'auto', to: 'en', mode: 'standard', stream: true, providerId: 'a', modelId: 'model-a', stylePrompt: '', entries: [],
    });
    await until(() => contains('Auto-detect (Chinese'), 'the detected language');
    const history = await workspaceStore.history.list({ type: 'text' });
    expect(history.items).toMatchObject([{ src: '你好', dst: 'Hello', from: 'zh', to: 'en', model: 'model-a' }]);
  });

  it('switches the target instead of translating text that is already in it', async () => {
    localStorage.setItem('tap-translate.workspace.text', JSON.stringify({ to: 'zh' }));
    translate.mockResolvedValue('Hello');
    await mount(settingsWith([provider('a', 'model-a')]));
    await type('你好');
    await until(() => translate.mock.calls.length > 0, 'the request');
    expect(translate.mock.calls.map(([input]) => input.to)).toEqual(['en']);
  });

  it('sends the chosen style prompt and the glossary entries with the request', async () => {
    const style = await workspaceStore.styles.create({ name: 'Formal', prompt: 'Write formally.' });
    const glossary = await workspaceStore.glossaries.create({ name: 'Terms', from: 'zh', to: 'en' });
    await workspaceStore.glossaries.addEntry(glossary.id, { src: '你好', dst: 'Greetings' });
    localStorage.setItem('tap-translate.workspace.text', JSON.stringify({ styleId: style.id, glossaryId: glossary.id, mode: 'fluent' }));
    translate.mockResolvedValue('Greetings');
    await mount(settingsWith([provider('a', 'model-a')]));
    await type('你好');
    await until(() => translate.mock.calls.length > 0, 'the request');
    expect(translate.mock.calls[0]![0]).toMatchObject({
      mode: 'fluent', stylePrompt: 'Write formally.', entries: [{ src: '你好', dst: 'Greetings' }],
    });
    await workspaceStore.glossaries.remove(glossary.id);
    await workspaceStore.styles.remove(style.id);
  });

  it('lets the user edit the finished translation and marks it as edited', async () => {
    translate.mockResolvedValue('Hello');
    await mount(settingsWith([provider('a', 'model-a')]));
    await type('你好');
    await until(() => !isDisabled(button('Edit translation')), 'the edit button');
    await click('Edit translation');
    const fields = () => [...container.querySelectorAll('textarea')];
    await until(() => fields().length === 2, 'the edit field');
    const editor = fields()[1]!;
    expect(editor.value).toBe('Hello');
    await act(async () => {
      Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')!.set!.call(editor, 'Hi there');
      editor.dispatchEvent(new Event('input', { bubbles: true }));
    });
    await click('Save edit');
    await until(() => contains('Hi there') && contains('Edited'), 'the edited translation');
    expect(fields().length).toBe(1);
  });

  it('saves and removes a favorite for the finished translation', async () => {
    translate.mockResolvedValue('Hello');
    await mount(settingsWith([provider('a', 'model-a')]));
    await type('你好');
    await until(() => !isDisabled(button('Save')), 'the favorite button');
    await click('Save');
    await until(() => Boolean(button('Saved')), 'the saved state');
    expect((await workspaceStore.favorites.list()).items).toMatchObject([{ src: '你好', dst: 'Hello', from: 'zh', to: 'en' }]);
    await click('Saved');
    await until(() => Boolean(button('Save')), 'the removed state');
    expect((await workspaceStore.favorites.list()).total).toBe(0);
  });

  it('compares several engines side by side and keeps one failure from hiding the others', async () => {
    translate.mockImplementation(async (input) => {
      if (input.providerId === 'b') throw new TapTranslateError('RATE_LIMITED');
      return 'Hello';
    });
    await mount(settingsWith([provider('a', 'model-a'), provider('b', 'model-b')]));
    await act(async () => {
      container.querySelector<HTMLInputElement>('input[role="switch"]')!.click();
    });
    await type('你好');
    await until(() => contains('Hello') && contains('errRateLimited'), 'both engine results');

    expect(translate.mock.calls.map(([input]) => input.providerId).sort()).toEqual(['a', 'b']);
    expect(contains('model-a · Provider a')).toBe(true);
    expect(contains('model-b · Provider b')).toBe(true);
    const history = await workspaceStore.history.list();
    expect(history.items.map((item) => item.model)).toEqual(['model-a · Provider a']);
  });

  it('explains the source text in a dialog', async () => {
    translate.mockResolvedValue('Hello');
    explain.mockResolvedValue('The greeting means **hello**.');
    await mount(settingsWith([provider('a', 'model-a')]));
    await type('你好');
    await until(() => !isDisabled(button('AI explanation')), 'the explain button');
    await click('AI explanation');
    await until(() => document.body.textContent?.includes('The greeting means') === true, 'the explanation');
    expect(explain.mock.calls[0]![0]).toEqual({ text: '你好', to: 'en', providerId: 'a', modelId: 'model-a' });
    const { permissions } = (globalThis as unknown as { chrome: { permissions: { request: ReturnType<typeof vi.fn> } } }).chrome;
    expect(permissions.request).not.toHaveBeenCalled();
  });

  it('asks for the API host permission on an explicit translate, but never on typing', async () => {
    translate.mockResolvedValue('Hello');
    const permissions = (globalThis as unknown as { chrome: { permissions: { contains: ReturnType<typeof vi.fn>; request: ReturnType<typeof vi.fn> } } }).chrome.permissions;
    permissions.contains.mockResolvedValue(false);
    await mount(settingsWith([provider('a', 'model-a')]));
    await type('你好');
    await until(() => contains('errPermissionRequired'), 'the permission error');
    expect(permissions.request).not.toHaveBeenCalled();
    expect(translate).not.toHaveBeenCalled();

    await click('Translate');
    await until(() => contains('Hello'), 'the translation after granting');
    expect(permissions.request).toHaveBeenCalledWith({ origins: ['https://a.example.com/*'] });
  });
});
