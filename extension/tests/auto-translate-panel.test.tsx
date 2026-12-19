// @vitest-environment jsdom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { WorkspaceApp } from '../entrypoints/workspace/app';
import type { Settings, SiteRule } from '../lib/types';
import { shippedMessages } from './helpers/shipped-messages';
import { provider, settingsWith } from './helpers/workspace-settings';

const storage = vi.hoisted(() => ({ getSettings: vi.fn(), saveSettings: vi.fn() }));
vi.mock('../lib/settings/storage', async (importOriginal) => ({
  ...(await importOriginal<object>()),
  getSettings: storage.getSettings,
  saveSettings: storage.saveSettings,
}));

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
Object.assign(globalThis, { CSS: { escape: (value: string) => value, supports: () => false } });
vi.setConfig({ testTimeout: 30_000 });
HTMLDialogElement.prototype.showModal = function showModal() {
  this.setAttribute('open', '');
};
HTMLDialogElement.prototype.close = function close() {
  this.removeAttribute('open');
};

let root: Root;
let container: HTMLElement;
let permissions: ReturnType<typeof stubChrome>;

function stubChrome() {
  const event = () => ({ addListener: vi.fn(), removeListener: vi.fn() });
  const access = {
    contains: vi.fn(async (_query: { origins: string[] }) => true),
    request: vi.fn(async (_query: { origins: string[] }) => true),
    onAdded: event(),
    onRemoved: event(),
  };
  vi.stubGlobal('chrome', {
    permissions: access,
    runtime: { getURL: (path: string) => path },
    i18n: {
      getMessage: (key: string, subs?: string[]) => shippedMessages('en')(key).replace('$1', subs?.[0] ?? ''),
    },
    storage: { local: { get: vi.fn(async () => ({})), set: vi.fn(async () => undefined) } },
    extension: { inIncognitoContext: false },
  });
  return access;
}

const wait = (ms = 20) => act(async () => { await new Promise((resolve) => setTimeout(resolve, ms)); });
async function until(check: () => boolean, label: string) {
  for (let attempt = 0; attempt < 400 && !check(); attempt++) await wait();
  if (!check()) throw new Error(`timed out waiting for ${label}`);
}
const RULES: SiteRule[] = [
  { host: 'example.com', auto: true, subdomains: true },
  { host: 'news.test', auto: true, mode: 'replace' },
  { host: 'localhost', auto: true },
  { host: 'blocked.test', disabled: true },
  { host: 'manual.test', mode: 'replace' },
];
let initial: Settings;
async function mount(siteRules: SiteRule[] = RULES) {
  initial = { ...settingsWith([provider('a', 'model-a')]), siteRules };
  window.location.hash = '#/settings/auto';
  container = document.createElement('div');
  document.body.append(container);
  root = createRoot(container);
  await act(async () => { root.render(<WorkspaceApp settings={initial} />); });
  await until(() => container.querySelector('#autoSiteList') !== null, 'the auto-translate list');
}
const rows = () => [...container.querySelectorAll<HTMLElement>('.auto-row')];
// A row's first label is its selection checkbox, named after the site.
const hostOf = (item: HTMLElement) => item.querySelector('label')?.textContent;
const hosts = () => rows().map(hostOf);
const row = (host: string) => rows().find((item) => hostOf(item) === host)!;
const field = (selector: string) => container.querySelector<HTMLInputElement>(selector)!;
const button = (selector: string) => container.querySelector<HTMLButtonElement>(selector)!;
const checkbox = (scope: ParentNode, label: string) => {
  const target = [...scope.querySelectorAll('label')].find((item) => item.textContent === label)!;
  return document.getElementById(target.htmlFor) as HTMLInputElement;
};
const locked = (input: HTMLInputElement) => input.getAttribute('aria-disabled') === 'true';
async function type(input: HTMLInputElement, value: string) {
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(input, value);
    input.dispatchEvent(new Event('input', { bubbles: true }));
  });
}
const click = (element: HTMLElement) => act(async () => { element.click(); });
async function save() {
  storage.saveSettings.mockImplementation(async (patch: Partial<Settings>) => ({ ...initial, ...patch }));
  await click(button('#saveBtn'));
  await until(() => storage.saveSettings.mock.calls.length > 0, 'the save');
  await wait();
}
const savedRules = () => (storage.saveSettings.mock.calls[0]![0] as Partial<Settings>).siteRules!;

beforeEach(() => {
  permissions = stubChrome();
  storage.getSettings.mockReset();
  storage.saveSettings.mockReset();
});
afterEach(() => {
  act(() => root.unmount());
  document.body.replaceChildren();
  window.location.hash = '';
  vi.unstubAllGlobals();
});

describe('auto-translate section', () => {
  it('is its own page in the settings and keeps the save timing hint', async () => {
    await mount();
    expect(container.querySelector('h1')?.textContent).toBe('Auto-translate');
    expect(container.querySelector<HTMLElement>('#section-auto')!.hidden).toBe(false);
    expect(container.querySelector<HTMLElement>('#section-sites')!.hidden).toBe(true);
    expect(container.querySelector<HTMLElement>('#saveTiming')!.hidden).toBe(false);
  });

  it('lists only the sites that translate automatically', async () => {
    await mount();
    expect(hosts()).toEqual(['example.com', 'news.test', 'localhost']);
    expect(container.querySelector('#autoSiteEmpty')).toBeNull();
  });

  it('shows an empty state when no site translates automatically', async () => {
    await mount([{ host: 'blocked.test', disabled: true }]);
    expect(hosts()).toEqual([]);
    expect(container.querySelector('#autoSiteEmpty')?.textContent).toContain('No auto-translate sites yet');
  });

  it('filters the list by the search text', async () => {
    await mount();
    await type(field('#autoSiteSearch input'), 'NEWS');
    expect(hosts()).toEqual(['news.test']);
    await type(field('#autoSiteSearch input'), 'zzz');
    expect(hosts()).toEqual([]);
    expect(container.querySelector('.empty-state')?.textContent).toBe('No matching sites');
  });

  it('offers subdomains only on hosts that have them', async () => {
    await mount();
    expect(checkbox(row('example.com'), 'Include subdomains').checked).toBe(true);
    expect(locked(checkbox(row('example.com'), 'Include subdomains'))).toBe(false);
    expect(locked(checkbox(row('localhost'), 'Include subdomains'))).toBe(true);
  });

  describe('adding', () => {
    it('adds a normalized host as an automatic site and saves it with its access request', async () => {
      await mount();
      await type(field('#autoSiteHost input'), 'https://Shop.Test/');
      await click(button('#autoSiteAdd'));
      expect(hosts()).toEqual(['example.com', 'news.test', 'localhost', 'shop.test']);
      expect(field('#autoSiteHost input').value).toBe('');
      await save();
      expect(permissions.request).toHaveBeenCalledWith({ origins: ['https://shop.test/*'] });
      expect(savedRules()).toContainEqual({ host: 'shop.test', auto: true });
    });

    it('turns a site that already has another policy into an automatic one without duplicating it', async () => {
      await mount();
      await type(field('#autoSiteHost input'), 'blocked.test');
      await click(button('#autoSiteAdd'));
      expect(hosts()).toContain('blocked.test');
      await save();
      expect(savedRules().filter((rule) => rule.host === 'blocked.test')).toEqual([
        { host: 'blocked.test', auto: true },
      ]);
    });

    it('refuses a host that is already listed or is not a host', async () => {
      await mount();
      await type(field('#autoSiteHost input'), 'news.test');
      await click(button('#autoSiteAdd'));
      expect(container.querySelector('#autoSiteHost')?.textContent).toContain('This site is already in the list.');
      await type(field('#autoSiteHost input'), '*.news.test');
      await click(button('#autoSiteAdd'));
      expect(container.querySelector('#autoSiteHost')?.textContent).toContain('Use an exact hostname');
      expect(hosts()).toEqual(['example.com', 'news.test', 'localhost']);
    });
  });

  describe('removing', () => {
    it('resets one site and leaves its other settings alone on save', async () => {
      await mount();
      await click(button('button[aria-label="Remove news.test from auto-translate"]'));
      expect(hosts()).toEqual(['example.com', 'localhost']);
      await save();
      expect(savedRules().map((rule) => rule.host)).toEqual(['example.com', 'localhost', 'blocked.test', 'manual.test']);
      expect(permissions.request).not.toHaveBeenCalled();
    });

    it('removes the chosen sites in one step, counting only what is shown', async () => {
      await mount();
      await click(checkbox(row('example.com'), 'example.com'));
      await click(checkbox(row('news.test'), 'news.test'));
      expect(button('#autoRemoveSelected').textContent).toContain('Remove selected (2)');
      await type(field('#autoSiteSearch input'), 'news');
      expect(button('#autoRemoveSelected').textContent).toContain('Remove selected (1)');
      await type(field('#autoSiteSearch input'), '');
      await click(button('#autoRemoveSelected'));
      expect(hosts()).toEqual(['localhost']);
      await save();
      expect(savedRules().map((rule) => rule.host)).toEqual(['localhost', 'blocked.test', 'manual.test']);
    });

    it('selects every shown site at once', async () => {
      await mount();
      await click(checkbox(container, 'Select all shown sites'));
      expect(button('#autoRemoveSelected').textContent).toContain('Remove selected (3)');
      await click(button('#autoRemoveSelected'));
      expect(hosts()).toEqual([]);
      expect(container.querySelector('#autoSiteEmpty')).not.toBeNull();
    });
  });

  describe('access', () => {
    it('asks for the wildcard when only the subdomains switch changes', async () => {
      await mount();
      await click(checkbox(row('news.test'), 'Include subdomains'));
      await save();
      expect(permissions.request).toHaveBeenCalledTimes(1);
      expect(permissions.request).toHaveBeenCalledWith({ origins: ['https://*.news.test/*'] });
      expect(savedRules()).toContainEqual({ host: 'news.test', auto: true, mode: 'replace', subdomains: true });
    });

    it('shows which sites still need access and grants it from the row', async () => {
      permissions.contains.mockImplementation(async ({ origins }) => origins[0] !== 'https://news.test/*');
      await mount();
      await until(() => row('news.test').querySelector('[role="status"]') !== null, 'the access state');
      expect(row('example.com').querySelector('[role="status"]')?.textContent).toBe('Site access granted');
      expect(row('news.test').querySelector('[role="status"]')?.textContent).toBe('Needs site access');
      expect(row('example.com').querySelector('[data-action="grant-access"]')).toBeNull();

      await click(row('news.test').querySelector<HTMLElement>('[data-action="grant-access"]')!);
      expect(permissions.request).toHaveBeenCalledWith({ origins: ['https://news.test/*'] });
    });

    it('checks the wildcard origin for a site that includes subdomains', async () => {
      await mount();
      await until(() => permissions.contains.mock.calls.length > 0, 'the access check');
      const asked = permissions.contains.mock.calls.map(([query]) => query.origins[0]);
      expect(asked).toContain('https://*.example.com/*');
      expect(asked).toContain('http://localhost/*');
    });
  });
});
