// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ContentSession } from '../lib/scheduler/session';
import { translateBatchViaPort } from '../lib/messaging';
import { store } from '../lib/cache';
import { TapTranslateError } from '../lib/errors';
import type { PublicSessionConfig } from '../lib/types';

vi.mock('../lib/messaging', async () => {
  const errors = await vi.importActual<typeof import('../lib/errors')>('../lib/errors');
  return { translateBatchViaPort: vi.fn(), isAbortError: errors.isAbortError };
});
vi.mock('../lib/cache', () => ({
  lookup: vi.fn((texts: string[]) => Promise.resolve(texts.map(() => null))),
  store: vi.fn(() => Promise.resolve()),
}));
vi.mock('../lib/runtime/yield', () => ({
  yieldToMain: vi.fn(() => Promise.resolve()),
  sliceExceeded: (startedAt: number, budgetMs: number) => performance.now() - startedAt >= budgetMs,
}));

const HREF_A = 'https://example.com/papers/magi-2-preview?utm=secret';
const HREF_B = 'https://huggingface.co/sand-ai/MAGI-2-preview';
const PARAGRAPH = `<main><p id="p">Magi-2 Preview is a 114B-parameter open model described in <a href="${HREF_A}">MAGI-2 Preview: Scaling Video Models</a>; the weights are on Hugging Face at <a href="${HREF_B}">sand-ai/MAGI-2-preview</a>.</p></main>`;

const SLOTS = [
  'Magi-2 Preview is a 114B-parameter open model described in',
  'MAGI-2 Preview: Scaling Video Models',
  '; the weights are on Hugging Face at',
  'sand-ai/MAGI-2-preview',
  '.',
];
const TAGGED_SOURCE = 'Magi-2 Preview is a 114B-parameter open model described in <t1>MAGI-2 Preview: Scaling Video Models</t1>; the weights are on Hugging Face at <t2>sand-ai/MAGI-2-preview</t2>.';
const TAGGED_TRANSLATION = 'Magi-2 Preview 是一个 114B 参数的开源模型，详见<t1>MAGI-2 预览：扩展视频模型</t1>；权重发布在 Hugging Face：<t2>sand-ai/MAGI-2-preview</t2>。';
const SLOT_TRANSLATIONS = ['Magi-2 Preview 是一个 114B 参数的开源模型，详见', 'MAGI-2 预览：扩展视频模型', '；权重发布在 Hugging Face：', 'sand-ai/MAGI-2-preview', '。'];

function config(): PublicSessionConfig {
  return {
    sessionId: 'rich-tags', revision: 1, targetLang: 'zh-CN', uiLocale: 'en', mode: 'bilingual',
    maxConcurrent: 2, batchSize: 4, providerFingerprint: 'fp', disabled: false,
  };
}

class AutoIO {
  constructor(private readonly cb: IntersectionObserverCallback) {}
  observe(el: Element): void {
    this.cb([{ isIntersecting: true, target: el } as IntersectionObserverEntry], this as unknown as IntersectionObserver);
  }
  unobserve(): void {}
  disconnect(): void {}
}

const squash = (text: string): string => text.replace(/\s+/g, '');
const realRect = Element.prototype.getBoundingClientRect;

async function run(): Promise<{ failed: number; count: number; target: string; calls: string[][] }> {
  const session = new ContentSession(config());
  try {
    const result = session.start();
    await vi.advanceTimersByTimeAsync(30_000);
    const { count } = await result;
    return {
      count,
      failed: session.status().failed,
      target: document.querySelector('.tap-translate-target')?.textContent ?? '',
      calls: vi.mocked(translateBatchViaPort).mock.calls.map(([texts]) => texts),
    };
  } finally {
    session.dispose('stop');
  }
}

describe('rich paragraph translated as one tagged string', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.stubGlobal('IntersectionObserver', AutoIO);
    Element.prototype.getBoundingClientRect = () => ({
      x: 0, y: 0, top: 0, left: 0, right: 400, bottom: 40, width: 400, height: 40, toJSON() {},
    } as DOMRect);
    vi.mocked(translateBatchViaPort).mockReset();
    vi.mocked(store).mockClear();
    document.body.innerHTML = PARAGRAPH;
  });
  afterEach(() => {
    vi.unstubAllGlobals();
    Element.prototype.getBoundingClientRect = realRect;
    document.body.innerHTML = '';
    vi.useRealTimers();
  });

  it('keeps a link label the model returns verbatim and never sends hrefs', async () => {
    vi.mocked(translateBatchViaPort).mockImplementation(async texts => {
      if (texts.length === 1) return [TAGGED_TRANSLATION];
      return texts.map(text => SLOT_TRANSLATIONS[SLOTS.indexOf(text)] ?? text);
    });
    const out = await run();
    expect(out).toMatchObject({ count: 1, failed: 0 });
    expect(out.calls).toEqual([[TAGGED_SOURCE]]);
    expect(out.calls.flat().join('')).not.toMatch(/https?:|href/);
    expect(squash(out.target)).toBe(squash(SLOT_TRANSLATIONS.join('')));
    const links = [...document.querySelectorAll('.tap-translate-target a')];
    expect(links.map(a => a.getAttribute('href'))).toEqual([HREF_A, HREF_B]);
    expect(links.map(a => a.textContent)).toEqual([SLOT_TRANSLATIONS[1], SLOT_TRANSLATIONS[3]]);
    expect(vi.mocked(store).mock.calls.flatMap(([entries]) => entries)).toEqual([
      { text: TAGGED_SOURCE, translation: TAGGED_TRANSLATION },
    ]);
  });

  it('retries once when tags are damaged, then falls back to per-slot translation', async () => {
    vi.mocked(translateBatchViaPort).mockImplementation(async texts => {
      if (texts.length === 1) return ['翻译丢了标签 sand-ai/MAGI-2-preview。'];
      return texts.map(text => SLOT_TRANSLATIONS[SLOTS.indexOf(text)] ?? text);
    });
    const out = await run();
    expect(out).toMatchObject({ count: 1, failed: 0 });
    expect(out.calls).toEqual([[TAGGED_SOURCE], [TAGGED_SOURCE], SLOTS]);
    expect(vi.mocked(translateBatchViaPort).mock.calls[1]![1]).toMatchObject({ singleAttempt: true });
    expect(squash(out.target)).toBe(squash(SLOT_TRANSLATIONS.join('')));
  });

  it('falls back to per-slot translation when the model answers a tagged paragraph with unusable output', async () => {
    vi.mocked(translateBatchViaPort).mockImplementation(async texts => {
      if (texts.length === 1) throw new TapTranslateError('RESPONSE_MALFORMED', { detail: 'unparseable translation response' });
      return texts.map(text => SLOT_TRANSLATIONS[SLOTS.indexOf(text)] ?? text);
    });
    const out = await run();
    expect(out).toMatchObject({ count: 1, failed: 0 });
    expect(out.calls.at(-1)).toEqual(SLOTS);
    expect(squash(out.target)).toBe(squash(SLOT_TRANSLATIONS.join('')));
  });

  it('does not flag a table cell holding only a slug link the model returns unchanged', async () => {
    document.body.innerHTML = `<main><table><tr><td id="cell"><a href="${HREF_B}">sand-ai/MAGI-2-preview</a></td></tr></table></main>`;
    vi.mocked(translateBatchViaPort).mockImplementation(async texts => texts);
    const out = await run();
    expect(out).toMatchObject({ count: 1, failed: 0 });
    expect(out.calls).toEqual([['sand-ai/MAGI-2-preview']]);
    expect(document.querySelector('.tap-translate-error')).toBeNull();
  });

  it('still reports untranslated when the whole paragraph comes back unchanged', async () => {
    vi.mocked(translateBatchViaPort).mockImplementation(async texts => texts);
    const out = await run();
    expect(out.failed).toBe(1);
    expect(out.target).toBe('');
    expect(out.calls).toEqual([[TAGGED_SOURCE], [TAGGED_SOURCE], SLOTS]);
  });
});
