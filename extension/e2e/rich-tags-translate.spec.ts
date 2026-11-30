import { extTest as test, expectExt as expect } from './helpers/ext-fixture';
import { startMockServer } from './helpers/mock-server';
import { getTabId, getTabStatus, seedSettings, translateTab } from './helpers/ext-control';

const HREF = 'https://huggingface.co/sand-ai/MAGI-2-preview';

test('translates a paragraph with links as one tagged string and keeps a verbatim link label', async ({ extContext, extensionId, sw }) => {
  const mock = await startMockServer();
  const received: string[] = [];
  try {
    mock.setTranslator(text => {
      received.push(text);
      return text.includes('<t1>')
        ? 'Magi-2 Preview 是一个开源模型，详见<t1>MAGI-2 预览：扩展视频模型</t1>；权重发布在 Hugging Face：<t2>sand-ai/MAGI-2-preview</t2>。'
        : text;
    });
    await seedSettings(extContext, extensionId, { apiBase: mock.apiBase });
    const page = await extContext.newPage();
    const url = mock.fixtureUrl('rich-tags.html');
    await page.route(url, route => route.fulfill({
      contentType: 'text/html; charset=utf-8',
      body: `<!doctype html><main><p id="p">Magi-2 Preview is an open model described in <a href="https://example.com/paper?secret=1">MAGI-2 Preview: Scaling Video Models</a>; the weights are on Hugging Face at <a href="${HREF}">sand-ai/MAGI-2-preview</a>.</p></main>`,
    }));
    await page.goto(url);
    const tabId = await getTabId(page, sw);
    await translateTab(sw, tabId, 'bilingual');
    const target = page.locator('#p .tap-translate-target');
    await expect(target).toContainText('权重发布在 Hugging Face');
    await expect(target.locator('a')).toHaveText(['MAGI-2 预览：扩展视频模型', 'sand-ai/MAGI-2-preview']);
    await expect(target.locator('a').nth(1)).toHaveAttribute('href', HREF);
    await expect(page.locator('#p .tap-translate-error')).toHaveCount(0);
    expect(await getTabStatus(sw, tabId)).toMatchObject({ count: 1, failed: 0 });
    expect(received).toHaveLength(1);
    expect(received[0]).toContain('<t2>sand-ai/MAGI-2-preview</t2>');
    expect(received[0]).not.toMatch(/https?:|href/);
  } finally {
    await mock.close();
  }
});
