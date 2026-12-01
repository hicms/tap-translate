// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createInputTranslator, EmptyTranslationError, FieldChangedError, FieldWriteError, MIN_BUSY_MS } from '../lib/input-translate/controller';
import type { InputTranslateSettings } from '../lib/types';

let settings: InputTranslateSettings;
let translate: ReturnType<typeof vi.fn>;
let hooks: { onBusy: ReturnType<typeof vi.fn>; onIdle: ReturnType<typeof vi.fn>; onError: ReturnType<typeof vi.fn> };
let translator: ReturnType<typeof createInputTranslator>;

function key(target: EventTarget, time: number, init: KeyboardEventInit = { key: ' ' }): KeyboardEvent {
  const event = new KeyboardEvent('keydown', { bubbles: true, cancelable: true, composed: true, ...init });
  Object.defineProperty(event, 'timeStamp', { value: time });
  target.dispatchEvent(event);
  return event;
}

function triple(target: EventTarget, start = 0, gap = 100): KeyboardEvent[] {
  return [0, 1, 2].map((index) => key(target, start + index * gap));
}

const flush = () => new Promise<void>((resolve) => setTimeout(resolve, 0));

function area(value = 'hello world  '): HTMLTextAreaElement {
  const el = document.createElement('textarea');
  el.value = value;
  document.body.append(el);
  return el;
}

beforeEach(() => {
  settings = { enabled: true, lang: 'en', intervalMs: 500 };
  translate = vi.fn(async (text: string) => `T:${text}`);
  hooks = { onBusy: vi.fn(), onIdle: vi.fn(), onError: vi.fn() };
  translator = createInputTranslator({ settings: () => settings, translate, minBusyMs: 0, ...hooks });
  document.addEventListener('keydown', translator.onKeydown, true);
});

afterEach(() => {
  document.removeEventListener('keydown', translator.onKeydown, true);
  translator.dispose();
  document.body.replaceChildren();
});

describe('triple Space translation', () => {
  it('replaces the whole field with the translation and swallows only the third Space', async () => {
    const el = area();
    const events = triple(el);
    expect(events.map((event) => event.defaultPrevented)).toEqual([false, false, true]);
    expect(hooks.onBusy).toHaveBeenCalledTimes(1);
    expect(hooks.onBusy).toHaveBeenCalledWith(el);
    await flush();
    expect(translate).toHaveBeenCalledWith('hello world', 'en', expect.any(AbortSignal));
    expect(el.value).toBe('T:hello world');
    expect(hooks.onIdle).toHaveBeenCalledTimes(1);
    expect(hooks.onError).not.toHaveBeenCalled();
  });

  it('uses the configured language and interval', async () => {
    settings = { enabled: true, lang: 'fr', intervalMs: 150 };
    const el = area('bonjour');
    triple(el, 0, 200);
    expect(translate).not.toHaveBeenCalled();
    triple(el, 1000, 120);
    await flush();
    expect(translate).toHaveBeenCalledWith('bonjour', 'fr', expect.any(AbortSignal));
  });

  it('does nothing while disabled', () => {
    settings = { ...settings, enabled: false };
    const events = triple(area());
    expect(events.some((event) => event.defaultPrevented)).toBe(false);
    expect(translate).not.toHaveBeenCalled();
  });

  it('leaves an empty field alone', () => {
    const events = triple(area('   '));
    expect(events.some((event) => event.defaultPrevented)).toBe(false);
    expect(translate).not.toHaveBeenCalled();
  });

  it('ignores elements that are not editable', () => {
    const div = document.createElement('div');
    document.body.append(div);
    triple(div);
    expect(translate).not.toHaveBeenCalled();
  });

  it('is interrupted by an IME composition key', () => {
    const el = area();
    key(el, 0);
    key(el, 50);
    key(el, 80, { key: ' ', isComposing: true });
    key(el, 100);
    expect(translate).not.toHaveBeenCalled();
  });

  it('finds a field inside an open shadow root', async () => {
    const host = document.createElement('div');
    document.body.append(host);
    const root = host.attachShadow({ mode: 'open' });
    const el = document.createElement('textarea');
    el.value = 'shadow';
    root.append(el);
    triple(el);
    await flush();
    expect(el.value).toBe('T:shadow');
  });
});

function deferred() {
  let resolve!: (value: string) => void;
  let reject!: (reason: unknown) => void;
  const promise = new Promise<string>((res, rej) => { resolve = res; reject = rej; });
  return { promise, resolve, reject };
}

describe('while a translation is pending', () => {
  it('never overwrites text the user changed meanwhile', async () => {
    const pending = deferred();
    translate.mockReturnValueOnce(pending.promise);
    const el = area();
    triple(el);
    el.value = 'something new';
    pending.resolve('late');
    await flush();
    expect(el.value).toBe('something new');
    expect(hooks.onError).toHaveBeenCalledTimes(1);
    expect(hooks.onError.mock.calls[0]![0]).toBeInstanceOf(FieldChangedError);
  });

  it('says so when the provider returns nothing, instead of ending silently', async () => {
    translate.mockResolvedValueOnce('  ');
    const el = area();
    triple(el);
    await flush();
    expect(hooks.onError.mock.calls[0]![0]).toBeInstanceOf(EmptyTranslationError);
    expect(el.value).toBe('hello world  ');
  });

  it('cancels on Escape and drops the late result', async () => {
    const pending = deferred();
    translate.mockReturnValueOnce(pending.promise);
    const el = area();
    triple(el);
    const signal = translate.mock.calls[0]![2] as AbortSignal;
    key(el, 400, { key: 'Escape' });
    expect(signal.aborted).toBe(true);
    expect(hooks.onIdle).toHaveBeenCalledTimes(1);
    pending.resolve('late');
    await flush();
    expect(el.value).toBe('hello world  ');
  });

  it('aborts the previous request when a sequence starts in another field', async () => {
    const first = deferred();
    translate.mockReturnValueOnce(first.promise);
    const el = area();
    triple(el);
    const signal = translate.mock.calls[0]![2] as AbortSignal;
    const other = area('second field');
    triple(other, 5000);
    expect(signal.aborted).toBe(true);
    first.resolve('stale');
    await flush();
    expect(el.value).toBe('hello world  ');
    expect(other.value).toBe('T:second field');
  });

  it('reports a failed translation and keeps the text', async () => {
    const failure = new Error('boom');
    translate.mockRejectedValueOnce(failure);
    const el = area();
    triple(el);
    await flush();
    expect(hooks.onError).toHaveBeenCalledWith(failure);
    expect(el.value).toBe('hello world  ');
  });

  it('does not report an abort as a failure', async () => {
    translate.mockRejectedValueOnce(new DOMException('Aborted', 'AbortError'));
    triple(area());
    await flush();
    expect(hooks.onError).not.toHaveBeenCalled();
  });
});

describe('fields that refuse the write', () => {
  it('reports a FieldWriteError', async () => {
    const host = document.createElement('div');
    host.textContent = 'hello';
    Object.defineProperty(host, 'isContentEditable', { value: true });
    document.body.append(host);
    triple(host);
    await flush();
    expect(hooks.onError).toHaveBeenCalledTimes(1);
    expect(hooks.onError.mock.calls[0]![0]).toBeInstanceOf(FieldWriteError);
    expect(host.textContent).toBe('hello');
  });
});

describe('impatient extra Spaces', () => {
  it('translates once and ends with only the translation when Space is pressed five or six times', async () => {
    const el = area();
    const events = [0, 1, 2, 3, 4, 5].map((index) => key(el, index * 80));
    await flush();
    expect(translate).toHaveBeenCalledTimes(1);
    expect(events.slice(2).every((event) => event.defaultPrevented)).toBe(true);
    expect(el.value).toBe('T:hello world');
    expect(hooks.onError).not.toHaveBeenCalled();
  });

  it('does not treat whitespace that sneaks in while waiting as an edit', async () => {
    const pending = deferred();
    translate.mockReturnValueOnce(pending.promise);
    const el = area();
    triple(el);
    el.value += '  ';
    pending.resolve('done');
    await flush();
    expect(el.value).toBe('done');
    expect(hooks.onError).not.toHaveBeenCalled();
  });

  it('lets Space through again once the translation has finished', async () => {
    const el = area();
    triple(el);
    await flush();
    expect(key(el, 2000).defaultPrevented).toBe(false);
  });
});

describe('minimum busy time', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    translator.dispose();
    document.removeEventListener('keydown', translator.onKeydown, true);
    translator = createInputTranslator({ settings: () => settings, translate, ...hooks });
    document.addEventListener('keydown', translator.onKeydown, true);
  });
  afterEach(() => { vi.useRealTimers(); });

  it('holds back an instant translation until the indicator has been visible for a second', async () => {
    const el = area();
    triple(el);
    await vi.advanceTimersByTimeAsync(MIN_BUSY_MS - 1);
    expect(el.value).toBe('hello world  ');
    expect(hooks.onIdle).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(1);
    expect(el.value).toBe('T:hello world');
    expect(hooks.onIdle).toHaveBeenCalledTimes(1);
  });

  it('adds no extra wait when the translation already took longer', async () => {
    translate.mockImplementationOnce(() => new Promise((resolve) => setTimeout(() => resolve('slow'), MIN_BUSY_MS + 500)));
    const el = area();
    triple(el);
    await vi.advanceTimersByTimeAsync(MIN_BUSY_MS + 500);
    expect(el.value).toBe('slow');
  });

  it('still honours Escape and later typing during the wait', async () => {
    const first = area();
    triple(first);
    key(first, 400, { key: 'Escape' });
    await vi.advanceTimersByTimeAsync(MIN_BUSY_MS * 2);
    expect(first.value).toBe('hello world  ');
    expect(hooks.onIdle).toHaveBeenCalledTimes(1);

    const second = area('draft');
    triple(second, 5000);
    await vi.advanceTimersByTimeAsync(300);
    second.value = 'draft!';
    await vi.advanceTimersByTimeAsync(MIN_BUSY_MS);
    expect(second.value).toBe('draft!');
  });

  it('reports a failure without waiting', async () => {
    translate.mockRejectedValueOnce(new Error('boom'));
    triple(area());
    await vi.advanceTimersByTimeAsync(0);
    expect(hooks.onError).toHaveBeenCalledTimes(1);
  });
});
