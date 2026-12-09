// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createIndicator } from '../lib/input-translate/indicator';
import { createNotice } from '../lib/input-translate/notice';

let roots: ShadowRoot[];

beforeEach(() => {
  roots = [];
  // The production roots are closed; open them so the test can look inside.
  const attach = Element.prototype.attachShadow;
  vi.spyOn(Element.prototype, 'attachShadow').mockImplementation(function (this: Element, init) {
    const root = attach.call(this, { ...init, mode: 'open' });
    roots.push(root);
    return root;
  });
  Object.defineProperty(document.documentElement, 'clientWidth', { configurable: true, value: 1000 });
  Object.defineProperty(document.documentElement, 'clientHeight', { configurable: true, value: 800 });
});

afterEach(() => {
  vi.restoreAllMocks();
  document.body.replaceChildren();
  document.documentElement.querySelectorAll('[translate="no"]').forEach((node) => node.remove());
});

function field(rect: Partial<DOMRect>): HTMLTextAreaElement {
  const el = document.createElement('textarea');
  document.body.append(el);
  const full = { left: 0, top: 0, right: 0, bottom: 0, width: 0, height: 0, x: 0, y: 0, ...rect };
  el.getBoundingClientRect = () => ({ ...full, toJSON: () => full }) as DOMRect;
  return el;
}

const box = () => roots[0]!.querySelector<HTMLElement>('.box')!;

describe('pulsating dots indicator', () => {
  it('sits at the centre of the field with three dots in the logo colour', () => {
    const indicator = createIndicator();
    indicator.show(field({ left: 100, top: 200, right: 500, bottom: 400, width: 400, height: 200 }));
    expect(box().style.left).toBe('300px');
    expect(box().style.top).toBe('300px');
    expect(box().style.width).toBe('40px');
    expect(box().querySelectorAll('.dot')).toHaveLength(3);
    expect(roots[0]!.querySelector('style')!.textContent).toContain('#00d32b');
    expect(document.documentElement.lastElementChild!.getAttribute('translate')).toBe('no');
  });

  it('shrinks for a short single-line input', () => {
    createIndicator().show(field({ left: 0, top: 0, right: 200, bottom: 20, width: 200, height: 20 }));
    expect(box().style.width).toBe('24px');
  });

  it('centres on the part of a tall field that is on screen', () => {
    createIndicator().show(field({ left: 0, top: -600, right: 400, bottom: 500, width: 400, height: 1100 }));
    expect(box().style.top).toBe('250px');
  });

  it('follows the field on scroll and hides when it leaves the screen', () => {
    const el = field({ left: 0, top: 0, right: 400, bottom: 100, width: 400, height: 100 });
    createIndicator().show(el);
    expect(box().style.top).toBe('50px');
    const moved = { left: 0, top: 300, right: 400, bottom: 400, width: 400, height: 100 };
    el.getBoundingClientRect = () => ({ ...moved, x: 0, y: 300, toJSON: () => moved }) as DOMRect;
    window.dispatchEvent(new Event('scroll'));
    expect(box().style.top).toBe('350px');
    const away = { ...moved, top: 900, bottom: 1000 };
    el.getBoundingClientRect = () => ({ ...away, x: 0, y: 900, toJSON: () => away }) as DOMRect;
    window.dispatchEvent(new Event('scroll'));
    expect(box().style.visibility).toBe('hidden');
  });

  it('labels the status for assistive technology', () => {
    const indicator = createIndicator();
    indicator.show(field({ right: 100, bottom: 100, width: 100, height: 100 }));
    indicator.setLabel('Translating…');
    expect(box().getAttribute('role')).toBe('status');
    expect(box().getAttribute('aria-label')).toBe('Translating…');
  });

  it('removes itself and its listeners on hide, and replaces a previous indicator', () => {
    const indicator = createIndicator();
    const el = field({ right: 100, bottom: 100, width: 100, height: 100 });
    indicator.show(el);
    indicator.show(el);
    expect(document.documentElement.querySelectorAll('[translate="no"]')).toHaveLength(1);
    const spy = vi.spyOn(el, 'getBoundingClientRect');
    indicator.hide();
    expect(document.documentElement.querySelectorAll('[translate="no"]')).toHaveLength(0);
    window.dispatchEvent(new Event('scroll'));
    expect(spy).not.toHaveBeenCalled();
  });

  it('disappears when its field is removed from the page', () => {
    const el = field({ right: 100, bottom: 100, width: 100, height: 100 });
    createIndicator().show(el);
    el.remove();
    window.dispatchEvent(new Event('scroll'));
    expect(document.documentElement.querySelectorAll('[translate="no"]')).toHaveLength(0);
  });

  it('respects reduced motion and ignores pointer input', () => {
    createIndicator().show(field({ right: 100, bottom: 100, width: 100, height: 100 }));
    const css = roots[0]!.querySelector('style')!.textContent!;
    expect(css).toMatch(/prefers-reduced-motion: reduce\)\s*{\s*\.dot { animation: none/);
    expect(css).toContain('pointer-events: none');
    expect(css).not.toMatch(/background:\s*rgba|box-shadow/);
  });
});

describe('error notice', () => {
  it('shows an alert and clears it after a while', () => {
    vi.useFakeTimers();
    const notice = createNotice();
    notice.error('Network down');
    expect(roots[0]!.querySelector('[role="alert"]')!.textContent).toBe('Network down');
    vi.advanceTimersByTime(5001);
    expect(document.documentElement.querySelectorAll('[translate="no"]')).toHaveLength(0);
    vi.useRealTimers();
  });
});
