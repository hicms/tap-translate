import { extTest as test, expectExt as expect } from './helpers/ext-fixture';
import { startMockServer } from './helpers/mock-server';
import { getTabId, seedSettings, translateTab } from './helpers/ext-control';

const PAGE = `<!doctype html><meta charset="utf-8"><style>
  body { margin: 0; padding: 24px; font: 16px/1.5 sans-serif; }
  #blk { width: 320px; margin: 0 0 24px 120px; }
  #flexbox { width: 280px; margin-bottom: 24px; }
  #flexbox a { display: flex; gap: 8px; }
  #wrap { overflow: auto; width: max-content; margin-bottom: 24px; border: 1px solid #ccc; }
  #narrow { width: 170px; margin-bottom: 24px; }
</style>
<p id="blk">This block paragraph has enough words to wrap onto several lines inside a narrow column.</p>
<div id="flexbox"><a id="fx" href="#x"><span>Flex container link label that is long enough to wrap</span></a></div>
<div id="wrap"><table><tr><td id="cl" style="padding:0 15px 0 0"><a href="#z">sand-ai/MAGI-2-preview</a></td></tr></table></div>
<div id="narrow">Intro words before the link, <a id="il" href="#y" style="display:inline">an inline link that also wraps across lines</a></div>`;

interface Geometry {
  host: { left: number; top: number; right: number; bottom: number };
  mark: { left: number; top: number; right: number; bottom: number };
  lastLine: { left: number; top: number; right: number; bottom: number } | null;
  hostPosition: string;
}

test('failure badge sits at the corner of boxed hosts and trails the last line of inline hosts', async ({ extContext, extensionId, sw }) => {
  const mock = await startMockServer();
  mock.setMode('auth_fail');
  try {
    await seedSettings(extContext, extensionId, { apiBase: mock.apiBase });
    const page = await extContext.newPage();
    const url = mock.fixtureUrl('badge.html');
    await page.route(url, route => route.fulfill({ contentType: 'text/html; charset=utf-8', body: PAGE }));
    await page.goto(url);
    const tabId = await getTabId(page, sw);
    await translateTab(sw, tabId, 'bilingual');
    for (const id of ['blk', 'fx', 'il', 'cl']) {
      await expect(page.locator(`#${id} .tap-translate-error, #${id} > .tap-translate-error`).first()).toBeAttached({ timeout: 30_000 });
    }

    const read = (id: string) => page.evaluate((hostId): Geometry => {
      const host = document.getElementById(hostId)!;
      const box = (r: DOMRect) => ({ left: r.left, top: r.top, right: r.right, bottom: r.bottom });
      const mark = host.querySelector('.tap-translate-error svg')!.getBoundingClientRect();
      const walker = document.createTreeWalker(host, NodeFilter.SHOW_TEXT);
      let text: Node | null = null;
      for (let n = walker.nextNode(); n; n = walker.nextNode()) if (n.nodeValue!.trim()) text = n;
      let last: DOMRect | undefined;
      if (text) {
        const range = document.createRange();
        range.selectNodeContents(text);
        last = [...range.getClientRects()].filter(r => r.width > 1).at(-1);
      }
      return {
        host: box(host.getBoundingClientRect()),
        mark: box(mark),
        lastLine: last ? box(last) : null,
        hostPosition: getComputedStyle(host).position,
      };
    }, id);

    for (const id of ['blk', 'fx']) {
      const g = await read(id);
      expect(g.hostPosition, id).toBe('relative');
      // Centered on the corner, so it stays off the host's own text.
      expect(Math.abs(g.mark.right - 8 - g.host.right), `${id} right offset`).toBeLessThanOrEqual(2);
      expect(Math.abs(g.mark.top + 8 - g.host.top), `${id} top offset`).toBeLessThanOrEqual(2);
    }

    // Hanging past the corner would be cut off by the scroll wrapper, so it slides back inside.
    await expect.poll(async () => {
      const wrap = await page.evaluate(() => document.getElementById('wrap')!.getBoundingClientRect().right);
      return (await read('cl')).mark.right <= wrap;
    }).toBe(true);
    const clipped = await read('cl');
    const wrapBox = await page.evaluate(() => {
      const r = document.getElementById('wrap')!.getBoundingClientRect();
      return { left: r.left, top: r.top, right: r.right, bottom: r.bottom };
    });
    expect(clipped.mark.right).toBeLessThanOrEqual(wrapBox.right);
    expect(clipped.mark.top).toBeGreaterThanOrEqual(wrapBox.top);
    expect(clipped.mark.left).toBeGreaterThan(clipped.host.left);

    const inline = await read('il');
    expect(inline.hostPosition).toBe('static');
    expect(inline.lastLine).not.toBeNull();
    const line = inline.lastLine!;
    expect(inline.mark.left, 'starts at the end of the last line').toBeGreaterThanOrEqual(line.right - 1);
    expect(inline.mark.left, 'and not beyond it').toBeLessThanOrEqual(line.right + 6);
    expect(inline.mark.top, 'overlaps the last line vertically').toBeLessThan(line.bottom);
    expect(inline.mark.bottom).toBeGreaterThan(line.top);
    // The corner of the host's bounding box (first line top, widest edge) is not where it goes.
    expect(Math.abs(inline.mark.right - inline.host.right)).toBeGreaterThan(3);

    const badge = page.locator('#blk > .tap-translate-error');
    await badge.click();
    const tip = page.locator('#tap-translate-error-tip-host .tip');
    await expect(tip).toBeVisible();
    // A short message reads on one line, not as a column of single characters.
    const size = (await tip.boundingBox())!;
    expect(size.width).toBeGreaterThan(size.height * 2);
    await page.mouse.click(5, 5);
    await expect(page.locator('#tap-translate-error-tip-host')).toHaveCount(0);

    // A badge inside a link must not navigate.
    await page.locator('#fx > .tap-translate-error').click();
    await expect(page.locator('#tap-translate-error-tip-host')).toHaveCount(1);
    expect(new URL(page.url()).hash).toBe('');
  } finally {
    await mock.close();
  }
});
