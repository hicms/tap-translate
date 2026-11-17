import { extTest as test, expectExt as expect } from './helpers/ext-fixture';
import { startMockServer } from './helpers/mock-server';
import { getTabId, restoreTab, seedSettings, translateTab } from './helpers/ext-control';

test('page buttons translate and restore without losing their click behavior', async ({ extContext, extensionId, sw }) => {
  const mock = await startMockServer();
  try {
    mock.setTranslator(source => source === 'Bán Hàng' ? '卖货' : `译:${source}`);
    await seedSettings(extContext, extensionId, { apiBase: mock.apiBase });
    const page = await extContext.newPage();
    await page.route(mock.fixtureUrl('buttons.html'), route => route.fulfill({
      contentType: 'text/html; charset=utf-8',
      body: `<!doctype html><html lang="vi"><body>
        <main>
          <button id="filter" onclick="this.dataset.clicked = 'yes'">Bán Hàng</button>
          <button id="nested"><strong>Mới Nhất</strong></button>
          <button translate="no">Ảnh</button>
          <form><button id="submit">Đăng Nhập</button></form>
          <h1 id="title">Tất cả model</h1>
        </main>
      </body></html>`,
    }));
    await page.goto(mock.fixtureUrl('buttons.html'));
    const tabId = await getTabId(page, sw);
    const filter = page.locator('#filter');
    const originalButton = await filter.elementHandle();
    for (const mode of ['bilingual', 'replace'] as const) {
      await translateTab(sw, tabId, mode);
      await expect(page.locator('#title')).toContainText('译:');
      if (mode === 'bilingual') {
        await expect(filter.locator('.tap-translate-target')).toHaveText('卖货', { timeout: 5000 });
        await expect(filter).toContainText('Bán Hàng');
      } else {
        await expect(filter).toHaveText('卖货');
      }
      await expect(page.locator('[translate="no"]')).toHaveText('Ảnh');
      await expect(page.locator('#submit')).toHaveText('Đăng Nhập');
      await expect(page.locator('#nested')).toContainText('译:Mới Nhất');
      expect(await filter.evaluate((button, original) => button === original, originalButton)).toBe(true);
      await filter.click();
      await expect(filter).toHaveAttribute('data-clicked', 'yes');
      await filter.evaluate(button => button.removeAttribute('data-clicked'));
      await restoreTab(sw, tabId);
      await expect(filter).toHaveText('Bán Hàng');
      await expect(page.locator('#nested strong')).toHaveText('Mới Nhất');
    }
  } finally { await mock.close(); }
});
