import { untranslatedNotices } from '../tests/fixtures/untranslated-notices';
import { extTest as test, expectExt as expect } from './helpers/ext-fixture';
import { startMockServer } from './helpers/mock-server';
import { getTabId, getTabStatus, seedSettings, translateTab } from './helpers/ext-control';

test('shows the repaired notices and marks the one still untranslated', async ({ extContext, extensionId, sw }) => {
  const mock = await startMockServer();
  const translations = [
    '🎁 所有充值套餐额外赠送 10-15% 积分 🎁',
    '🔥 别原创，复制并改进 🔥',
  ];
  const received = new Map<string, number>();
  try {
    mock.setTranslator(text => {
      const count = (received.get(text) ?? 0) + 1;
      received.set(text, count);
      const index = untranslatedNotices.findIndex(notice => notice === text);
      return count > 1 ? translations[index] ?? text : text;
    });
    await seedSettings(extContext, extensionId, { apiBase: mock.apiBase });
    const page = await extContext.newPage();
    const url = mock.fixtureUrl('notices.html');
    await page.route(url, route => route.fulfill({
      contentType: 'text/html; charset=utf-8',
      body: `<!doctype html><main>${[...untranslatedNotices, 'Remotion']
        .map((text, i) => `<p id="notice-${i}">${text}</p>`).join('')}</main>`,
    }));
    await page.goto(url);
    const tabId = await getTabId(page, sw);
    await translateTab(sw, tabId, 'replace');
    await expect(page.locator('#notice-0')).toHaveText(translations[0]);
    await expect(page.locator('#notice-1')).toHaveText(translations[1]);
    const badge = page.locator('#notice-2 .tap-translate-error');
    await expect(badge).toHaveAttribute('aria-label', /^(未译出|No translation produced\.)$/);
    await expect(page.locator('#tap-translate-error-tip-host')).toHaveCount(0);
    await badge.click();
    await expect(page.locator('#tap-translate-error-tip-host .tip')).toHaveText(/^(未译出|No translation produced\.)$/);
    await expect(page.locator('#notice-2')).toHaveText(untranslatedNotices[2]);
    await expect(page.locator('#notice-3')).toHaveText('Remotion');
    expect(await getTabStatus(sw, tabId)).toMatchObject({ count: 3, failed: 1 });
    expect(mock.getRequestCount()).toBe(4);
    expect(untranslatedNotices.map(text => received.get(text))).toEqual([2, 2, 2]);
    expect(received.get('Remotion')).toBe(1);
  } finally {
    await mock.close();
  }
});
