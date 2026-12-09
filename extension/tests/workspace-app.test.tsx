// @vitest-environment jsdom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, describe, expect, it } from 'vitest';
import { WorkspaceApp } from '../entrypoints/workspace/app';
import { workspaceMessage } from '../lib/workspace/messages';
import type { Settings } from '../lib/types';

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
// jsdom has no CSS.escape, which Astryx dialogs call while mounting.
Object.assign(globalThis, { CSS: { escape: (value: string) => value } });


let root: Root;
let container: HTMLElement;

async function mount(locale: Settings['uiLocale'], hash: string) {
  window.location.hash = hash;
  container = document.createElement('div');
  document.body.append(container);
  root = createRoot(container);
  await act(async () => {
    root.render(<WorkspaceApp settings={{ uiLocale: locale, providers: [] } as unknown as Settings} />);
  });
  // The page chunk is lazy; wait until it has replaced the Suspense fallback.
  for (let attempt = 0; attempt < 50 && !container.querySelector('h1'); attempt++) {
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 20));
    });
  }
}

afterEach(() => {
  act(() => root.unmount());
  document.body.replaceChildren();
  window.location.hash = '';
});

describe('workspace shell', () => {
  it('redirects an unknown route to the first page and marks its navigation item selected', async () => {
    await mount('zh-CN', '#/does-not-exist');
    expect(window.location.hash).toBe('#/text');
    const link = [...container.querySelectorAll<HTMLAnchorElement>('nav a')].find((a) => a.textContent === '文字翻译');
    expect(link?.getAttribute('href')).toBe('#/text');
    expect(link?.getAttribute('aria-current')).toBe('page');
    expect(container.querySelector('h1')?.textContent).toBe('文字翻译');
  });

  it('shows English copy for locales without a workspace translation', async () => {
    await mount('fr', '#/text');
    expect(container.querySelector('h1')?.textContent).toBe('Text translation');
  });

  it('keeps the saved pages under one entry at the foot of the rail and opens them from its menu', async () => {
    await mount('zh-CN', '#/history');
    const nav = container.querySelector('nav')!;
    const trigger = nav.querySelector<HTMLButtonElement>('button[aria-haspopup]')!;
    expect(trigger.textContent).toBe('我的');
    expect(nav.lastElementChild!.contains(trigger)).toBe(true);
    expect(trigger.getAttribute('data-selected')).toBe('selected');
    expect(trigger.getAttribute('aria-expanded')).toBe('false');

    await act(async () => {
      trigger.click();
    });
    expect(trigger.getAttribute('aria-expanded')).toBe('true');
    const items = [...document.querySelectorAll<HTMLAnchorElement>('[role="menuitem"]')];
    expect(items.map((item) => [item.textContent, item.getAttribute('href')])).toEqual([
      ['历史记录', '#/history'],
      ['我的收藏', '#/favorites'],
      ['术语库', '#/glossaries'],
      ['翻译风格', '#/styles'],
    ]);

    await act(async () => {
      items[1]!.click();
    });
    // The page chunk is lazy; wait until it has replaced the previous page.
    for (let attempt = 0; attempt < 50 && container.querySelector('h1')?.textContent !== '我的收藏'; attempt++) {
      await act(async () => {
        await new Promise((resolve) => setTimeout(resolve, 20));
      });
    }
    expect(window.location.hash).toBe('#/favorites');
    expect(container.querySelector('h1')?.textContent).toBe('我的收藏');
    expect(nav.querySelector('button[aria-haspopup]')?.getAttribute('data-selected')).toBe('selected');
  });
});

describe('workspace messages', () => {
  it('uses Simplified Chinese for zh-CN and English for every other locale', () => {
    expect(workspaceMessage('navText', undefined, 'zh-CN')).toBe('文字翻译');
    expect(workspaceMessage('navText', undefined, 'en')).toBe('Text');
    expect(workspaceMessage('navText', undefined, 'zh-TW')).toBe('Text');
  });
});
