import type { Page, Worker } from '@playwright/test';
import { extTest as test, expectExt as expect } from './helpers/ext-fixture';
import { startMockServer, type MockServer } from './helpers/mock-server';
import { seedSettings } from './helpers/ext-control';
import { selectOption } from './helpers/astryx-controls';
import { settingsTab } from './helpers/options-ui';

const FIELDS = `<!doctype html><html lang="en"><body>
  <textarea id="area"></textarea>
  <input id="line" type="text">
  <input id="secret" type="password">
  <div id="rich" contenteditable="true" style="min-height:2em"></div>
</body></html>`;

type InputTranslate = { enabled: boolean; lang: string; intervalMs: number };

async function configure(sw: Worker, value: InputTranslate): Promise<void> {
  await sw.evaluate((inputTranslate) => chrome.storage.sync.set({ inputTranslate }), value);
}

async function registeredCount(sw: Worker): Promise<number> {
  return sw.evaluate(async () => (await chrome.scripting.getRegisteredContentScripts()).length);
}

async function openFields(mock: MockServer, context: import('@playwright/test').BrowserContext): Promise<Page> {
  const page = await context.newPage();
  await page.route(mock.fixtureUrl('fields.html'), (route) => route.fulfill({ contentType: 'text/html; charset=utf-8', body: FIELDS }));
  await page.goto(mock.fixtureUrl('fields.html'));
  return page;
}

async function tripleSpace(page: Page, pauseMs = 0): Promise<void> {
  for (let i = 0; i < 3; i += 1) {
    await page.keyboard.press('Space');
    if (pauseMs) await page.waitForTimeout(pauseMs);
  }
}

test.describe('triple Space input translation', () => {
  let mock: MockServer;

  test.beforeEach(async ({ extContext, extensionId }) => {
    mock = await startMockServer();
    mock.setTranslator((source) => `译:${source}`);
    await seedSettings(extContext, extensionId, { apiBase: mock.apiBase });
  });
  test.afterEach(async () => { await mock.close(); });

  test('translates textarea, input and contenteditable in the configured language', async ({ extContext, sw }) => {
    await configure(sw, { enabled: true, lang: 'fr', intervalMs: 500 });
    await expect.poll(() => registeredCount(sw)).toBe(1);
    const page = await openFields(mock, extContext);

    await page.locator('#area').click();
    await page.keyboard.type('hello world');
    await tripleSpace(page);
    await expect(page.locator('#area')).toHaveValue('译:hello world');
    expect(mock.getSystemPrompts().at(-1)).toContain('French');

    await page.locator('#line').click();
    await page.keyboard.type('good morning');
    await tripleSpace(page);
    await expect(page.locator('#line')).toHaveValue('译:good morning');

    await page.locator('#rich').click();
    await page.keyboard.type('see you soon');
    await tripleSpace(page);
    await expect(page.locator('#rich')).toHaveText('译:see you soon');
  });

  test('works in a tab that was already open when the feature was turned on', async ({ extContext, sw }) => {
    const page = await openFields(mock, extContext);
    await configure(sw, { enabled: true, lang: 'en', intervalMs: 500 });
    await page.locator('#area').click();
    await page.keyboard.type('already open');
    // The first presses may land before the script is injected, so retry until one is picked up.
    await expect.poll(async () => {
      await tripleSpace(page);
      await page.waitForTimeout(1500);
      return page.locator('#area').inputValue();
    }, { timeout: 20_000 }).toContain('译:');
  });

  test('ignores password fields, slow presses and a disabled setting', async ({ extContext, sw }) => {
    await configure(sw, { enabled: true, lang: 'en', intervalMs: 200 });
    await expect.poll(() => registeredCount(sw)).toBe(1);
    const page = await openFields(mock, extContext);

    await page.locator('#secret').click();
    await page.keyboard.type('hunter2');
    await tripleSpace(page);
    await page.waitForTimeout(500);
    expect(mock.getRequestCount()).toBe(0);

    await page.locator('#area').click();
    await page.keyboard.type('slow typist');
    await tripleSpace(page, 400);
    await page.waitForTimeout(500);
    expect(mock.getRequestCount()).toBe(0);
    await expect(page.locator('#area')).toHaveValue('slow typist   ');

    await configure(sw, { enabled: false, lang: 'en', intervalMs: 200 });
    await expect.poll(() => registeredCount(sw)).toBe(0);
    await page.locator('#area').click();
    await tripleSpace(page);
    await page.waitForTimeout(500);
    expect(mock.getRequestCount()).toBe(0);
  });

  test('Escape cancels a pending translation and keeps the typed text', async ({ extContext, sw }) => {
    await configure(sw, { enabled: true, lang: 'en', intervalMs: 500 });
    await expect.poll(() => registeredCount(sw)).toBe(1);
    mock.setResponseDelay(1500);
    const page = await openFields(mock, extContext);
    await page.locator('#area').click();
    await page.keyboard.type('cancel me');
    await tripleSpace(page);
    await page.keyboard.press('Escape');
    await page.waitForTimeout(2500);
    await expect(page.locator('#area')).toHaveValue('cancel me  ');
  });

  test('shows pulsating logo-coloured dots centred in the field while waiting, then removes them', async ({ extContext, sw }) => {
    await configure(sw, { enabled: true, lang: 'en', intervalMs: 500 });
    await expect.poll(() => registeredCount(sw)).toBe(1);
    mock.setResponseDelay(2500);
    const page = await openFields(mock, extContext);
    const area = page.locator('#area');
    await area.click();
    await page.keyboard.type('please wait');
    await tripleSpace(page);

    // The overlay lives in a closed shadow root, so it is judged by what is painted.
    const centroid = async () => {
      const box = (await area.boundingBox())!;
      const shot = (await page.screenshot({ clip: box })).toString('base64');
      return page.evaluate(async (data) => {
        const bitmap = await createImageBitmap(await (await fetch(`data:image/png;base64,${data}`)).blob());
        const canvas = new OffscreenCanvas(bitmap.width, bitmap.height);
        const ctx = canvas.getContext('2d')!;
        ctx.drawImage(bitmap, 0, 0);
        const { data: px } = ctx.getImageData(0, 0, bitmap.width, bitmap.height);
        let count = 0, sx = 0, sy = 0;
        for (let i = 0; i < px.length; i += 4) {
          if (px[i]! > 200 && px[i + 1]! > 30 && px[i + 1]! < 120 && px[i + 2]! < 80) {
            count += 1; sx += (i / 4) % bitmap.width; sy += Math.floor(i / 4 / bitmap.width);
          }
        }
        return { count, x: count ? sx / count / bitmap.width : -1, y: count ? sy / count / bitmap.height : -1 };
      }, shot);
    };

    await expect.poll(async () => (await centroid()).count, { timeout: 1500 }).toBeGreaterThan(20);
    const during = await centroid();
    expect(Math.abs(during.x - 0.5)).toBeLessThan(0.05);
    expect(Math.abs(during.y - 0.5)).toBeLessThan(0.05);

    await expect(area).toHaveValue('译:please wait', { timeout: 5000 });
    await expect.poll(async () => (await centroid()).count).toBe(0);
  });

  test('keeps the dots on screen for about a second even when the answer is instant', async ({ extContext, sw }) => {
    await configure(sw, { enabled: true, lang: 'en', intervalMs: 500 });
    await expect.poll(() => registeredCount(sw)).toBe(1);
    mock.setResponseDelay(0);
    const page = await openFields(mock, extContext);
    const area = page.locator('#area');
    await area.click();
    await page.keyboard.type('fast answer');
    await tripleSpace(page);
    const started = Date.now();

    await page.waitForTimeout(400);
    await expect(area).toHaveValue('fast answer  ');
    await expect(area).toHaveValue('译:fast answer', { timeout: 3000 });
    expect(Date.now() - started).toBeGreaterThan(800);
  });

  test('translates once when Space is mashed five or more times', async ({ extContext, sw }) => {
    await configure(sw, { enabled: true, lang: 'en', intervalMs: 500 });
    await expect.poll(() => registeredCount(sw)).toBe(1);
    const page = await openFields(mock, extContext);
    const area = page.locator('#area');
    await area.click();
    await page.keyboard.type('hello world');
    const before = mock.getRequestCount();
    for (let i = 0; i < 7; i += 1) await page.keyboard.press('Space');
    await expect(area).toHaveValue('译:hello world', { timeout: 4000 });
    await page.waitForTimeout(500);
    await expect(area).toHaveValue('译:hello world');
    expect(mock.getRequestCount() - before).toBe(1);
  });

  test('keeps text typed while the translation was in flight', async ({ extContext, sw }) => {
    await configure(sw, { enabled: true, lang: 'en', intervalMs: 500 });
    await expect.poll(() => registeredCount(sw)).toBe(1);
    mock.setResponseDelay(1000);
    const page = await openFields(mock, extContext);
    await page.locator('#area').click();
    await page.keyboard.type('first draft');
    await tripleSpace(page);
    await page.keyboard.type('!');
    await page.waitForTimeout(2000);
    await expect(page.locator('#area')).toHaveValue('first draft  !');
  });
});

test.describe('input translation settings page', () => {
  // Headless Chromium cannot answer the native permission prompt, so the https
  // grant the page asks for is pre-installed in a copy of the build.
  test.use({ testHostPermissions: ['https://*/*'] });

  test('validates the interval, saves the setting and activates it end to end', async ({ extContext, extensionId, sw }) => {
    const mock = await startMockServer();
    try {
      mock.setTranslator((source) => `译:${source}`);
      await seedSettings(extContext, extensionId, { apiBase: mock.apiBase });
      const options = await extContext.newPage();
      await options.goto(`chrome-extension://${extensionId}/workspace.html#/settings/reading`);
      await settingsTab(options, 'reading');

      await options.locator('#inputTranslateEnabled').getByRole('checkbox').check();
      await selectOption(options.locator('#inputTranslateLang'), 'ru');
      await options.locator('#inputTranslateInterval input').fill('abc');
      await options.locator('#saveBtn').click();
      await expect(options.locator('#saveStatus')).toContainText('from 100 to 2000');
      expect(await sw.evaluate(async () => (await chrome.storage.sync.get('inputTranslate')).inputTranslate?.enabled ?? false)).toBe(false);
      expect(await registeredCount(sw)).toBe(0);

      await options.locator('#inputTranslateInterval input').fill('400');
      await options.locator('#saveBtn').click();
      await expect.poll(() => sw.evaluate(async () => (await chrome.storage.sync.get('inputTranslate')).inputTranslate))
        .toEqual({ enabled: true, lang: 'ru', intervalMs: 400 });
      await expect.poll(() => registeredCount(sw)).toBe(1);

      const page = await openFields(mock, extContext);
      await page.locator('#area').click();
      await page.keyboard.type('privet mir');
      await tripleSpace(page);
      await expect(page.locator('#area')).toHaveValue('译:privet mir');
      expect(mock.getSystemPrompts().at(-1)).toContain('Russian');
    } finally {
      await mock.close();
    }
  });
});

async function openReading(context: import('@playwright/test').BrowserContext, extensionId: string): Promise<Page> {
  const options = await context.newPage();
  await options.goto(`chrome-extension://${extensionId}/workspace.html#/settings/reading`);
  await settingsTab(options, 'reading');
  return options;
}

type AccessProbe = { __accessRequests: unknown[]; __accessGranted: boolean };

/** Headless Chromium cannot answer the native prompt, so the page's permission calls are answered here. */
async function stubAccess(page: Page, answer: boolean): Promise<void> {
  await page.evaluate((grant) => {
    const probe = window as unknown as AccessProbe;
    probe.__accessRequests = [];
    probe.__accessGranted = false;
    chrome.permissions.contains = (async () => probe.__accessGranted) as typeof chrome.permissions.contains;
    chrome.permissions.request = (async (request: chrome.permissions.Permissions) => {
      probe.__accessRequests.push(request);
      probe.__accessGranted = grant;
      return grant;
    }) as typeof chrome.permissions.request;
  }, answer);
}

const accessRequests = (page: Page) => page.evaluate(() => (window as unknown as AccessProbe).__accessRequests);
const storedInputTranslate = (sw: Worker) =>
  sw.evaluate(async () => (await chrome.storage.sync.get('inputTranslate')).inputTranslate);

test.describe('input translation access notice', () => {
  // The default test build has no https access, so a setting that is already on has none either.
  test('offers to grant the missing https access when the setting is on without it', async ({ extContext, extensionId, sw }) => {
    await configure(sw, { enabled: true, lang: 'en', intervalMs: 500 });
    const options = await openReading(extContext, extensionId);
    const notice = options.locator('#inputTranslateAccessNotice');
    await expect(notice).toBeVisible();

    // Unchecking means the user is turning it off, so there is nothing left to warn about.
    const checkbox = options.locator('#inputTranslateEnabled').getByRole('checkbox');
    await checkbox.uncheck();
    await expect(notice).toBeHidden();
    await checkbox.check();
    await expect(notice).toBeVisible();

    await stubAccess(options, true);
    await options.locator('#inputTranslateGrant').click();
    await expect(notice).toBeHidden();
    expect(await accessRequests(options)).toEqual([{ origins: ['https://*/*'] }]);
  });

  test('saving another input translation change asks for the missing access first', async ({ extContext, extensionId, sw }) => {
    const mock = await startMockServer();
    try {
      await seedSettings(extContext, extensionId, { apiBase: mock.apiBase });
      await configure(sw, { enabled: true, lang: 'en', intervalMs: 500 });
      const options = await openReading(extContext, extensionId);

      await stubAccess(options, false);
      await options.locator('#inputTranslateInterval input').fill('400');
      await options.locator('#saveBtn').click();
      await expect(options.locator('#saveStatus')).toContainText('Access to https sites was not granted');
      expect(await storedInputTranslate(sw)).toEqual({ enabled: true, lang: 'en', intervalMs: 500 });

      await stubAccess(options, true);
      await options.locator('#saveBtn').click();
      await expect.poll(() => storedInputTranslate(sw)).toEqual({ enabled: true, lang: 'en', intervalMs: 400 });
      expect(await accessRequests(options)).toEqual([{ origins: ['https://*/*'] }]);
    } finally {
      await mock.close();
    }
  });
});

test.describe('input translation access notice with access granted', () => {
  test.use({ testHostPermissions: ['https://*/*'] });

  test('shows no notice', async ({ extContext, extensionId, sw }) => {
    await configure(sw, { enabled: true, lang: 'en', intervalMs: 500 });
    const options = await openReading(extContext, extensionId);
    await expect(options.locator('#inputTranslateEnabled').getByRole('checkbox')).toBeChecked();
    expect(await options.evaluate(() => chrome.permissions.contains({ origins: ['https://*/*'] }))).toBe(true);
    await expect(options.locator('#inputTranslateAccessNotice')).toHaveCount(0);
  });
});
