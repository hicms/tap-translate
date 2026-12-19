import type { Locator } from '@playwright/test';
import { selectOption } from './helpers/astryx-controls';
import { seedSettings } from './helpers/ext-control';
import { extTest, expectExt as expect } from './helpers/ext-fixture';
import { startMockServer, type MockServer } from './helpers/mock-server';

const test = extTest.extend<{ mock: MockServer }>({
  mock: async ({ extContext, extensionId }, use) => {
    const mock = await startMockServer();
    try {
      await seedSettings(extContext, extensionId, { apiBase: mock.apiBase });
      await use(mock);
    } finally {
      await mock.close();
    }
  },
});

test('paste translates the edited selection and manual submission replaces the result', async ({ extContext, extensionId, mock }) => {
  const popup = await extContext.newPage();
  await popup.goto(`chrome-extension://${extensionId}/popup.html`);
  const toggle = popup.locator('#quickTextToggle');
  const input = popup.locator('#quickTextPanel textarea');
  const submit = popup.locator('#quickTextSubmit');
  const result = popup.locator('#quickTextResult');

  await expect(toggle).toHaveAttribute('aria-expanded', 'false');
  await expect(input).toBeHidden();
  await toggle.click();
  await expect(input).toBeFocused();
  await expect(submit).toBeDisabled();
  await input.fill(' \n ');
  await input.press('Control+Enter');
  await expect(submit).toBeDisabled();
  expect(mock.getRequestCount()).toBe(0);

  await input.fill('first line\nsecond line');
  await input.press('Control+a');
  await input.press('Control+c');
  await input.fill('Before [] after');
  await input.evaluate((field: HTMLTextAreaElement) => field.setSelectionRange(7, 9));
  await input.press('Control+v');
  const pasted = 'Before first line\nsecond line after';
  await expect(input).toHaveValue(pasted);
  await expect(result).toHaveText(`译:${pasted}`, { useInnerText: true });
  expect(mock.getRequestCount()).toBe(1);
  await selectOption(popup.locator('#targetLang'), 'fr');
  await expect(input).toHaveValue(pasted);
  await expect(result).toBeHidden();

  const completed: string[] = [];
  mock.setTranslator(source => {
    completed.push(source);
    return `译:${source}`;
  });
  mock.setResponseDelay(1500);
  await input.fill('Old draft');
  await submit.click();
  await expect.poll(() => mock.getRequestCount()).toBe(2);
  mock.setResponseDelay(0);
  await input.fill('Final draft');
  await input.press('Control+Enter');
  await expect(result).toHaveText('译:Final draft');
  await expect(result).toHaveAttribute('lang', 'fr');
  await expect.poll(() => completed).toContain('Old draft');
  await expect(result).toHaveText('译:Final draft');
  await input.fill('Unsaved draft');
  await expect(result).toBeHidden();
  await toggle.click();
  await expect(input).toBeHidden();
  await toggle.click();
  await expect(input).toHaveValue('Unsaved draft');
  await popup.reload();
  await expect(toggle).toHaveAttribute('aria-expanded', 'false');
});

function visibleRows(input: Locator): Promise<number> {
  return input.evaluate((field: HTMLTextAreaElement) => {
    const style = getComputedStyle(field);
    const padding = parseFloat(style.paddingTop) + parseFloat(style.paddingBottom);
    return Math.round((field.clientHeight - padding) / parseFloat(style.lineHeight));
  });
}

test('input grows from three to ten visual rows and shrinks after deletion', async ({ extContext, extensionId, mock }) => {
  const popup = await extContext.newPage();
  await popup.setViewportSize({ width: 360, height: 600 });
  await popup.goto(`chrome-extension://${extensionId}/popup.html`);
  await popup.locator('#quickTextToggle').click();
  const input = popup.locator('#quickTextPanel textarea');
  await expect.poll(() => visibleRows(input)).toBe(3);
  await input.fill('a\nb\nc\nd\ne');
  await expect.poll(() => visibleRows(input)).toBe(5);
  await input.fill('wrapped text '.repeat(100));
  await expect.poll(() => visibleRows(input)).toBe(10);
  expect(await input.evaluate(field => field.scrollHeight > field.clientHeight)).toBe(true);

  await popup.locator('#quickTextSubmit').click();
  const result = popup.locator('#quickTextResult');
  await expect(result).toContainText('译:wrapped text');
  expect(await popup.evaluate(() => document.documentElement.scrollHeight)).toBeLessThanOrEqual(601);
  await popup.setViewportSize({ width: 360, height: 510 });
  await expect.poll(() => result.evaluate(field => {
    const bounds = field.getBoundingClientRect();
    return bounds.bottom <= innerHeight && bounds.height >= parseFloat(getComputedStyle(field).lineHeight);
  })).toBe(true);
  expect(await popup.evaluate(() => document.documentElement.scrollHeight)).toBeLessThanOrEqual(511);
  const smallHeight = await result.evaluate(field => field.clientHeight);
  await popup.setViewportSize({ width: 360, height: 600 });
  await expect.poll(() => result.evaluate(field => field.clientHeight)).toBeGreaterThan(smallHeight);
  await input.fill('short');
  await expect.poll(() => visibleRows(input)).toBe(3);
  expect(mock.getRequestCount()).toBe(1);
  await popup.locator('#quickTextToggle').click();
  await popup.setViewportSize({ width: 360, height: 340 });
  await popup.locator('#sitePreferences summary').click();
  const policy = popup.locator('#neverTranslate');
  await policy.scrollIntoViewIfNeeded();
  await expect.poll(() => policy.evaluate(field => field.getBoundingClientRect().bottom)).toBeLessThanOrEqual(340);
  expect(await popup.evaluate(() => document.documentElement.scrollHeight)).toBeLessThanOrEqual(341);
});
