// @vitest-environment jsdom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { LocaleProvider } from '../ui/locale';
import { usePopup } from '../entrypoints/popup/use-popup';
import { AutoTranslateCheck, SitePreferences } from '../entrypoints/popup/site-policy';
import type { Settings, SiteRule } from '../lib/types';
import { shippedMessages } from './helpers/shipped-messages';
import { provider, settingsWith } from './helpers/workspace-settings';

const storage = vi.hoisted(() => ({ upsertSiteRule: vi.fn(), saveSettings: vi.fn(), getSettings: vi.fn() }));
vi.mock('../lib/settings/storage', async (importOriginal) => ({ ...(await importOriginal<object>()), ...storage }));
const inject = vi.hoisted(() => ({
  ensureContentScript: vi.fn(async () => true),
  sendToContentFrames: vi.fn(async () => ({})),
}));
vi.mock('../lib/inject', async (importOriginal) => ({ ...(await importOriginal<object>()), ...inject }));
const pending = vi.hoisted(() => ({
  stagePendingSiteAuto: vi.fn(async () => undefined),
  clearPendingSiteAuto: vi.fn(async () => undefined),
}));
vi.mock('../lib/settings/pending-site-auto', () => pending);

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
Object.assign(globalThis, { CSS: { escape: (value: string) => value, supports: () => false } });

const HOST = 'www.example.com';
let root: Root;
let container: HTMLElement;
let latest: ReturnType<typeof usePopup>;
let access: { request: ReturnType<typeof vi.fn> };

function stubChrome() {
  access = { request: vi.fn(async () => true) };
  vi.stubGlobal('chrome', {
    i18n: {
      getMessage: (key: string, subs?: string[]) => shippedMessages('en')(key).replace('$1', subs?.[0] ?? ''),
    },
    tabs: { query: vi.fn(async () => [{ id: 7, url: `https://${HOST}/page` }]) },
    permissions: access,
    runtime: { sendMessage: vi.fn(async () => undefined) },
  });
}
const wait = (ms = 20) => act(async () => { await new Promise((resolve) => setTimeout(resolve, ms)); });
async function until(check: () => boolean, label: string) {
  for (let attempt = 0; attempt < 100 && !check(); attempt++) await wait();
  if (!check()) throw new Error(`timed out waiting for ${label}`);
}
function Probe({ settings }: { settings: Settings }) {
  latest = usePopup(settings);
  return null;
}
async function mountPopup(siteRules: SiteRule[]) {
  const settings = { ...settingsWith([provider('a', 'model-a')]), apiKey: 'key', siteRules };
  container = document.createElement('div');
  document.body.append(container);
  root = createRoot(container);
  await act(async () => { root.render(<Probe settings={settings} />); });
  await until(() => latest.snapshot.hasTab, 'the popup to read the tab');
  return settings;
}
const call = (mock: { mock: { invocationCallOrder: number[] } }) => mock.mock.invocationCallOrder[0]!;

beforeEach(() => {
  stubChrome();
  for (const mock of [...Object.values(storage), ...Object.values(pending)]) mock.mockClear();
  access.request.mockClear();
});
afterEach(() => {
  act(() => root.unmount());
  document.body.replaceChildren();
  vi.unstubAllGlobals();
});

describe('popup site policy', () => {
  it.each([
    ['a parent rule that includes subdomains', [{ host: 'example.com', auto: true, subdomains: true }], 'auto', 'example.com'],
    ['a rule of its own', [{ host: HOST, auto: true }, { host: 'example.com', disabled: true, subdomains: true }], 'auto', null],
    ['no rule', [], 'global', null],
    ['a parent rule that does not include subdomains', [{ host: 'example.com', disabled: true }], 'global', null],
  ] as [string, SiteRule[], string, string | null][])('reads the policy from %s', async (_name, rules, policy, from) => {
    await mountPopup(rules);
    await until(() => latest.policy === policy, 'the policy');
    expect(latest.inheritedFrom).toBe(from);
  });

  it('keeps the intent for the background before it asks for site access, then hands over', async () => {
    await mountPopup([]);
    await act(async () => { await latest.changePolicy('auto'); });
    expect(pending.stagePendingSiteAuto).toHaveBeenCalledWith(
      expect.objectContaining({ tabId: 7, host: HOST, origin: `https://${HOST}/*` }),
    );
    expect(access.request).toHaveBeenCalledWith({ origins: [`https://${HOST}/*`] });
    expect(call(pending.stagePendingSiteAuto)).toBeLessThan(call(access.request));
    expect(chrome.runtime.sendMessage).toHaveBeenCalledWith({ action: 'activatePendingSiteAuto', tabId: 7 });
    expect(latest.policy).toBe('auto');
    expect(storage.upsertSiteRule).not.toHaveBeenCalled();
  });

  it('drops the intent and stays off when site access is refused', async () => {
    access.request.mockResolvedValue(false);
    await mountPopup([]);
    await act(async () => { await latest.changePolicy('auto'); });
    expect(pending.clearPendingSiteAuto).toHaveBeenCalledWith(7);
    expect(chrome.runtime.sendMessage).not.toHaveBeenCalled();
    expect(latest.policy).toBe('global');
  });

  it.each([
    ['global', { disabled: false, auto: false }],
    ['never', { disabled: true, auto: false }],
  ] as const)('saves %s without asking for access', async (next, patch) => {
    const settings = await mountPopup([{ host: HOST, auto: true }]);
    storage.upsertSiteRule.mockResolvedValue({
      ...settings,
      siteRules: next === 'never' ? [{ host: HOST, disabled: true }] : [],
    });
    await act(async () => { await latest.changePolicy(next); });
    expect(storage.upsertSiteRule).toHaveBeenCalledWith(HOST, patch);
    expect(access.request).not.toHaveBeenCalled();
    expect(latest.policy).toBe(next);
  });
});

function mountControls(props: Partial<Parameters<typeof AutoTranslateCheck>[0]> = {}) {
  const onChange = vi.fn();
  const all = { policy: 'global' as const, inheritedFrom: null, disabled: false, onChange, ...props };
  container = document.createElement('div');
  document.body.append(container);
  root = createRoot(container);
  act(() => {
    root.render(
      <LocaleProvider locale="en" title="extName">
        <AutoTranslateCheck {...all} />
        <SitePreferences {...all} />
      </LocaleProvider>,
    );
  });
  const box = (id: string) => container.querySelector<HTMLInputElement>(`#${id} input`)!;
  // Astryx marks a locked checkbox with aria-disabled instead of the disabled attribute.
  const locked = (id: string) => box(id).getAttribute('aria-disabled') === 'true';
  return {
    onChange,
    auto: () => box('autoTranslate'),
    never: () => box('neverTranslate'),
    locked: () => [locked('autoTranslate'), locked('neverTranslate')],
  };
}

describe('popup site policy controls', () => {
  it('shows one policy at a time and turns the other one off when a box is ticked', () => {
    const own = mountControls({ policy: 'auto' });
    expect([own.auto().checked, own.never().checked]).toEqual([true, false]);
    act(() => own.auto().click());
    expect(own.onChange).toHaveBeenLastCalledWith('global');
    act(() => own.never().click());
    expect(own.onChange).toHaveBeenLastCalledWith('never');
  });

  it('leaves both boxes usable when nothing governs the site', () => {
    expect(mountControls().locked()).toEqual([false, false]);
  });

  it('ticks never when the site is blocked and says so in the summary', () => {
    const view = mountControls({ policy: 'never' });
    expect([view.auto().checked, view.never().checked]).toEqual([false, true]);
    expect(container.querySelector('#sitePolicySummary')?.textContent).toBe('Never translate');
    act(() => view.never().click());
    expect(view.onChange).toHaveBeenLastCalledWith('global');
    act(() => view.auto().click());
    expect(view.onChange).toHaveBeenLastCalledWith('auto');
  });

  it('locks both boxes while saving or when the controls are off', () => {
    expect(mountControls({ disabled: true }).locked()).toEqual([true, true]);
  });

  it('locks both boxes and names the covering rule when a parent rule governs the site', () => {
    const view = mountControls({ policy: 'auto', inheritedFrom: 'example.com' });
    expect(view.locked()).toEqual([true, true]);
    expect(container.querySelector('#autoTranslate')?.textContent).toContain('example.com');
    expect(container.querySelector('#autoTranslate')?.textContent).toContain('includes its subdomains');
  });
});
