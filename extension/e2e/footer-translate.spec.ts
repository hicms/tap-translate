import { extTest as test, expectExt as expect } from './helpers/ext-fixture';
import { startMockServer } from './helpers/mock-server';
import { getTabId, restoreTab, seedSettings, translateTab } from './helpers/ext-control';

test('translates footer copy and links as they enter the viewport', async ({ extContext, extensionId, sw }) => {
  const mock = await startMockServer();
  try {
    await seedSettings(extContext, extensionId, { apiBase: mock.apiBase });
    const page = await extContext.newPage();
    const url = mock.fixtureUrl('footer.html');
    await page.route(url, route => route.fulfill({
      contentType: 'text/html; charset=utf-8',
      body: `<!doctype html><style>main{min-height:3000px}.links{display:flex;gap:12px}</style>
        <main><h1>Page heading</h1></main>
        <footer id="footer">
          <div class="links"><a id="pricing" href="/pricing">Bảng Giá</a><a href="/contact">Liên Hệ</a></div>
          <nav><a id="privacy" href="/privacy">Chính Sách Bảo Mật</a></nav>
          <p id="legal">Bản quyền đã được bảo hộ.</p>
          <form><button id="signup">Đăng ký</button></form>
        </footer>
        <div role="contentinfo"><div role="navigation"><a id="terms" href="/terms">Điều Khoản Dịch Vụ</a></div></div>`,
    }));
    await page.goto(url);
    const tabId = await getTabId(page, sw);
    const pricing = page.locator('#pricing');
    const footer = page.locator('#footer');
    await translateTab(sw, tabId);
    await expect(pricing).toHaveText('Bảng Giá');
    await footer.scrollIntoViewIfNeeded();
    for (const id of ['pricing', 'privacy', 'legal', 'terms']) {
      await expect(page.locator(`#${id} .tap-translate-target`)).toContainText('译:');
    }
    await expect(pricing.locator('.tap-translate-target')).toHaveClass(/tap-translate-target--inner/);
    await expect(pricing).toHaveAttribute('href', '/pricing');
    await expect(page.locator('#signup')).toHaveText('Đăng ký');
    await restoreTab(sw, tabId);
    await expect(pricing).toHaveText('Bảng Giá');
    await translateTab(sw, tabId, 'replace');
    await expect(pricing).toHaveText('译:Bảng Giá');
    await expect(pricing).toHaveAttribute('href', '/pricing');
    await expect(page.locator('#terms')).toHaveText('译:Điều Khoản Dịch Vụ');
  } finally {
    await mock.close();
  }
});
