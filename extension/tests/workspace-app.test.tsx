// @vitest-environment jsdom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { WorkspaceApp } from '../entrypoints/workspace/app';
import { workspaceMessage } from '../lib/workspace/messages';
import type { Settings } from '../lib/types';
import { shippedMessages } from './helpers/shipped-messages';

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

beforeEach(() => {
  vi.stubGlobal('chrome', { i18n: { getMessage: shippedMessages('zh_CN') } });
});

afterEach(() => {
  act(() => root.unmount());
  document.body.replaceChildren();
  window.location.hash = '';
  vi.unstubAllGlobals();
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

  it('keeps the saved pages and the settings under one entry at the foot of the rail and opens them from its menu', async () => {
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
      ['翻译服务', '#/settings/connection'],
      ['阅读偏好', '#/settings/reading'],
      ['自动翻译', '#/settings/auto'],
      ['网站规则', '#/settings/sites'],
      ['数据隐私', '#/settings/data'],
    ]);
    // Every row carries an icon, and each settings section has its own.
    const icons = items.map((item) => item.querySelector('img')?.getAttribute('src'));
    expect(icons).toEqual([
      'workspace/icons/clock.png',
      'workspace/icons/star.png',
      'workspace/icons/glossary.png',
      'workspace/icons/sparkle.png',
      'workspace/icons/plug.png',
      'workspace/icons/eye.png',
      'workspace/icons/swap.png',
      'workspace/icons/globe.png',
      'workspace/icons/database.png',
    ]);
    // A divider sets the settings apart from the saved pages.
    const divider = document.querySelector('[role="separator"]')!;
    expect(items[3]!.compareDocumentPosition(divider) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(divider.compareDocumentPosition(items[4]!) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();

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
