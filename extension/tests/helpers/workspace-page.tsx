// Shared setup for tests that render the workspace app in jsdom.
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { vi } from 'vitest';
import { WorkspaceApp } from '../../entrypoints/workspace/app';
import { defaultModelParameters } from '../../lib/settings/model-parameters';
import { createDefaultSettings } from '../../lib/settings/schema';
import type { ProviderConfig, Settings } from '../../lib/types';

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

export function provider(id: string, modelId: string): ProviderConfig {
  return {
    id, name: `Provider ${id}`, connectionMode: 'direct', apiBase: `https://${id}.example.com/v1`, apiKey: 'key',
    persistApiKey: false, customHeaders: {}, activeModelId: modelId,
    models: [{ id: modelId, name: modelId, parameters: defaultModelParameters(), maxConcurrent: 2, batchSize: 4, maxUnitChars: 4000 }],
  };
}

export function settingsWith(providers: ProviderConfig[]): Settings {
  return { ...createDefaultSettings(), uiLocale: 'en', targetLang: 'en', providers, activeProviderId: providers[0]?.id ?? '' };
}

export async function flush(ms = 20) {
  await act(async () => {
    await new Promise((resolve) => setTimeout(resolve, ms));
  });
}

// A page's first render also loads its lazily imported code, which takes seconds under vitest's transform.
vi.setConfig({ testTimeout: 30_000 });

export async function until(check: () => boolean, label: string) {
  for (let attempt = 0; attempt < 400; attempt++) {
    if (check()) return;
    await flush();
  }
  throw new Error(`timed out waiting for ${label}`);
}

export function stubChrome() {
  vi.stubGlobal('chrome', {
    permissions: { contains: vi.fn(async () => true), request: vi.fn(async () => true) },
    runtime: { openOptionsPage: vi.fn() },
    i18n: { getMessage: (key: string) => key },
  });
}

/** One mounted workspace app and the queries a test needs to drive it. */
export function workspacePage() {
  let root: Root | null = null;
  let container: HTMLElement = document.body;

  const buttons = () => [...container.querySelectorAll<HTMLButtonElement>('button, [role="menuitem"]')];
  const button = (label: string) => buttons().find((item) => item.textContent?.trim() === label || item.getAttribute('aria-label') === label);
  const contains = (value: string) => (document.body.textContent ?? '').includes(value);

  const page = {
    async mount(hash: string, settings: Settings, ready: () => boolean, label: string) {
      window.location.hash = hash;
      container = document.createElement('div');
      document.body.append(container);
      root = createRoot(container);
      await act(async () => {
        root!.render(<WorkspaceApp settings={settings} />);
      });
      await until(ready, label);
    },
    unmount() {
      if (root) act(() => root!.unmount());
      root = null;
      document.body.replaceChildren();
      window.location.hash = '';
    },
    buttons,
    button,
    contains,
    /** A control looked up in the whole document, so dialogs and menus rendered outside the page count. */
    control: (label: string) => [...document.querySelectorAll<HTMLElement>('button, [role="menuitem"]')]
      .find((item) => item.textContent?.trim() === label || item.getAttribute('aria-label') === label),
    async click(label: string) {
      const target = page.control(label);
      if (!target) throw new Error(`no control "${label}"`);
      await act(async () => {
        target.click();
      });
    },
    /** Clicks inside the open dialog, so a menu item of the same name cannot be hit instead. */
    async clickInDialog(label: string) {
      const dialog = [...document.querySelectorAll<HTMLElement>('dialog[open]')].at(-1);
      const target = [...(dialog?.querySelectorAll<HTMLElement>('button') ?? [])]
        .find((item) => item.textContent?.trim() === label || item.getAttribute('aria-label') === label);
      if (!target) throw new Error(`no dialog control "${label}"`);
      await act(async () => {
        target.click();
      });
    },
    async type(field: HTMLInputElement | HTMLTextAreaElement, value: string) {
      const prototype = field instanceof HTMLTextAreaElement ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype;
      await act(async () => {
        Object.getOwnPropertyDescriptor(prototype, 'value')!.set!.call(field, value);
        field.dispatchEvent(new Event('input', { bubbles: true }));
      });
    },
    field: (label: string) => document.querySelector<HTMLInputElement | HTMLTextAreaElement>(`input[aria-label="${label}"], textarea[aria-label="${label}"]`)
      ?? [...document.querySelectorAll<HTMLElement>('label')]
        .filter((item) => item.textContent?.trim().startsWith(label))
        .map((item) => ((item as HTMLLabelElement).control ?? item.querySelector('input, textarea')) as HTMLInputElement | HTMLTextAreaElement | null)
        .find(Boolean) ?? null,
  };
  return page;
}

export const isDisabled = (item: HTMLElement | undefined) =>
  !item || (item as HTMLButtonElement).disabled || item.getAttribute('aria-disabled') === 'true';
